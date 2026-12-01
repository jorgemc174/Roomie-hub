'use client';
import Link from 'next/link';
import { AccountLink } from '@/components/account-navigation';
import { EmptyState } from '@/components/ui/empty-state';
import { Feedback } from '@/components/ui/feedback';
import { Bell, LoaderCircle, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { browserClient } from '@/lib/supabase/browser';
import { useLocale } from '@/lib/i18n/provider';
import { safeNext } from '@/lib/validation';
import { readNotices } from './actions';
import { notificationMessages } from './messages';
import { noticeHref, type Notice } from './models';
import { useNoticesRealtime } from './realtime';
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
      await Promise.all([loadLatest(), refresh()]);
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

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
            {!loading && !items.length && !error && <p className="muted">{t.empty}</p>}
            {items.map((n) => (
              <article
                key={n.id}
                className={`notification-popover-item${!n.read_at ? ' unread' : ''}`}
              >
                <div className="notification-popover-row">
                  <Link
                    href={safeNext(noticeHref(n))}
                    className="notification-popover-title"
                    onClick={() => setOpen(false)}
                  >
                    {n.title}
                  </Link>
                  {!n.read_at && (
                    <span className="unread-dot" aria-label={t.unread}>
                      ●
                    </span>
                  )}
                </div>
                {n.body && <p className="notification-popover-body">{n.body}</p>}
                <div className="notification-popover-meta">
                  <time dateTime={n.created_at}>
                    {new Intl.DateTimeFormat(locale, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    }).format(new Date(n.created_at))}
                  </time>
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
  async function mark(id?: string) {
    setPending(true);
    setError('');
    try {
      if (!navigator.onLine || !(await readNotices(id))) throw new Error();
      await load(cursor);
    } catch {
      setError(t.error);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="stack" aria-busy={pending}>
      <div className="notification-toolbar">
        <AccountLink className="button secondary" href="/notifications/preferences">
          {t.preferences}
        </AccountLink>
        <button
          className="button secondary"
          disabled={pending || !rows.some((n) => !n.read_at)}
          onClick={() => void mark()}
        >
          {t.all}
        </button>
        <button className="button secondary" disabled={pending} onClick={() => void load(null)}>
          {t.recent}
        </button>
      </div>
      {pending && (
        <p className="ui-inline-loading" role="status">
          <LoaderCircle size={18} className="ui-spinner" aria-hidden="true" />
          {t.loading}
        </p>
      )}
      {error && <Feedback kind="error">{error}</Feedback>}
      {!rows.length && !pending && <EmptyState title={t.empty} icon={<Bell size={24} />} />}
      {rows.map((n) => (
        <article key={n.id} className={`panel notification-card ${!n.read_at ? 'unread' : ''}`}>
          <h2>
            <Link href={safeNext(noticeHref(n))}>{n.title}</Link>
            {!n.read_at && (
              <span className="unread-dot" aria-label={t.unread}>
                {' '}
                ●
              </span>
            )}
          </h2>
          <p>{n.body}</p>
          <time dateTime={n.created_at}>
            {new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
              new Date(n.created_at),
            )}
          </time>
          {!n.read_at && (
            <button className="button secondary" disabled={pending} onClick={() => void mark(n.id)}>
              {t.read}
            </button>
          )}
        </article>
      ))}
      <button
        className="button secondary"
        disabled={pending || rows.length < 50}
        onClick={() => void load(rows.at(-1) ?? null)}
      >
        {t.older}
      </button>
    </div>
  );
}
