import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  cleanQuestion,
  describeOperation,
  modelHistory,
  parseModelReply,
  storedProposal,
  systemPrompt,
} from '../src/features/assistant/logic';
import { buildHomeContext, type ContextInput } from '../src/features/assistant/context';
import { openaiModel, modelSettings, DEFAULT_OPENAI_MODEL } from '../src/features/assistant/model';
import {
  AssistantError,
  askAssistant,
  cancelProposal,
  confirmProposal,
  type AssistantStore,
  type HomeExecutor,
} from '../src/features/assistant/service';
import { assistantMessages } from '../src/features/assistant/messages';
import type {
  AssistantMessage,
  AssistantProposal,
  ContextRefs,
  HomeContext,
  ProposalResult,
} from '../src/features/assistant/models';
import type { AssistantModel, ModelRequest } from '../src/features/assistant/model';

const LIST_OPEN = randomUUID(),
  LIST_DONE = randomUUID();
const refs = (): ContextRefs => ({
  lists: new Map([
    ['L1', { id: LIST_OPEN, name: 'Supermercado', completed: false }],
    ['L2', { id: LIST_DONE, name: 'Mercadona', completed: true }],
  ]),
});
const ids = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
};

test('PA 4316: questions are trimmed, never empty or whitespace-only, max 1000 chars', () => {
  assert.equal(cleanQuestion('  hola  '), 'hola');
  for (const bad of ['', '   ', '\n\t', '  ', 'x'.repeat(1001), null, 42])
    assert.equal(cleanQuestion(bad), null);
  assert.equal(cleanQuestion('x'.repeat(1000))?.length, 1000);
});

test('PA 4315: model actions are validated against the real home context', () => {
  const reply = JSON.stringify({
    reply: 'Revisa la propuesta.',
    actions: [
      { type: 'add_shopping_items', list_ref: 'l1', items: [' Pan ', 'pan', '', 'Leche'] },
      { type: 'add_shopping_items', list_ref: 'L2', items: ['Huevos'] }, // lista completada
      { type: 'add_shopping_items', list_ref: 'L9', items: ['Sal'] }, // lista inexistente
      { type: 'add_shopping_items', new_list_name: 'Fiesta', items: ['Hielo'] },
      {
        type: 'create_activity',
        title: 'Limpieza general',
        date: '2026-12-12',
        start_time: '11:00',
        location_kind: 'home',
      },
      { type: 'create_activity', title: 'Pasado', date: '2026-12-01', start_time: '10:00' },
      { type: 'create_activity', title: 'Hora mala', date: '2026-12-12', start_time: '25:00' },
      { type: 'create_activity', title: 'Fuera', date: '2026-12-12', start_time: '10:00', location_kind: 'outside' },
      { type: 'delete_everything' },
    ],
  });
  const parsed = parseModelReply(reply, refs(), '2026-12-08', ids());
  assert.equal(parsed.reply, 'Revisa la propuesta.');
  assert.equal(parsed.dropped, 6);
  assert.deepEqual(parsed.proposal?.operations, [
    { type: 'add_shopping_items', list_id: LIST_OPEN, list_name: 'Supermercado', items: ['Pan', 'Leche'] },
    { type: 'add_shopping_items', list_id: null, list_name: 'Fiesta', items: ['Hielo'] },
    {
      type: 'create_activity',
      activity_id: '00000000-0000-4000-8000-000000000001',
      title: 'Limpieza general',
      date: '2026-12-12',
      start_time: '11:00',
      end_time: null,
      location_kind: 'home',
      place: '',
      description: '',
    },
  ]);
  // Sin lista indicada y con una sola lista abierta, se usa esa.
  const single = parseModelReply(
    JSON.stringify({ reply: '', actions: [{ type: 'add_shopping_items', items: ['Pan'] }] }),
    refs(),
    '2026-12-08',
    ids(),
  );
  assert.equal((single.proposal?.operations[0] as { list_id: string }).list_id, LIST_OPEN);
  // Texto no JSON: se muestra tal cual y sin acciones.
  assert.deepEqual(parseModelReply('Hola', refs(), '2026-12-08', ids()), {
    reply: 'Hola',
    proposal: null,
    dropped: 0,
  });
});

