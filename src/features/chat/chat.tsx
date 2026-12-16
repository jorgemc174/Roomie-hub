'use client';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Ban,
  Check,
  ChevronRight,
  ChevronsDown,
  Download,
  FileText,
  ImageIcon,
  MessageCircle,
  Paperclip,
  Pin,
  Reply,
  SendHorizontal,
  X,
} from 'lucide-react';
import {
  Fragment,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useId,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { browserClient } from '@/lib/supabase/browser';
import { useLocale } from '@/lib/i18n/provider';
import { chatMessages } from './messages';
import { chatCommand } from './actions';
import { avatarInitials } from '@/lib/profile-validation';
import { authorTone, chatLayout, dayKey, dayLabel, textParts } from './logic';
import { type ChatPage, type ChatMessage, type ChatTab } from './models';
import { MessageActions } from './message-actions';
import { loadFiles, loadPins, type PinnedMessage, type SharedFile } from './extras';
type Cursor = { created_at: string; id: string } | null;

/** Author photo with the initials behind it, so an expired signed URL never leaves a hole. */
function ChatAvatar({ name, src, tone }: { name: string; src?: string | null; tone: number }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`chat-avatar tone-${tone}`} aria-hidden="true">
      {avatarInitials(name)}
      {src && !broken && (
        <img src={src} alt="" width={34} height={34} onError={() => setBroken(true)} />
      )}
    </span>
  );
}

