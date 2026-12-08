// PA Sprint 3 (agent A): notifications 4277/4278, header 4359, profile 4280, chat 4283/4288.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { noticeSummary, noticeTime } from '../src/features/notifications/models';
import { notificationMessages } from '../src/features/notifications/messages';
import { switchHref } from '../src/components/home-switcher';
import { normalizeRoom } from '../src/features/profile/room';

const homeA = '11111111-1111-4111-8111-111111111111';
const homeB = '22222222-2222-4222-8222-222222222222';

test('notifications use relative dates for a week and explain generic stored bodies', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  assert.equal(noticeTime(at(0.2), 'es', now).label, 'ahora');
  assert.equal(noticeTime(at(5), 'es', now).label, 'hace 5 minutos');
  assert.equal(noticeTime(at(5), 'en', now).label, '5 minutes ago');
  assert.equal(noticeTime(at(150), 'es', now).label, 'hace 2 horas');
  assert.equal(noticeTime(at(60 * 24), 'es', now).label, 'ayer');
  const old = noticeTime(at(60 * 24 * 9), 'es', now);
  assert.equal(old.label, old.absolute);
  assert.match(old.absolute, /2026/);
  for (const locale of ['es', 'en'] as const) {
    const t = notificationMessages(locale);
    for (const body of [
      'Abre RoomieHub para ver los detalles.',
      'Open RoomieHub to view the details.',
    ])
      assert.equal(
        noticeSummary({ body, event_type: 'chat_message' }, t.events),
        t.events.chat_message,
      );
    assert.equal(
      noticeSummary({ body: 'Comienza en unos 15 minutos.', event_type: 'reminder' }, t.events),
      'Comienza en unos 15 minutos.',
    );
  }
});

test('PA 4359: switching homes keeps the section but never another home item', () => {
  assert.equal(switchHref(`/homes/${homeA}/expenses`, homeA, homeB), `/homes/${homeB}/expenses`);
  assert.equal(switchHref(`/homes/${homeA}/chat`, homeA, homeB), `/homes/${homeB}/chat`);
  assert.equal(switchHref(`/homes/${homeA}`, homeA, homeB), `/homes/${homeB}`);
  assert.equal(
    switchHref(`/homes/${homeA}/chat/file/${homeA}`, homeA, homeB),
    `/homes/${homeB}/chat`,
  );
  assert.equal(
    switchHref(`/homes/${homeA}/organization/reservations`, homeA, homeB),
    `/homes/${homeB}`,
  );
  assert.equal(switchHref('/profile', homeA, homeB), `/homes/${homeB}`);
});

test('PA 4280: room labels are trimmed, single-line and limited to 40 characters', () => {
  assert.equal(normalizeRoom('  Habitación   2 '), 'Habitación 2');
  assert.equal(normalizeRoom(''), '');
  assert.equal(normalizeRoom(null), '');
  assert.equal(normalizeRoom('x'.repeat(40)), 'x'.repeat(40));
  assert.equal(normalizeRoom('x'.repeat(41)), null);
});

test('PA 4280 and 4288 migrations: room per member and pinned messages with RLS', async (t) => {
  const { organizationDatabase } = await import('./helpers/database');
  const { db, as, home, scalar, users } = await organizationDatabase();
  const [alice, bob, , outsider] = users;
  const h = await home(3);
  const send = async (body: string) => {
    const id = randomUUID();
    await db.query('select send_chat_message($1,$2,$3)', [h, id, body]);
    return id;
  };
  await t.test('migrations are idempotent', async () => {
    await db.exec('reset role');
    for (const file of ['202612080011_member_room.sql', '202612080012_chat_pins.sql'])
      await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
  });
  await t.test('each member edits only their own room; housemates can read it', async () => {
    await as(alice);
    await db.query("select set_member_room($1,'  Habitación   del balcón ')", [h]);
    assert.equal(
      await scalar('select room v from home_members where home_id=$1 and user_id=$2', [h, alice]),
      'Habitación del balcón',
    );
    await as(bob);
    assert.equal(
      await scalar('select room v from home_members where home_id=$1 and user_id=$2', [h, alice]),
      'Habitación del balcón',
    );
    await assert.rejects(
      db.query('update home_members set room=$3 where home_id=$1 and user_id=$2', [h, alice, 'x']),
    );
    await assert.rejects(
      db.query('select set_member_room($1,$2)', [h, 'x'.repeat(41)]),
      /invalid_room/,
    );
    await db.query("select set_member_room($1,'')", [h]);
    assert.equal(
      await scalar('select room v from home_members where home_id=$1 and user_id=$2', [h, bob]),
      null,
    );
    await as(outsider);
    await assert.rejects(db.query("select set_member_room($1,'Intruso')", [h]), /unauthorized/);
    assert.equal(await scalar('select count(*)::int v from home_members where home_id=$1', [h]), 0);
  });
  await t.test('leaving the home clears the room', async () => {
    await as(bob);
    await db.query("select set_member_room($1,'Hab. 3')", [h]);
    await db.query('select leave_home($1)', [h]);
    await db.exec('reset role');
    assert.equal(
      await scalar('select room v from home_members where home_id=$1 and user_id=$2', [h, bob]),
      null,
    );
  });
  await t.test('members pin and unpin, three at most, deletion removes the pin', async () => {
    await as(alice);
    const ids = [await send('uno'), await send('dos'), await send('tres'), await send('cuatro')];
    for (const id of ids.slice(0, 3)) await db.query('select set_chat_pin($1,$2,true)', [h, id]);
    await db.query('select set_chat_pin($1,$2,true)', [h, ids[0]]);
    await assert.rejects(db.query('select set_chat_pin($1,$2,true)', [h, ids[3]]), /pin_limit/);
    assert.equal(
      await scalar(
        'select pinned_by_name v from chat_messages where id=$1 and pinned_at is not null',
        [ids[0]],
      ),
      'Alice',
    );
    await db.query('select set_chat_pin($1,$2,false)', [h, ids[1]]);
    await db.query('select set_chat_pin($1,$2,true)', [h, ids[3]]);
    const version = await scalar<number>('select version v from chat_messages where id=$1', [
      ids[2],
    ]);
    await db.query('select delete_chat_message($1,$2,$3)', [h, ids[2], version]);
    assert.equal(
      await scalar(
        'select count(*)::int v from chat_messages where home_id=$1 and pinned_at is not null',
        [h],
      ),
      2,
    );
    await assert.rejects(db.query('select set_chat_pin($1,$2,true)', [h, ids[2]]), /not_found/);
    await as(outsider);
    await assert.rejects(db.query('select set_chat_pin($1,$2,false)', [h, ids[0]]), /unauthorized/);
    await assert.rejects(
      db.query('update chat_messages set pinned_at=now() where id=$1', [ids[1]]),
    );
  });
  await db.close();
});

test(
  'notifications, header selector and chat tabs work in a real browser',
  { timeout: 300_000 },
  () => {
    execFileSync(process.execPath, ['tests/pa-sprint3-a.browser.mjs'], {
      stdio: 'pipe',
      timeout: 290_000,
    });
  },
);

test(
  'PA 4280: profile shows name, email, role, room, settings list and privacy',
  { timeout: 200_000 },
  () => {
    execFileSync(process.execPath, ['tests/pa-sprint3-a-profile.mjs'], {
      stdio: 'pipe',
      timeout: 190_000,
    });
  },
);