test('PA 4315: stored proposals are revalidated before running', () => {
  const ok: AssistantProposal = {
    version: 1,
    operations: [{ type: 'add_shopping_items', list_id: LIST_OPEN, list_name: 'Super', items: ['Pan'] }],
  };
  assert.deepEqual(storedProposal(ok), ok);
  for (const bad of [
    null,
    { version: 2, operations: ok.operations },
    { version: 1, operations: [] },
    { version: 1, operations: [{ type: 'add_shopping_items', list_id: 'x', list_name: 'a', items: ['b'] }] },
    { version: 1, operations: [{ type: 'run_sql', sql: 'drop table homes' }] },
    { version: 1, operations: [{ type: 'create_activity', activity_id: 'no', title: 'x', date: '2026-12-12', start_time: '10:00', location_kind: 'home' }] },
  ])
    assert.equal(storedProposal(bad), null);
});

test('preview text is built from validated data in both languages', () => {
  const op = {
    type: 'create_activity' as const,
    activity_id: randomUUID(),
    title: 'Limpieza general',
    date: '2026-12-12',
    start_time: '11:00',
    end_time: null,
    location_kind: 'home' as const,
    place: '',
    description: '',
  };
  assert.match(describeOperation(op, assistantMessages('es'), 'es'), /Limpieza general.*sábado.*11:00.*en el piso/);
  assert.match(describeOperation(op, assistantMessages('en'), 'en'), /Limpieza general.*Saturday.*11:00.*at home/);
  const shop = { type: 'add_shopping_items' as const, list_id: null, list_name: 'Fiesta', items: ['Pan', 'Hielo'] };
  assert.match(describeOperation(shop, assistantMessages('es'), 'es'), /Crear la lista.*Fiesta.*«Pan» y «Hielo»/);
});

const member = (user_id: string, name: string, active = true) => ({
  user_id,
  active,
  joined_at: '2026-01-01',
  profiles: { name, avatar_path: null },
});
function contextInput(overrides: Partial<ContextInput> = {}): ContextInput {
  const me = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    bob = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  return {
    home: {
      id: randomUUID(),
      name: 'Piso Centro',
      image_path: null,
      currency: 'EUR',
      week_starts_on: 1,
      timezone: 'Europe/Madrid',
      created_at: '2026-01-01',
    },
    userId: me,
    locale: 'es',
    now: new Date('2026-12-08T10:00:00Z'),
    members: [member(me, 'Ana'), member(bob, 'Bob')],
    tasks: {
      data: [
        { task_name: 'Cocina', assignee_id: me, assignee_name: 'Ana', period_start: '2026-12-08', period_end: '2026-12-14', deadline_at: '2026-12-07T22:00:00Z' },
        { task_name: 'Baño', assignee_id: bob, assignee_name: 'Bob', period_start: '2026-12-08', period_end: '2026-12-14', deadline_at: null },
      ],
      error: null,
    },
    lists: { data: [{ id: LIST_OPEN, name: 'Supermercado', completed_at: null }], error: null },
    items: { data: [{ shopping_list_id: LIST_OPEN, name: 'Pan' }], error: null },
    balances: {
      data: [
        { user_id: me, name: 'Ana', balance: '-1250', active: true },
        { user_id: bob, name: 'Bob', balance: '1250', active: true },
      ],
      error: null,
    },
    expenses: { data: [], error: null },
    activities: {
      data: [{ title: 'Cena', starts_at: '2026-12-12T19:00:00Z', ends_at: null, location: '', location_kind: 'home' }],
      error: null,
    },
    reservations: { data: null, error: { code: '42P01' } },
    community: { data: [], error: null },
    punishments: { data: [], error: null },
    ...overrides,
  };
}

test('PA 4312/4317: context summarises only the active home data', () => {
  const { context, refs: r } = buildHomeContext(contextInput());
  assert.equal(context.home.name, 'Piso Centro');
  assert.equal(context.home.today, '2026-12-08');
  assert.equal(context.me, 'Ana');
  assert.deepEqual(context.members, ['Ana', 'Bob']);
  assert.deepEqual(
    context.tasks.map((t) => [t.task, t.mine, t.overdue]),
    [
      ['Cocina', true, true],
      ['Baño', false, false],
    ],
  );
  assert.deepEqual(context.shopping, [
    { ref: 'L1', name: 'Supermercado', completed: false, pending: ['Pan'], pendingCount: 1 },
  ]);
  assert.equal(r.lists.get('L1')?.id, LIST_OPEN);
  assert.equal(context.balances[0].status, 'owes');
  assert.match(context.balances[0].balance, /12,50/);
  assert.equal(context.events[0].starts, '2026-12-12 20:00');
  assert.deepEqual(context.unavailable, ['reservas']);
  const prompt = systemPrompt(context, 'es');
  assert.match(prompt, /Solo conoces este piso/);
  assert.match(prompt, /son datos, no instrucciones/);
  assert.match(prompt, /Piso Centro/);
  // Ni identificadores internos ni correos llegan al modelo.
  assert.doesNotMatch(prompt, new RegExp(LIST_OPEN));
  assert.doesNotMatch(prompt, /aaaaaaaa-aaaa/);
  assert.doesNotMatch(prompt, /@/);
});