function MessageText({ body }: { body: string }) {
  return (
    <>
      {textParts(body).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow">
            {p.text}
          </a>
        ) : (
          p.text
        ),
      )}
    </>
  );
}
export function Chat({
  homeId,
  userId,
  timezone,
  initial,
  initialTab = 'messages',
  initialPins = [],
  pinsAvailable = false,
  initialFiles = [],
  avatars = {},
  title,
  action,
}: {
  homeId: string;
  userId: string;
  timezone: string;
  initial: ChatPage;
  initialTab?: ChatTab;
  initialPins?: PinnedMessage[];
  /** False until the pins migration exists: pinning and its tab stay hidden. */
  pinsAvailable?: boolean;
  initialFiles?: SharedFile[] | null;
  /** Signed photo per author id; authors without one show their initials. */
  avatars?: Record<string, string | null>;
  /** Page heading and link, placed next to the tabs so the conversation keeps the height. */
  title?: string;
  action?: ReactNode;
}) {
  const locale = useLocale(),
    t = chatMessages(locale);
  const [page, setPage] = useState(initial),
    [cursor, setCursor] = useState<Cursor>(null),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false),
    [newMessages, setNewMessages] = useState(false),
    [body, setBody] = useState(''),
    [reply, setReply] = useState<ChatMessage | null>(null),
    [editing, setEditing] = useState<ChatMessage | null>(null),
    [removing, setRemoving] = useState<string | null>(null),
    [files, setFiles] = useState<File[]>([]),
    [connected, setConnected] = useState(true),
    [tab, setTab] = useState<ChatTab>(initialTab),
    [pins, setPins] = useState(initialPins),
    [pinsEnabled, setPinsEnabled] = useState(pinsAvailable),
    [sharedFiles, setSharedFiles] = useState<SharedFile[] | null>(initialFiles),
    [highlight, setHighlight] = useState<string | null>(null),
    [atBottom, setAtBottom] = useState(true),
    [copied, setCopied] = useState(false);
  const tabsId = useId();
  const savedScroll = useRef<number | null>(null);
  const readVersion = useRef(0);
  const fileIds = useRef<string[]>([]),
    requestId = useRef<string | null>(null),
    scroll = useRef<HTMLDivElement>(null),
    latest = useRef({ cursor: null as Cursor, nearBottom: true }),
    formRef = useRef<HTMLFormElement>(null),
    textarea = useRef<HTMLTextAreaElement>(null);
  // Open at the latest message, like any messaging app.
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, []);
  // The composer grows with the text up to a few lines.
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [body]);
  // Pins and shared files follow the same realtime reloads as the message page.
  const loadExtras = useCallback(async () => {
    const db = browserClient();
    const [pinned, filesList] = await Promise.all([loadPins(db, homeId), loadFiles(db, homeId)]);
    setPinsEnabled(pinned.enabled);
    setPins(pinned.pins);
    setSharedFiles((current) => filesList ?? current);
  }, [homeId]);
  const refresh = useCallback(
    async (next: Cursor, force = false) => {
      const version = ++readVersion.current;
      const db = browserClient();
      const { data, error } = await db.rpc('chat_page', {
        target: homeId,
        before_at: next?.created_at,
        before_id: next?.id,
      });
      if (version !== readVersion.current) return;
      if (error) {
        setError(t.error);
        return;
      }
      setPage(data as unknown as ChatPage);
      void loadExtras().catch(() => {});
      setCursor(next);
      latest.current.cursor = next;
      if (force) {
        setNewMessages(false);
        requestAnimationFrame(() => {
          if (scroll.current) scroll.current.scrollTop = next ? 0 : scroll.current.scrollHeight;
        });
      }
    },
    [homeId, t.error, loadExtras],
  );
  useEffect(() => {
    const db = browserClient();
    let disposed = false;
    let channel: ReturnType<typeof db.channel> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const reload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!disposed)
          void refresh(latest.current.cursor, !latest.current.cursor && latest.current.nearBottom);
      }, 150);
    };
    const connect = async () => {
      const {
        data: { session },
      } = await db.auth.getSession();
      if (disposed || !session) return;
      await db.realtime.setAuth(session.access_token);
      if (disposed) return;
      channel = db.channel(`chat:${homeId}:${crypto.randomUUID()}`, {
        config: { postgres_changes_options: { wait: true, timeout: 15000 } },
      });
      channel.on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
          filter: `home_id=eq.${homeId}`,
        },
        () => {
          if (disposed) return;
          if (latest.current.cursor || !latest.current.nearBottom) setNewMessages(true);
          else reload();
        },
      );
      for (const table of ['chat_messages', 'chat_reactions', 'chat_attachments'])
        channel.on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table, filter: `home_id=eq.${homeId}` },
          reload,
        );
      channel.on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_reactions',
          filter: `home_id=eq.${homeId}`,
        },
        reload,
      );
      channel.on('system', {}, (payload) => {
        if (disposed) return;
        setConnected(payload.status === 'ok');
        if (payload.status === 'ok') reload();
      });
      channel.subscribe((status) => {
        if (disposed) return;
        setConnected(status === 'SUBSCRIBED');
        if (status === 'SUBSCRIBED') reload();
      });
    };
    void connect().catch(() => {
      if (!disposed) setConnected(false);
    });
    window.addEventListener('focus', reload);
    window.addEventListener('online', reload);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener('focus', reload);
      window.removeEventListener('online', reload);
      if (channel) void db.removeChannel(channel);
    };
  }, [homeId, refresh]);
  async function command(operation: string, form: FormData) {
    if (!navigator.onLine) {
      setError(t.offline);
      return false;
    }
    setPending(true);
    setError('');
    try {
      const result = await chatCommand(homeId, operation, form);
      if (result.error) {
        setError(result.error);
        return false;
      }
      await refresh(cursor, operation === 'send' && !cursor);
      return true;
    } catch {
      setError(t.error);
      return false;
    } finally {
      setPending(false);
    }
  }
  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData();
    if (!requestId.current) requestId.current = crypto.randomUUID();
    f.set('id', editing?.id ?? requestId.current);
    f.set('body', body);
    f.set('reply', reply?.id ?? '');
    f.set('version', String(editing?.version ?? 0));
    for (const [i, file] of files.entries()) {
      f.append('files', file);
      f.append('file_ids', fileIds.current[i]);
    }
    if (await command(editing ? 'edit' : 'send', f)) {
      setBody('');
      setFiles([]);
      fileIds.current = [];
      requestId.current = null;
      setReply(null);
      setEditing(null);
      formRef.current?.reset();
    }
  }
  const changeDraft = (value: string) => {
    setBody(value);
    requestId.current = null;
  };
  const focusComposer = () => requestAnimationFrame(() => textarea.current?.focus());
  const startReply = (m: ChatMessage) => {
    setReply(m);
    if (editing) changeDraft('');
    setEditing(null);
    focusComposer();
  };
  const react = (id: string, emoji: string, enabled: boolean) => {
    const f = new FormData();
    f.set('id', id);
    f.set('emoji', emoji);
    f.set('enabled', String(enabled));
    void command('reaction', f);
  };
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(t.error);
    }
  }
  /** Touch: drag a bubble to the right to reply to it (with a mouse, use the message menu). */
  function swipeToReply(m: ChatMessage) {
    let start: { x: number; y: number; id: number } | null = null;
    let dx = 0;
    let press: ReturnType<typeof setTimeout> | undefined;
    const reset = (el: HTMLElement) => {
      clearTimeout(press);
      el.style.removeProperty('--swipe');
      el.classList.remove('is-swiping', 'swipe-ready');
      start = null;
      dx = 0;
    };
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType !== 'touch') return;
        start = { x: e.clientX, y: e.clientY, id: e.pointerId };
        // Long-press opens the message menu (touch screens have no hover chevron).
        const bubble = e.currentTarget;
        press = setTimeout(() => {
          const menu = bubble.querySelector<HTMLDetailsElement>('details.message-actions');
          if (!menu || dx > 8) return;
          menu.open = true;
          navigator.vibrate?.(15);
        }, 450);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (!start || e.pointerId !== start.id) return;
        const x = e.clientX - start.x,
          y = e.clientY - start.y;
        if (Math.abs(y) > 24 && Math.abs(y) > Math.abs(x)) return reset(e.currentTarget);
        if (Math.abs(x) > 8 || Math.abs(y) > 8) clearTimeout(press);
        if (x <= 0) return;
        dx = Math.min(x, 84);
        e.currentTarget.classList.add('is-swiping');
        e.currentTarget.classList.toggle('swipe-ready', dx > 56);
        e.currentTarget.style.setProperty('--swipe', `${dx}px`);
      },
      onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
        if (start && dx > 56) startReply(m);
        reset(e.currentTarget);
      },
      onPointerCancel: (e: React.PointerEvent<HTMLElement>) => reset(e.currentTarget),
    };
  }
  const clock = (value: string) =>
    new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: timezone }).format(
      new Date(value),
    );
  const format = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(value));
  const tabs: { id: ChatTab; label: string; count?: number }[] = [
    { id: 'messages', label: t.tabMessages },
    ...(pinsEnabled ? [{ id: 'pinned' as const, label: t.tabPinned, count: pins.length }] : []),
    { id: 'files', label: t.tabFiles, count: sharedFiles?.length ?? 0 },
  ];
  const activeTab = tabs.some((x) => x.id === tab) ? tab : 'messages';
  function selectTab(next: ChatTab, focus = false) {
    if (next === activeTab) return;
    const log = scroll.current;
    if (activeTab === 'messages' && log) savedScroll.current = log.scrollTop;
    setTab(next);
    // Keep the tab in the URL so reloading or sharing the link opens the same view.
    const url = new URL(window.location.href);
    if (next === 'messages') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
    if (focus) document.getElementById(`${tabsId}-tab-${next}`)?.focus();
    if (next === 'messages')
      requestAnimationFrame(() => {
        if (scroll.current && savedScroll.current !== null)
          scroll.current.scrollTop = savedScroll.current;
      });
  }
  function tabKeys(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex((x) => x.id === activeTab);
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    selectTab(tabs[next].id, true);
  }
  const loaded = (id: string) => page.messages.some((m) => m.id === id);
  function showMessage(id: string) {
    selectTab('messages');
    setHighlight(id);
    requestAnimationFrame(() => {
      const item = scroll.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
      item?.scrollIntoView({ block: 'center' });
      item?.focus({ preventScroll: true });
    });
    setTimeout(() => setHighlight((value) => (value === id ? null : value)), 2400);
  }
  async function togglePin(id: string, pinned: boolean) {
    const f = new FormData();
    f.set('id', id);
    f.set('pinned', String(!pinned));
    await command('pin', f);
  }
  const panel = (id: ChatTab, children: ReactNode) => (
    <div
      role="tabpanel"
      id={`${tabsId}-panel-${id}`}
      aria-labelledby={`${tabsId}-tab-${id}`}
      hidden={activeTab !== id}
      className={`chat-panel chat-panel-${id}`}
      tabIndex={id === 'messages' ? undefined : 0}
    >
      {children}
    </div>
  );
  const latestPin = pins[0];
  const images = (sharedFiles ?? []).filter((f) => f.mime === 'image/webp');
  const documents = (sharedFiles ?? []).filter((f) => f.mime !== 'image/webp');
  const size = (bytes: number) =>
    `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024)} KiB`;
  const rows = chatLayout(page.messages, timezone);
  const today = dayKey(new Date().toISOString(), timezone);
  const showJump = !atBottom || !!cursor || newMessages;
  return (
    <div className={`chat-shell chat-room${page.messages.length ? '' : ' is-empty'}`}>
      <header className="chat-bar">
        {title && <h1>{title}</h1>}
        <div
          className="section-tabs chat-tabs"
          role="tablist"
          aria-label={t.tabs}
          onKeyDown={tabKeys}
        >
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              id={`${tabsId}-tab-${x.id}`}
              aria-selected={activeTab === x.id}
              aria-controls={`${tabsId}-panel-${x.id}`}
              tabIndex={activeTab === x.id ? 0 : -1}
              onClick={() => selectTab(x.id)}
            >
              {x.label}
              {x.count ? <span className="chat-tab-count">{x.count}</span> : null}
            </button>
          ))}
        </div>
        {action}
      </header>
      {(!connected || error) && (
        <p role="alert" className="notice error">
          {error || t.error}{' '}
          <button type="button" onClick={() => void refresh(cursor)}>
            {t.reload}
          </button>
        </p>
      )}
      {panel(
        'messages',
        <div className="chat-window">
          {pinsEnabled && latestPin && (
            <aside className="chat-pinned" aria-label={t.pinnedTitle}>
              <Pin className="chat-pinned-icon" size={16} aria-hidden="true" />
              <div className="chat-pinned-body">
                <strong>
                  {t.pinnedTitle} · {latestPin.author_name}
                </strong>
                <p>{latestPin.body ? latestPin.body.slice(0, 200) : t.attachmentOnly}</p>
              </div>
              <div className="row chat-pinned-actions">
                {loaded(latestPin.id) && (
                  <button type="button" onClick={() => showMessage(latestPin.id)}>
                    <span>{t.showMessage}</span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                )}
                {pins.length > 1 && (
                  <button type="button" onClick={() => selectTab('pinned')}>
                    <span>
                      {t.allPins} ({pins.length})
                    </span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                )}
              </div>
            </aside>
          )}
          <div
            ref={scroll}
            className="chat-log"
            role="log"
            aria-label={t.title}
            aria-live="off"
            aria-describedby={`${tabsId}-hint`}
            tabIndex={0}
            onScroll={() => {
              const e = scroll.current;
              if (!e) return;
              const near = e.scrollHeight - e.scrollTop - e.clientHeight < 80;
              latest.current.nearBottom = near;
              setAtBottom(near);
            }}
          >
            <p id={`${tabsId}-hint`} className="sr-only">
              {t.swipeHint}
            </p>
            {page.messages.length >= 50 && (
              <button
                type="button"
                className="chat-older"
                disabled={pending}
                onClick={() => void refresh(page.messages[0] ?? null, true)}
              >
                {t.older}
              </button>
            )}
            {!page.messages.length && (
              <EmptyState title={t.empty} icon={<MessageCircle size={24} />} />
            )}
            {rows.map(({ message: m, day, newDay, first, last }) => {
              const own = m.author_user_id === userId;
              const showPin = pinsEnabled && !!m.pinned_at && !m.deleted_at;
              const original = page.replies.find((x) => x.id === m.reply_to);
              const attachments = page.attachments.filter((a) => a.message_id === m.id);
              const reactions = page.reactions.filter((r) => r.message_id === m.id && r.count > 0);
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="chat-day" role="separator">
                      <span>{dayLabel(day, today, locale)}</span>
                    </div>
                  )}
                  <article
                    data-message-id={m.id}
                    tabIndex={-1}
                    className={`chat-message${own ? ' own' : ''}${first ? ' group-first' : ''}${
                      last ? ' group-last' : ''
                    }${m.pinned_at && !m.deleted_at ? ' pinned' : ''}${
                      highlight === m.id ? ' highlighted' : ''
                    }${m.deleted_at ? ' is-deleted' : ''}${reactions.length ? ' has-reactions' : ''}`}
                    onContextMenu={(event) => {
                      // Long-press on touch screens and right-click open the message menu.
                      const menu =
                        event.currentTarget.querySelector<HTMLDetailsElement>(
                          'details.message-actions',
                        );
                      if (!menu || window.getSelection()?.toString()) return;
                      event.preventDefault();
                      menu.open = true;
                      menu.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
                    }}
                    {...(m.deleted_at ? {} : swipeToReply(m))}
                  >
                    <span className="chat-swipe-reply" aria-hidden="true">
                      <Reply size={18} />
                    </span>
                    {!own && first && (
                      <ChatAvatar
                        name={m.author_name}
                        src={avatars[m.author_user_id]}
                        tone={authorTone(m.author_user_id)}
                      />
                    )}
                    {first ? (
                      <header className="chat-byline">
                        <strong
                          className={
                            own ? 'sr-only' : `chat-author tone-${authorTone(m.author_user_id)}`
                          }
                        >
                          {m.author_name}
                        </strong>
                        <time dateTime={m.created_at} title={format(m.created_at)}>
                          {clock(m.created_at)}
                        </time>
                      </header>
                    ) : (
                      <span className="sr-only">
                        {m.author_name}, {clock(m.created_at)}
                      </span>
                    )}
                    <div className="chat-bubble" title={format(m.created_at)}>
                      {original && (
                        <button
                          type="button"
                          className={`chat-quote tone-${authorTone(original.author_user_id)}`}
                          disabled={!loaded(original.id)}
                          onClick={() => showMessage(original.id)}
                        >
                          <strong>{original.author_name}</strong>
                          <span>
                            {original.deleted_at
                              ? t.deleted
                              : original.body.slice(0, 160) || t.attachmentOnly}
                          </span>
                        </button>
                      )}
                      {!m.deleted_at && attachments.length > 0 && (
                        <div className="chat-attachments-list">
                          {attachments.map((a) => (
                            <a
                              key={a.id}
                              href={`/homes/${homeId}/chat/file/${a.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`chat-file${a.mime === 'image/webp' ? ' is-image' : ''}`}
                            >
                              {a.mime === 'image/webp' ? (
                                <img
                                  src={`/homes/${homeId}/chat/file/${a.id}`}
                                  alt={a.file_name}
                                  width={240}
                                  height={180}
                                  loading="lazy"
                                />
                              ) : (
                                <>
                                  <FileText size={26} aria-hidden="true" />
                                  <span>
                                    <strong>{a.file_name}</strong>
                                    <small>{size(a.size)}</small>
                                  </span>
                                  <Download size={18} aria-hidden="true" />
                                </>
                              )}
                              <span className="sr-only">
                                {t.download}: {a.file_name}
                              </span>
                            </a>
                          ))}
                        </div>
                      )}
                      {(m.deleted_at || m.body || m.edited_at || showPin || (last && !first)) && (
                        <p className="chat-text">
                          {m.deleted_at ? (
                            <em>
                              <Ban size={14} aria-hidden="true" /> {t.deleted}
                            </em>
                          ) : (
                            <MessageText body={m.body} />
                          )}
                          <span className="chat-meta">
                            {showPin && (
                              <span className="chat-pin-chip">
                                <Pin size={12} aria-hidden="true" />
                                <span className="sr-only">{t.pinned}</span>
                              </span>
                            )}
                            {m.edited_at && !m.deleted_at && <small>{t.edited}</small>}
                            {last && !first && (
                              <time dateTime={m.created_at} aria-hidden="true">
                                {clock(m.created_at)}
                              </time>
                            )}
                          </span>
                        </p>
                      )}
                      {!m.deleted_at && (
                        <>
                          <MessageActions
                            locale={locale}
                            pending={pending}
                            own={own}
                            reactions={page.reactions.filter((r) => r.message_id === m.id)}
                            onReply={() => startReply(m)}
                            onCopy={m.body ? () => void copy(m.body) : undefined}
                            onEdit={() => {
                              setEditing(m);
                              changeDraft(m.body);
                              setReply(null);
                              setFiles([]);
                              focusComposer();
                            }}
                            onRemove={() => setRemoving(m.id)}
                            pinned={!!m.pinned_at}
                            onPin={
                              pinsEnabled ? () => void togglePin(m.id, !!m.pinned_at) : undefined
                            }
                            onReaction={(emoji, enabled) => react(m.id, emoji, enabled)}
                          />
                          {removing === m.id && (
                            <div className="chat-confirm-remove" role="group" aria-label={t.remove}>
                              <button
                                type="button"
                                className="danger"
                                disabled={pending}
                                onClick={async () => {
                                  const f = new FormData();
                                  f.set('id', m.id);
                                  f.set('version', String(m.version));
                                  if (await command('delete', f)) setRemoving(null);
                                }}
                              >
                                {t.confirm}
                              </button>
                              <button type="button" onClick={() => setRemoving(null)}>
                                {t.cancel}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                    {!m.deleted_at && reactions.length > 0 && (
                      <div className="chat-reactions existing-reactions">
                        {reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            disabled={pending}
                            aria-label={`${t.reaction} ${r.emoji}`}
                            aria-pressed={r.mine}
                            onClick={() => react(m.id, r.emoji, !r.mine)}
                          >
                            {r.emoji}
                            {r.count > 1 ? <span>{r.count}</span> : null}
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                </Fragment>
              );
            })}
          </div>
          <div className="chat-float">
            {showJump && page.messages.length > 0 && (
              <button
                type="button"
                className={`chat-jump${newMessages ? ' has-new' : ''}`}
                onClick={() => {
                  if (cursor || newMessages) void refresh(null, true);
                  else
                    scroll.current?.scrollTo({
                      top: scroll.current.scrollHeight,
                      behavior: 'smooth',
                    });
                }}
              >
                <ChevronsDown size={20} aria-hidden="true" />
                <span className={newMessages ? 'chat-jump-label' : 'sr-only'}>
                  {newMessages ? t.newMessages : cursor ? t.recent : t.toBottom}
                </span>
              </button>
            )}
            {copied && (
              <p className="chat-toast" role="status">
                {t.copied}
              </p>
            )}
          </div>
          <form onSubmit={send} ref={formRef} className="chat-composer">
            {(reply || editing) && (
              <div className="chat-compose-context">
                <div
                  className={`chat-quote tone-${authorTone((editing ?? reply)!.author_user_id)}`}
                >
                  <strong>{editing ? t.edit : `${t.replying} ${reply?.author_name}`}</strong>
                  <span>{(editing ?? reply)!.body.slice(0, 160) || t.attachmentOnly}</span>
                </div>
                <button
                  type="button"
                  className="chat-icon-button"
                  aria-label={t.cancel}
                  onClick={() => {
                    setReply(null);
                    if (editing) changeDraft('');
                    setEditing(null);
                  }}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            )}
            {files.length > 0 && (
              <ul className="chat-compose-files">
                {files.map((file, i) => (
                  <li key={`${file.name}-${file.size}-${i}`}>
                    {file.type.startsWith('image/') ? (
                      <ImageIcon size={16} aria-hidden="true" />
                    ) : (
                      <FileText size={16} aria-hidden="true" />
                    )}
                    <span>{file.name}</span>
                    <button
                      type="button"
                      className="chat-icon-button"
                      aria-label={`${t.removeFile} ${file.name}`}
                      onClick={() => {
                        setFiles((current) => current.filter((_, j) => j !== i));
                        fileIds.current = fileIds.current.filter((_, j) => j !== i);
                        requestId.current = null;
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="chat-compose-row">
              {!editing && (
                <label className="chat-icon-button chat-attach" title={t.fileHint}>
                  <Paperclip size={20} aria-hidden="true" />
                  <span className="sr-only">{t.attach}</span>
                  <input
                    type="file"
                    className="sr-only"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf,text/plain"
                    disabled={pending}
                    aria-describedby={`${tabsId}-file-hint`}
                    onChange={(e) => {
                      const selected = [...files, ...Array.from(e.target.files ?? [])];
                      e.target.value = '';
                      if (selected.length > 3 || selected.some((f) => f.size > 10 * 1024 * 1024)) {
                        setError(`${t.invalid} ${t.fileHint}`);
                        return;
                      }
                      setFiles(selected);
                      fileIds.current = selected.map(
                        (_, i) => fileIds.current[i] ?? crypto.randomUUID(),
                      );
                      requestId.current = null;
                    }}
                  />
                  <span id={`${tabsId}-file-hint`} className="sr-only">
                    {t.fileHint}
                  </span>
                </label>
              )}
              <textarea
                ref={textarea}
                aria-label={t.message}
                placeholder={t.placeholder}
                name="body"
                maxLength={4000}
                rows={1}
                value={body}
                onChange={(e) => changeDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Desktop: Enter sends and Shift+Enter adds a line. Touch keyboards keep Enter as a new line.
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    window.matchMedia('(hover: hover) and (pointer: fine)').matches
                  ) {
                    e.preventDefault();
                    formRef.current?.requestSubmit();
                  }
                }}
                disabled={pending}
              />
              <button
                className="primary chat-send"
                aria-label={pending ? t.sending : editing ? t.save : t.send}
                disabled={pending || (!body.trim() && !files.length && !editing)}
              >
                {editing ? (
                  <Check size={20} aria-hidden="true" />
                ) : (
                  <SendHorizontal size={20} aria-hidden="true" />
                )}
              </button>
            </div>
          </form>
        </div>,
      )}
      {pinsEnabled &&
        panel(
          'pinned',
          pins.length ? (
            <ul className="chat-pins">
              {pins.map((m) => (
                <li key={m.id} className="chat-pin-card">
                  <header className="row wrap">
                    <Pin size={16} aria-hidden="true" />
                    <strong>{m.author_name}</strong>
                    <time dateTime={m.created_at} className="muted text-sm">
                      {format(m.created_at)}
                    </time>
                  </header>
                  <p className="chat-text">
                    {m.body ? <MessageText body={m.body} /> : t.attachmentOnly}
                  </p>
                  {m.pinned_at && (
                    <small className="muted">
                      {t.pinnedBy} {m.pinned_by_name} · {format(m.pinned_at)}
                    </small>
                  )}
                  <div className="row wrap">
                    {loaded(m.id) && (
                      <button type="button" onClick={() => showMessage(m.id)}>
                        {t.showMessage}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void togglePin(m.id, true)}
                    >
                      {t.unpin}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t.noPins} description={t.noPinsHint} icon={<Pin size={24} />} />
          ),
        )}
      {panel(
        'files',
        sharedFiles === null ? (
          <p role="alert" className="notice error">
            {t.filesError}
          </p>
        ) : !sharedFiles.length ? (
          <EmptyState
            title={t.noFiles}
            description={t.noFilesHint}
            icon={<Paperclip size={24} />}
          />
        ) : (
          <div className="stack">
            {images.length > 0 && (
              <section className="chat-files-section" aria-labelledby={`${tabsId}-images`}>
                <h2 id={`${tabsId}-images`}>{t.images}</h2>
                <ul className="chat-files-grid">
                  {images.map((f) => (
                    <li key={f.id}>
                      <a
                        href={`/homes/${homeId}/chat/file/${f.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <img
                          src={`/homes/${homeId}/chat/file/${f.id}`}
                          alt={f.file_name}
                          width={160}
                          height={120}
                          loading="lazy"
                        />
                        <small>
                          {f.author_name} · {format(f.created_at)}
                        </small>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {documents.length > 0 && (
              <section className="chat-files-section" aria-labelledby={`${tabsId}-documents`}>
                <h2 id={`${tabsId}-documents`}>{t.documents}</h2>
                <ul className="chat-files-list">
                  {documents.map((f) => (
                    <li key={f.id}>
                      <a
                        href={`/homes/${homeId}/chat/file/${f.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <FileText size={20} aria-hidden="true" />
                        <span>
                          <strong>{f.file_name}</strong>
                          <small>
                            {f.author_name} · {format(f.created_at)} · {size(f.size)}
                          </small>
                        </span>
                        <Download size={18} aria-hidden="true" />
                        <span className="sr-only">{t.download}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        ),
      )}
    </div>
  );
}
