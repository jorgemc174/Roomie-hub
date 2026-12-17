import { ConfirmDelete } from '../src/components/ui/confirm-delete';
import { HomeSections } from '../src/components/navigation';
import { CategoryFilter } from '../src/features/expenses/category-filter';
import {
  CategoryIcon,
  CategoryLabel,
  CategorySummary,
} from '../src/features/expenses/category-summary';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { createElement, Suspense, type ReactNode } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import Link from 'next/link';
import * as lucide from 'lucide-react';
import { CalendarDays, ListChecks, Wallet } from 'lucide-react';
import * as eventArt from '../src/components/ui/event-art';
import { avatarInitials } from '../src/lib/profile-validation';
import { PageHeader } from '../src/components/ui/page-header';
import { CreatePanel } from '../src/components/ui/create-panel';
import { EmptyState } from '../src/components/ui/empty-state';
import { OptionsMenu } from '../src/components/ui/options-menu';
import { SectionDisclosure } from '../src/components/section-disclosure';
import { PersonAvatar } from '../src/components/person-avatar';
import * as expensesNav from '../src/features/expenses/nav';
import { PendingOccurrence } from '../src/features/expenses/pending-occurrence';
import {
  readExpenseActivity,
  readCategoryTotals,
  type ExpenseActivity,
} from '../src/features/expenses/activity';
import * as money from '../src/features/expenses/money';
import * as messages from '../src/features/expenses/messages';
import { calendarMessages } from '../src/features/calendar/messages';
import { organizationMessages } from '../src/features/organization/messages';
import { homeDate } from '../src/lib/timezones';
import { es, en, type Locale } from '../src/lib/i18n/dictionaries';

// Render the actual async Server Components with explicit read/action dependencies.
// No Supabase credentials, business writes, or Next server are needed for these layout regressions.
async function component<T>(file: string, dependencies: Record<string, unknown>): Promise<T> {
  const { outputText } = ts.transpileModule(await readFile(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: false,
    },
  });
  const exports = {};
  vm.runInNewContext(
    outputText,
    {
      exports,
      crypto,
      require: (name: string) => {
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
        return dependencies[name];
      },
    },
    { filename: file },
  );
  return exports as T;
}

function reads(tables: Record<string, unknown[]>, failed?: string) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  return {
    calls,
    from(table: string) {
      let category: unknown;
      const query = {
        select(...args: unknown[]) {
          return record('select', args);
        },
        eq(...args: unknown[]) {
          if (args[0] === 'category') category = args[1];
          return record('eq', args);
        },
        is(...args: unknown[]) {
          return record('is', args);
        },
        in(...args: unknown[]) {
          return record('in', args);
        },
        not(...args: unknown[]) {
          return record('not', args);
        },
        lte(...args: unknown[]) {
          return record('lte', args);
        },
        gte(...args: unknown[]) {
          return record('gte', args);
        },
        order(...args: unknown[]) {
          return record('order', args);
        },
        range(...args: unknown[]) {
          return record('range', args);
        },
        limit(...args: unknown[]) {
          return record('limit', args);
        },
        then(
          resolve: (value: {
            data: unknown[];
            count: number;
            error: null | { code: string };
          }) => unknown,
        ) {
          return Promise.resolve(
            resolve({
              data: (tables[table] ?? []).filter(
                (r) => category === undefined || (r as { category?: string }).category === category,
              ),
              count: tables[table]?.length ?? 0,
              error: failed === table ? { code: 'READ_FAILED' } : null,
            }),
          );
        },
      };
      function record(method: string, args: unknown[]) {
        calls.push({ table, method, args });
        return query;
      }
      return query;
    },
  };
}

async function organizationSummary(locale: Locale) {
  const { OrganizationSummary } = await component<{
    OrganizationSummary: (props: { homeId: string }) => Promise<ReactNode>;
  }>('src/features/organization/summary.tsx', {
    'lucide-react': { ListChecks },
    'next/link': { default: Link },
    '@/lib/data': {
      requireUser: async () => ({
        user: { id: 'me' },
        db: reads({
          chore_instances: [{ id: 'task', deadline_at: '2020-01-01T12:00:00Z' }],
          shopping_items: [{ id: 'item' }],
        }),
      }),
      getHome: async () => ({ timezone: 'Europe/Madrid' }),
    },
    '@/lib/timezones': { homeDate },
    '@/lib/i18n/server': { i18n: async () => ({ locale }) },
    './messages': { organizationMessages },
    './read-rows': { readRows: async (query: PromiseLike<unknown>) => await query },
  });
  return await OrganizationSummary({ homeId: 'test' });
}

