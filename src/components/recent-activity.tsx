import Link from 'next/link';
import { History } from 'lucide-react';
import { getHome, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { homeDate } from '@/lib/timezones';
import { formatMoney } from '@/features/expenses/money';

const LIMIT = 6;

export type ActivityItem = {
  id: string;
  at: string;
  text: string;
  href: string;
};

/** Newest first, stable by id, at most `limit` items. */
export function latestActivity(items: ActivityItem[], limit = LIMIT) {
  return [...items]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export function relativeTime(at: string, now: number, locale: string) {
  const seconds = Math.round((Date.parse(at) - now) / 1000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of steps)
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  return format.format(0, 'second');
}

// PA 4376: what happened lately in the home, who did it and when. Five small reads
// (newest rows only) streamed behind Suspense, so the rest of Inicio is not delayed.
// Ratings are excluded on purpose: their authors may be anonymous.
export async function RecentActivity({ homeId }: { homeId: string }) {
  const [home, { db }, { locale, t }] = await Promise.all([getHome(homeId), requireUser(), i18n()]);
  const [expenses, payments, tasks, reservations, activities] = await Promise.all([
    db
      .from('expenses')
      .select('id,title,amount,currency,created_by_name,created_at')
      .eq('home_id', homeId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(LIMIT),
    db
      .from('settlements')
      .select('id,from_name,to_name,amount,currency,created_at')
      .eq('home_id', homeId)
      .order('created_at', { ascending: false })
      .limit(LIMIT),
    db
      .from('chore_instances')
      .select('id,task_name,completed_by_name,completed_at')
      .eq('home_id', homeId)
      .not('completed_at', 'is', null)
      .order('completed_at', { ascending: false })
      .limit(LIMIT),
    db
      .from('reservations')
      .select('id,resource_name,title,created_by_name,created_at,starts_at')
      .eq('home_id', homeId)
      .is('cancelled_at', null)
      .order('created_at', { ascending: false })
      .limit(LIMIT),
    db
      .from('activities')
      .select('id,title,created_by_name,created_at,starts_at')
      .eq('home_id', homeId)
      .is('cancelled_at', null)
      .order('created_at', { ascending: false })
      .limit(LIMIT),
  ]);
  const failed = [expenses, payments, tasks, reservations, activities].some((r) => r.error);
  const fill = (text: string, values: Record<string, string>) =>
    Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, value), text);
  const base = `/homes/${homeId}`;
  const calendarDay = (instant: string) => {
    const day = homeDate(home.timezone, instant);
    return `${base}/calendar?month=${day.slice(0, 7)}&day=${day}`;
  };
  const items = failed
    ? []
    : latestActivity([
        ...(expenses.data ?? []).map((e) => ({
          id: `expense-${e.id}`,
          at: e.created_at,
          text: fill(t.activityExpense, {
            who: e.created_by_name,
            what: e.title,
            amount: formatMoney(e.amount, e.currency, locale),
          }),
          href: `${base}/expenses#expense-${e.id}`,
        })),
        ...(payments.data ?? []).map((p) => ({
          id: `payment-${p.id}`,
          at: p.created_at,
          text: fill(t.activityPayment, {
            who: p.from_name,
            to: p.to_name,
            amount: formatMoney(p.amount, p.currency, locale),
          }),
          href: `${base}/expenses?tab=balances&payments=history#payment-history`,
        })),
        ...(tasks.data ?? []).map((i) => ({
          id: `task-${i.id}`,
          at: i.completed_at!,
          text: fill(t.activityTask, { who: i.completed_by_name ?? '', what: i.task_name }),
          href: `${base}/community?tab=tasks&view=all`,
        })),
        ...(reservations.data ?? []).map((r) => ({
          id: `reservation-${r.id}`,
          at: r.created_at,
          text: fill(t.activityReservation, {
            who: r.created_by_name,
            what: r.title ? `${r.resource_name} · ${r.title}` : r.resource_name,
          }),
          href: calendarDay(r.starts_at),
        })),
        ...(activities.data ?? []).map((a) => ({
          id: `activity-${a.id}`,
          at: a.created_at,
          text: fill(t.activityEvent, { who: a.created_by_name, what: a.title }),
          href: calendarDay(a.starts_at),
        })),
      ]);
  const now = new Date().getTime();
  const absolute = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: home.timezone,
  });
  return (
    <section className="panel recent-activity summary-lavender" aria-labelledby="recent-activity">
      <h2 className="summary-heading" id="recent-activity">
        <span className="summary-icon" aria-hidden="true">
          <History size={20} />
        </span>
        {t.recentActivity}
      </h2>
      {failed ? (
        <p role="alert">{t.recentActivityError}</p>
      ) : items.length === 0 ? (
        <p>{t.recentActivityEmpty}</p>
      ) : (
        <ul className="recent-activity-list">
          {items.map((item) => (
            <li key={item.id}>
              <Link href={item.href}>
                <span>{item.text}</span>
                <time dateTime={item.at} title={absolute.format(new Date(item.at))}>
                  {relativeTime(item.at, now, locale)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