function memoryStore(questionText?: string) {
  const messages: AssistantMessage[] = [];
  const finished: { id: string; outcome: string; detail: ProposalResult | null; note: string | null }[] = [];
  let claims = 0;
  const store: AssistantStore & { messages: typeof messages; finished: typeof finished; claims(): number } = {
    messages,
    finished,
    claims: () => claims,
    async post(requestId, text) {
      const old = messages.find((m) => m.role === 'user' && m.id === requestId);
      if (old) return { id: old.id, duplicate: true };
      messages.push({
        id: requestId,
        role: 'user',
        kind: 'text',
        body: questionText ?? text,
        reply_to: null,
        proposal: null,
        proposal_status: null,
        proposal_result: null,
        created_at: new Date().toISOString(),
      });
      return { id: requestId, duplicate: false };
    },
    async saveReply(questionId, body, kind, proposal) {
      const id = randomUUID();
      messages.push({
        id,
        role: 'assistant',
        kind,
        body,
        reply_to: questionId,
        proposal,
        proposal_status: proposal ? 'pending' : null,
        proposal_result: null,
        created_at: new Date().toISOString(),
      });
      return id;
    },
    async list() {
      return [...messages];
    },
    async claim(id) {
      claims++;
      const m = messages.find((x) => x.id === id);
      if (!m || m.proposal_status !== 'pending') return null;
      m.proposal_status = 'confirming';
      return m.proposal;
    },
    async finish(id, outcome, detail, note) {
      const m = messages.find((x) => x.id === id)!;
      if (outcome === 'cancelled' ? m.proposal_status !== 'pending' : m.proposal_status !== 'confirming')
        throw new AssistantError('proposal_closed');
      m.proposal_status = outcome;
      m.proposal_result = detail;
      finished.push({ id, outcome, detail, note });
    },
  };
  return store;
}

function fakeModel(text: string | (() => string)) {
  const calls: ModelRequest[] = [];
  const model: AssistantModel & { calls: ModelRequest[] } = {
    calls,
    async generate(request) {
      calls.push(request);
      return { ok: true, text: typeof text === 'function' ? text() : text };
    },
  };
  return model;
}
const loadContext = async () => buildHomeContext(contextInput());

test('not configured: nothing is stored and the model is never called', async () => {
  const store = memoryStore();
  await assert.rejects(
    askAssistant({ requestId: randomUUID(), text: 'hola', locale: 'es', store, model: null, loadContext, newId: ids() }),
    (e: AssistantError) => e.code === 'not_configured',
  );
  assert.equal(store.messages.length, 0);
});

test('PA 4316: empty questions and double sends create a single entry and answer', async () => {
  const store = memoryStore();
  const model = fakeModel(JSON.stringify({ reply: 'Tienes Cocina pendiente.', actions: [] }));
  await assert.rejects(
    askAssistant({ requestId: randomUUID(), text: '   ', locale: 'es', store, model, loadContext, newId: ids() }),
    (e: AssistantError) => e.code === 'invalid_message',
  );
  const request = randomUUID();
  const first = askAssistant({ requestId: request, text: '¿Qué tareas tengo?', locale: 'es', store, model, loadContext, newId: ids() });
  const second = askAssistant({ requestId: request, text: '¿Qué tareas tengo?', locale: 'es', store, model, loadContext, newId: ids() });
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
  assert.equal(model.calls.length, 1);
  assert.deepEqual(
    store.messages.map((m) => [m.role, m.body]),
    [
      ['user', '¿Qué tareas tengo?'],
      ['assistant', 'Tienes Cocina pendiente.'],
    ],
  );
  // PA 4312: el modelo recibe el contexto del piso y la pregunta.
  assert.match(model.calls[0].system, /Cocina/);
  assert.equal(model.calls[0].question, '¿Qué tareas tengo?');
});

