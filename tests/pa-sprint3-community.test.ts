import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { communityMessages } from '../src/features/community/messages';
import * as models from '../src/features/community/models';
import { CommunityRanking } from '../src/features/community/ranking';
import type { ActionState } from '../src/app/actions';

const home = '11111111-1111-4111-8111-111111111111';
const item = '22222222-2222-4222-8222-222222222222';
const person = '33333333-3333-4333-8333-333333333333';
const same = (a: unknown, b: unknown) => assert.equal(JSON.stringify(a), JSON.stringify(b));

async function run(
  form: Record<string, string>,
  error: { message: string; code?: string } | null = null,
) {
  const calls: unknown[][] = [];
  const db = {
    rpc: async (...args: unknown[]) => (calls.push(args), { data: item, error }),
  };
  const exports = {} as {
    communityAction: (h: string, op: string, s: ActionState, f: FormData) => Promise<ActionState>;
  };
  const dependencies: Record<string, unknown> = {
    'next/cache': { revalidatePath: () => {} },
    'next/navigation': {
      RedirectType: { replace: 'replace' },
      redirect: (url: string, type: string) => {
        throw Object.assign(new Error('redirect'), { url, type });
      },
      unstable_rethrow: (e: { url?: string }) => {
        if (e?.url) throw e;
      },
    },
    '@/lib/data': { requireUser: async () => ({ db }), getHome: async () => ({}) },
    '@/lib/i18n/server': { i18n: async () => ({ locale: 'es' }) },
    './messages': { communityMessages },
    './photo': { sanitizeRatingPhoto: async () => Buffer.from('') },
    './models': models,
  };
  vm.runInNewContext(
    ts.transpileModule(await readFile('src/features/community/actions.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    {
      exports,
      File,
      Buffer,
      require: (name: string) => {
        assert.ok(name in dependencies, name);
        return dependencies[name];
      },
    },
  );
  const data = new FormData();
  for (const [key, value] of Object.entries(form)) data.set(key, value);
  try {
    return { result: await exports.communityAction(home, 'punishment-config', {}, data), calls };
  } catch (e) {
    return { thrown: e as { url: string; type: string }, calls };
  }
}

test('PA 4279: creating a consequence by hand validates, saves and returns to the list', async () => {
  const t = communityMessages('es');
  const base = { id: item, version: '0', person, severity: 'medium', description: '  Horno  ' };
  const created = await run(base);
  same(created.calls, [
    [
      'configure_punishment',
      { target: home, item, expected_version: 0, person, level: 'medium', notes: 'Horno' },
    ],
  ]);
  assert.equal(
    created.thrown?.url,
    `/homes/${home}/community?tab=punishments&saved=${item}#punishment-${item}`,
  );
  assert.equal(created.thrown?.type, 'replace');
  // Configuring an existing one keeps its person and stays on the page.
  const edited = await run({ ...base, version: '2', person: '', severity: 'heavy' });
  same((edited.calls[0] as unknown[])[1], {
    target: home,
    item,
    expected_version: 2,
    person: null,
    level: 'heavy',
    notes: 'Horno',
  });
  assert.equal(edited.result?.success, t.saved);
  // Validation before the database.
  for (const [patch, message] of [
    [{ severity: 'fuerte' }, t.invalid],
    [{ person: 'nadie' }, t.invalid],
    [{ description: '   ' }, t.descriptionRequired],
  ] as const) {
    const r = await run({ ...base, ...patch });
    assert.equal(r.result?.error, message);
    assert.equal(r.calls.length, 0);
  }
  // Database answers: completed, missing migration.
  assert.equal(
    (await run(base, { message: 'completed_punishment' })).result?.error,
    t.completedLocked,
  );
  assert.equal(
    (await run(base, { message: 'not found', code: 'PGRST202' })).result?.error,
    t.levelsMigration,
  );
});

test('PA 4311: podium of the first three and a visible score, without changing the order', () => {
  const row = (id: string, name: string, negatives: number, positives: number) => ({
    user_id: id,
    user_name: name,
    active: true,
    negative_effective: negatives,
    negative_history: negatives,
    positive_available: positives,
    positive_history: positives,
    positive_consumed: 0,
    credits: 0,
    pending_punishments: 0,
  });
  // B has a higher score (+4) than A (0) but more negatives: the PA 4271 order wins.
  const balances = [
    row('b', 'Pablo Martínez', 1, 5),
    row('a', 'Ana García', 0, 0),
    row('c', 'Lucía Fernández de la Torre', 1, 2),
    row('d', 'Dani', 3, 0),
  ];
  same(
    models.rankMembers(balances).map((b) => [b.user_id, models.communityScore(b)]),
    [
      ['a', 0],
      ['b', 4],
      ['c', 1],
      ['d', -3],
    ],
  );
  assert.equal(models.initials('Lucía Fernández de la Torre'), 'LF');
  assert.equal(models.initials('ana'), 'A');
  for (const locale of ['es', 'en'] as const) {
    const t = communityMessages(locale);
    const html = renderToStaticMarkup(
      createElement(CommunityRanking, {
        homeId: 'h',
        locale,
        balances,
        currentUserId: 'b',
        avatars: { a: '/a.webp' },
      }),
    );
    const podium = html.slice(html.indexOf('<ol'), html.indexOf('</ol>'));
    assert.ok(podium.includes(`aria-label="${t.podium}"`));
    assert.ok(podium.includes('class="ranking-podium podium-count-3"'));
    const places = Array.from(podium.matchAll(/<li class="podium-place podium-(\d)[^"]*"/g), (m) =>
      Number(m[1]),
    );
    same(places, [1, 2, 3]);
    assert.ok(!podium.includes('Dani'));
    // Avatar (image or initials), name and signed score for each.
    assert.ok(podium.includes('class="avatar podium-avatar" src="/a.webp"'));
    assert.ok(
      podium.includes('<span class="ranking-avatar podium-avatar" aria-hidden="true">PM</span>'),
    );
    assert.ok(
      podium.includes('<span class="ranking-avatar podium-avatar" aria-hidden="true">LF</span>'),
    );
    assert.ok(podium.includes(t.place.replace('{n}', '1')));
    assert.ok(podium.includes('class="podium-place podium-2 is-current"'));
    assert.match(
      podium,
      /class="podium-score tone-positive"><span class="sr-only">[^<]+: <\/span>\+4 <abbr/,
    );
    assert.match(
      podium,
      /class="podium-score tone-zero"><span class="sr-only">[^<]+: <\/span>0 <abbr/,
    );
    // Table: every member keeps the score under the name, with the existing breakdown.
    const body = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    assert.match(
      body,
      /class="ranking-score tone-negative"><span class="sr-only">[^<]+: <\/span>[−-]3 <abbr/,
    );
    assert.equal((body.match(/class="ranking-score /g) ?? []).length, 4);
    assert.ok(html.includes(t.scoreHelp));
    assert.ok(html.includes('aria-describedby="ranking-order ranking-score"'));
  }
  // One or two members: the podium shrinks instead of leaving empty places.
  const two = renderToStaticMarkup(
    createElement(CommunityRanking, {
      homeId: 'h',
      locale: 'es',
      balances: balances.slice(0, 2),
      currentUserId: 'a',
      avatars: {},
    }),
  );
  assert.ok(two.includes('podium-count-2'));
});

test('«Definir castigo» keeps the pill padding inside Convivencia', async () => {
  const css = await readFile('src/styles/system.css', 'utf8');
  assert.match(css, /\.punishment-define > summary\.button \{\s*padding: 12px 22px;/);
});
