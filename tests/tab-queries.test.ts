import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readOrganizationRows } from '../src/features/organization/queries';
import { readCommunityRows } from '../src/features/community/queries';

// Query transport spy only: verifies which reads execute, scoping, pagination and
// failures. No application session or remote database is replaced by these tests.
function transport(options: { fail?: string; large?: string; code?: string; probe?: string } = {}) {
  const reads: { table: string; range: number[]; filters: unknown[][] }[] = [];
  const probes: { table: string; filters: unknown[][] }[] = [];
  const db = {
    from(table: string) {
      const filters: unknown[][] = [];
      const query = {
        select(...args: unknown[]) {
          filters.push(['select', ...args]);
          return query;
        },
        eq(...args: unknown[]) {
          filters.push(['eq', ...args]);
          return query;
        },
        or(...args: unknown[]) {
          filters.push(['or', ...args]);
          return query;
        },
        lte(...args: unknown[]) {
          filters.push(['lte', ...args]);
          return query;
        },
        gte(...args: unknown[]) {
          filters.push(['gte', ...args]);
          return query;
        },
        is(...args: unknown[]) {
          filters.push(['is', ...args]);
          return query;
        },
        not(...args: unknown[]) {
          filters.push(['not', ...args]);
          return query;
        },
        in(...args: unknown[]) {
          filters.push(['in', ...args]);
          return query;
        },
        order(...args: unknown[]) {
          filters.push(['order', ...args]);
          return query;
        },
        // Empty reads (limit 0) only probe whether a migration's column exists.
        async limit(count: number) {
          probes.push({ table, filters: [...filters, ['limit', count]] });
          return options.probe
            ? { data: null, error: { code: options.probe, message: 'probe failed' } }
            : { data: [], error: null };
        },
        async range(from: number, to: number) {
          reads.push({ table, range: [from, to], filters: [...filters] });
          if (options.fail === table)
            return { data: null, error: { code: options.code ?? 'test', message: 'read failed' } };
          const size = options.large === table ? 502 : 1;
          return {
            data: Array.from({ length: Math.max(0, Math.min(to + 1, size) - from) }, (_, i) => ({
              id: `${table}-${from + i}`,
            })),
            error: null,
          };
        },
      };
      return query;
    },
  };
  return { reads, probes, db: db as unknown as Parameters<typeof readOrganizationRows>[0] };
}

test('organization reads only visible tab data while keeping all reads scoped to the home', async () => {
  const expected = {
    tasks: ['chores', 'chore_rotation_members', 'chore_instances', 'chore_assignment_events'],
    shopping: ['shopping_lists', 'shopping_items'],
    absences: ['absences'],
  };
  for (const tab of ['tasks', 'shopping', 'absences'] as const) {
    const { db, reads } = transport();
    await readOrganizationRows(db, 'home-example', tab, '2026-10-01', '2026-10-31');
    assert.deepEqual(
      reads.map((r) => r.table),
      expected[tab],
    );
    for (const r of reads)
      assert.ok(r.filters.some((f) => JSON.stringify(f) === '["eq","home_id","home-example"]'));
    if (tab === 'tasks') {
      const task = reads.find((r) => r.table === 'chore_instances')!;
      assert.ok(
        task.filters.some(
          (f) => f[0] === 'or' && f[1] === 'period_end.gt.2026-10-01,completed_at.is.null',
        ),
      );
      assert.ok(
        task.filters.some(
          (f) => f[0] === 'lte' && f[1] === 'period_start' && f[2] === '2026-10-31',
        ),
      );
    }
  }
});

test('visible organization data remains fully paginated and reports actual read errors', async () => {
  const { db, reads } = transport({ large: 'shopping_items', fail: 'chores' });
  const shopping = await readOrganizationRows(
    db,
    'home-example',
    'shopping',
    '2026-10-01',
    '2026-10-31',
  );
  assert.equal(shopping.items.data?.length, 502);
  assert.equal(shopping.items.error, null);
  assert.deepEqual(
    reads.filter((r) => r.table === 'shopping_items').map((r) => r.range),
    [
      [0, 499],
      [500, 999],
    ],
  );
  const tasks = await readOrganizationRows(db, 'home-example', 'tasks', '2026-10-01', '2026-10-31');
  assert.equal(tasks.chores.error?.code, 'test');
});

