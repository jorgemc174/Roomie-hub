import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { calendarMessages } from '../src/features/calendar/messages';
import * as logic from '../src/features/calendar/logic';
import type { ActionState } from '../src/app/actions';

const home = '11111111-1111-4111-8111-111111111111';
const item = '22222222-2222-4222-8222-222222222222';
const resource = '33333333-3333-4333-8333-333333333333';
const person = '44444444-4444-4444-8444-444444444444';

async function action(owner: { title: string; responsible_name: string } | null) {
  const filters: unknown[][] = [];
  const chain = {
    select: () => chain,
    eq: (...args: unknown[]) => (filters.push(args), chain),
    is: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({ data: owner, error: null }),
  };
  const db = {
    rpc: async () => ({
      error: {
        message: 'reservation_conflict',
        details: JSON.stringify({
          starts_at: '2026-12-26T17:00:00+00:00',
          ends_at: '2026-12-26T18:00:00+00:00',
        }),
      },
    }),
    from: () => chain,
  };
  const exports = {} as {
    calendarAction: (
      home: string,
      op: string,
      state: ActionState,
      form: FormData,
    ) => Promise<ActionState>;
  };
  const dependencies: Record<string, unknown> = {
    'next/cache': { revalidatePath: () => {} },
    'next/navigation': { unstable_rethrow: () => {} },
    '@/lib/data': {
      requireUser: async () => ({ db }),
      getHome: async () => ({ timezone: 'Europe/Madrid' }),
    },
    '@/lib/i18n/server': { i18n: async () => ({ locale: 'es' }) },
    './messages': { calendarMessages },
    './logic': logic,
  };
  vm.runInNewContext(
    ts.transpileModule(await readFile('src/features/calendar/actions.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    {
      exports,
      require: (name: string) => {
        assert.ok(name in dependencies, name);
        return dependencies[name];
      },
    },
  );
  const form = new FormData();
  for (const [key, value] of Object.entries({
    id: item,
    version: '0',
    resource,
    person,
    title: 'Sábanas',
    start: '2026-12-26T18:00',
    end: '2026-12-26T19:00',
    timezone: 'Europe/Madrid',
  }))
    form.set(key, value);
  return { result: await exports.calendarAction(home, 'reservation', {}, form), filters };
}

test('PA 4270: a booking clash names whose reservation occupies the slot', async () => {
  const t = calendarMessages('es');
  const { result, filters } = await action({ title: 'Sábanas', responsible_name: 'Pablo' });
  assert.match(result.error ?? '', /^Este recurso ya está reservado de .+ \(Pablo · Sábanas\)\./);
  assert.ok(result.error?.includes('Próximas'));
  assert.ok(filters.some(([column, value]) => column === 'resource_id' && value === resource));
  assert.ok(filters.some(([column, value]) => column === 'home_id' && value === home));
  // Without a readable owner the previous message remains.
  const fallback = await action(null);
  assert.ok(fallback.result.error?.startsWith(t.conflictAt.split('{start}')[0]));
  assert.ok(!fallback.result.error?.includes('('));
});
