import { ConfirmDelete } from '@/components/ui/confirm-delete';
import { ShoppingAnchor, DeleteShoppingList, ShoppingListNameForm } from './shopping-controls';
import { CreatePanel } from '@/components/ui/create-panel';
import { EmptyState } from '@/components/ui/empty-state';
import { OrganizationOptions } from './nav';
import { CommunityNav } from '@/features/community/nav';
import { ExpensesNav, ExpensesOptions } from '@/features/expenses/nav';
import type { ReactNode } from 'react';
import { OptionsMenu } from '@/components/ui/options-menu';
import { PageHeader } from '@/components/ui/page-header';
import { TaskList } from './task-list';
import { TaskNavigation } from './task-navigation';
import { SectionDisclosure } from '@/components/section-disclosure';
import { expenseMessages } from '@/features/expenses/messages';
import Link from 'next/link';
import { getHome, getMembers, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { ActionForm } from '@/components/action-form';
import { organizationMessages } from './messages';
import { organizationAction } from './actions';
import { addDays, validDate } from './logic';
import { ChoreForm } from './chore-form';
import { readOrganizationRows } from './queries';
import { homeDate } from '@/lib/timezones';
import { ensureOrganizationPeriod } from './generation';
import { SavedNotice } from '@/components/ui/saved-notice';

export async function OrganizationPage({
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
  const t = organizationMessages(locale);
  const today = homeDate(home.timezone ?? 'UTC');
  const requested = typeof search.from === 'string' ? search.from : '';
  const from = validDate(requested) ? requested : today;
  const through = addDays(from, 30);
  const view = typeof search.view === 'string' ? search.view : 'mine';
  const tab = search.tab === 'shopping' || search.tab === 'absences' ? search.tab : 'tasks';
  const shopping = tab === 'shopping';
  const community = `/homes/${homeId}/community`;
  const base = shopping ? `/homes/${homeId}/expenses` : community;
  const retrySearch = new URLSearchParams({ tab });
  for (const [key, value] of Object.entries(search))
    if (typeof value === 'string') retrySearch.set(key, value);
  const page = (content: ReactNode) => (
    <div className="organization">
      <PageHeader
        title={shopping ? ui.expenses : ui.community}
        action={
          shopping ? (
            <ExpensesOptions homeId={homeId} locale={locale} tab={tab} />
          ) : (
            <OrganizationOptions
              homeId={homeId}
              locale={locale}
              tab={tab}
              view={view}
              from={from}
            />
          )
        }
      />
      {shopping ? (
        <ExpensesNav homeId={homeId} locale={locale} tab={tab} />
      ) : (
        <CommunityNav homeId={homeId} locale={locale} tab={tab} />
      )}
      {tab === 'absences' && (
        <Link className="text-link section-settings" href={`${community}?tab=tasks`}>
          {t.backToTasks}
        </Link>
      )}
      {content}
    </div>
  );
  const loadError = (message: string) =>
    page(
      <section className="panel">
        <p className="notice error" role="alert">
          {message}
        </p>
        <Link className="button secondary" href={`${base}?${retrySearch}`}>
          {t.retry}
        </Link>
      </section>,
    );
  const membersPromise = shopping ? Promise.resolve([]) : getMembers(homeId);
  membersPromise.catch(() => {});
  const result = await ensureOrganizationPeriod(db, homeId, tab);
  if (tab === 'tasks' && !result.error) {
    const penalties = await db.rpc('reconcile_community', { target: homeId });
    if (penalties.error) return loadError(t.error);
  }
  if (result.error)
    return loadError(['PGRST202', '42P01'].includes(result.error.code) ? t.migration : t.loadError);
  const [{ chores, rotations, instances, absences, lists, items, events }, members] =
    await Promise.all([
      readOrganizationRows(db, homeId, tab, from, through, { view, userId: user.id }),
      membersPromise,
    ]);
  if ([chores, rotations, instances, absences, lists, items, events].some((r) => r.error))
    return loadError(t.loadError);
  const action = (op: string) => organizationAction.bind(null, homeId, op);
  const date = (v: string) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(v));
  const stamp = (v: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: home.timezone ?? 'UTC',
    }).format(new Date(v)) + ` (${home.timezone ?? 'UTC'})`;
  const hidden = (name: string, value: string) => <input type="hidden" name={name} value={value} />;
  const definitions = (chores.data ?? []).filter((c) => !c.deleted_at);
  const unassigned = definitions.filter((c) => c.active && c.awaiting_assignment);
  // Open occurrences keep their snapshot in the database, but show the task's current
  // name so an edit is visible at once (PA 4274). Closed ones keep their history.
  const liveNames = new Map(definitions.map((c) => [c.id, c.name]));
  const taskRows = (instances.data ?? [])
    .filter((row) => !row.cancelled_at || definitions.some((c) => c.id === row.chore_id))
    .map((row) =>
      !row.completed_at && !row.cancelled_at && liveNames.has(row.chore_id)
        ? { ...row, task_name: liveNames.get(row.chore_id)! }
        : row,
    );
  const savedChore =
    typeof search.saved === 'string' ? definitions.find((c) => c.id === search.saved) : undefined;
  const savedKind = search.savedKind === 'updated' ? 'updated' : 'created';
  // Pending shopping first: open lists before bought ones, unbought products before bought ones.
  const openLists = (lists.data ?? []).filter((l) => !l.completed_at);
  const doneLists = (lists.data ?? [])
    .filter((l) => l.completed_at)
    .sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!));
  const productsOf = (listId: string) =>
    (items.data ?? [])
      .filter((i) => i.shopping_list_id === listId)
      .sort((a, b) => Number(a.purchased) - Number(b.purchased));
  return page(
    <>
      {tab === 'tasks' && (
        <>
          {savedChore && (
            <SavedNotice params={['saved', 'savedKind']}>
              <p>{t[savedKind].replace('{name}', savedChore.name)}</p>
              {savedKind === 'updated' && <p>{t.updatedHelp}</p>}
            </SavedNotice>
          )}
          {!!result.data?.blocked && (
            <p className="notice" role="status">
              {t.unavailable}
            </p>
          )}
          <TaskNavigation
            homeId={homeId}
            locale={locale}
            view={view}
            from={from}
            today={today}
            returnView={typeof search.returnView === 'string' ? search.returnView : undefined}
          >
            <CreatePanel
              key={savedChore?.id ?? 'create-task'}
              title={t.newTask}
              closeLabel={ui.closePanel}
              presentation="sheet"
              id="create-task"
              defaultOpen={search.create === 'task'}
            >
              <div className="panel">
                <ChoreForm
                  homeId={homeId}
                  rotations={[]}
                  members={members}
                  t={t}
                  today={today}
                  homeTimezone={home.timezone}
                />
              </div>
            </CreatePanel>
          </TaskNavigation>
          {view === 'manage' ? (
            <>
              <details className="panel">
                <summary>{t.defaults}</summary>
                <p>{t.defaultsHelp}</p>
                <ActionForm
                  action={action('initialize')}
                  label={t.defaults}
                  pendingLabel={t.saving}
                />
              </details>
              {definitions.map((c) => (
                <details
                  className="panel"
                  key={c.id}
                  id={`chore-${c.id}`}
                  open={search.chore === c.id}
                >
                  <summary>
                    {c.name} · {c.active ? t.active : t.inactive}
                    {c.active && c.awaiting_assignment ? ` · ${t.unassigned}` : ''}
                  </summary>
                  <ChoreForm
                    homeTimezone={home.timezone}
                    key={c.updated_at}
                    homeId={homeId}
                    chore={c}
                    rotations={rotations.data ?? []}
                    members={members}
                    t={t}
                    today={today}
                  />
                  <ConfirmDelete
                    action={action('delete_chore')}
                    label={t.delete}
                    prompt={t.confirmDeleteTask}
                    confirmLabel={t.confirmDelete}
                    cancelLabel={ui.cancel}
                    pendingLabel={t.saving}
                  >
                    {hidden('id', c.id)}
                    {hidden('confirm', 'on')}
                  </ConfirmDelete>
                </details>
              ))}
            </>
          ) : (
            <>
              {view !== 'cancelled' &&
                unassigned.map((c) => (
                  <article className="panel" key={c.id}>
                    <Link href={`${base}?tab=tasks&view=manage&chore=${c.id}#chore-${c.id}`}>
                      {c.name}
                    </Link>
                    <p>
                      {t.active} · {t.unassigned}
                    </p>
                  </article>
                ))}
              {taskRows.length === 0 && (view === 'cancelled' || unassigned.length === 0) && (
                <EmptyState
                  title={
                    view === 'mine'
                      ? t.emptyMine
                      : view === 'cancelled'
                        ? t.emptyCancelled
                        : t.emptyTasks
                  }
                />
              )}
              <TaskList
                rows={taskRows}
                events={events.data ?? []}
                today={today}
                locale={locale}
                completeAction={action('complete_chore')}
                stamp={stamp}
              />
            </>
          )}
          {(view === 'manage' || Boolean(result.data?.blocked)) && (
            <SectionDisclosure title={t.generate} defaultOpen={Boolean(result.data?.blocked)}>
              <p>{t.generationHelp}</p>
              <ActionForm action={action('generate')} label={t.generate} pendingLabel={t.saving}>
                <div className="form-row">
                  <label>
                    {t.from}
                    <input name="from" type="date" defaultValue={from} required />
                  </label>
                  <label>
                    {t.through}
                    <input name="through" type="date" defaultValue={addDays(today, 1)} required />
                  </label>
                </div>
              </ActionForm>
            </SectionDisclosure>
          )}
          <p>
            <small>
              {t.localDates} {home.timezone}
            </small>
          </p>
        </>
      )}
      {tab === 'absences' && (
        <>
          <p>{t.absenceHelp}</p>
          <CreatePanel
            title={t.absent}
            closeLabel={ui.closePanel}
            presentation="sheet"
            id="create-absence"
            defaultOpen={search.create === 'absence'}
          >
            <ActionForm action={action('save_absence')} label={t.save} pendingLabel={t.saving}>
              <label>
                {t.person}
                <select name="person" defaultValue={user.id}>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.profiles?.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="form-row">
                <label>
                  {t.start}
                  <input type="date" name="start_date" defaultValue={today} required />
                </label>
                <label>
                  {t.end}
                  <input type="date" name="end_date" defaultValue={today} required />
                </label>
              </div>
            </ActionForm>
          </CreatePanel>
          {!absences.data?.length && <EmptyState title={t.emptyAbsences} />}
          {(absences.data ?? []).map((a) => (
            <article className="panel" key={a.id}>
              <div className="section-heading options-heading">
                <h2>{a.user_name}</h2>
                <OptionsMenu label={`${t.options}: ${a.user_name}`}>
                  <details>
                    <summary>{t.edit}</summary>
                    <ActionForm
                      action={action('save_absence')}
                      label={t.save}
                      pendingLabel={t.saving}
                    >
                      {hidden('id', a.id)}
                      {hidden('person', a.user_id)}
                      <div className="form-row">
                        <label>
                          {t.start}
                          <input
                            type="date"
                            name="start_date"
                            defaultValue={a.start_date}
                            required
                          />
                        </label>
                        <label>
                          {t.end}
                          <input type="date" name="end_date" defaultValue={a.end_date} required />
                        </label>
                      </div>
                    </ActionForm>
                  </details>
                  <details>
                    <summary>{t.delete}</summary>
                    <ActionForm
                      action={action('delete_absence')}
                      label={t.confirmDelete}
                      pendingLabel={t.saving}
                      danger
                    >
                      {hidden('id', a.id)}
                      {hidden('person', a.user_id)}
                      {hidden('start_date', a.start_date)}
                      {hidden('end_date', a.end_date)}
                    </ActionForm>
                  </details>
                </OptionsMenu>
              </div>
              <p>
                {date(a.start_date)} – {date(a.end_date)}
              </p>
            </article>
          ))}
        </>
      )}
      {tab === 'shopping' && (
        <>
          <CreatePanel
            title={t.newList}
            closeLabel={ui.closePanel}
            presentation="sheet"
            id="create-list"
            defaultOpen={search.create === 'list'}
          >
            <ShoppingListNameForm action={action('create_list')} t={t} />
          </CreatePanel>
          <ShoppingAnchor createdId={typeof search.created === 'string' ? search.created : ''} />
          {!lists.data?.length && <EmptyState title={t.emptyShopping} />}
          {openLists.map((list) => {
            const products = productsOf(list.id);
            return (
              <section
                className="panel shopping-list"
                key={list.id}
                id={`shopping-${list.id}`}
                tabIndex={-1}
              >
                <div className="section-heading options-heading">
                  <h2>{list.name}</h2>
                  <div className="inline-actions">
                    <span className="badge">
                      {products.filter((i) => i.purchased).length}/{products.length}
                    </span>
                    <OptionsMenu label={`${t.options}: ${list.name}`}>
                      <ShoppingListNameForm action={action('rename_list')} t={t} list={list} />
                      <DeleteShoppingList listId={list.id} action={action('delete_list')} t={t} />
                    </OptionsMenu>
                  </div>
                </div>
                <ul className="products">
                  {products.map((item) => (
                    <li key={item.id} className={item.purchased ? 'purchased' : ''}>
                      <div>
                        <span>{item.name}</span>
                        {item.completed_at && (
                          <small>
                            {item.completed_by_name} · {stamp(item.completed_at)}
                          </small>
                        )}
                      </div>
                      <ActionForm
                        action={action('toggle_item')}
                        className="form product-check"
                        label={item.purchased ? t.unpurchase : t.buy}
                        pendingLabel={t.saving}
                      >
                        {hidden('list_id', list.id)}
                        {hidden('item_id', item.id)}
                        {hidden('checked', String(!item.purchased))}
                      </ActionForm>
                      <OptionsMenu label={`${t.options}: ${item.name}`}>
                        <details>
                          <summary>{t.delete}</summary>
                          <ActionForm
                            action={action('delete_item')}
                            label={t.confirmDelete}
                            pendingLabel={t.saving}
                            danger
                          >
                            {hidden('list_id', list.id)}
                            {hidden('item_id', item.id)}
                          </ActionForm>
                        </details>
                      </OptionsMenu>
                    </li>
                  ))}
                </ul>
                <div className="product-add">
                  <ShoppingListNameForm action={action('add_item')} t={t} itemListId={list.id} />
                </div>
                {products.some((i) => !i.purchased) && (
                  <ActionForm
                    action={action('complete_list')}
                    label={t.completeList}
                    pendingLabel={t.saving}
                    secondary
                  >
                    {hidden('list_id', list.id)}
                  </ActionForm>
                )}
              </section>
            );
          })}
          {doneLists.length > 0 && (
            <section className="stack shopping-done">
              <h2>{t.purchasedLists}</h2>
              <div className="panel row-list">
                {doneLists.map((list) => {
                  const products = productsOf(list.id);
                  return (
                    <details key={list.id} id={`shopping-${list.id}`} tabIndex={-1}>
                      <summary>
                        <div className="row-main">
                          <h3>{list.name}</h3>
                          <p>
                            {date(homeDate(home.timezone ?? 'UTC', list.completed_at!))} ·{' '}
                            {(products.length === 1 ? t.productCountOne : t.productCount).replace(
                              '{n}',
                              String(products.length),
                            )}
                          </p>
                        </div>
                      </summary>
                      <div className="row-body shopping-list">
                        <div className="options-heading">
                          <p className="muted">
                            {t.purchased} · {stamp(list.completed_at!)}
                            <br />
                            {t.listLocked}
                          </p>
                          <OptionsMenu label={`${t.options}: ${list.name}`}>
                            <DeleteShoppingList
                              listId={list.id}
                              action={action('delete_list')}
                              t={t}
                            />
                          </OptionsMenu>
                        </div>
                        <ul className="products">
                          {products.map((item) => (
                            <li key={item.id} className={item.purchased ? 'purchased' : ''}>
                              <div>
                                <span>{item.name}</span>
                                {item.completed_at && (
                                  <small>
                                    {item.completed_by_name} · {stamp(item.completed_at)}
                                  </small>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                        <Link
                          className="button secondary"
                          href={`/homes/${homeId}/expenses?shopping=${list.id}`}
                        >
                          {expenseMessages(locale).shopping}
                        </Link>
                        <ActionForm
                          action={action('reopen_list')}
                          label={t.reopenList}
                          pendingLabel={t.saving}
                          secondary
                        >
                          {hidden('list_id', list.id)}
                        </ActionForm>
                      </div>
                    </details>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </>,
  );
}
