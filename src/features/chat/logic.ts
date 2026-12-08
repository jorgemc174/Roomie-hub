export function safeLink(value: string): string | null {
  try {
    const u = new URL(value);
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
export function textParts(text: string) {
  return text
    .split(/(https?:\/\/[^\s<>]+)/gu)
    .filter(Boolean)
    .map((value) => ({ text: value, href: /^https?:\/\//u.test(value) ? safeLink(value) : null }));
}
export function attachmentName(name: string) {
  return name.replace(/[\x00-\x1f\x7f/\\<>:"|?*]/g, '_').slice(0, 120) || 'file';
}
export function validUuid(s: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

/** Calendar day (YYYY-MM-DD) of an instant in the home's time zone. */
export function dayKey(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

const groupWindowMs = 5 * 60 * 1000;
type Row = { author_user_id: string; created_at: string; deleted_at?: string | null };

/**
 * WhatsApp-style layout: a day separator before the first message of each day and consecutive
 * messages from the same author (same day, within 5 minutes) grouped under one name and tail.
 */
export function chatLayout<T extends Row>(messages: T[], timeZone: string) {
  const days = messages.map((m) => dayKey(m.created_at, timeZone));
  const joins = (i: number, j: number) =>
    i >= 0 &&
    j < messages.length &&
    messages[i].author_user_id === messages[j].author_user_id &&
    days[i] === days[j] &&
    Date.parse(messages[j].created_at) - Date.parse(messages[i].created_at) <= groupWindowMs;
  return messages.map((message, i) => ({
    message,
    day: days[i],
    newDay: i === 0 || days[i - 1] !== days[i],
    first: !joins(i - 1, i),
    last: !joins(i, i + 1),
  }));
}

/** «Hoy», «Ayer», weekday within the last week, otherwise the date (with year if not current). */
export function dayLabel(key: string, todayKey: string, locale: 'es' | 'en') {
  const utc = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const diff = Math.round((utc(todayKey) - utc(key)) / 86400000);
  if (diff === 0) return locale === 'en' ? 'Today' : 'Hoy';
  if (diff === 1) return locale === 'en' ? 'Yesterday' : 'Ayer';
  const date = new Date(utc(key));
  const label =
    diff > 1 && diff < 7
      ? new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(date)
      : new Intl.DateTimeFormat(locale, {
          day: 'numeric',
          month: 'long',
          ...(key.slice(0, 4) !== todayKey.slice(0, 4) ? { year: 'numeric' as const } : {}),
          timeZone: 'UTC',
        }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Stable colour slot (0–5) for an author's name, like group chats do. */
export function authorTone(userId: string) {
  let hash = 0;
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 6;
}
