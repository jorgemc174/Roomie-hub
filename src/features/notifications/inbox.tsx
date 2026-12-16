'use client';
import Link from 'next/link';
import { AccountLink } from '@/components/account-navigation';
import { EmptyState } from '@/components/ui/empty-state';
import { Feedback } from '@/components/ui/feedback';
import {
  Bell,
  BellOff,
  CalendarClock,
  CalendarHeart,
  ListChecks,
  LoaderCircle,
  MessageCircle,
  Users,
  Wallet,
  Settings2,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import type { Locale } from '@/lib/i18n/dictionaries';
import { browserClient } from '@/lib/supabase/browser';
import { useLocale } from '@/lib/i18n/provider';
import { safeNext } from '@/lib/validation';
import { readNotices } from './actions';
import { notificationMessages } from './messages';
import {
  groupNotices,
  noticeHref,
  noticeSummary,
  noticeTime,
  type Notice,
  type NotificationCategory,
} from './models';
import { announceNoticesChanged, useNoticesRealtime } from './realtime';

const categoryIcons = {
  tasks: ListChecks,
  reservations: CalendarClock,
  activities: CalendarHeart,
  expenses: Wallet,
  community: Users,
  chat: MessageCircle,
} satisfies Record<NotificationCategory, typeof Bell>;

function NoticeIcon({ category, label }: { category: NotificationCategory; label: string }) {
  const Icon = categoryIcons[category] ?? Bell;
  return (
    <span className="notification-category" title={label}>
      <Icon size={16} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function NoticeTime({ value, locale }: { value: string; locale: Locale }) {
  const { label, absolute } = noticeTime(value, locale);
  return (
    <time dateTime={value} title={absolute} suppressHydrationWarning>
      {label}
    </time>
  );
}

const plainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

// Marks the notice read before navigating; a slow network never blocks the navigation.
function markOpened(ids: string[]) {
  return Promise.race([
    readNotices(ids.length === 1 ? ids[0] : ids).catch(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2500)),
  ]);
}

/** Opening an unread notice marks it read (PA 4277) and then follows its link. */
function useOpenNotice(markLocal: (ids: string[]) => void, onLeave?: () => void) {
  const router = useRouter();
  const [opening, setOpening] = useState<string | null>(null);
  const openNotice = (event: MouseEvent<HTMLAnchorElement>, n: Notice, ids = [n.id]) => {
    if (n.read_at) {
      onLeave?.();
      return;
    }
    if (!plainClick(event)) {
      markLocal(ids);
      void markOpened(ids).then(announceNoticesChanged);
      return;
    }
    event.preventDefault();
    if (opening) return;
    setOpening(n.id);
    markLocal(ids);
    void markOpened(ids).then(() => {
      setOpening(null);
      onLeave?.();
      announceNoticesChanged();
      router.push(safeNext(noticeHref(n)));
    });
  };
  return { opening, openNotice };
}
export function NotificationBell() {
  const locale = useLocale(),
    t = notificationMessages(locale),
    [count, setCount] = useState(0),
    [open, setOpen] = useState(false),
    [items, setItems] = useState<Notice[]>([]),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const panelId = useId();
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const loadLatest = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data, error: queryError } = await browserClient()
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(8);
      if (queryError) throw queryError;
      setItems(data);
    } catch {
      setError(t.error);
    } finally {
      setLoading(false);
    }
  }, [t.error]);

  const refresh = useCallback(async () => {
    const { count: unreadCount, error: countError } = await browserClient()
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null);
    if (!countError) setCount(unreadCount ?? 0);
    if (openRef.current) await loadLatest();
  }, [loadLatest]);

  useNoticesRealtime(refresh);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !wrapRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  async function mark(id?: string) {
    setBusy(true);
    setError('');
    try {
      if (!navigator.onLine || !(await readNotices(id))) throw new Error();
      announceNoticesChanged();
      await Promise.all([loadLatest(), refresh()]);
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }
  const { opening, openNotice } = useOpenNotice(
    (ids) => {
      const readAt = new Date().toISOString();
      setItems((rows) => rows.map((r) => (ids.includes(r.id) ? { ...r, read_at: readAt } : r)));
      setCount((value) => Math.max(0, value - ids.length));
    },
    () => setOpen(false),
  );

  return (
    <div className="notification-bell-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="topbar-action notification-bell"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${t.title}${count ? ` (${count})` : ''}`}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadLatest();
        }}
      >
        <Bell size={20} aria-hidden="true" />
        <span>{t.title}</span>
        {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <section
          id={panelId}
          className="notification-popover"
          aria-label={t.title}
          aria-busy={loading || busy}
        >
          <header className="notification-popover-head">
            <strong>{t.title}</strong>
            <div className="notification-popover-controls">
              {count > 0 && (
                <button
                  type="button"
                  className="text-link notification-mark-all"
                  disabled={busy}
                  onClick={() => void mark()}
                >
                  {t.all}
                </button>
              )}
              <button
                type="button"
                className="notification-popover-close"
                aria-label={t.close}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="notification-popover-list">
            {loading && !items.length && (
              <p className="ui-inline-loading" role="status">
                <LoaderCircle size={16} className="ui-spinner" aria-hidden="true" />
                {t.loading}
              </p>
            )}
            {error && <Feedback kind="error">{error}</Feedback>}
            {!loading && !items.length && !error && (
              <EmptyState
                className="notification-empty"
                title={t.empty}
                description={t.emptyHint}
                icon={<BellOff size={24} />}
              />
            )}
            {items.map((n) => (
              <article
                key={n.id}
                className={`notification-popover-item${!n.read_at ? ' unread' : ''}`}
                aria-busy={opening === n.id}
              >
                <div className="notification-popover-row">
                  <NoticeIcon category={n.category} label={t[n.category]} />
                  <Link
                    href={safeNext(noticeHref(n))}
                    className="notification-popover-title"
                    onClick={(event) => openNotice(event, n)}
                  >
                    {n.title}
                  </Link>
                  {!n.read_at && (
                    <span className="unread-dot" role="img" aria-label={t.unread}>
                      ●
                    </span>
                  )}
                </div>
                {noticeSummary(n, t.events) && (
                  <p className="notification-popover-body">{noticeSummary(n, t.events)}</p>
                )}
                <div className="notification-popover-meta">
                  {opening === n.id ? (
                    <span role="status">{t.opening}</span>
                  ) : (
                    <NoticeTime value={n.created_at} locale={locale} />
                  )}
                  {!n.read_at && (
                    <button
                      type="button"
                      className="text-link notification-mark-one"
                      disabled={busy}
                      onClick={() => void mark(n.id)}
                    >
                      {t.read}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          <footer className="notification-popover-foot">
            <AccountLink className="text-link" href="/notifications" onClick={() => setOpen(false)}>
              {t.viewAll}
            </AccountLink>
            <AccountLink
              className="text-link"
              href="/notifications/preferences"
              onClick={() => setOpen(false)}
            >
              {t.preferences}
            </AccountLink>
          </footer>
        </section>
      )}
    </div>
  );
}
export function Inbox({ initial }: { initial: Notice[] }) {
  const locale = useLocale(),
    t = notificationMessages(locale),
    [rows, setRows] = useState(initial),
    [cursor, setCursor] = useState<Notice | null>(null),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false);
  const load = useCallback(
    async (before: Notice | null) => {
      setPending(true);
      setError('');
      try {
        let q = browserClient()
          .from('notifications')
          .select('*')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(50);
        if (before)
          q = q.or(
            `created_at.lt.${before.created_at},and(created_at.eq.${before.created_at},id.lt.${before.id})`,
          );
        const { data, error } = await q;
        if (error) throw error;
        setRows(data);
        setCursor(before);
      } catch {
        setError(t.error);
      } finally {
        setPending(false);
      }
    },
    [t.error],
  );
  const refresh = useCallback(() => load(cursor), [load, cursor]);
  useNoticesRealtime(refresh);
  async function markAll() {
    setPending(true);
    setError('');
    try {
      if (!navigator.onLine || !(await readNotices())) throw new Error();
      announceNoticesChanged();
      await load(cursor);
    } catch {
      setError(t.error);
    } finally {
      setPending(false);
    }
  }
  const { opening, openNotice } = useOpenNotice((ids) => {
    const readAt = new Date().toISOString();
    setRows((list) => list.map((r) => (ids.includes(r.id) ? { ...r, read_at: readAt } : r)));
  });
  const empty = !rows.length && !cursor;
  return (
    <div className="stack" aria-busy={pending}>
      <div className="notification-toolbar">
        {!empty && (
          <button
            className="button secondary"
            disabled={pending || !rows.some((n) => !n.read_at)}
            onClick={() => void markAll()}
          >
            {t.all}
          </button>
        )}
        {cursor && (
          <button className="button secondary" disabled={pending} onClick={() => void load(null)}>
            {t.recent}
          </button>
        )}
        <AccountLink
          className="button secondary notification-settings"
          href="/notifications/preferences"
        >
          <Settings2 size={18} aria-hidden="true" />
          <span>{t.preferences}</span>
        </AccountLink>
      </div>
      {pending && (
        <p className="ui-inline-loading" role="status">
          <LoaderCircle size={18} className="ui-spinner" aria-hidden="true" />
          {t.loading}
        </p>
      )}
      {error && <Feedback kind="error">{error}</Feedback>}
      {!rows.length && !pending && (
        <EmptyState title={t.empty} description={t.emptyHint} icon={<BellOff size={24} />} />
      )}
      <div className="notification-list">
        {groupNotices(rows).map(({ first: n, ids }) => {
          const summary = ids.length === 1 && noticeSummary(n, t.events);
          const grouped = !n.read_at && t.groups[n.event_type];
          return (
            <article
              key={n.id}
              className={`panel notification-card ${!n.read_at ? 'unread' : ''}`}
              aria-busy={opening === n.id}
            >
              <NoticeIcon category={n.category} label={t[n.category]} />
              <h2>
                <Link href={safeNext(noticeHref(n))} onClick={(event) => openNotice(event, n, ids)}>
                  {ids.length === 1
                    ? n.title
                    : grouped
                      ? grouped.replace('{n}', String(ids.length))
                      : `${n.title} (${ids.length})`}
                </Link>
              </h2>
              {!n.read_at && (
                <span className="unread-dot" role="img" aria-label={t.unread}>
                  ●
                </span>
              )}
              {summary && <p>{summary}</p>}
              {opening === n.id ? (
                <span className="muted text-sm" role="status">
                  {t.opening}
                </span>
              ) : (
                <NoticeTime value={n.created_at} locale={locale} />
              )}
            </article>
          );
        })}
      </div>
      {!empty && (
        <button
          className="button secondary"
          disabled={pending || rows.length < 50}
          onClick={() => void load(rows.at(-1) ?? null)}
        >
          {t.older}
        </button>
      )}
    </div>
  );
}
