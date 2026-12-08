export const categories = [
  'tasks',
  'reservations',
  'activities',
  'expenses',
  'community',
  'chat',
] as const;
export type NotificationCategory = (typeof categories)[number];
export type Notice = {
  id: string;
  user_id: string;
  home_id: string;
  category: NotificationCategory;
  event_type: string;
  title: string;
  body: string;
  target_url: string;
  source_table: string;
  source_id: string;
  source_version: string;
  event_at: string | null;
  reminder_minutes: number | null;
  visible: boolean;
  dedupe_key: string;
  created_at: string;
  read_at: string | null;
  invalidated_at: string | null;
};
export type NoticePreference = {
  user_id: string;
  category: NotificationCategory;
  in_app: boolean;
  email: boolean;
  push: boolean;
  reminder_minutes: number[];
  version: number;
};
export type StoredPush = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
  active: boolean;
  label: string;
  created_at: string;
  updated_at: string;
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Stored target URLs only name the section; a consequence opens its own tab and card.
export function noticeHref(
  n: Pick<Notice, 'home_id' | 'source_table' | 'source_id' | 'target_url'>,
) {
  if (
    n.source_table === 'punishments' &&
    uuidPattern.test(n.home_id) &&
    uuidPattern.test(n.source_id)
  )
    return `/homes/${n.home_id}/community?tab=punishments#punishment-${n.source_id}`;
  return n.target_url;
}

// Older notices store a generic body; show what the event means instead.
const genericBodies = new Set([
  'Abre RoomieHub para ver los detalles.',
  'Open RoomieHub to view the details.',
]);
export function noticeSummary(
  n: Pick<Notice, 'body' | 'event_type'>,
  events: Record<string, string>,
) {
  if (n.body && !genericBodies.has(n.body)) return n.body;
  return events[n.event_type] ?? '';
}

const relativeSteps: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 60 * 60],
  ['day', 60 * 60 * 24],
];
// Relative for the last week ("hace 5 min", "ayer"); absolute date afterwards.
export function noticeTime(value: string, locale: 'es' | 'en', now = Date.now()) {
  const date = new Date(value);
  const absolute = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
  const seconds = Math.round((date.getTime() - now) / 1000);
  const past = -seconds;
  if (!Number.isFinite(past) || past < -60 || past >= 7 * 24 * 60 * 60)
    return { label: absolute, absolute };
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'long' });
  if (past < 60) return { label: rtf.format(0, 'second'), absolute };
  let unit: Intl.RelativeTimeFormatUnit = 'minute',
    size = 60;
  for (const [candidate, length] of relativeSteps)
    if (past >= length) [unit, size] = [candidate, length];
  return { label: rtf.format(-Math.floor(past / size), unit), absolute };
}