test('Home prioritizes operational summaries, keeps one tasks/shopping destination and a secondary invitation in es/en', async () => {
  for (const locale of ['es', 'en'] as const) {
    const t = locale === 'es' ? es : en;
    const org = organizationMessages(locale);
    const summary = await organizationSummary(locale);
    const { ExpenseSummary } = await component<{
      ExpenseSummary: (props: { homeId: string }) => Promise<ReactNode>;
    }>('src/features/expenses/summary.tsx', {
      'lucide-react': { Wallet },
      'next/link': { default: Link },
      '@/lib/data': {
        getHome: async () => ({ currency: 'EUR' }),
        requireUser: async () => ({
          user: { id: 'me' },
          db: { rpc: async () => ({ data: [], error: null }) },
        }),
      },
      '@/lib/i18n/server': { i18n: async () => ({ locale }) },
      './messages': messages,
      './money': money,
      './activity': { readExpenseActivity, readCategoryTotals },
    });
    const expenseSummary = await ExpenseSummary({ homeId: 'test' });
    const { default: HomePage } = await component<{
      default: (props: { params: Promise<{ homeId: string }> }) => Promise<ReactNode>;
    }>('src/app/(workspace)/homes/[homeId]/page.tsx', {
      react: { Suspense },
      '@/components/ui/page-header': { PageHeader },
      '@/components/navigation': { HomeSections },
      '@/components/home-members': { HomeMembers: () => null },
      '@/features/organization/summary': { OrganizationSummary: () => summary },
      '@/features/expenses/summary': {
        ExpenseSummary: () => expenseSummary,
      },
      '@/features/community/summary': {
        CommunitySummary: () => createElement('p', null, 'Own points'),
      },
      '@/components/ui/upcoming-event': {
        UpcomingEvent: () => createElement('p', null, t.nextEvent),
      },
      '@/components/recent-activity': {
        RecentActivity: () => createElement('p', null, t.recentActivity),
      },
      'next/link': { default: Link },
      'lucide-react': { UserPlus: () => null, ArrowUpRight: () => null, House: () => null },
      '@/lib/data': {
        getHome: async () => ({ name: 'Shared home', image_path: null }),
        getProfile: async () => ({ name: 'María' }),
        getMembers: async () => [],
        requireUser: async () => ({ user: { id: 'me' } }),
        signedImage: async () => null,
      },
      '@/lib/i18n/server': { i18n: async () => ({ locale, t }) },
    });
    const html = renderToStaticMarkup(
      await HomePage({ params: Promise.resolve({ homeId: 'test' }) }),
    );
    // The section directory repeats main destinations; summaries retain one operational link each.
    const summaries = html.slice(html.indexOf('class="dashboard-summaries"'));
    const links = Array.from(summaries.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/g), (m) => m[1]);
    assert.equal(links.filter((href) => href === '/homes/test/community?tab=tasks').length, 1);
    assert.equal(links.filter((href) => href === '/homes/test/expenses?tab=shopping').length, 1);
    assert.ok(!links.some((href) => href.includes('create=task')));
    assert.ok(html.includes(org.pendingTasks));
    assert.ok(html.includes(org.overdueTasks));
    assert.ok(html.indexOf(org.pendingTasks) < html.indexOf('create=expense'));
    const invite = html.match(/<a[^>]+href="\/homes\/test\/settings#invitation"[^>]*>/)?.[0];
    assert.ok(invite);
    assert.ok(invite.includes('class="text-link home-invitation"'));
    assert.ok(!invite.includes('button'));
    assert.ok(!html.includes('ranking'));
    assert.ok(!html.includes('ui-quick-actions'));
    assert.equal(links.filter((href) => href.includes('create=expense')).length, 1);
    const balancePanel = html.slice(html.indexOf('<section class="panel balance-panel"'));
    assert.ok(balancePanel.slice(0, balancePanel.indexOf('</section>')).includes('create=expense'));
    assert.ok(!html.includes(t.workspaceBody));
    // PA 4376: recent activity follows the summary cards, before the housemates.
    assert.ok(html.includes(t.recentActivity));
    assert.ok(html.indexOf(t.recentActivity) > html.indexOf('class="dashboard-summaries"'));
  }
});

