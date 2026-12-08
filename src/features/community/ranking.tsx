import Link from 'next/link';
import { Fragment } from 'react';
import type { Locale } from '@/lib/i18n/dictionaries';
import { communityMessages } from './messages';
import { communityScore, initials, rankMembers, type CommunityBalance } from './models';

export function CommunityRanking({
  homeId,
  locale,
  balances,
  currentUserId,
  avatars,
}: {
  homeId: string;
  locale: Locale;
  balances: CommunityBalance[];
  currentUserId: string;
  avatars: Record<string, string | null>;
}) {
  const t = communityMessages(locale),
    number = (value: number) => new Intl.NumberFormat(locale).format(Number(value)),
    signed = (value: number) =>
      new Intl.NumberFormat(locale, { signDisplay: 'exceptZero' }).format(value);
  const ranked = rankMembers(balances);
  const href = (b: CommunityBalance) =>
    `/homes/${homeId}/community?tab=points&person=${b.user_id}#point-balance`;
  const tone = (value: number) =>
    value > 0 ? 'tone-positive' : value < 0 ? 'tone-negative' : 'tone-zero';
  const avatar = (b: CommunityBalance, className: string) =>
    avatars[b.user_id] ? (
      <img
        className={['avatar', className].filter(Boolean).join(' ')}
        src={avatars[b.user_id]!}
        alt=""
      />
    ) : (
      <span className={['ranking-avatar', className].filter(Boolean).join(' ')} aria-hidden="true">
        {initials(b.user_name)}
      </span>
    );
  // Names wrap between words; a word too long for its box ends in an ellipsis instead of
  // being split mid-word.
  const name = (b: CommunityBalance, className: string) => (
    <span className={className} title={b.user_name}>
      {b.user_name
        .split(/\s+/)
        .filter(Boolean)
        .map((word, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <span className="ranking-name-word">{word}</span>
          </Fragment>
        ))}
    </span>
  );
  // PA 4311: visible score (positives − negatives). The order is still the PA 4271 rule.
  const score = (b: CommunityBalance, className: string) => {
    const value = communityScore(b);
    return (
      <span className={`${className} ${tone(value)}`}>
        <span className="sr-only">{t.score}: </span>
        {signed(value)} <abbr title={t.score}>{t.scoreShort}</abbr>
      </span>
    );
  };
  return (
    <section className="stack">
      <h2>{t.ranking}</h2>
      <p className="community-ranking-rule" id="ranking-order">
        {t.rankingOrder}
      </p>
      {ranked.length > 0 && (
        <ol
          className={`ranking-podium podium-count-${Math.min(ranked.length, 3)}`}
          aria-label={t.podium}
        >
          {ranked.slice(0, 3).map((b, index) => (
            <li
              key={b.user_id}
              className={`podium-place podium-${index + 1}${b.user_id === currentUserId ? ' is-current' : ''}`}
            >
              <Link className="podium-member" href={href(b)}>
                <span className="podium-rank">
                  <span aria-hidden="true">{number(index + 1)}</span>
                  <span className="sr-only">{t.place.replace('{n}', number(index + 1))}</span>
                </span>
                {avatar(b, 'podium-avatar')}
                {name(b, 'podium-name')}
                {b.user_id === currentUserId && <span className="sr-only"> · {t.you}</span>}
                {score(b, 'podium-score')}
              </Link>
            </li>
          ))}
        </ol>
      )}
      <p className="community-ranking-rule" id="ranking-score">
        {t.scoreHelp}
      </p>
      <table className="community-ranking" aria-describedby="ranking-order ranking-score">
        <caption className="sr-only">{t.ranking}</caption>
        <colgroup>
          <col className="ranking-position" />
          <col className="ranking-person" />
          <col className="ranking-points" />
          <col className="ranking-points" />
          <col className="ranking-pending" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span aria-hidden="true">#</span>
              <span className="sr-only">{t.position}</span>
            </th>
            <th scope="col">{t.person}</th>
            <th scope="col" title={t.rankingPositivesHelp}>
              <span className="ranking-head-full">{t.positives}</span>
              <span className="ranking-head-short" aria-hidden="true">
                {t.positivesShort}
              </span>
              <span className="sr-only"> · {t.rankingPositivesHelp}</span>
            </th>
            <th scope="col" title={t.effective}>
              <span className="ranking-head-full">{t.negatives}</span>
              <span className="ranking-head-short" aria-hidden="true">
                {t.negativesShort}
              </span>
              <span className="sr-only"> · {t.effective}</span>
            </th>
            <th scope="col" title={`${t.punishments} · ${t.pending}`}>
              <span className="ranking-head-full">{t.rankingPunishments}</span>
              <span className="ranking-head-short" aria-hidden="true">
                {t.rankingPunishmentsShort}
              </span>
              <span className="sr-only"> · {t.pending}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((balance, index) => (
            <tr
              key={balance.user_id}
              className={balance.user_id === currentUserId ? 'is-current' : undefined}
            >
              <td>{number(index + 1)}</td>
              <th scope="row">
                <Link className="ranking-member" href={href(balance)}>
                  {avatar(balance, '')}
                  <span className="ranking-identity">
                    {name(balance, 'ranking-name')}
                    {balance.user_id === currentUserId && (
                      <span className="sr-only"> · {t.you}</span>
                    )}
                    {score(balance, 'ranking-score')}
                  </span>
                </Link>
              </th>
              <td
                className={balance.positive_available > 0 ? 'tone-positive' : 'tone-zero'}
                title={t.rankingPositivesHelp}
              >
                {number(balance.positive_available)}
                {balance.positive_history !== balance.positive_available && (
                  <span className="ranking-history"> ({number(balance.positive_history)})</span>
                )}
              </td>
              <td className={balance.negative_effective > 0 ? 'tone-negative' : 'tone-zero'}>
                {number(balance.negative_effective)}
              </td>
              <td>
                {balance.pending_punishments > 0 ? (
                  <Link
                    href={`/homes/${homeId}/community?tab=punishments&person=${balance.user_id}`}
                  >
                    {number(balance.pending_punishments)}
                  </Link>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