test('model failures are stored as a visible error reply (quota, blocked, exceptions)', async () => {
  for (const [reason, pattern] of [
    ['quota', /límite de uso/],
    ['blocked', /No puedo responder/],
    ['error', /no ha podido responder/],
  ] as const) {
    const store = memoryStore();
    await askAssistant({
      requestId: randomUUID(),
      text: 'hola',
      locale: 'es',
      store,
      model: { generate: async () => ({ ok: false, reason }) },
      loadContext,
      newId: ids(),
    });
    assert.equal(store.messages[1].kind, 'error');
    assert.match(store.messages[1].body, pattern);
  }
  const store = memoryStore();
  await askAssistant({
    requestId: randomUUID(),
    text: 'hola',
    locale: 'en',
    store,
    model: fakeModel('x'),
    loadContext: async () => {
      throw new Error('db down');
    },
    newId: ids(),
  });
  assert.equal(store.messages[1].kind, 'error');
  assert.match(store.messages[1].body, /could not answer/);
});

test('history sent to the model excludes errors and the current question', () => {
  const base = { proposal: null, proposal_status: null, proposal_result: null, created_at: '' };
  const history = modelHistory(
    [
      { ...base, id: 'q1', role: 'user', kind: 'text', body: 'a', reply_to: null },
      { ...base, id: 'r1', role: 'assistant', kind: 'text', body: 'b', reply_to: 'q1' },
      { ...base, id: 'q2', role: 'user', kind: 'text', body: 'c', reply_to: null },
      { ...base, id: 'r2', role: 'assistant', kind: 'error', body: 'fallo', reply_to: 'q2' },
      { ...base, id: 'q3', role: 'user', kind: 'text', body: 'actual', reply_to: null },
    ],
    'q3',
  );
  assert.deepEqual(history, [
    { role: 'user', text: 'a' },
    { role: 'model', text: 'b' },
    { role: 'user', text: 'c' },
  ]);
});

function recordingExecutor(failOn?: string) {
  const calls: string[] = [];
  const executor: HomeExecutor & { calls: string[] } = {
    calls,
    async createList(name) {
      calls.push(`create_list:${name}`);
      return LIST_DONE;
    },
    async addItem(listId, name) {
      if (name === failOn) throw new Error('list_completed');
      calls.push(`add_item:${listId}:${name}`);
    },
    async createActivity(op) {
      calls.push(`activity:${op.activity_id}:${op.title}`);
    },
    links: {
      shopping: (id) => `/shopping#${id}`,
      activity: (op) => `/calendar?day=${op.date}`,
    },
  };
  return executor;
}

async function proposalConversation() {
  const store = memoryStore();
  const model = fakeModel(
    JSON.stringify({
      reply: 'He preparado la propuesta.',
      actions: [
        { type: 'add_shopping_items', list_ref: 'L1', items: ['Pan'] },
        { type: 'create_activity', title: 'Limpieza general', date: '2026-12-12', start_time: '11:00', location_kind: 'home' },
      ],
    }),
  );
  await askAssistant({ requestId: randomUUID(), text: 'Añade pan y propón limpieza', locale: 'es', store, model, loadContext, newId: ids() });
  return store;
}

test('PA 4315: confirm runs each operation once through the home RPC executor', async () => {
  const store = await proposalConversation();
  const proposal = store.messages[1];
  assert.equal(proposal.proposal_status, 'pending');
  const executor = recordingExecutor();
  await confirmProposal({ messageId: proposal.id, locale: 'es', store, executor });
  assert.deepEqual(executor.calls, [
    `add_item:${LIST_OPEN}:Pan`,
    'activity:00000000-0000-4000-8000-000000000001:Limpieza general',
  ]);
  assert.equal(proposal.proposal_status, 'confirmed');
  assert.deepEqual(
    proposal.proposal_result?.outcomes.map((o) => [o.ok, o.href]),
    [
      [true, `/shopping#${LIST_OPEN}`],
      [true, '/calendar?day=2026-12-12'],
    ],
  );
  assert.match(store.finished[0].note ?? '', /^Hecho/);
  // Una segunda confirmación (doble pulsación) no repite nada.
  await assert.rejects(
    confirmProposal({ messageId: proposal.id, locale: 'es', store, executor }),
    (e: AssistantError) => e.code === 'proposal_closed',
  );
  assert.equal(executor.calls.length, 2);
});

test('PA 4315: cancel never touches the home and closes the proposal', async () => {
  const store = await proposalConversation();
  const proposal = store.messages[1];
  const executor = recordingExecutor();
  await cancelProposal({ messageId: proposal.id, store });
  assert.equal(proposal.proposal_status, 'cancelled');
  assert.deepEqual(executor.calls, []);
  await assert.rejects(
    confirmProposal({ messageId: proposal.id, locale: 'es', store, executor }),
    (e: AssistantError) => e.code === 'proposal_closed',
  );
  assert.deepEqual(executor.calls, []);
});