test('PA 4376: recent activity merges the newest home events with who and when, linking to each section', async () => {
  const { History } = await import('lucide-react');
  for (const locale of ['es', 'en'] as const) {
    const t = locale === 'es' ? es : en;
    for (const mode of ['populated', 'empty', 'error'] as const) {
      const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
      const db = reads(
        mode === 'empty'
          ? {}
          : {
              expenses: [
                {
                  id: 'e1',
                  title: 'Internet',
                  amount: 3990,
                  currency: 'EUR',
                  created_by_name: 'Ana',
                  created_at: minutesAgo(5),
                },
              ],
              settlements: [
                {
                  id: 's1',
                  from_name: 'Pablo',
                  to_name: 'Ana',
                  amount: 1000,
                  currency: 'EUR',
                  created_at: minutesAgo(600),
                },
              ],
              chore_instances: [
                {
                  id: 'c1',
                  task_name: 'Cocina',
                  completed_by_name: 'Lucía',
                  completed_at: minutesAgo(1),
                },
              ],
              reservations: [
                {
                  id: 'r1',
                  resource_name: 'Lavadora',
                  title: '',
                  created_by_name: 'Carlos',
                  created_at: minutesAgo(3000),
                  starts_at: '2040-01-01T12:30:00Z',
                },
              ],
              activities: [
                {
                  id: 'a1',
                  title: 'Cena',
                  created_by_name: 'Ana',
                  created_at: minutesAgo(30),
                  starts_at: '2040-02-01T19:00:00Z',
                },
              ],
            },
        mode === 'error' ? 'settlements' : undefined,
      );
      const { RecentActivity, latestActivity } = await component<{
        RecentActivity: (props: { homeId: string }) => Promise<ReactNode>;
        latestActivity: (items: { id: string; at: string }[], limit?: number) => { id: string }[];
      }>('src/components/recent-activity.tsx', {
        'lucide-react': { History },
        'next/link': { default: Link },
        '@/lib/data': {
          getHome: async () => ({ timezone: 'Europe/Madrid' }),
          requireUser: async () => ({ db }),
        },
        '@/lib/i18n/server': { i18n: async () => ({ locale, t }) },
        '@/lib/timezones': { homeDate },
        '@/features/expenses/money': money,
      });
      const html = renderToStaticMarkup(await RecentActivity({ homeId: 'test' }));
      assert.ok(html.includes(t.recentActivity));
      if (mode === 'populated') {
        const order = ['Cocina', 'Internet', 'Cena', 'Pablo', 'Lavadora'].map((x) =>
          html.indexOf(x),
        );
        assert.ok(order.every((i) => i > 0));
        assert.deepEqual(
          [...order].sort((a, b) => a - b),
          order,
        );
        assert.ok(html.includes('Lucía'));
        assert.ok(html.includes('href="/homes/test/expenses#expense-e1"'));
        assert.ok(html.includes('href="/homes/test/community?tab=tasks&amp;view=all"'));
        assert.ok(html.includes('?month=2040-01&amp;day=2040-01-01'));
        assert.ok(html.includes('payments=history#payment-history'));
        assert.equal((html.match(/<time /g) ?? []).length, 5);
      } else if (mode === 'empty') {
        assert.ok(html.includes(t.recentActivityEmpty));
      } else {
        assert.ok(html.includes('role="alert"'));
        assert.ok(!html.includes('Internet'));
      }
      // Bounded reads only: every source is filtered by home and limited.
      for (const table of [
        'expenses',
        'settlements',
        'chore_instances',
        'reservations',
        'activities',
      ])
        assert.ok(
          db.calls.some((c) => c.table === table && c.method === 'limit' && c.args[0] === 6) &&
            db.calls.some(
              (c) =>
                c.table === table &&
                c.method === 'eq' &&
                c.args[0] === 'home_id' &&
                c.args[1] === 'test',
            ),
        );
      const many = Array.from({ length: 9 }, (_, i) => ({
        id: `x${i}`,
        at: new Date(2040, 0, 1 + i).toISOString(),
      }));
      // Arrays from the VM context have another prototype: compare their contents.
      assert.equal(
        latestActivity(many)
          .map((x) => x.id)
          .join(),
        'x8,x7,x6,x5,x4,x3',
      );
    }
  }
});

