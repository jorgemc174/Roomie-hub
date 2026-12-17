import { CreatePanel } from '@/components/ui/create-panel';
import { OptionsMenu } from '@/components/ui/options-menu';
import { PageHeader } from '@/components/ui/page-header';
import { SectionDisclosure } from '@/components/section-disclosure';
import { EmptyState } from '@/components/ui/empty-state';
import { SavedNotice } from '@/components/ui/saved-notice';
import { PersonAvatar } from '@/components/person-avatar';
import Link from 'next/link';
import { getHome, getMembers, requireUser, signedImages } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { readCommunityRows } from './queries';
import { formatInstant } from '@/features/calendar/logic';
import { communityMessages } from './messages';
import { CommunityForm, RatingFields } from './form';
import { PunishmentDescription } from './punishment-description';
import { CommunityNav, CommunityOptions, communityTab } from './nav';
import { CommunityRanking } from './ranking';
import {
  rankMembers,
  punishmentSuggestions,
  type AuthorLabel,
  type Punishment,
  type PunishmentPreset,
  type RatingReason,
  type CommunityBalance,
} from './models';

const visibleRatings = 8;

export async function CommunityPage({
  homeId,
  search,
}: {
  homeId: string;
  search: Record<string, string | string[] | undefined>;
}) {
  const [home, { db, user }, { locale, t: ui }] = await Promise.all([
    getHome(homeId),
    requireUser(),
    i18n(),
  ]);
  const t = communityMessages(locale),
    base = `/homes/${homeId}/community`;
  const tab = communityTab(search.tab);
  // This module explicitly reconciles at most 500 elapsed days per request. Other views do not.
  const [report, members] = await Promise.all([
    db.rpc('reconcile_community', { target: homeId }),
    getMembers(homeId),
  ]);
  if (report.error)
    return (
      <p className="notice error" role="alert">
        {['PGRST202', '42P01'].includes(report.error.code) ? t.migration : t.error}
      </p>
    );
  const history = search.history === 'on';
  const page =
    typeof search.page === 'string' && /^\d{1,6}$/.test(search.page) ? Number(search.page) : 0;
  const readRatingsPage = (targetPerson: string) => {
    if (tab !== 'points') return Promise.resolve({ data: [], error: null });
    let query = db
      .from('ratings')
      .select('*')
      .eq('home_id', homeId)
      .order('effective_at', { ascending: false })
      .order('id')
      .range(page * 50, page * 50 + 49);
    if (targetPerson) query = query.eq('target_user_id', targetPerson);
    if (!history) query = query.is('deleted_at', null);
    return query;
  };
  const prefetchRatings = tab === 'points' && typeof search.person !== 'string';
  const [{ reasons, punishments, redemptions, presets, levels }, result, initialRatings] =
    await Promise.all([
      readCommunityRows(db, homeId, tab),
      db.rpc('community_balances', { target: homeId }),
      prefetchRatings ? readRatingsPage('') : Promise.resolve(null),
    ]);
  if (result.error)
    return (
      <p className="notice error" role="alert">
        {t.error}
      </p>
    );
  const balances = result.data,
    person =
      typeof search.person === 'string' && balances.some((x) => x.user_id === search.person)
        ? search.person
        : '';
  const current = balances.find((x) => x.user_id === (person || user.id));
  const ratings = initialRatings ?? (await readRatingsPage(person));
  if (ratings.error)
    return (
      <p role="alert" className="notice error">
        {t.error}
      </p>
    );
  const ranked = tab === 'points' ? rankMembers(balances) : [];
  const avatarPaths = ranked.map(
    (balance) => members.find((m) => m.user_id === balance.user_id)?.profiles?.avatar_path ?? null,
  );
  const [labels, avatarUrls] = await Promise.all([
    ratings.data.length
      ? db.rpc('rating_author_labels', { target: homeId, items: ratings.data.map((r) => r.id) })
      : Promise.resolve({ data: [] as AuthorLabel[], error: null }),
    tab === 'points'
      ? signedImages('avatars', avatarPaths)
      : Promise.resolve(new Map<string, string | null>()),
  ]);
  if (labels.error)
    return (
      <p role="alert" className="notice error">
        {t.error}
      </p>
    );
  const number = (n: number) => new Intl.NumberFormat(locale).format(Number(n));
  const state = (b: CommunityBalance, secondary = false) => (
    <dl className="community-stats">
      {(
        [
          ['available', b.positive_available],
          ['effective', b.negative_effective],
          ['consumed', b.positive_consumed],
          ['credits', b.credits],
          ['pending', b.pending_punishments],
        ] as const
      )
        .filter((_, index) => (secondary ? index >= 2 : index < 2))
        .map(([key, value]) => (
          <div key={key}>
            <dt>{t[key]}</dt>
            <dd>{number(value)}</dd>
          </div>
        ))}
    </dl>
  );
  const reasonFields = (r?: RatingReason) => (
    <>
      <label>
        {t.name}
        <input name="name" required maxLength={120} defaultValue={r?.name ?? ''} />
      </label>
      <label>
        {t.kind}
        <select name="kind" defaultValue={r?.kind ?? 'positive'}>
          <option value="positive">{t.positive}</option>
          <option value="negative">{t.negative}</option>
        </select>
      </label>
      <label className="checkbox">
        <input type="checkbox" name="requires_text" defaultChecked={r?.requires_text ?? false} />
        {t.needsText}
      </label>
      <label className="checkbox">
        <input type="checkbox" name="active" defaultChecked={r?.active ?? true} />
        {t.active}
      </label>
    </>
  );
  const rankingAvatars =
    tab === 'points'
      ? Object.fromEntries(
          ranked.map((balance) => {
            const path = members.find((m) => m.user_id === balance.user_id)?.profiles?.avatar_path;
            return [balance.user_id, path ? (avatarUrls.get(path) ?? null) : null];
          }),
        )
      : {};
  const filterSummary = [
    person ? balances.find((b) => b.user_id === person)?.user_name : t.all,
    ...(tab === 'points' && history ? [t.history] : []),
  ].join(' · ');
  const presetsHref = `${base}?tab=reasons#punishment-presets`;
  const presetLevel = (value: Punishment['severity'] | null) =>
    value === 'light'
      ? t.lightOnly
      : value === 'medium'
        ? t.mediumOnly
        : value === 'heavy'
          ? t.heavyOnly
          : t.anySeverity;
  // PA 4279: leve, medio y grave. 'heavy' is the stored code of «grave» (formerly «fuerte»).
  const levelLabel = (value: Punishment['severity']) =>
    value === 'heavy' ? t.heavy : value === 'medium' ? t.medium : t.light;
  const levelSelect = (value: Punishment['severity'] = 'light') => (
    <label>
      {t.level}
      <select name="severity" defaultValue={value} required>
        <option value="light">{t.levelLight}</option>
        <option value="medium">{t.levelMedium}</option>
        <option value="heavy">{t.levelHeavy}</option>
      </select>
    </label>
  );
  const presetFields = (preset?: PunishmentPreset) => (
    <>
      <label>
        {t.description}
        <textarea
          name="description"
          maxLength={500}
          required
          defaultValue={preset?.description ?? ''}
        />
      </label>
      <label>
        {t.presetSeverity}
        <select name="severity" defaultValue={preset?.severity ?? ''}>
          <option value="">{t.anySeverity}</option>
          <option value="light">{t.lightOnly}</option>
          {(levels || preset?.severity === 'medium') && (
            <option value="medium">{t.mediumOnly}</option>
          )}
          <option value="heavy">{t.heavyOnly}</option>
        </select>
      </label>
    </>
  );
  const createPreset = () => (
    <CommunityForm
      homeId={homeId}
      operation="preset"
      id={crypto.randomUUID()}
      locale={locale}
      label={t.save}
    >
      {presetFields()}
    </CommunityForm>
  );
  const createPunishment = () => (
    <CommunityForm
      homeId={homeId}
      operation="punishment-config"
      id={crypto.randomUUID()}
      locale={locale}
      label={t.save}
    >
      <label>
        {t.punishedPerson}
        <select name="person" required defaultValue={person}>
          <option value="" disabled>
            {t.choosePerson}
          </option>
          {balances
            .filter((b) => b.active)
            .map((b) => (
              <option value={b.user_id} key={b.user_id}>
                {b.user_name}
              </option>
            ))}
        </select>
      </label>
      {levelSelect()}
      <p className="muted">{t.levelHelp}</p>
      <PunishmentDescription
        locale={locale}
        saved={punishmentSuggestions(presets ?? [], punishments, null)}
        manageHref={presetsHref}
        required
      />
    </CommunityForm>
  );
  const savedPunishment =
    typeof search.saved === 'string' ? punishments.find((p) => p.id === search.saved) : undefined;
  const selectedPunishments = punishments.filter((p) => !person || p.user_id === person);
  const punishmentList = (done: boolean) => (
    <section className="stack">
      <h2>{done ? t.completed : t.pending}</h2>
      {!done && !selectedPunishments.some((p) => !p.completed_at) && (
        <p className="muted">{t.noPending}</p>
      )}
      {selectedPunishments
        .filter((p) => Boolean(p.completed_at) === done)
        .map((p) => (
          <article className="panel" key={p.id} id={`punishment-${p.id}`}>
            <div className="section-heading options-heading">
              <h3>
                {p.user_name} ·{' '}
                <span className={`badge punishment level-${p.severity}`}>
                  {levelLabel(p.severity)}
                </span>{' '}
                ·{' '}
                {p.origin === 'manual' || p.threshold === null
                  ? t.manualBy.replace('{name}', p.created_by_name ?? '')
                  : `${t.threshold}: ${number(p.threshold)} ${t.negativesUnit}`}
              </h3>
              {!done && p.description.trim() && (
                <OptionsMenu label={`${p.user_name}: ${t.options}`}>
                  <details>
                    <summary>{t.edit}</summary>
                    <CommunityForm
                      homeId={homeId}
                      operation={levels ? 'punishment-config' : 'punishment'}
                      id={p.id}
                      version={p.version}
                      locale={locale}
                      label={t.save}
                    >
                      {levels && levelSelect(p.severity)}
                      <PunishmentDescription
                        locale={locale}
                        saved={punishmentSuggestions(presets ?? [], punishments, p.severity)}
                        manageHref={presetsHref}
                        defaultValue={p.description}
                        required={levels}
                      />
                    </CommunityForm>
                  </details>
                </OptionsMenu>
              )}
            </div>
            <p className={`badge ${done ? 'completed' : 'pending'}`}>
              {done ? t.completed : t.pending}
            </p>
            {p.description && <p className="community-description">{p.description}</p>}
            <p>{formatInstant(p.triggered_at, home.timezone, locale)}</p>
            {p.completed_at && (
              <p>
                {t.completedBy}: {p.completed_by_name} ·{' '}
                {formatInstant(p.completed_at, home.timezone, locale)}
              </p>
            )}
            {!done &&
              (p.description.trim() ? (
                <CommunityForm
                  homeId={homeId}
                  operation="punishment"
                  id={p.id}
                  version={p.version}
                  locale={locale}
                  label={t.finish}
                >
                  <input type="hidden" name="description" value={p.description} />
                  <input type="hidden" name="finish" value="on" />
                </CommunityForm>
              ) : (
                <details className="punishment-define">
                  <summary className="button">{t.defineAction}</summary>
                  <p className="muted">{t.define}</p>
                  <CommunityForm
                    homeId={homeId}
                    operation={levels ? 'punishment-config' : 'punishment'}
                    id={p.id}
                    version={p.version}
                    locale={locale}
                    label={t.save}
                  >
                    {levels && levelSelect(p.severity)}
                    <PunishmentDescription
                      locale={locale}
                      saved={punishmentSuggestions(presets ?? [], punishments, p.severity)}
                      manageHref={presetsHref}
                      required
                    />
                  </CommunityForm>
                </details>
              ))}
          </article>
        ))}
    </section>
  );
  const ratingRow = (r: (typeof ratings.data)[number]) => {
    const author = labels.data.find((a) => a.rating_id === r.id),
      used = redemptions.some((d) => d.positive_ids.includes(r.id)),
      compensated = redemptions.some((d) => d.negative_id === r.id);
    return (
      <article className="rating-row" key={r.id} id={`rating-${r.id}`}>
        <PersonAvatar name={r.target_name} url={rankingAvatars[r.target_user_id]} />
        <div className="row-main">
          <h3>{r.target_name}</h3>
          <p className="rating-reason">
            {r.source === 'task_overdue'
              ? `${t.automatic}: ${r.reason_name} · ${t.overdueDay} ${number(r.overdue_day ?? 0)}`
              : r.reason_name}
          </p>
          {r.custom_text && <p className="rating-text">{r.custom_text}</p>}
          <p>
            {formatInstant(r.effective_at, home.timezone, locale)} ·{' '}
            <span className="sr-only">{t.author}: </span>
            {r.source !== 'manual' ? t.system : (author?.author_name ?? t.anonymousAuthor)}
            {author?.is_mine ? ' · ' + t.own : ''}
          </p>
          {(used || compensated || r.deleted_at) && (
            <p className="rating-badges">
              {used && <span className="badge">{t.used}</span>}
              {compensated && <span className="badge">{t.compensated}</span>}
              {r.deleted_at && <span className="badge">{t.deleted}</span>}
            </p>
          )}
        </div>
        <span className={`rating-sign ${r.kind}`}>
          <span aria-hidden="true">{r.kind === 'positive' ? '+1' : '−1'}</span>
          <span className="sr-only">{t[r.kind]}</span>
        </span>
        {!r.deleted_at && (r.source === 'manual' || r.attachment_path) && (
          <OptionsMenu label={`${r.target_name}: ${t.options}`}>
            {r.attachment_path && (
              <Link href={`${base}/photo/${r.id}`} target="_blank" rel="noopener">
                {t.viewPhoto}
              </Link>
            )}
            {r.source === 'manual' && (
              <>
                <details>
                  <summary>{t.edit}</summary>
                  <p>{t.recipientFixed}</p>
                  <CommunityForm
                    homeId={homeId}
                    operation="rating"
                    id={r.id}
                    version={r.version}
                    locale={locale}
                    label={t.save}
                  >
                    <input type="hidden" name="person" value={r.target_user_id} />
                    <RatingFields
                      reasons={reasons}
                      locale={locale}
                      rating={r}
                      mine={author?.is_mine}
                    />
                  </CommunityForm>
                </details>
                <details>
                  <summary>{t.photo}</summary>
                  <CommunityForm
                    homeId={homeId}
                    operation="photo"
                    id={r.id}
                    version={r.version}
                    locale={locale}
                    label={t.upload}
                  >
                    <label>
                      {t.photo}
                      <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" />
                    </label>
                    <small>{t.photoHelp}</small>
                    {r.attachment_path && (
                      <label className="checkbox">
                        <input type="checkbox" name="remove_photo" />
                        {t.removePhoto}
                      </label>
                    )}
                  </CommunityForm>
                </details>
                <details>
                  <summary>{t.delete}</summary>
                  <CommunityForm
                    homeId={homeId}
                    operation="delete"
                    id={r.id}
                    version={r.version}
                    locale={locale}
                    label={t.delete}
                  >
                    <label className="checkbox">
                      <input name="confirm" type="checkbox" required />
                      {t.confirm}
                    </label>
                  </CommunityForm>
                </details>
              </>
            )}
          </OptionsMenu>
        )}
      </article>
    );
  };
  return (
    <div className="organization">
      <PageHeader
        title={tab === 'reasons' ? t.configureReasons : t.title}
        action={<CommunityOptions homeId={homeId} locale={locale} tab={tab} />}
        tabs={<CommunityNav homeId={homeId} locale={locale} tab={tab} />}
      />
      {tab === 'punishments' && savedPunishment && (
        <SavedNotice params={['saved']}>{t.punishmentCreated}</SavedNotice>
      )}
      {tab === 'punishments' && (
        <div className="punishment-actions">
          {levels ? (
            <CreatePanel
              key={savedPunishment?.id ?? 'create-punishment'}
              title={t.createPunishment}
              closeLabel={ui.closePanel}
              presentation="sheet"
              id="create-punishment"
            >
              {createPunishment()}
            </CreatePanel>
          ) : (
            <p className="notice">{t.levelsMigration}</p>
          )}
          {presets === null ? (
            <p className="notice">{t.presetsMigration}</p>
          ) : (
            <CreatePanel
              title={t.addPreset}
              closeLabel={ui.closePanel}
              presentation="sheet"
              id="create-punishment-preset"
            >
              {createPreset()}
            </CreatePanel>
          )}
        </div>
      )}
      {tab === 'points' && (
        <CreatePanel
          title={t.rate}
          closeLabel={ui.closePanel}
          presentation="sheet"
          id="create-rating"
          defaultOpen={search.create === 'rating'}
        >
          {!reasons.some((r) => r.active) ? (
            <Link href={`${base}?tab=reasons`}>{t.initialize}</Link>
          ) : (
            <CommunityForm
              homeId={homeId}
              operation="rating"
              id={crypto.randomUUID()}
              locale={locale}
              label={t.save}
            >
              <label>
                {t.person}
                <select
                  name="person"
                  required
                  defaultValue={person && person !== user.id ? person : ''}
                >
                  <option value="" disabled>
                    {t.person}
                  </option>
                  {members
                    .filter((m) => m.user_id !== user.id)
                    .map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.profiles?.name}
                      </option>
                    ))}
                </select>
              </label>
              <RatingFields reasons={reasons} locale={locale} />
            </CommunityForm>
          )}
        </CreatePanel>
      )}
      {report.data.more && <p className="notice">{t.more}</p>}
      {(tab === 'reasons' || report.data.more) && (
        <SectionDisclosure title={t.reconcile} defaultOpen={report.data.more}>
          <CommunityForm
            homeId={homeId}
            operation="reconcile"
            id={crypto.randomUUID()}
            locale={locale}
            label={t.reconcile}
          />
        </SectionDisclosure>
      )}
      {tab === 'reasons' && (
        <>
          <section className="stack" id="punishment-presets">
            <h2>{t.presets}</h2>
            <p className="muted">{t.presetsHelp}</p>
            {presets === null ? (
              <p className="notice">{t.presetsMigration}</p>
            ) : (
              <>
                <details className="panel">
                  <summary>{t.newPreset}</summary>
                  {createPreset()}
                </details>
                {!presets.length && <p className="muted">{t.presetsEmpty}</p>}
                {presets.map((preset) => (
                  <article className="panel" key={preset.id} id={`preset-${preset.id}`}>
                    <div className="section-heading options-heading">
                      <h3 className="community-description">{preset.description}</h3>
                      <OptionsMenu label={`${preset.description}: ${t.options}`}>
                        <details>
                          <summary>{t.edit}</summary>
                          <CommunityForm
                            homeId={homeId}
                            operation="preset"
                            id={preset.id}
                            version={preset.version}
                            locale={locale}
                            label={t.save}
                          >
                            {presetFields(preset)}
                          </CommunityForm>
                        </details>
                        <details>
                          <summary>{t.delete}</summary>
                          <CommunityForm
                            homeId={homeId}
                            operation="preset-delete"
                            id={preset.id}
                            version={preset.version}
                            locale={locale}
                            label={t.delete}
                          >
                            <label className="checkbox">
                              <input type="checkbox" name="confirm" required />
                              {t.confirmPreset}
                            </label>
                          </CommunityForm>
                        </details>
                      </OptionsMenu>
                    </div>
                    <p className="badge punishment">{presetLevel(preset.severity)}</p>
                  </article>
                ))}
              </>
            )}
          </section>
          <h2>{t.reasons}</h2>
          <CommunityForm
            homeId={homeId}
            operation="initialize"
            id={crypto.randomUUID()}
            locale={locale}
            label={t.initialize}
          />
          <details className="panel">
            <summary>{t.newReason}</summary>
            <CommunityForm
              homeId={homeId}
              operation="reason"
              id={crypto.randomUUID()}
              locale={locale}
              label={t.save}
            >
              {reasonFields()}
            </CommunityForm>
          </details>
          {reasons.map((r) => (
            <details className="panel" key={r.id}>
              <summary>
                {t[r.kind]} · {r.name}
                {r.active ? '' : ' · ' + t.deleted}
              </summary>
              <CommunityForm
                homeId={homeId}
                operation="reason"
                id={r.id}
                version={r.version}
                locale={locale}
                label={t.save}
              >
                {reasonFields(r)}
              </CommunityForm>
            </details>
          ))}
        </>
      )}
      {tab === 'points' && (
        <CommunityRanking
          homeId={homeId}
          locale={locale}
          balances={balances}
          currentUserId={user.id}
          avatars={rankingAvatars}
        />
      )}
      {(tab === 'points' || tab === 'punishments') && (
        <SectionDisclosure title={`${t.filters} · ${filterSummary}`} kind="filters">
          <form method="get" className="form">
            <input type="hidden" name="tab" value={tab} />
            <label>
              {t.person}
              <select name="person" defaultValue={person}>
                <option value="">{t.all}</option>
                {balances.map((b) => (
                  <option value={b.user_id} key={b.user_id}>
                    {b.user_name}
                    {b.active ? '' : ' · ' + t.former}
                  </option>
                ))}
              </select>
            </label>
            {tab === 'points' && (
              <label className="checkbox">
                <input type="checkbox" name="history" defaultChecked={history} />
                {t.history}
              </label>
            )}
            <button className="button">{t.filter}</button>
          </form>
        </SectionDisclosure>
      )}
      {tab === 'punishments' && (
        <>
          <Link className="punishment-manage" href={presetsHref}>
            {t.managePresets}
          </Link>
          {punishmentList(false)}
          {punishmentList(true)}
        </>
      )}
      {tab === 'points' && (
        <>
          {current && (
            <section className="panel" id="point-balance">
              <h2>{current.user_name}</h2>
              <p className="muted">{t.memberState}</p>
              {state(current)}
              <details>
                <summary>{t.pointDetails}</summary>
                {state(current, true)}
                <p>{t.historyHelp}</p>
                <p>
                  {t.positiveHistory}: {number(current.positive_history)}
                </p>
                <p>
                  {t.negativeHistory}: {number(current.negative_history)}
                </p>
              </details>
              <Link href={`${base}?tab=punishments&person=${current.user_id}`}>
                {t.punishments}
              </Link>
            </section>
          )}
          <details className="ui-help">
            <summary>{t.pointRules}</summary>
            <p>{t.conversionHelp}</p>
          </details>
          {!ratings.data.length && <EmptyState title={t.empty} />}
          {ratings.data.length > 0 && (
            <section className="stack rating-list">
              <h2>{t.latestRatings}</h2>
              <div className="panel row-list">
                {ratings.data.slice(0, page ? undefined : visibleRatings).map(ratingRow)}
                {!page && ratings.data.length > visibleRatings && (
                  <details className="row-more">
                    <summary>
                      {t.showMore.replace('{n}', number(ratings.data.length - visibleRatings))}
                    </summary>
                    {ratings.data.slice(visibleRatings).map(ratingRow)}
                  </details>
                )}
              </div>
            </section>
          )}
          <nav className="filter-links" aria-label={t.history}>
            {page > 0 && (
              <Link
                href={`${base}?tab=points&person=${person}&history=${history ? 'on' : ''}&page=${page - 1}`}
              >
                {t.previous}
              </Link>
            )}
            {ratings.data.length === 50 && (
              <Link
                href={`${base}?tab=points&person=${person}&history=${history ? 'on' : ''}&page=${page + 1}`}
              >
                {t.next}
              </Link>
            )}
          </nav>
        </>
      )}
    </div>
  );
}