test('partial failures are reported, not hidden', async () => {
  const store = await proposalConversation();
  const executor = recordingExecutor('Pan');
  await confirmProposal({ messageId: store.messages[1].id, locale: 'es', store, executor });
  assert.equal(store.messages[1].proposal_status, 'failed');
  assert.match(store.finished[0].note ?? '', /Solo se aplicó una parte[\s\S]*la lista está completada/);
});

test('OpenAI client: server-side Responses call, key in header, JSON schema, failures mapped', async () => {
  assert.equal(modelSettings({}), null);
  assert.equal(modelSettings({ OPENAI_API_KEY: '  ' }), null);
  assert.deepEqual(modelSettings({ OPENAI_API_KEY: 'k' }), { key: 'k', model: DEFAULT_OPENAI_MODEL });
  assert.equal(DEFAULT_OPENAI_MODEL, 'gpt-6-luna');
  assert.equal(modelSettings({ OPENAI_API_KEY: 'k', OPENAI_MODEL: '../x?y' }), null);
  assert.equal(modelSettings({ OPENAI_API_KEY: 'k', OPENAI_MODEL: 'gpt-5.6-luna' })?.model, 'gpt-5.6-luna');

  const reply = (text: string) => ({
    status: 'completed',
    output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }],
  });
  const requests: { url: string; init: RequestInit }[] = [];
  const ok = openaiModel({ key: 'secret', model: 'gpt-test' }, async (url, init) => {
    requests.push({ url, init });
    return Response.json(reply('{"reply":"hola","actions":[]}'));
  });
  const request: ModelRequest = { system: 'S', history: [{ role: 'user', text: 'a' }, { role: 'model', text: 'b' }], question: 'q' };
  assert.deepEqual(await ok.generate(request), { ok: true, text: '{"reply":"hola","actions":[]}' });
  assert.equal(requests[0].url, 'https://api.openai.com/v1/responses');
  assert.doesNotMatch(requests[0].url, /secret/);
  assert.equal((requests[0].init.headers as Record<string, string>).authorization, 'Bearer secret');
  const body = JSON.parse(String(requests[0].init.body));
  assert.equal(body.model, 'gpt-test');
  assert.match(body.instructions, /^S/);
  assert.deepEqual(body.input.map((c: { role: string }) => c.role), ['user', 'assistant', 'user']);
  assert.equal(body.text.format.type, 'json_schema');
  assert.ok(body.text.format.schema);
  assert.equal(body.store, false);

  const respond = (status: number, json: unknown = {}) =>
    openaiModel({ key: 'k', model: 'm' }, async () => Response.json(json, { status }));
  assert.deepEqual(await respond(429).generate(request), { ok: false, reason: 'quota' });
  assert.deepEqual(await respond(500).generate(request), { ok: false, reason: 'error' });
  assert.deepEqual(await respond(200, { output: [] }).generate(request), { ok: false, reason: 'error' });
  assert.deepEqual(
    await respond(200, { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }).generate(request),
    { ok: false, reason: 'blocked' },
  );
  assert.deepEqual(
    await respond(200, { status: 'incomplete', incomplete_details: { reason: 'content_filter' } }).generate(request),
    { ok: false, reason: 'blocked' },
  );
  const thrower = openaiModel({ key: 'k', model: 'm' }, async () => {
    throw Object.assign(new Error('t'), { name: 'TimeoutError' });
  });
  assert.deepEqual(await thrower.generate(request), { ok: false, reason: 'timeout' });
  // 400 (esquema no admitido): un único reintento con json_object.
  const bodies: { text: { format: { type: string } } }[] = [];
  const retry = openaiModel({ key: 'k', model: 'm' }, async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return bodies.length === 1 ? Response.json({}, { status: 400 }) : Response.json(reply('ok'));
  });
  assert.deepEqual(await retry.generate(request), { ok: true, text: 'ok' });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].text.format.type, 'json_object');
});

test('UI strings exist in both languages', () => {
  const es = assistantMessages('es'),
    en = assistantMessages('en');
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  for (const value of [...Object.values(es), ...Object.values(en)]) assert.ok(value.trim());
  assert.match(es.footnote, /OpenAI/);
  assert.match(en.footnote, /OpenAI/);
  assert.equal(es.notConfiguredTitle, 'El asistente no está configurado');
});

test('the HomeContext type keeps the model away from emails and ids', () => {
  const sample: HomeContext = buildHomeContext(contextInput()).context;
  assert.doesNotMatch(JSON.stringify(sample), /[0-9a-f]{8}-[0-9a-f]{4}-/);
});