test('next event prefers shared plans over bookings, uses the home timezone, and handles empty/failed reads', async () => {
  for (const locale of ['es', 'en'] as const) {
    const t = locale === 'es' ? es : en;
    for (const mode of ['plan', 'booking', 'empty', 'error'] as const) {
      const db = reads(
        mode === 'empty'
          ? {}
          : {
              reservations: [
                {
                  id: 'r',
                  title: 'Laundry',
                  resource_name: 'Washer',
                  starts_at: '2040-01-01T12:30:00Z',
                },
              ],
              ...(mode !== 'booking' && {
                activities: [
                  {
                    id: 'a',
                    title: 'Christmas dinner',
                    location: 'Living room',
                    starts_at: '2040-01-01T13:30:00Z',
                  },
                ],
              }),
              activity_members: [{ user_id: 'u', user_name: 'Nerea Gil' }],
            },
        mode === 'error' ? 'activities' : undefined,
      );
      const { UpcomingEvent } = await component<{
        UpcomingEvent: (props: { homeId: string }) => Promise<ReactNode>;
      }>('src/components/ui/upcoming-event.tsx', {
        'lucide-react': lucide,
        'next/link': { default: Link },
        '@/lib/data': {
          getHome: async () => ({ timezone: 'Pacific/Auckland' }),
          getMembers: async () => [],
          requireUser: async () => ({ db }),
          signedImages: async () => new Map(),
        },
        '@/lib/profile-validation': { avatarInitials },
        './event-art': eventArt,
        '@/lib/i18n/server': { i18n: async () => ({ locale, t }) },
        '@/lib/timezones': { homeDate },
        '@/features/calendar/messages': { calendarMessages },
      });
      const html = renderToStaticMarkup(await UpcomingEvent({ homeId: 'test' }));
      assert.equal((html.match(/<a\b/g) ?? []).length, 1);
      if (mode === 'plan') {
        assert.ok(html.includes('Christmas dinner'));
        assert.ok(html.includes('event-festive'));
        assert.ok(html.includes('Living room'));
        assert.ok(html.includes(t.eventGoing.replace('{count}', '1')));
        assert.ok(html.includes('NG'));
        assert.ok(!html.includes('Laundry'));
        assert.ok(html.includes('?month=2040-01&amp;day=2040-01-02'));
      } else if (mode === 'booking') {
        assert.ok(html.includes('Washer · Laundry'));
        assert.ok(html.includes('?month=2040-01&amp;day=2040-01-02'));
      } else if (mode === 'empty') {
        assert.ok(html.includes(t.noUpcomingEvents));
      } else {
        assert.ok(html.includes('role="alert"'));
        assert.ok(!html.includes('Laundry'));
        assert.ok(!html.includes(t.noUpcomingEvents));
      }
      for (const table of ['reservations', 'activities']) {
        assert.ok(
          db.calls.some(
            (c) =>
              c.table === table &&
              c.method === 'eq' &&
              c.args[0] === 'home_id' &&
              c.args[1] === 'test',
          ),
        );
        assert.ok(
          db.calls.some(
            (c) => c.table === table && c.method === 'is' && c.args[0] === 'cancelled_at',
          ),
        );
        assert.ok(
          db.calls.some(
            (c) => c.table === table && c.method === 'gte' && c.args[0] === 'starts_at',
          ),
        );
        assert.ok(
          db.calls.some((c) => c.table === table && c.method === 'limit' && c.args[0] === 1),
        );
      }
    }
  }
});

