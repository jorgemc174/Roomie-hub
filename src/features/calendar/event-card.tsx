'use client';
import type { Locale } from '@/lib/i18n/dictionaries';
import { PersonAvatar } from '@/components/person-avatar';
import { CalendarForm } from './form';
import { ActivityResponseForm } from './activity-response-form';
import { ActivityFields, ReservationFields } from './fields';
import { calendarMessages } from './messages';
import { formatPeriod } from './logic';
import type {
  ActivityView,
  ParticipantView,
  Person,
  ReservationView,
  ResourceOption,
} from './models';

const answers = ['going', 'maybe', 'not_going'] as const;

type Shared = { homeId: string; locale: Locale; timezone: string; userId: string; now: string };

function CancelDetails({
  homeId,
  locale,
  operation,
  id,
  version,
}: {
  homeId: string;
  locale: Locale;
  operation: 'cancel_activity' | 'cancel_reservation';
  id: string;
  version: number;
}) {
  const t = calendarMessages(locale);
  return (
    <details>
      <summary>{t.cancel}</summary>
      <CalendarForm
        homeId={homeId}
        operation={operation}
        id={id}
        version={version}
        locale={locale}
        label={t.cancel}
      >
        <label className="checkbox">
          <input name="confirm" type="checkbox" required />
          {t.cancelConfirm}
        </label>
      </CalendarForm>
    </details>
  );
}

// Details, participation, editing and cancellation of one activity, as in the former list.
export function ActivityCard({
  homeId,
  locale,
  timezone,
  userId,
  now,
  activity: a,
  participants,
  people,
}: Shared & { activity: ActivityView; participants: ParticipantView[]; people: Person[] }) {
  const t = calendarMessages(locale);
  const own = participants.filter((m) => m.activity_id === a.id);
  const photo = (id: string) => people.find((p) => p.user_id === id)?.avatar;
  const number = new Intl.NumberFormat(locale);
  const response = own.find((m) => m.user_id === userId)?.response ?? '';
  return (
    <li className="calendar-event kind-activities" id={`activity-${a.id}`}>
      <article className="event-card" aria-labelledby={`activity-${a.id}-title`}>
        <p className="row wrap">
          <span className="badge kind-activities">{t.activities}</span>
          <span className="badge">
            {a.location_kind === 'outside'
              ? t.outsideHome
              : a.location_kind === 'home'
                ? t.atHome
                : t.unspecifiedLocation}
          </span>
          {a.cancelled_at && <span className="badge cancelled">{t.cancelled}</span>}
        </p>
        <h3 id={`activity-${a.id}-title`}>{a.title}</h3>
        <p>
          {formatPeriod(a.starts_at, a.ends_at, timezone, locale)}
          {a.location && ` · ${a.location}`}
        </p>
        {a.description && <p className="event-description">{a.description}</p>}
        <section className="event-people" aria-labelledby={`activity-${a.id}-participants`}>
          <h4 id={`activity-${a.id}-participants`} className="sr-only">
            {t.participants}
          </h4>
          <details>
            <summary>
              {own.length === 0 && <span className="muted">{t.notAttending}</span>}
              {answers
                .map((answer) => ({ answer, group: own.filter((m) => m.response === answer) }))
                .filter(({ group }) => group.length > 0)
                .map(({ answer, group }) => (
                  <span key={answer} className={`event-answer ${answer}`}>
                    <span className="avatar-pair" aria-hidden="true">
                      {group.slice(0, 5).map((m) => (
                        <PersonAvatar key={m.user_id} name={m.user_name} url={photo(m.user_id)} />
                      ))}
                    </span>
                    {t[answer]} · {number.format(group.length)}
                  </span>
                ))}
            </summary>
            <div className="event-people-names">
              {answers.map((answer) => {
                const respondents = own.filter((m) => m.response === answer);
                return (
                  <section key={answer}>
                    <h5 className="font-semibold">
                      {t[answer]} ({number.format(respondents.length)})
                    </h5>
                    {respondents.length ? (
                      <ul>
                        {respondents.map((m) => (
                          <li key={m.user_id}>{m.user_name}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>{t.noResponses}</p>
                    )}
                  </section>
                );
              })}
              <small>
                {t.creator}: {a.created_by_name}
              </small>
            </div>
          </details>
        </section>
        {!a.cancelled_at && (
          <>
            {Date.parse(a.ends_at ?? a.starts_at) > Date.parse(now) && (
              <ActivityResponseForm homeId={homeId} id={a.id} locale={locale} response={response} />
            )}
            <details>
              <summary>{t.edit}</summary>
              <CalendarForm
                homeId={homeId}
                operation="activity"
                id={a.id}
                version={a.version}
                timezone={timezone}
                locale={locale}
                label={t.save}
              >
                <ActivityFields
                  locale={locale}
                  timezone={timezone}
                  userId={userId}
                  people={people}
                  activity={a}
                  participants={own}
                />
              </CalendarForm>
            </details>
            <CancelDetails
              homeId={homeId}
              locale={locale}
              operation="cancel_activity"
              id={a.id}
              version={a.version}
            />
          </>
        )}
      </article>
    </li>
  );
}

export function ReservationCard({
  homeId,
  locale,
  timezone,
  userId,
  now,
  reservation: b,
  resources,
  people,
}: Shared & { reservation: ReservationView; resources: ResourceOption[]; people: Person[] }) {
  const t = calendarMessages(locale);
  return (
    <li className="calendar-event kind-reservations" id={`reservation-${b.id}`}>
      <article className="event-card" aria-labelledby={`reservation-${b.id}-title`}>
        <p className="row wrap">
          <span className="badge kind-reservations">{t.reservations}</span>
          {b.cancelled_at && <span className="badge cancelled">{t.cancelled}</span>}
        </p>
        <h3 id={`reservation-${b.id}-title`}>
          {b.resource_name}
          {b.title ? ` · ${b.title}` : ''}
        </h3>
        <p>{formatPeriod(b.starts_at, b.ends_at, timezone, locale)}</p>
        <p className="event-responsible">
          <PersonAvatar
            name={b.responsible_name}
            url={people.find((p) => p.user_id === b.responsible_id)?.avatar}
          />
          <span>
            {t.responsible}: {b.responsible_name}
          </span>
        </p>
        {!b.cancelled_at && (
          <>
            {Date.parse(b.ends_at) > Date.parse(now) && (
              <details>
                <summary>{t.edit}</summary>
                <CalendarForm
                  homeId={homeId}
                  operation="reservation"
                  id={b.id}
                  version={b.version}
                  timezone={timezone}
                  locale={locale}
                  label={t.save}
                >
                  <ReservationFields
                    locale={locale}
                    timezone={timezone}
                    userId={userId}
                    people={people}
                    resources={resources}
                    reservation={b}
                  />
                </CalendarForm>
              </details>
            )}
            <CancelDetails
              homeId={homeId}
              locale={locale}
              operation="cancel_reservation"
              id={b.id}
              version={b.version}
            />
          </>
        )}
      </article>
    </li>
  );
}