test('assignment history batches only visible instance IDs and preserves read failures', async () => {
  const { db, reads } = transport({ large: 'chore_instances' });
  await readOrganizationRows(db, 'home-example', 'tasks', '2026-10-01', '2026-10-31');
  const history = reads.filter((r) => r.table === 'chore_assignment_events');
  assert.equal(history.length, 6);
  const batches = history.map((r) => r.filters.find((f) => f[0] === 'in')?.[2] as string[]);
  assert.ok(batches.every((batch) => batch.length <= 100));
  assert.equal(new Set(batches.flat()).size, 502);
  const longHistory = transport({ large: 'chore_assignment_events' });
  const full = await readOrganizationRows(
    longHistory.db,
    'home-example',
    'tasks',
    '2026-10-01',
    '2026-10-31',
  );
  assert.equal(full.events.data?.length, 502);
  const failure = transport({ fail: 'chore_assignment_events' });
  const result = await readOrganizationRows(
    failure.db,
    'home-example',
    'tasks',
    '2026-10-01',
    '2026-10-31',
  );
  assert.equal(result.events.error?.code, 'test');
});

test('community avoids unrelated histories and keeps home scoping', async () => {
  const expected = {
    points: ['rating_reasons', 'rating_redemptions'],
    punishments: ['punishments', 'punishment_presets'],
    ranking: [],
    reasons: ['rating_reasons', 'punishment_presets'],
  };
  for (const tab of ['points', 'punishments', 'ranking', 'reasons'] as const) {
    const { db, reads } = transport({ fail: tab === 'ranking' ? 'punishments' : undefined });
    await readCommunityRows(db, 'home-example', tab);
    assert.deepEqual(
      reads.map((r) => r.table),
      expected[tab],
    );
    for (const r of reads)
      assert.ok(
        r.filters.some((f) => f[0] === 'eq' && f[1] === 'home_id' && f[2] === 'home-example'),
      );
  }
});

test('community preserves pagination and surfaces failures in the selected view', async () => {
  const { db } = transport({ large: 'punishments', fail: 'rating_reasons' });
  const result = await readCommunityRows(db, 'home-example', 'punishments');
  assert.equal(result.punishments.length, 502);
  await assert.rejects(readCommunityRows(db, 'home-example', 'reasons'), {
    code: 'test',
    message: 'read failed',
  });
});

test('community keeps working before the predefined consequences migration, but not on other failures', async () => {
  const missing = transport({ fail: 'punishment_presets' });
  // The transport reports a generic code: anything other than a missing table is surfaced.
  await assert.rejects(readCommunityRows(missing.db, 'home-example', 'punishments'), {
    message: 'read failed',
  });
  for (const code of ['PGRST205', '42P01']) {
    const { db } = transport({ fail: 'punishment_presets', code });
    const result = await readCommunityRows(db, 'home-example', 'punishments');
    assert.equal(result.presets, null);
  }
});

test('PA 4279: consequences by hand are offered only once migration 202612080020 is applied', async () => {
  const ready = transport();
  const result = await readCommunityRows(ready.db, 'home-example', 'punishments');
  assert.equal(result.levels, true);
  assert.deepEqual(JSON.parse(JSON.stringify(ready.probes)), [
    {
      table: 'punishments',
      filters: [
        ['select', 'origin'],
        ['eq', 'home_id', 'home-example'],
        ['limit', 0],
      ],
    },
  ]);
  for (const probe of ['42703', 'PGRST204']) {
    const { db } = transport({ probe });
    assert.equal((await readCommunityRows(db, 'home-example', 'punishments')).levels, false);
  }
  await assert.rejects(
    readCommunityRows(transport({ probe: 'test' }).db, 'home-example', 'punishments'),
    { message: 'probe failed' },
  );
  // Other views do not pay for the probe.
  const points = transport();
  await readCommunityRows(points.db, 'home-example', 'points');
  assert.equal(points.probes.length, 0);
});