async function expensesPage(
  locale: Locale,
  search: Record<string, string>,
  balance = '1250',
  empty = false,
  activity: ExpenseActivity[] = [],
  settled: string[] = [],
) {
  const db = {
    ...reads({
      expenses: empty
        ? []
        : [
            {
              id: 'rent',
              title: 'Monthly rent',
              amount: 5000,
              currency: 'EUR',
              expense_date: '2026-11-01',
              payer: 'me',
              payer_name: 'Pat',
              category: 'rent',
              version: 1,
              deleted_at: null,
            },
            {
              id: 'expense',
              title: 'Groceries',
              amount: 2500,
              currency: 'EUR',
              expense_date: '2026-11-01',
              payer: 'me',
              payer_name: 'Pat',
              category: 'groceries',
              version: 2,
              deleted_at: null,
            },
          ],
      expense_splits: [
        { expense_id: 'expense', user_id: 'me', user_name: 'Pat', amount: 1250, weight: 1 },
        { expense_id: 'rent', user_id: 'me', user_name: 'Pat', amount: 2500, weight: 1 },
        { expense_id: 'rent', user_id: 'other', user_name: 'Sam', amount: 2500, weight: 1 },
      ],
      recurring_expenses: [
        {
          id: 'internet',
          kind: 'fixed',
          frequency: 'monthly',
          every_n: 1,
          next_date: '2026-12-15',
          active: true,
          version: 1,
          template: { title: 'Internet', amount: '3990', payer: 'me', participants: [] },
        },
        {
          id: 'power',
          kind: 'variable',
          frequency: 'monthly',
          every_n: 2,
          next_date: '2027-01-10',
          active: true,
          version: 1,
          template: { title: 'Power', amount: '', payer: 'me', participants: [] },
        },
        {
          id: 'cleaning',
          kind: 'fixed',
          frequency: 'weekly',
          every_n: 1,
          next_date: '2026-12-09',
          active: false,
          version: 1,
          template: { title: 'Cleaning', amount: '2000', payer: 'me', participants: [] },
        },
      ],
      expense_attachments: [{ id: 'receipt', expense_id: 'expense' }],
      settlements: [
        {
          id: 'payment',
          payment_date: '2026-11-01',
          created_at: '2026-11-01T12:00:00Z',
          from_name: 'Sam',
          to_name: 'Pat',
          amount: 1250,
          currency: 'EUR',
        },
      ],
      recurring_expense_instances: [
        {
          id: 'due',
          status: 'pending',
          period_date: '2026-11-01',
          recurrence_kind: 'variable',
          template: {
            title: 'Utilities',
            amount: '',
            payer: 'me',
            participants: [{ user_id: 'me', weight: '1' }],
          },
        },
      ],
    }),
    rpc: async (name: string, args?: { selected_category?: string }) => ({
      error: null,
      data:
        name === 'expense_category_totals'
          ? (empty
              ? []
              : [
                  { category: 'rent', amount: '5000' },
                  { category: 'groceries', amount: '2500' },
                ]
            ).filter((r) => !args?.selected_category || r.category === args.selected_category)
          : name === 'expense_activity'
            ? activity
            : name === 'expense_balances'
              ? [
                  { user_id: 'me', name: 'Pat', active: true, balance },
                  {
                    user_id: 'other',
                    name: 'Sam',
                    active: true,
                    balance: (-BigInt(balance)).toString(),
                  },
                ]
              : name === 'settled_expense_ids'
                ? settled
                : { more: true },
    }),
  };
  const action = () => Promise.resolve({});
  const { ExpensesPage } = await component<{
    ExpensesPage: (props: { homeId: string; search: Record<string, string> }) => Promise<ReactNode>;
  }>('src/features/expenses/page.tsx', {
    '@/components/ui/create-panel': { CreatePanel },
    '@/components/ui/confirm-delete': { ConfirmDelete },
    '@/components/ui/empty-state': { EmptyState },
    './nav': expensesNav,
    '@/components/ui/options-menu': { OptionsMenu },
    '@/components/ui/page-header': { PageHeader },
    './pending-occurrence': { PendingOccurrence },
    '@/components/section-disclosure': { SectionDisclosure },
    '@/components/person-avatar': { PersonAvatar },
    'next/link': { default: Link },
    '@/lib/data': {
      getHome: async () => ({ currency: 'EUR', timezone: 'Europe/Madrid' }),
      getMembers: async () => [
        { user_id: 'me', profiles: { name: 'Pat', avatar_path: 'me/photo.webp' } },
      ],
      signedImages: async (_bucket: string, paths: (string | null | undefined)[]) =>
        new Map(paths.filter(Boolean).map((path) => [path, `signed:${path}`])),
      requireUser: async () => ({ db, user: { id: 'me' } }),
    },
    '@/lib/i18n/server': { i18n: async () => ({ locale, t: locale === 'es' ? es : en }) },
    '@/components/action-form': {
      ActionForm: ({ children, label }: { children: ReactNode; label: string }) =>
        createElement('form', null, children, createElement('button', null, label)),
    },
    '@/features/organization/read-rows': {
      readRows: async (query: PromiseLike<unknown>) => await query,
    },
    '@/lib/timezones': { homeDate },
    './messages': messages,
    './category-filter': { CategoryFilter },
    './category-summary': { CategoryIcon, CategoryLabel, CategorySummary },
    './money': money,
    './activity': { readExpenseActivity, readCategoryTotals },
    './expense-form': {
      ExpenseForm: ({
        id,
        operation = 'save',
        initial,
      }: {
        id: string;
        operation?: string;
        initial?: { amount: string };
      }) =>
        createElement(
          'form',
          { 'data-operation': operation, 'data-request-id': id },
          createElement('input', { name: 'amount', defaultValue: initial?.amount }),
        ),
    },
    './actions': { financeAction: action },
  });
  return renderToStaticMarkup(await ExpensesPage({ homeId: 'test', search }));
}

