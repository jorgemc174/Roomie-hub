// UT 381 · Chat con IA. Contratos compartidos entre servidor, cliente y pruebas.
export const ASSISTANT_MAX_LENGTH = 1000;

export type ShoppingOperation = {
  type: 'add_shopping_items';
  /** Lista existente del piso (UUID real) o null para crear una lista nueva con list_name. */
  list_id: string | null;
  list_name: string;
  items: string[];
};
export type ActivityOperation = {
  type: 'create_activity';
  /** UUID fijado al proponer: confirmar dos veces nunca crea dos actividades. */
  activity_id: string;
  title: string;
  date: string;
  start_time: string;
  end_time: string | null;
  location_kind: 'home' | 'outside';
  place: string;
  description: string;
};
export type AssistantOperation = ShoppingOperation | ActivityOperation;
export type AssistantProposal = { version: 1; operations: AssistantOperation[] };

export type OperationOutcome = {
  type: AssistantOperation['type'];
  ok: boolean;
  /** Enlace interno al módulo donde se refleja la acción. */
  href: string | null;
  label: string;
  error?: string;
};
export type ProposalResult = { outcomes: OperationOutcome[] };

export type ProposalStatus = 'pending' | 'confirming' | 'confirmed' | 'cancelled' | 'failed';
export type AssistantMessage = {
  id: string;
  role: 'user' | 'assistant';
  kind: 'text' | 'error' | 'result';
  body: string;
  reply_to: string | null;
  proposal: AssistantProposal | null;
  proposal_status: ProposalStatus | null;
  proposal_result: ProposalResult | null;
  created_at: string;
};

/** Contexto del piso activo que ve el modelo. Solo datos del piso y del usuario que pregunta. */
export type HomeContext = {
  home: { name: string; timezone: string; currency: string; today: string; weekday: string };
  me: string;
  members: string[];
  tasks: {
    task: string;
    assignee: string;
    mine: boolean;
    from: string;
    to: string;
    deadline: string | null;
    overdue: boolean;
  }[];
  shopping: { ref: string; name: string; completed: boolean; pending: string[]; pendingCount: number }[];
  balances: { person: string; balance: string; status: 'owed' | 'owes' | 'settled' }[];
  recentExpenses: { title: string; amount: string; payer: string; date: string }[];
  events: {
    type: 'activity' | 'reservation';
    title: string;
    starts: string;
    ends: string | null;
    place: string;
  }[];
  community: { person: string; positives: number; negatives: number; pendingPunishments: number }[];
  pendingPunishments: { person: string; description: string; severity: string }[];
  unavailable: string[];
};
/** Referencias cortas (L1, L2…) que ve el modelo → UUID reales de las listas. */
export type ContextRefs = { lists: Map<string, { id: string; name: string; completed: boolean }> };

export type SendResult = { messages: AssistantMessage[]; error?: string; duplicate?: boolean };
export type ProposalDecisionResult = { messages: AssistantMessage[]; error?: string };
