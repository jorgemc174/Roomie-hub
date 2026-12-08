// Cliente mínimo de la API de OpenAI (Responses API) con fetch, sin SDK.
// Solo se usa en el servidor: la clave nunca llega al navegador (no lleva prefijo NEXT_PUBLIC_).
import { MODEL_RESPONSE_SCHEMA } from './logic';

/** Modelo pedido por Jorge (2026-12-08): ChatGPT Luna. Se puede cambiar con OPENAI_MODEL. */
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
export const OPENAI_ENDPOINT = 'https://api.openai.com/v1/responses';

export type ModelTurn = { role: 'user' | 'model'; text: string };
export type ModelRequest = { system: string; history: ModelTurn[]; question: string };
export type ModelFailure = 'quota' | 'blocked' | 'timeout' | 'error';
export type ModelResult = { ok: true; text: string } | { ok: false; reason: ModelFailure };
export type AssistantModel = { generate(request: ModelRequest): Promise<ModelResult> };

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export function modelSettings(env: Record<string, string | undefined> = process.env) {
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  const model = env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  if (!/^[a-z0-9][a-z0-9.\-_:]{1,80}$/i.test(model)) return null;
  return { key, model };
}

type OpenAIResponse = {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
};

export function openaiModel(
  settings: { key: string; model: string },
  fetcher: FetchLike = fetch,
  timeoutMs = 45000,
): AssistantModel {
  const call = (request: ModelRequest, schema: boolean) =>
    fetcher(OPENAI_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.key}` },
      body: JSON.stringify({
        model: settings.model,
        // El prompt ya pide JSON; se recuerda por si el modelo no admite el esquema.
        instructions: `${request.system}\n\nResponde únicamente con un objeto JSON válido.`,
        input: [
          ...request.history.map((turn) => ({
            role: turn.role === 'user' ? 'user' : 'assistant',
            content: turn.text,
          })),
          { role: 'user', content: request.question },
        ],
        text: {
          format: schema
            ? { type: 'json_schema', name: 'assistant_reply', schema: MODEL_RESPONSE_SCHEMA, strict: false }
            : { type: 'json_object' },
        },
        max_output_tokens: 8192,
        store: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
  return {
    async generate(request) {
      try {
        let response = await call(request, true);
        // Si el modelo no acepta el esquema, un único reintento con JSON libre (el servidor valida igual).
        if (response.status === 400) response = await call(request, false);
        if (response.status === 429) return { ok: false, reason: 'quota' };
        if (!response.ok) return { ok: false, reason: 'error' };
        const data = (await response.json()) as OpenAIResponse;
        if (data.incomplete_details?.reason === 'content_filter') return { ok: false, reason: 'blocked' };
        const parts = (data.output ?? [])
          .filter((item) => item.type === 'message')
          .flatMap((item) => item.content ?? []);
        if (parts.some((part) => part.type === 'refusal')) return { ok: false, reason: 'blocked' };
        const text = parts
          .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('')
          .trim();
        return text ? { ok: true, text } : { ok: false, reason: 'error' };
      } catch (error) {
        const name = (error as { name?: string })?.name;
        return { ok: false, reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'error' };
      }
    },
  };
}