test('expenses keep compact balances, row details/actions, header processing, payment ordering and deep links in es/en', async () => {
  for (const locale of ['es', 'en'] as const) {
    const t = messages.expenseMessages(locale);
    for (const [balance, label] of [
      ['1250', t.owed],
      ['-1250', t.owe],
      ['0', t.zero],
    ]) {
      const html = await expensesPage(locale, { tab: 'expenses', create: 'expense' }, balance);
      assert.ok(!html.includes('panel balance-panel'));
      assert.ok(html.includes('class="expense-balance row wrap"'));
      assert.ok(html.includes(label));
      // Title, tabs and menu share the header; the balance follows it.
      const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
      assert.ok(header.includes('<nav') && header.includes(t.generate));
      assert.ok(html.includes('id="new-expense" open=""'));
      const row = html.slice(html.indexOf('id="expense-expense"'));
      assert.ok(row.includes('Groceries'));
      assert.ok(row.includes('data-request-id="expense"'));
      assert.ok(row.includes('name="version" value="2"'));
      assert.match(row.match(/<input[^>]+name="confirm"[^>]*>/)?.[0] ?? '', /required=""/);
      // Compact row: category, payer and amount are visible; split and receipts unfold.
      const folded = row.slice(0, row.indexOf('</summary>'));
      assert.ok(folded.includes(messages.categoryNames[locale].groceries));
      assert.ok(folded.includes(`${t.paidBy}: Pat`));
      assert.ok(folded.includes(money.formatMoney(2500, 'EUR', locale)));
      const detail = row.slice(row.indexOf(`<h3>${t.details}</h3>`));
      assert.ok(detail.includes(money.formatMoney(1250, 'EUR', locale)));
      assert.ok(detail.includes('href="/homes/test/expenses/receipt/receipt"'));
      assert.ok(row.indexOf(t.details) < row.indexOf(t.edit));
    }
    const balances = await expensesPage(locale, { tab: 'balances' });
    assert.ok(balances.indexOf('id="record-payment"') < balances.indexOf(`<h2>${t.balances}</h2>`));
    assert.ok(balances.includes('id="payment-history"><summary>'));
    // Members show their photo, or initials without one.
    assert.ok(balances.includes('src="signed:me/photo.webp"'));
    assert.match(balances, /person-avatar" aria-hidden="true">S</);
    const history = await expensesPage(locale, { tab: 'balances', page: '1', payments: 'history' });
    assert.ok(history.includes('id="payment-history" open=""'));
    assert.ok(history.includes('?tab=balances&amp;page=0&amp;payments=history#payment-history'));
    const recurring = await expensesPage(locale, { tab: 'recurring' });
    assert.ok(recurring.includes('id="occurrence-due"><summary>'));
    assert.ok(recurring.includes(t.variable));
    assert.ok(recurring.includes('data-operation="confirm" data-request-id="due"'));
    const audit = await expensesPage(locale, { tab: 'history' });
    assert.ok(audit.includes(t.audit));
    assert.ok(audit.includes(t.noHistory));
    assert.match(
      audit.match(/<a[^>]+href="[^"]*tab=history"[^>]*>/)?.[0] ?? '',
      /aria-current="page"/,
    );
  }
});

test('empty expenses use the existing CreatePanel as the sole creation entry in es/en', async () => {
  for (const locale of ['es', 'en'] as const) {
    const html = await expensesPage(locale, {}, '0', true);
    assert.equal((html.match(/class="panel ui-create-panel"/g) ?? []).length, 1);
    const empty = html.slice(html.indexOf('<section class="ui-empty-state"'));
    assert.ok(empty.includes(messages.expenseMessages(locale).empty));
    assert.ok(!empty.slice(0, empty.indexOf('</section>')).includes('<a'));
  }
});

test('expense category filter and summary use URL state and exact amounts in both languages', async () => {
  for (const locale of ['es', 'en'] as const) {
    const t = messages.expenseMessages(locale);
    const html = await expensesPage(locale, { category: 'groceries', page: '1' });
    assert.ok(html.includes('name="category"'));
    assert.match(html, /<noscript><button[^>]*type="submit"/);
    assert.ok(html.includes('expense-category-track'));
    assert.ok(html.includes('width:100%'));
    assert.ok(html.includes(money.categoryColors.groceries));
    assert.match(html, /<option value="groceries" selected="">/);
    assert.ok(html.includes(t.clearFilter));
    assert.ok(html.includes(t.listedTotal));
    assert.ok(html.includes(t.categorySummary));
    assert.ok(!html.includes('Monthly rent'));
    const all = await expensesPage(locale, {});
    assert.ok(all.includes('Monthly rent'));
    assert.ok(all.includes(money.formatMoney(7500n, 'EUR', locale)));
    assert.ok(html.includes(money.formatMoney(2500n, 'EUR', locale)));
    assert.ok(html.includes(locale === 'es' ? '100,00' : '100.00'));
    assert.ok(html.includes('page=0&amp;category=groceries'));
    const invalid = await expensesPage(locale, { category: 'invalid' });
    assert.match(invalid, /<option value="" selected="">/);
    assert.ok(!invalid.includes(t.clearFilter));
  }
});

test('suggested payment opens the existing form with current sender, recipient and exact amount', async () => {
  for (const locale of ['es', 'en'] as const) {
    const html = await expensesPage(locale, { tab: 'balances' });
    assert.ok(html.includes(messages.expenseMessages(locale).registerSuggested));
    assert.ok(html.includes('sender=other&amp;recipient=me&amp;amount=1250#record-payment'));
    const opened = await expensesPage(locale, {
      tab: 'balances',
      create: 'payment',
      sender: 'other',
      recipient: 'me',
      amount: '1250',
    });
    assert.ok(opened.includes('id="record-payment" open=""'));
    assert.match(opened, /name="sender">[\s\S]*?<option value="other" selected="">/);
    assert.match(opened, /name="recipient">[\s\S]*?<option value="me" selected="">/);
    assert.match(opened, /name="amount"[^>]*value="12.50"/);
    const stale = await expensesPage(
      locale,
      { tab: 'balances', create: 'payment', sender: 'other', recipient: 'me', amount: '1250' },
      '0',
    );
    assert.ok(!stale.includes('value="12.50"'));
    assert.ok(!stale.includes(messages.expenseMessages(locale).registerSuggested));
  }
});

test('activity renders revision time and payment time in the home timezone in both languages', async () => {
  const activity: ExpenseActivity[] = [
    {
      id: 'r2',
      kind: 'revision',
      recorded_at: '2026-11-01T12:00:00Z',
      payload: {
        id: 'r2',
        home_id: 'test',
        expense_id: 'expense',
        actor: 'me',
        actor_name: 'Pat',
        revision: 2,
        recorded_at: '2026-11-01T12:00:00Z',
        snapshot: {
          expense: {
            title: 'Edited dinner',
            amount: 1000,
            currency: 'EUR',
            payer_name: 'Pat',
            deleted_at: null,
          },
          splits: [],
        },
      },
    },
    {
      id: 'p1',
      kind: 'payment',
      recorded_at: '2026-11-01T11:00:00Z',
      payload: {
        id: 'p1',
        home_id: 'test',
        from_user: 'other',
        to_user: 'me',
        from_name: 'Sam',
        to_name: 'Pat',
        amount: 500,
        currency: 'EUR',
        payment_date: '2026-10-31',
        created_by: 'me',
        created_by_name: 'Pat',
        created_at: '2026-11-01T11:00:00Z',
      },
    },
  ];
  for (const locale of ['es', 'en'] as const) {
    const html = await expensesPage(locale, { tab: 'history' }, '0', false, activity);
    const expected = new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/Madrid',
    }).format(new Date(activity[0].recorded_at));
    assert.ok(html.includes(expected));
    assert.ok(html.includes('dateTime="2026-11-01T12:00:00Z"'));
    assert.ok(html.includes(messages.expenseMessages(locale).paymentRecorded));
    assert.ok(html.indexOf('Edited dinner') < html.indexOf('Sam'));
    assert.ok(!html.includes(messages.expenseMessages(locale).noHistory));
  }
});

