import Link from 'next/link';
import {
  CalendarDays,
  ChevronRight,
  Clapperboard,
  Clock,
  MapPin,
  PartyPopper,
  UtensilsCrossed,
} from 'lucide-react';
import { getHome, getMembers, requireUser, signedImages } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { homeDate } from '@/lib/timezones';
import { avatarInitials } from '@/lib/profile-validation';
import { calendarMessages } from '@/features/calendar/messages';
import { eventKind, FestiveArt, FestiveLights } from './event-art';

const icons = {
  festive: PartyPopper,
  party: PartyPopper,
  film: Clapperboard,
  food: UtensilsCrossed,
  plan: CalendarDays,
};

/** Next shared plan of the home. Everyday bookings (laundry, kitchen…) only show without plans. */
export async function UpcomingEvent({ homeId }: { homeId: string }) {
  const [home, { db }, { locale, t }] = await Promise.all([getHome(homeId), requireUser(), i18n()]);
  const now = new Date();
  const [reservations, activities] = await Promise.all([
    db
      .from('reservations')
      .select('id,title,resource_name,starts_at')
      .eq('home_id', homeId)
      .is('cancelled_at', null)
      .gte('starts_at', now.toISOString())
      .order('starts_at')
      .order('id')
      .limit(1),
    db
      .from('activities')
      .select('id,title,location,starts_at')
      .eq('home_id', homeId)
      .is('cancelled_at', null)
      .gte('starts_at', now.toISOString())
      .order('starts_at')
      .order('id')
      .limit(1),
  ]);
  const failed = reservations.error || activities.error;
  const plan = failed ? undefined : activities.data?.[0];
  const booking = failed || plan ? undefined : reservations.data?.[0];
  const startsAt = plan?.starts_at ?? booking?.starts_at;
  const day = startsAt ? homeDate(home.timezone, startsAt) : '';
  const calendar = `/homes/${homeId}/calendar${day ? `?month=${day.slice(0, 7)}&day=${day}` : ''}`;
  const heading = (
    <h2 className="summary-heading">
      <span className="summary-icon" aria-hidden="true">
        <CalendarDays size={20} />
      </span>
      {t.nextEvent}
    </h2>
  );
  if (!plan) {
    return (
      <section className="panel summary-blue">
        {heading}
        {failed ? (
          <p role="alert">{calendarMessages(locale).error}</p>
        ) : booking ? (
          <>
            <p>
              <strong>
                {booking.title
                  ? `${booking.resource_name} · ${booking.title}`
                  : booking.resource_name}
              </strong>
            </p>
            <p>
              <time dateTime={booking.starts_at}>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: home.timezone,
                }).format(new Date(booking.starts_at))}
              </time>
            </p>
          </>
        ) : (
          <p>{t.noUpcomingEvents}</p>
        )}
        <Link className="text-link" href={calendar}>
          {t.viewCalendar}
        </Link>
      </section>
    );
  }
  // The card still works without the guest list, so a failed read only hides it.
  const [answers, members] = await Promise.all([
    db
      .from('activity_members')
      .select('user_id,user_name')
      .eq('home_id', homeId)
      .eq('activity_id', plan.id)
      .eq('response', 'going')
      .order('user_name'),
    getMembers(homeId),
  ]);
  const going = answers.data ?? [];
  const pathOf = (id: string) =>
    members.find((m) => m.user_id === id)?.profiles?.avatar_path ?? null;
  const shown = going.slice(0, 5);
  const photos = await signedImages(
    'avatars',
    shown.map((g) => pathOf(g.user_id)),
  );
  const kind = eventKind(plan.title);
  const Icon = icons[kind];
  const start = new Date(plan.starts_at);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: home.timezone }).format(start);
  const days = Math.round(
    (Date.parse(day) - Date.parse(homeDate(home.timezone, now.toISOString()))) / 86_400_000,
  );
  return (
    <section className={`panel event-hero event-${kind}`}>
      {kind === 'festive' ? (
        <>
          <FestiveArt />
          <FestiveLights />
        </>
      ) : (
        <Icon className="event-mark" strokeWidth={1.25} aria-hidden="true" />
      )}
      <div className="event-info">
        <div className="event-top">
          <h2>{t.nextEvent}</h2>
          <span className="event-countdown">
            {new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')}
          </span>
        </div>
        <div className="event-main">
          <time className="event-date" dateTime={plan.starts_at}>
            <span>{part({ weekday: 'short' })}</span>
            <strong>{part({ day: 'numeric' })}</strong>
            <span>{part({ month: 'short' })}</span>
          </time>
          <div className="event-text">
            <p className="event-title">{plan.title}</p>
            <p className="event-facts">
              <span>
                <Clock size={16} aria-hidden="true" />
                {part({ hour: '2-digit', minute: '2-digit' })}
              </span>
              {plan.location && (
                <span>
                  <MapPin size={16} aria-hidden="true" />
                  {plan.location}
                </span>
              )}
            </p>
          </div>
        </div>
        <div className="event-foot">
          {going.length > 0 && (
            <p className="event-people">
              <span className="event-faces" aria-hidden="true">
                {shown.map((g) => {
                  const src = photos.get(pathOf(g.user_id) ?? '');
                  return src ? (
                    <img key={g.user_id} src={src} alt="" width={32} height={32} />
                  ) : (
                    <span key={g.user_id}>{avatarInitials(g.user_name)}</span>
                  );
                })}
              </span>
              <span title={going.map((g) => g.user_name).join(', ')}>
                {t.eventGoing.replace('{count}', String(going.length))}
              </span>
            </p>
          )}
          <Link className="event-link" href={calendar}>
            {t.viewCalendar}
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
