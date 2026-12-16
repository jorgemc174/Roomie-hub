import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupNotices, type Notice } from '../src/features/notifications/models';
import { notificationMessages } from '../src/features/notifications/messages';

const generic = 'Abre RoomieHub para ver los detalles.';
const notice = (id: string, over: Partial<Notice> = {}): Notice =>
  ({
    id,
    home_id: 'h1',
    category: 'chat',
    event_type: 'chat_message',
    title: 'Nuevo mensaje',
    body: generic,
    target_url: '/homes/h1/chat',
    source_table: 'chat_messages',
    source_id: id,
    read_at: null,
    ...over,
  }) as Notice;
const ids = (rows: Notice[]) => groupNotices(rows).map((g) => g.ids);

test('repeated unread notices become one group at the newest position', () => {
  const task = notice('t', { event_type: 'task_assigned', title: 'Tarea', body: 'Limpiar baño' });
  assert.deepEqual(ids([notice('1'), task, notice('2'), notice('3')]), [['1', '2', '3'], ['t']]);
  assert.deepEqual(ids([]), []);
});

test('groups never mix homes, destinations, different texts or read state', () => {
  const read = { read_at: '2026-12-16T10:00:00Z' };
  assert.deepEqual(
    ids([
      notice('1'),
      notice('2', { home_id: 'h2', target_url: '/homes/h2/chat' }),
      notice('3', { body: 'Otro texto' }),
      notice('4', read),
    ]),
    [['1'], ['2'], ['3'], ['4']],
  );
  // Read history keeps its order: only neighbours are joined.
  assert.deepEqual(
    ids([
      notice('1', read),
      notice('2', read),
      notice('3', { ...read, title: 'Otra' }),
      notice('4', read),
    ]),
    [['1', '2'], ['3'], ['4']],
  );
});

test('group titles exist in both languages and keep the count', () => {
  const es = notificationMessages('es').groups,
    en = notificationMessages('en').groups;
  assert.deepEqual(Object.keys(es), Object.keys(en));
  for (const text of [...Object.values(es), ...Object.values(en)]) assert.ok(text.includes('{n}'));
  assert.equal(es.chat_message.replace('{n}', '5'), '5 mensajes nuevos en el chat');
});
