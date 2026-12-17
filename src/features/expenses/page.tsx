import { ConfirmDelete } from '@/components/ui/confirm-delete';
import { CategoryFilter } from './category-filter';
import { CategoryIcon, CategoryLabel, CategorySummary } from './category-summary';
import { CreatePanel } from '@/components/ui/create-panel';
import { EmptyState } from '@/components/ui/empty-state';
import { ExpensesNav, ExpensesOptions } from './nav';
import { OptionsMenu } from '@/components/ui/options-menu';
import { PageHeader } from '@/components/ui/page-header';
import { PendingOccurrence } from './pending-occurrence';
import { SectionDisclosure } from '@/components/section-disclosure';
import Link from 'next/link';
import { PersonAvatar } from '@/components/person-avatar';
import { getHome, getMembers, requireUser, signedImages } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { ActionForm } from '@/components/action-form';
import { readRows as paginatedRows } from '@/features/organization/read-rows';
import { homeDate } from '@/lib/timezones';
import { expenseMessages, categoryNames } from './messages';
import {
  formatMoney,
  suggestPayments,
  inferCategory,
  categories,
  summarizeCategories,
  decimal,
  currencyScale,
} from './money';
import { readExpenseActivity, readCategoryTotals } from './activity';
import { ExpenseForm } from './expense-form';
import { financeAction } from './actions';
import type { ExpenseBody, Expense, ExpenseSplit } from './models';
async function readRows<Row>(query: Parameters<typeof paginatedRows<Row>>[0]): Promise<Row[]> {
  const r = await paginatedRows(query);
  if (r.error) throw new Error('finance_read_failed');
  return r.data;
}
function ExpenseRevision({
  snapshot,
  locale,
}: {
  snapshot: import('./models').Json;
  locale: import('@/lib/i18n/dictionaries').Locale;
}) {
  const s = snapshot as unknown as { expense: Expense; splits: ExpenseSplit[] },
    t = expenseMessages(locale);
  return (
    <div>
      <p>
        {s.expense.title} · {formatMoney(s.expense.amount, s.expense.currency, locale)} ·{' '}
        {s.expense.payer_name}
      </p>
      <p>{s.expense.deleted_at ? t.deleted : t.saved}</p>
      <ul>
        {s.splits.map((p) => (
          <li key={p.user_id}>
            {p.user_name}: {formatMoney(p.amount, s.expense.currency, locale)}
          </li>
        ))}
      </ul>
    </div>
  );
}
function bodyFor(e: Expense, splits: ExpenseSplit[]): ExpenseBody {
  return {
    title: e.title,
    amount: String(e.amount),
    date: e.expense_date,
    payer: e.payer,
    category: e.category,
    split_mode: e.split_mode,
    participants: splits
      .filter((s) => s.expense_id === e.id)
      .map((s) => ({ user_id: s.user_id, weight: String(s.weight) })),
  };
}
export async function ExpensesPage({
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
  const t = expenseMessages(locale),
    today = homeDate(home.timezone),
    base = `/homes/${homeId}/expenses`;
  const [generated, members] = await Promise.all([
    db.rpc('generate_recurring_expenses', { target: homeId }),
    getMembers(homeId),
  ]);
  if (generated.error)
    return (
      <section className="panel">
        <h1>{t.title}</h1>
        <p role="alert" className="notice error">
          {['PGRST202', '42P01'].includes(generated.error.code) ? t.migration : t.error}
        </p>
      </section>
    );
  const tab =
    typeof search.tab === 'string' &&
    ['expenses', 'balances', 'recurring', 'history'].includes(search.tab)
      ? search.tab
      : 'expenses';
  const page =
    typeof search.page === 'string' && /^\d{1,6}$/.test(search.page)
      ? Math.max(0, Number(search.page))
      : 0;
  async function readPage<Row>(query: Parameters<typeof paginatedRows<Row>>[0]): Promise<Row[]> {
    const result = await query.range(page * 50, page * 50 + 49);
    if (result.error) throw new Error('finance_read_failed');
    return result.data ?? [];
  }
  const category = categories.find((c) => c === search.category);
  let expenseQuery = db.from('expenses').select('*').eq('home_id', homeId).is('deleted_at', null);
  if (category) expenseQuery = expenseQuery.eq('category', category);
  // Fetch the visible window plus summary totals and balances in one wave.
  const [
    expenses,
    payments,
    recurring,
    occurrences,
    events,
    links,
    shoppingListResult,
    categoryTotals,
    balanceResult,
  ] = await Promise.all([
    tab === 'expenses'
      ? readPage(expenseQuery.order('expense_date', { ascending: false }).order('id'))
      : Promise.resolve([]),
    tab === 'balances'
      ? readPage(
          db
            .from('settlements')
            .select('*')
            .eq('home_id', homeId)
            .order('payment_date', { ascending: false })
            .order('id'),
        )
      : Promise.resolve([]),
    tab === 'recurring'
      ? readPage(
          db
            .from('recurring_expenses')
            .select('*')
            .eq('home_id', homeId)
            .order('next_date')
            .order('id'),
        )
      : Promise.resolve([]),
    tab === 'recurring'
      ? readPage(
          db
            .from('recurring_expense_instances')
            .select('*')
            .eq('home_id', homeId)
            .eq('status', 'pending')
            .order('period_date')
            .order('id'),
        )
      : Promise.resolve([]),
    tab === 'history' ? readExpenseActivity(db, homeId, page) : Promise.resolve([]),
    typeof search.shopping === 'string'
      ? readRows(
          db
            .from('shopping_list_expense_links')
            .select('*')
            .eq('home_id', homeId)
            .eq('shopping_list_id', search.shopping)
            .order('shopping_list_id'),
        )
      : Promise.resolve([]),
    typeof search.shopping === 'string'
      ? db
          .from('shopping_lists')
          .select('*')
          .eq('home_id', homeId)
          .eq('id', search.shopping)
          .maybeSingle()
      : Promise.resolve(null),
    tab === 'expenses' ? readCategoryTotals(db, homeId, category) : Promise.resolve([]),
    db.rpc('expense_balances', { target: homeId }),
  ]);
  const expenseIds = expenses.map((e) => e.id);
  const [splits, receipts, settled] = expenseIds.length
    ? await Promise.all([
        readRows(
          db
            .from('expense_splits')
            .select('*')
            .eq('home_id', homeId)
            .in('expense_id', expenseIds)
            .order('expense_id')
            .order('user_id'),
        ),
        readRows(
          db
            .from('expense_attachments')
            .select('*')
            .eq('home_id', homeId)
            .in('expense_id', expenseIds)
            .order('id'),
        ),
        db.rpc('settled_expense_ids', { target: homeId, items: expenseIds }),
      ])
    : [[], [], null];
  if (settled?.error) throw new Error('expense_settlements_read_failed');
  const settledIds = new Set(settled?.data ?? []);
  const pageTotal = expenses.reduce((sum, expense) => sum + BigInt(expense.amount), 0n);
  const summary = summarizeCategories(categoryTotals);
  const hasNext = [expenses, payments, recurring, occurrences, events].some(
    (rows) => rows.length === 50,
  );
  if (balanceResult.error) throw new Error('expense_balance_read_failed');
  const balances = balanceResult.data;
  const me = balances.find((b) => b.user_id === user.id)?.balance ?? '0',
    suggestions = suggestPayments(balances),
    people = members.map((m) => ({ id: m.user_id, name: m.profiles?.name ?? 'Roomie' }));
  const avatarPaths = new Map(members.map((m) => [m.user_id, m.profiles?.avatar_path]));
  const avatars =
    tab === 'balances' ? await signedImages('avatars', [...avatarPaths.values()]) : null;
  const avatar = (userId: string, name: string) => (
    <PersonAvatar name={name} url={avatars?.get(avatarPaths.get(userId) ?? '')} />
  );
  const props = {
    homeId,
    currency: home.currency,
    locale,
    today,
    userId: user.id,
    members: people,
  };
  const date = (d: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(d + 'T12:00:00Z'),
    );
  // Rows skip the year while it is the current one.
  const shortDate = (d: string) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: d.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
      timeZone: 'UTC',
    }).format(new Date(d + 'T12:00:00Z'));
  const timestamp = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: home.timezone,
    }).format(new Date(value));
  // Only accept a suggestion that still matches the current ledger. URL parameters
  // never authorize a payment; the existing action/RPC validates the submitted form.
  const suggestedPayment =
    search.create === 'payment'
      ? suggestions.find(
          (p) =>
            p.from === search.sender && p.to === search.recipient && p.amount === search.amount,
        )
      : undefined;
  let initial: ExpenseBody | undefined;
  let shoppingList: string | undefined;
  let shoppingError = false;
  if (shoppingListResult) {
    if (
      shoppingListResult.error ||
      !shoppingListResult.data?.completed_at ||
      shoppingListResult.data.deleted_at ||
      links.some((l) => l.shopping_list_id === search.shopping)
    )
      shoppingError = true;
    else {
      shoppingList = shoppingListResult.data.id;
      initial = {
        title: shoppingListResult.data.name,
        amount: '',
        date: today,
        payer: user.id,
        category: inferCategory(shoppingListResult.data.name),
        split_mode: 'equal',
        participants: people.map((p) => ({ user_id: p.id, weight: '1' })),
      };
    }
  }
  return (
    <div className="stack expenses">
      <PageHeader
        title={t.title}
        action={
          <ExpensesOptions homeId={homeId} locale={locale} tab={tab}>
            <ActionForm
              action={financeAction.bind(null, homeId, 'generate')}
              label={t.generate}
              pendingLabel={t.saving}
              secondary
            />
          </ExpensesOptions>
        }
        tabs={<ExpensesNav homeId={homeId} locale={locale} tab={tab} />}
      />
      <p className="expense-balance row wrap">
        <span className="sr-only">{t.balance}: </span>
        <strong
          className={
            BigInt(me) > 0n ? 'tone-positive' : BigInt(me) < 0n ? 'tone-debt' : 'tone-money'
          }
        >
          {BigInt(me) === 0n
            ? t.zero
            : `${BigInt(me) > 0n ? t.owed : t.owe} ${formatMoney(BigInt(me) < 0n ? -BigInt(me) : me, home.currency, locale)}`}
        </strong>
        <span className="badge">{home.currency}</span>
      </p>
      {tab === 'expenses' && (
        <>
          <CreatePanel
            id="new-expense"
            title={shoppingList ? t.shopping : t.newExpense}
            closeLabel={ui.closePanel}
            presentation="sheet"
            defaultOpen={Boolean(shoppingList || shoppingError || search.create === 'expense')}
          >
            {shoppingError ? (
              <p className="notice error">{t.listIncomplete}</p>
            ) : (
              <ExpenseForm
                {...props}
                id={crypto.randomUUID()}
                initial={initial}
                shoppingList={shoppingList}
              />
            )}
          </CreatePanel>
          <div className="expense-tools">
            <CategoryFilter key={category ?? 'all'} action={base}>
              <input type="hidden" name="tab" value="expenses" />
              <label>
                <span className="sr-only">{t.categoryFilter}</span>
                <select
                  name="category"
                  defaultValue={category ?? ''}
                  aria-describedby="category-filter-help"
                >
                  <option value="">{t.allCategories}</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {categoryNames[locale][c]}
                    </option>
                  ))}
                </select>
              </label>
              <span id="category-filter-help" className="sr-only">
                {t.categoryFilterHelp}
              </span>
              <noscript>
                <button className="button secondary" type="submit">
                  {t.applyFilter}
                </button>
              </noscript>
              {category && (
                <Link className="text-link" href={base}>
                  {t.clearFilter}
                </Link>
              )}
            </CategoryFilter>
            <SectionDisclosure
              title={`${t.total}: ${formatMoney(summary.total, home.currency, locale)}`}
              id="category-summary"
              kind="chart"
            >
              <h2>{t.categorySummary}</h2>
              <p>{t.categorySummaryHelp}</p>
              <p>
                {t.listedTotal}:{' '}
                <strong>{formatMoney(summary.total, home.currency, locale)}</strong>
              </p>
              {pageTotal !== summary.total && (
                <p>
                  {t.pageTotal}: <strong>{formatMoney(pageTotal, home.currency, locale)}</strong>
                </p>
              )}
              {!summary.categories.length && <p>{t.empty}</p>}
              <CategorySummary summary={summary} currency={home.currency} locale={locale} />
            </SectionDisclosure>
          </div>
          {!expenses.some((e) => !e.deleted_at) && <EmptyState title={t.empty} />}
          {expenses.some((e) => !e.deleted_at) && (
            <div className="panel row-list">
              {expenses
                .filter((e) => !e.deleted_at)
                .map((e) => (
                  <section key={e.id} id={`expense-${e.id}`}>
                    <details className="expense-row">
                      <summary>
                        <CategoryIcon category={e.category} locale={locale} />
                        <div className="row-main">
                          <h2>{e.title}</h2>
                          <p>
                            {t.paidBy}: {e.payer_name} · {shortDate(e.expense_date)}
                          </p>
                        </div>
                        <div className="row-side">
                          <strong className="tone-money">
                            {formatMoney(e.amount, e.currency, locale)}
                          </strong>
                          {/* PA 4287: settled once a later payment links its parties, or
                          when nobody but the payer shares it. */}
                          {settledIds.has(e.id) ||
                          !splits.some(
                            (s) => s.expense_id === e.id && s.user_id !== e.payer && s.amount > 0,
                          ) ? (
                            <span className="badge completed">
                              <span className="sr-only">{t.paymentStatus}: </span>
                              {t.statusSettled}
                            </span>
                          ) : (
                            <span className="badge pending">
                              <span className="sr-only">{t.paymentStatus}: </span>
                              {t.statusPending}
                            </span>
                          )}
                        </div>
                      </summary>
                      <div className="row-body">
                        <div className="section-heading options-heading">
                          <h3>{t.details}</h3>
                          <OptionsMenu label={`${e.title}: ${t.options}`}>
                            <details>
                              <summary>{t.edit}</summary>
                              {settledIds.has(e.id) ? (
                                <p role="alert" className="notice error">
                                  {t.settledExpense}
                                </p>
                              ) : (
                                <ExpenseForm
                                  {...props}
                                  id={e.id}
                                  version={e.version}
                                  initial={bodyFor(e, splits)}
                                  members={[
                                    ...people,
                                    ...splits
                                      .filter(
                                        (s) =>
                                          s.expense_id === e.id &&
                                          !people.some((p) => p.id === s.user_id),
                                      )
                                      .map((s) => ({
                                        id: s.user_id,
                                        name: `${s.user_name} · ${t.former}`,
                                      })),
                                    ...(!people.some((p) => p.id === e.payer) &&
                                    !splits.some(
                                      (s) => s.expense_id === e.id && s.user_id === e.payer,
                                    )
                                      ? [{ id: e.payer, name: `${e.payer_name} · ${t.former}` }]
                                      : []),
                                  ]}
                                />
                              )}
                            </details>
                            <details>
                              <summary>{t.delete}</summary>
                              {settledIds.has(e.id) ? (
                                <p role="alert" className="notice error">
                                  {t.settledExpense}
                                </p>
                              ) : (
                                <ActionForm
                                  action={financeAction.bind(null, homeId, 'delete')}
                                  label={t.delete}
                                  pendingLabel={t.saving}
                                  danger
                                >
                                  <input type="hidden" name="id" value={e.id} />
                                  <input type="hidden" name="version" value={e.version} />
                                  <label className="checkbox">
                                    <input type="checkbox" name="confirm" required />
                                    {t.confirmDelete}
                                  </label>
                                </ActionForm>
                              )}
                            </details>
                          </OptionsMenu>
                        </div>
                        <p>
                          <CategoryLabel category={e.category} locale={locale} /> ·{' '}
                          {date(e.expense_date)}
                        </p>
                        <ul>
                          {splits
                            .filter((s) => s.expense_id === e.id)
                            .map((s) => (
                              <li key={s.user_id}>
                                {s.user_name}: {formatMoney(s.amount, e.currency, locale)}
                              </li>
                            ))}
                        </ul>
                        {receipts
                          .filter((r) => r.expense_id === e.id)
                          .map((r) => (
                            <p key={r.id}>
                              <Link
                                href={`${base}/receipt/${r.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {t.download}
                              </Link>
                            </p>
                          ))}
                      </div>
                    </details>
                  </section>
                ))}
            </div>
          )}
        </>
      )}
      {tab === 'balances' && (
        <>
          <CreatePanel
            title={t.recordPayment}
            closeLabel={ui.closePanel}
            presentation="sheet"
            key={
              suggestedPayment
                ? `${suggestedPayment.from}-${suggestedPayment.to}-${suggestedPayment.amount}`
                : 'manual-payment'
            }
            id="record-payment"
            defaultOpen={search.create === 'payment'}
          >
            <ActionForm
              action={financeAction.bind(null, homeId, 'payment')}
              label={t.recordPayment}
              pendingLabel={t.saving}
            >
              <input type="hidden" name="id" value={crypto.randomUUID()} />
              <label>
                {t.sender}
                <select name="sender" defaultValue={suggestedPayment?.from ?? user.id}>
                  {balances
                    .filter((b) => b.active || BigInt(b.balance) < 0n)
                    .map((b) => (
                      <option key={b.user_id} value={b.user_id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {t.recipient}
                <select
                  name="recipient"
                  defaultValue={
                    suggestedPayment?.to ??
                    suggestions.find((s) => s.from === user.id)?.to ??
                    balances.find((b) => b.user_id !== user.id)?.user_id
                  }
                >
                  {balances
                    .filter((b) => b.active || BigInt(b.balance) > 0n)
                    .map((b) => (
                      <option key={b.user_id} value={b.user_id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {t.amount}
                <input
                  name="amount"
                  inputMode="decimal"
                  defaultValue={
                    suggestedPayment
                      ? decimal(suggestedPayment.amount, currencyScale(home.currency))
                      : undefined
                  }
                  required
                />
              </label>
              <label>
                {t.date}
                <input name="date" type="date" defaultValue={today} required />
              </label>
            </ActionForm>
          </CreatePanel>
          <section className="panel">
            <h2>{t.balances}</h2>
            <ul className="money-list">
              {balances.map((b) => (
                <li key={b.user_id}>
                  {avatar(b.user_id, b.name)}
                  <span>
                    {b.name}
                    {b.active ? '' : ` · ${t.former}`}
                  </span>
                  <strong
                    className={
                      BigInt(b.balance) > 0n
                        ? 'tone-positive'
                        : BigInt(b.balance) < 0n
                          ? 'tone-debt'
                          : 'tone-zero'
                    }
                  >
                    {formatMoney(b.balance, home.currency, locale)}
                  </strong>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel">
            <h2>{t.suggestions}</h2>
            <p>{t.suggestionHelp}</p>
            <ul className="money-list">
              {suggestions.map((p) => {
                const from = balances.find((b) => b.user_id === p.from)?.name ?? '',
                  to = balances.find((b) => b.user_id === p.to)?.name ?? '';
                return (
                  <li key={`${p.from}-${p.to}`} className="money-transfer">
                    <span className="avatar-pair">
                      {avatar(p.from, from)}
                      {avatar(p.to, to)}
                    </span>
                    <span>
                      {from} → {to}
                    </span>
                    <strong>{formatMoney(p.amount, home.currency, locale)}</strong>
                    <Link
                      className="button secondary"
                      href={`${base}?tab=balances&create=payment&sender=${p.from}&recipient=${p.to}&amount=${p.amount}#record-payment`}
                    >
                      {t.registerSuggested}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
          <SectionDisclosure
            title={t.payments}
            kind="history"
            id="payment-history"
            defaultOpen={page > 0 || search.payments === 'history'}
          >
            {!payments.length && <p>{t.noPayments}</p>}
            {payments.map((p) => (
              <p key={p.id}>
                {date(p.payment_date)} · {p.from_name} → {p.to_name}:{' '}
                {formatMoney(p.amount, p.currency, locale)}
              </p>
            ))}
          </SectionDisclosure>
        </>
      )}
      {tab === 'recurring' && (
        <>
          <p>{t.recurrenceHelp}</p>
          {generated.data.more && <p className="notice">{t.more}</p>}
          <CreatePanel
            title={t.newRecurring}
            closeLabel={ui.closePanel}
            presentation="sheet"
            id="new-recurring"
            defaultOpen={search.create === 'recurring'}
          >
            <ExpenseForm {...props} operation="recurring" id={crypto.randomUUID()} />
          </CreatePanel>
          {occurrences
            .filter((i) => i.status === 'pending')
            .map((i) => (
              <PendingOccurrence key={i.id} occurrence={i} currency={home.currency} locale={locale}>
                <ExpenseForm
                  {...props}
                  operation="confirm"
                  id={i.id}
                  initial={{
                    ...i.template,
                    amount: i.recurrence_kind === 'variable' ? '' : i.template.amount,
                    payer: people.some((p) => p.id === i.template.payer)
                      ? i.template.payer
                      : user.id,
                    participants: i.template.participants.filter((p) =>
                      people.some((m) => m.id === p.user_id),
                    ),
                  }}
                />
              </PendingOccurrence>
            ))}
          {recurring.map((r) => (
            <details className="panel" key={r.id} id={`recurring-${r.id}`}>
              {/* PA 4286: name, amount (or variable), frequency and next date without opening it. */}
              <summary>
                <strong>{r.template.title}</strong>{' '}
                <span className={r.active ? 'badge recurring' : 'badge cancelled'}>
                  {r.active ? t.active : t.inactive}
                </span>
                <span className="recurring-meta">
                  <span className="tone-money">
                    {r.kind === 'variable' || !r.template.amount
                      ? t.variable
                      : formatMoney(r.template.amount, home.currency, locale)}
                  </span>{' '}
                  ·{' '}
                  {r.frequency === 'weekly'
                    ? t.everyWeek
                    : r.every_n === 1
                      ? t.everyMonth
                      : t.everyMonths.replace('{n}', String(r.every_n))}{' '}
                  · {t.next}: {date(r.next_date)}
                </span>
              </summary>
              {(!people.some((p) => p.id === r.template.payer) ||
                !r.template.participants.some((p) => people.some((m) => m.id === p.user_id))) && (
                <p className="notice">{t.recurringNeedsMembers}</p>
              )}
              <ExpenseForm
                key={r.version}
                {...props}
                operation="recurring"
                id={r.id}
                version={r.version}
                recurring={r}
                initial={r.template}
              />
              <ConfirmDelete
                action={financeAction.bind(null, homeId, 'delete_recurring')}
                label={t.deleteRecurring}
                prompt={t.confirmDeleteRecurring}
                confirmLabel={t.confirmDeletion}
                cancelLabel={ui.cancel}
                pendingLabel={t.saving}
              >
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="version" value={r.version} />
                <input type="hidden" name="confirm" value="on" />
              </ConfirmDelete>
            </details>
          ))}
        </>
      )}
      {tab === 'history' && (
        <section className="panel">
          <h2>{t.audit}</h2>
          <p>{t.deletedHelp}</p>
          {!events.length && <p>{t.noHistory}</p>}
          {events.map((e) =>
            e.kind === 'payment' ? (
              <p key={`payment-${e.id}`}>
                <time dateTime={e.recorded_at}>{timestamp(e.recorded_at)}</time> ·{' '}
                {t.paymentRecorded} · {e.payload.from_name} → {e.payload.to_name}:{' '}
                {formatMoney(e.payload.amount, e.payload.currency, locale)} · {t.date}:{' '}
                {date(e.payload.payment_date)} · {e.payload.created_by_name}
              </p>
            ) : (
              <details key={`revision-${e.id}`}>
                <summary>
                  <time dateTime={e.recorded_at}>{timestamp(e.recorded_at)}</time> ·{' '}
                  {(e.payload.snapshot as unknown as { expense: Expense }).expense.title} ·{' '}
                  {t.version} {e.payload.revision} · {e.payload.actor_name}
                </summary>
                <ExpenseRevision snapshot={e.payload.snapshot} locale={locale} />
              </details>
            ),
          )}
        </section>
      )}
      <nav className="row wrap" aria-label={t.pages}>
        {page > 0 && (
          <Link
            className="button secondary"
            href={`${base}?tab=${tab}&page=${page - 1}${tab === 'expenses' && category ? `&category=${category}` : ''}${tab === 'balances' ? '&payments=history#payment-history' : ''}`}
          >
            {t.previousPage}
          </Link>
        )}
        {hasNext && (
          <Link
            className="button secondary"
            href={`${base}?tab=${tab}&page=${page + 1}${tab === 'expenses' && category ? `&category=${category}` : ''}${tab === 'balances' ? '&payments=history#payment-history' : ''}`}
          >
            {t.nextPage}
          </Link>
        )}
      </nav>
    </div>
  );
}
