// UT 381 · orquestación del asistente con dependencias inyectables (las pruebas usan dobles y
// nunca llaman a Gemini). La capa de server actions conecta Supabase y el cliente real.
import { cleanQuestion, describeOperation, modelHistory, parseModelReply, storedProposal, systemPrompt } from './logic';
import type { AssistantModel } from './gemini';
import type {
  ActivityOperation,
  AssistantMessage,
  AssistantProposal,
  ContextRefs,
  HomeContext,
  OperationOutcome,
  ProposalResult,
} from './models';
import { assistantMessages } from './messages';

export class AssistantError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

export type AssistantStore = {
  post(requestId: string, text: string): Promise<{ id: string; duplicate: boolean }>;
  saveReply(questionId: string, body: string, kind: 'text' | 'error', proposal: AssistantProposal | null): Promise<string>;
  list(): Promise<AssistantMessage[]>;
  claim(messageId: string): Promise<unknown>;
  finish(
    messageId: string,
    outcome: 'confirmed' | 'failed' | 'cancelled',
    detail: ProposalResult | null,
    note: string | null,
  ): Promise<void>;
};
export type HomeExecutor = {
  createList(name: string): Promise<string>;
  addItem(listId: string, name: string): Promise<void>;
  createActivity(op: ActivityOperation): Promise<void>;
  links: { shopping(listId: string): string; activity(op: ActivityOperation): string };
};

export async function askAssistant(input: {
  requestId: string;
  text: unknown;
  locale: string;
  store: AssistantStore;
  model: AssistantModel | null;
  loadContext: () => Promise<{ context: HomeContext; refs: ContextRefs }>;
  newId: () => string;
}): Promise<{ duplicate: boolean }> {
  const text = cleanQuestion(input.text);
  if (!text) throw new AssistantError('invalid_message');
  if (!input.model) throw new AssistantError('not_configured');
  const t = assistantMessages(input.locale);
  const question = await input.store.post(input.requestId, text);
  // Doble pulsación o reintento con el mismo identificador: una sola entrada y una sola respuesta.
  if (question.duplicate) return { duplicate: true };
  let reply: string, proposal: AssistantProposal | null = null, kind: 'text' | 'error' = 'text';
  try {
    const [{ context, refs }, history] = await Promise.all([input.loadContext(), input.store.list()]);
    const result = await input.model.generate({
      system: systemPrompt(context, input.locale),
      history: modelHistory(history, question.id),
      question: text,
    });
    if (!result.ok) {
      kind = 'error';
      reply =
        result.reason === 'quota' ? t.modelQuota : result.reason === 'blocked' ? t.modelBlocked : t.modelError;
    } else {
      const parsed = parseModelReply(result.text, refs, context.home.today, input.newId);
      proposal = parsed.proposal;
      reply = parsed.reply;
      if (parsed.dropped && !proposal) reply = [reply, t.modelDropped].filter(Boolean).join('\n\n');
      if (!reply) reply = proposal ? t.confirmTitle : t.modelError;
    }
  } catch {
    kind = 'error';
    reply = t.modelError;
    proposal = null;
  }
  await input.store.saveReply(question.id, reply, kind, proposal);
  return { duplicate: false };
}

function failure(code: string | undefined, t: ReturnType<typeof assistantMessages>) {
  return code === 'list_completed'
    ? t.failListLocked
    : code === 'not_found'
      ? t.failMissing
      : code?.startsWith('invalid') || code === 'activity_location_required'
        ? t.failInvalid
        : t.failGeneric;
}

/** PA 4315: ejecuta una propuesta confirmada con las RPC normales del piso (una sola vez). */
export async function confirmProposal(input: {
  messageId: string;
  locale: string;
  store: AssistantStore;
  executor: HomeExecutor;
}) {
  const t = assistantMessages(input.locale);
  const claimed = await input.store.claim(input.messageId);
  if (claimed == null) throw new AssistantError('proposal_closed');
  const proposal = storedProposal(claimed);
  if (!proposal) {
    await input.store.finish(input.messageId, 'failed', { outcomes: [] }, `${t.resultNone} ${t.failInvalid}`);
    return;
  }
  const outcomes: OperationOutcome[] = [];
  for (const op of proposal.operations) {
    if (op.type === 'add_shopping_items') {
      let listId = op.list_id;
      try {
        if (!listId) listId = await input.executor.createList(op.list_name);
        for (const item of op.items) await input.executor.addItem(listId, item);
        outcomes.push({
          type: op.type,
          ok: true,
          href: input.executor.links.shopping(listId),
          label: t.resultShopping.replace('{list}', op.list_name),
        });
      } catch (error) {
        outcomes.push({
          type: op.type,
          ok: false,
          href: listId ? input.executor.links.shopping(listId) : null,
          label: t.resultShopping.replace('{list}', op.list_name),
          error: failure((error as { message?: string })?.message, t),
        });
      }
    } else {
      try {
        await input.executor.createActivity(op);
        outcomes.push({
          type: op.type,
          ok: true,
          href: input.executor.links.activity(op),
          label: t.resultActivity.replace('{title}', op.title),
        });
      } catch (error) {
        outcomes.push({
          type: op.type,
          ok: false,
          href: null,
          label: t.resultActivity.replace('{title}', op.title),
          error: failure((error as { message?: string })?.message, t),
        });
      }
    }
  }
  const done = outcomes.filter((o) => o.ok).length;
  const lines = proposal.operations.map((op, i) =>
    `- ${describeOperation(op, t, input.locale)}${outcomes[i].ok ? '' : ` (${outcomes[i].error})`}`,
  );
  const head = done === outcomes.length ? t.resultDone : done ? t.resultPartial : t.resultNone;
  await input.store.finish(
    input.messageId,
    done === outcomes.length ? 'confirmed' : 'failed',
    { outcomes },
    [head, ...lines].join('\n'),
  );
}

/** PA 4315: cancelar no toca ningún dato del piso, solo cierra la propuesta. */
export async function cancelProposal(input: { messageId: string; store: AssistantStore }) {
  await input.store.finish(input.messageId, 'cancelled', null, null);
}