test('PA 4286/4287: recurring cards show amount, frequency and next date; movements show payer, amount and payment status', async () => {
  for (const locale of ['es', 'en'] as const) {
    const t = messages.expenseMessages(locale);
    const summary = (html: string, id: string) => {
      const card = html.slice(html.indexOf(`id="recurring-${id}"`));
      return card.slice(0, card.indexOf('</summary>'));
    };
    const recurring = await expensesPage(locale, { tab: 'recurring' });
    const internet = summary(recurring, 'internet');
    assert.ok(internet.includes('Internet'));
    assert.ok(internet.includes(money.formatMoney('3990', 'EUR', locale)));
    assert.ok(internet.includes(t.everyMonth));
    assert.ok(internet.includes(t.next));
    const power = summary(recurring, 'power');
    assert.ok(power.includes(t.variable));
    assert.ok(power.includes(t.everyMonths.replace('{n}', '2')));
    const cleaning = summary(recurring, 'cleaning');
    assert.ok(cleaning.includes(t.everyWeek));
    assert.ok(cleaning.includes(t.inactive));
    for (const settled of [[], ['rent']]) {
      const html = await expensesPage(locale, { tab: 'expenses' }, '1250', false, [], settled);
      const row = (id: string) => {
        const start = html.slice(html.indexOf(`id="expense-${id}"`));
        return start.slice(0, start.indexOf('</section>'));
      };
      // Rent is shared with Sam: pending until a later payment links them.
      const rent = row('rent');
      assert.ok(rent.includes(`${t.paidBy}: Pat`));
      assert.ok(rent.includes(money.formatMoney(5000, 'EUR', locale)));
      assert.ok(
        rent.includes(
          settled.length
            ? `class="badge completed"><span class="sr-only">${t.paymentStatus}: </span>${t.statusSettled}`
            : `class="badge pending"><span class="sr-only">${t.paymentStatus}: </span>${t.statusPending}`,
        ),
      );
      // Groceries only involve the payer: nothing is owed, so it is settled.
      assert.ok(row('expense').includes(t.statusSettled));
    }
  }
});

test('the next event picks its look from the title', () => {
  const { eventKind } = eventArt;
  assert.equal(eventKind('Cena de Navidad del piso 🎄'), 'festive');
  assert.equal(eventKind('Cumpleaños de Iván'), 'party');
  assert.equal(eventKind('Noche de peli con proyector'), 'film');
  assert.equal(eventKind('Cena de los jueves'), 'food');
  assert.equal(eventKind('Reunión del piso'), 'plan');
});
