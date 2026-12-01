'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { browserClient } from '@/lib/supabase/browser';
import { useLocale } from '@/lib/i18n/provider';
import { organizationMessages } from '@/features/organization/messages';
export function HomeSync({ homeId }: { homeId: string }) {
  const router = useRouter();
  const [connected, setConnected] = useState(true);
  const t = organizationMessages(useLocale());
  useEffect(() => {
    const db = browserClient();
    let disposed = false;
    let channel: ReturnType<typeof db.channel> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let initialSynced = false;
    let needsResync = false;
    let hiddenAt = document.hidden ? Date.now() : 0;
    let blurredAt = document.hasFocus() ? 0 : Date.now();
    const refresh = () => {
      clearTimeout(timer);
      if (!disposed) timer = setTimeout(() => router.refresh(), 250);
    };
    const markSynced = () => {
      setConnected(true);
      if (needsResync) {
        needsResync = false;
        initialSynced = true;
        refresh();
      } else if (!initialSynced) {
        initialSynced = true;
        if (performance.now() >= 1500) refresh();
      }
    };
    const connect = async () => {
      // SSR cookies must be read before the first websocket subscription; otherwise
      // the channel can join with the public key and silently miss RLS-protected changes.
      const {
        data: { session },
      } = await db.auth.getSession();
      if (disposed) return;
      if (!session) {
        setConnected(false);
        return;
      }
      await db.realtime.setAuth(session.access_token);
      if (disposed) return;
      channel = db
        // A fresh topic prevents Strict Mode's async cleanup from removing the next mount's channel.
        .channel(`home:${homeId}:${crypto.randomUUID()}`, {
          config: { postgres_changes_options: { wait: true, timeout: 15000 } },
        })
        .on('system', {}, (payload) => {
          // Resync after degraded states or if subscribing took >=1.5 s since navigation start.
          if (disposed) return;
          if (payload.status === 'ok') {
            markSynced();
          } else {
            setConnected(false);
            needsResync = true;
          }
        })
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'homes', filter: `id=eq.${homeId}` },
          refresh,
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'home_members', filter: `home_id=eq.${homeId}` },
          refresh,
        );
      for (const table of [
        'chores',
        'chore_instances',
        'absences',
        'shopping_lists',
        'shopping_items',
        'expenses',
        'settlements',
        'recurring_expenses',
        'recurring_expense_instances',
        'resources',
        'reservations',
        'activities',
        'activity_members',
        'rating_reasons',
        'ratings',
        'rating_redemptions',
        'punishments',
        'punishment_presets',
      ]) {
        channel
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table, filter: `home_id=eq.${homeId}` },
            refresh,
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table, filter: `home_id=eq.${homeId}` },
            refresh,
          );
      }
      channel.subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          markSynced();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setConnected(false);
          needsResync = true;
        }
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        const awayMs = hiddenAt > 0 ? Date.now() - hiddenAt : 0;
        hiddenAt = 0;
        if (awayMs >= 3000) {
          blurredAt = 0;
          refresh();
        }
      }
    };
    const onBlur = () => {
      blurredAt = Date.now();
    };
    const onFocus = () => {
      const awayMs = blurredAt > 0 ? Date.now() - blurredAt : 0;
      blurredAt = 0;
      if (awayMs >= 3000) refresh();
    };
    void connect().catch(() => {
      if (!disposed) {
        setConnected(false);
        needsResync = true;
      }
    });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      if (channel) void db.removeChannel(channel);
    };
  }, [homeId, router]);
  return connected ? null : (
    <p className="notice" role="status">
      {t.reconnecting}
    </p>
  );
}
