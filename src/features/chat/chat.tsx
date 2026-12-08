'use client';
import { EmptyState } from '@/components/ui/empty-state';
import { Download, FileText, MessageCircle, Paperclip, Pin } from 'lucide-react';
import {
  useState,
  useEffect,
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
import { textParts } from './logic';
import { type ChatPage, type ChatMessage, type ChatTab } from './models';
import { MessageActions } from './message-actions';
import { loadFiles, loadPins, type PinnedMessage, type SharedFile } from './extras';
type Cursor = { created_at: string; id: string } | null;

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
    [highlight, setHighlight] = useState<string | null>(null);
  const tabsId = useId();
  const savedScroll = useRef<number | null>(null);
  const readVersion = useRef(0);
  const fileIds = useRef<string[]>([]),
    requestId = useRef<string | null>(null),
    scroll = useRef<HTMLDivElement>(null),
    latest = useRef({ cursor: null as Cursor, nearBottom: true }),
    formRef = useRef<HTMLFormElement>(null);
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
  return (
    <div className={`chat-shell${page.messages.length ? '' : ' is-empty'}`}>
      {(!connected || error) && (
        <p role="alert" className="notice error">
          {error || t.error}{' '}
          <button type="button" onClick={() => void refresh(cursor)}>
            {t.reload}
          </button>
        </p>
      )}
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
      {panel(
        'messages',
        <>
          {pinsEnabled && latestPin && (
            <aside className="chat-pinned" aria-label={t.pinnedTitle}>
              <Pin className="chat-pinned-icon" size={18} aria-hidden="true" />
              <div className="chat-pinned-body">
                <strong>
                  {t.pinnedTitle} · {latestPin.author_name}
                </strong>
                <p>{latestPin.body ? latestPin.body.slice(0, 200) : t.attachmentOnly}</p>
              </div>
              <div className="row wrap chat-pinned-actions">
                {loaded(latestPin.id) && (
                  <button type="button" onClick={() => showMessage(latestPin.id)}>
                    {t.showMessage}
                  </button>
                )}
                {pins.length > 1 && (
                  <button type="button" onClick={() => selectTab('pinned')}>
                    {t.allPins} ({pins.length})
                  </button>
                )}
              </div>
            </aside>
          )}
          <details className="ui-help chat-policy">
            <summary>{t.messagePolicy}</summary>
            <p>{t.removedPolicy}</p>
          </details>
          {(page.messages.length > 0 || cursor || newMessages) && (
            <div className="row wrap">
              <button
                disabled={pending || page.messages.length < 50}
                onClick={() => void refresh(page.messages[0] ?? null, true)}
              >
                {t.older}
              </button>
              {cursor && <button onClick={() => void refresh(null, true)}>{t.recent}</button>}
              {newMessages && (
                <button className="primary" onClick={() => void refresh(null, true)}>
                  {t.newMessages}
                </button>
              )}
            </div>
          )}
          <div
            ref={scroll}
            className="chat-log"
            role="log"
            aria-label={t.title}
            aria-live="off"
            tabIndex={0}
            onScroll={() => {
              const e = scroll.current;
              if (e) latest.current.nearBottom = e.scrollHeight - e.scrollTop - e.clientHeight < 80;
            }}
          >
            {!page.messages.length && (
              <EmptyState title={t.empty} icon={<MessageCircle size={24} />} />
            )}
            {page.messages.map((m) => {
              const original = page.replies.find((x) => x.id === m.reply_to);
              return (
                <article
                  data-message-id={m.id}
                  key={m.id}
                  tabIndex={-1}
                  className={`chat-message${m.author_user_id === userId ? ' own' : ''}${
                    m.pinned_at && !m.deleted_at ? ' pinned' : ''
                  }${highlight === m.id ? ' highlighted' : ''}`}
                >
                  <header className="row wrap">
                    <strong>{m.author_name}</strong>
                    <time dateTime={m.created_at} className="muted text-sm">
                      {format(m.created_at)}
                    </time>
                    {m.edited_at && <small>{t.edited}</small>}
                    {pinsEnabled && m.pinned_at && !m.deleted_at && (
                      <span className="chat-pin-chip">
                        <Pin size={12} aria-hidden="true" />
                        {t.pinned}
                      </span>
                    )}
                  </header>
                  {original && (
                    <blockquote>
                      <strong>{original.author_name}</strong>
                      <p>{original.deleted_at ? t.deleted : original.body.slice(0, 160)}</p>
                    </blockquote>
                  )}
                  <p className="chat-text">
                    {m.deleted_at ? <em>{t.deleted}</em> : <MessageText body={m.body} />}
                  </p>
                  {!m.deleted_at && (
                    <>
                      <div className="stack">
                        {page.attachments
                          .filter((a) => a.message_id === m.id)
                          .map((a) => (
                            <a
                              key={a.id}
                              href={`/homes/${homeId}/chat/file/${a.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="chat-file"
                            >
                              {a.mime === 'image/webp' && (
                                <img
                                  src={`/homes/${homeId}/chat/file/${a.id}`}
                                  alt={a.file_name}
                                  width={240}
                                  height={180}
                                  loading="lazy"
                                />
                              )}
                              <span>
                                {t.download}: {a.file_name} ·{' '}
                                {new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
                                  a.size / 1024,
                                )}{' '}
                                KiB
                              </span>
                            </a>
                          ))}
                      </div>
                      <div className="row wrap chat-reactions existing-reactions">
                        {page.reactions
                          .filter((r) => r.message_id === m.id && r.count > 0)
                          .map((r) => (
                            <button
                              key={r.emoji}
                              disabled={pending}
                              aria-label={`${t.reaction} ${r.emoji}`}
                              aria-pressed={r.mine}
                              onClick={() => {
                                const f = new FormData();
                                f.set('id', m.id);
                                f.set('emoji', r.emoji);
                                f.set('enabled', String(!r.mine));
                                void command('reaction', f);
                              }}
                            >
                              {r.emoji} {r.count}
                            </button>
                          ))}
                      </div>
                      <MessageActions
                        locale={locale}
                        pending={pending}
                        own={m.author_user_id === userId}
                        reactions={page.reactions.filter((r) => r.message_id === m.id)}
                        onReply={() => {
                          setReply(m);
                          setEditing(null);
                          formRef.current?.querySelector('textarea')?.focus();
                        }}
                        onEdit={() => {
                          setEditing(m);
                          setBody(m.body);
                          setReply(null);
                          setFiles([]);
                          formRef.current?.querySelector('textarea')?.focus();
                        }}
                        onRemove={() => setRemoving(m.id)}
                        pinned={!!m.pinned_at}
                        onPin={pinsEnabled ? () => void togglePin(m.id, !!m.pinned_at) : undefined}
                        onReaction={(emoji, enabled) => {
                          const f = new FormData();
                          f.set('id', m.id);
                          f.set('emoji', emoji);
                          f.set('enabled', String(enabled));
                          void command('reaction', f);
                        }}
                      />
                      {removing === m.id && (
                        <div className="notice">
                          <button
                            disabled={pending}
                            onClick={async () => {
                              const f = new FormData();
                              f.set('id', m.id);
                              f.set('version', String(m.version));
                              if (await command('delete', f)) setRemoving(null);
                            }}
                          >
                            {t.confirm}
                          </button>{' '}
                          <button onClick={() => setRemoving(null)}>{t.cancel}</button>
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })}
          </div>
          <form onSubmit={send} ref={formRef} className="panel stack chat-composer">
            {(reply || editing) && (
              <div className="row wrap">
                <span>{editing ? t.edit : `${t.replying} ${reply?.author_name}`}</span>
                <button
                  type="button"
                  onClick={() => {
                    setReply(null);
                    setEditing(null);
                    setBody('');
                  }}
                >
                  {t.cancel}
                </button>
              </div>
            )}
            <label>
              {t.message}
              <textarea
                aria-label={t.message}
                name="body"
                maxLength={4000}
                rows={3}
                value={body}
                onChange={(e) => changeDraft(e.target.value)}
                disabled={pending}
              />
            </label>
            {!editing && (
              <details className="chat-attachments" open={files.length > 0}>
                <summary>
                  {t.attach}
                  {files.length > 0 ? ` (${files.length})` : ''}
                </summary>
                <label>
                  <span className="sr-only">{t.attach}</span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf,text/plain"
                    disabled={pending}
                    onChange={(e) => {
                      const selected = Array.from(e.target.files ?? []);
                      if (selected.length > 3 || selected.some((f) => f.size > 10 * 1024 * 1024)) {
                        setError(t.invalid);
                        e.target.value = '';
                        setFiles([]);
                        return;
                      }
                      setFiles(selected);
                      fileIds.current = selected.map(() => crypto.randomUUID());
                      requestId.current = null;
                    }}
                  />
                  <small className="muted">{t.fileHint}</small>
                </label>
              </details>
            )}
            <button
              className="primary"
              disabled={pending || (!body.trim() && !files.length && !editing)}
            >
              {pending ? t.sending : editing ? t.save : t.send}
            </button>
          </form>
        </>,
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
