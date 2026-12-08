import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { organizationDatabase } from './helpers/database';

const MIGRATION = 'supabase/migrations/202612080020_punishment_levels.sql';

test('PA 4279: consequences by hand with leve/medio/grave, configured and completed', async () => {
  const { db, as, users, home, scalar } = await organizationDatabase();
  const [a, b, c, out] = users;
  const h = await home(3);
  const configure = (
    id: string,
    version: number,
    person: string | null,
    level: string,
    notes: string,
  ) =>
    scalar<string>('select public.configure_punishment($1,$2,$3,$4,$5,$6) v', [
      h,
      id,
      version,
      person,
      level,
      notes,
    ]);
  const row = async (id: string) =>
    (
      await db.query<Record<string, unknown>>(
        'select user_id,user_name,threshold,severity,description,origin,created_by,created_by_name,version,completed_at is not null done from public.punishments where id=$1',
        [id],
      )
    ).rows[0];

  // Any active member creates one for another member; text is trimmed; the retry is idempotent.
  await as(a);
  const manual = randomUUID();
  assert.equal(await configure(manual, 0, b, 'medium', '  Limpiar el horno  '), manual);
  assert.equal(await configure(manual, 0, b, 'medium', 'Limpiar el horno'), manual);
  assert.deepEqual(JSON.parse(JSON.stringify(await row(manual))), {
    user_id: b,
    user_name: 'Bob',
    threshold: null,
    severity: 'medium',
    description: 'Limpiar el horno',
    origin: 'manual',
    created_by: a,
    created_by_name: 'Alice',
    version: 1,
    done: false,
  });
  // It counts in the member state (pending consequences of the ranking).
  assert.equal(
    await scalar<number>(
      'select pending_punishments::int v from public.community_balances($1) where user_id=$2',
      [h, b],
    ),
    1,
  );

  // Invalid level, empty description, non-member person and outsiders are rejected.
  await assert.rejects(configure(randomUUID(), 0, b, 'fuerte', 'x'), /invalid_punishment/);
  await assert.rejects(configure(randomUUID(), 0, b, 'light', '   '), /invalid_punishment/);
  await assert.rejects(configure(randomUUID(), 0, out, 'light', 'x'), /invalid_punishment/);
  await as(out);
  await assert.rejects(configure(randomUUID(), 0, b, 'light', 'x'), /unauthorized/);

  // Configure: level and description change with the version; the person never changes.
  await as(c);
  await configure(manual, 1, null, 'heavy', 'Limpiar el horno y la nevera');
  assert.equal((await row(manual)).severity, 'heavy');
  await assert.rejects(configure(manual, 1, null, 'light', 'Viejo'), /stale_version/);
  await assert.rejects(configure(manual, 2, c, 'light', 'Otro'), /invalid_punishment/);

  // Completing uses the existing RPC and persists; afterwards it is read-only.
  await as(b);
  await db.query('select public.save_punishment($1,$2,2,$3,true)', [
    h,
    manual,
    'Limpiar el horno y la nevera',
  ]);
  assert.equal((await row(manual)).done, true);
  await assert.rejects(configure(manual, 3, null, 'light', 'Otro'), /completed_punishment/);

  // Direct writes stay closed to members.
  await assert.rejects(
    db.query("update public.punishments set severity='light' where id=$1", [manual]),
    /permission denied/,
  );
});

test('PA 4279: the migration keeps existing consequences and presets, and is idempotent', async () => {
  const { db, as, users, home, scalar } = await organizationDatabase(
    '202611260001_punishment_presets.sql',
  );
  const [a, b] = users;
  const h = await home(2);
  await db.exec('reset role');
  await db.query(
    `insert into public.punishments(home_id,user_id,user_name,threshold,severity,description)
     values($1,$2,'Bob',5,'light','Fregar'),($1,$2,'Bob',10,'heavy',''),($1,$2,'Bob',15,'light','')`,
    [h, b],
  );
  await as(a);
  await db.query("select public.save_punishment_preset($1,$2,0,'Barrer','heavy')", [
    h,
    randomUUID(),
  ]);
  const before = (
    await db.query(
      'select id,threshold,severity,description,version from public.punishments order by threshold',
    )
  ).rows;
  await db.exec('reset role');
  const sql = await readFile(MIGRATION, 'utf8');
  await db.exec(sql);
  await db.exec(sql);
  assert.deepEqual(
    (
      await db.query(
        'select id,threshold,severity,description,version from public.punishments order by threshold',
      )
    ).rows,
    before,
  );
  assert.deepEqual((await db.query('select distinct origin from public.punishments')).rows, [
    { origin: 'automatic' },
  ]);
  // Presets accept «medio» once migrated; old ones are untouched.
  await as(a);
  await db.query("select public.save_punishment_preset($1,$2,0,'Sacar la basura','medium')", [
    h,
    randomUUID(),
  ]);
  assert.deepEqual(
    (
      await db.query<{ description: string; severity: string }>(
        'select description,severity from public.punishment_presets order by description',
      )
    ).rows,
    [
      { description: 'Barrer', severity: 'heavy' },
      { description: 'Sacar la basura', severity: 'medium' },
    ],
  );
  // An automatic consequence cannot lose its threshold, nor a manual one claim one.
  await db.exec('reset role');
  await assert.rejects(
    db.query(
      "insert into public.punishments(home_id,user_id,user_name,threshold,severity) values($1,$2,'Bob',null,'light')",
      [h, b],
    ),
    /punishments_origin_check/,
  );
  assert.equal(await scalar<number>('select count(*)::int v from public.punishments'), 3);
});

test('PA 4279: without the presets table the migration still applies', async () => {
  const { db } = await organizationDatabase('202611250006_pa_task_assignment_notice.sql');
  await db.exec(await readFile(MIGRATION, 'utf8'));
  assert.equal(
    (
      await db.query<{ v: string | null }>(
        "select to_regclass('public.punishment_presets')::text v",
      )
    ).rows[0].v,
    null,
  );
  assert.equal(
    (
      await db.query<{ v: string }>(
        "select community_private.threshold_level(5)||','||community_private.threshold_level(10)||','||community_private.threshold_level(15)||','||community_private.threshold_level(25)||','||community_private.threshold_level(35) v",
      )
    ).rows[0].v,
    'light,heavy,medium,light,medium',
  );
});
