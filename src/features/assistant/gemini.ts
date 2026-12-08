// Cliente mínimo de la API REST de Google Gemini (generateContent) con fetch, sin SDK.
// Solo se usa en el servidor: la clave nunca llega al navegador (no lleva prefijo NEXT_PUBLIC_).
import { MODEL_RESPONSE_SCHEMA } from './logic';

/** Flash estable más reciente con nivel gratuito según ai.google.dev (consultado el 2026-12-08). */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export type ModelTurn = { role: 'user' | 'model'; text: string };
export type ModelRequest = { system: string; history: ModelTurn[]; question: string };
export type ModelFailure = 'quota' | 'blocked' | 'timeout' | 'error';
export type ModelResult = { ok: true; text: string } | { ok: false; reason: ModelFailure };
export type AssistantModel = { generate(request: ModelRequest): Promise<ModelResult> };

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export function geminiSettings(env: Record<string, string | undefined> = process.env) {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  // Un nombre de modelo inválido no debe permitir alterar la URL.
  if (!/^[a-z0-9][a-z0-9.\-]{1,80}$/i.test(model)) return null;
  return { key, model };
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

export function geminiModel(
  settings: { key: string; model: string },
  fetcher: FetchLike = fetch,
  timeoutMs = 25000,
): AssistantModel {
  const call = async (request: ModelRequest, schema: boolean) => {
    const body = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [
        ...request.history.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] })),
        { role: 'user', parts: [{ text: request.question }] },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        ...(schema ? { responseJsonSchema: MODEL_RESPONSE_SCHEMA } : {}),
        maxOutputTokens: 4096,
      },
    };
    return fetcher(`${ENDPOINT}/${encodeURIComponent(settings.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': settings.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
  };
  return {
    async generate(request) {
      try {
        let response = await call(request, true);
        // Si el modelo configurado no acepta el esquema, se repite una vez sin él: el prompt ya
        // describe el formato y el servidor valida la respuesta igualmente.
        if (response.status === 400) response = await call(request, false);
        if (response.status === 429) return { ok: false, reason: 'quota' };
        if (!response.ok) return { ok: false, reason: 'error' };
        const data = (await response.json()) as GeminiResponse;
        if (data.promptFeedback?.blockReason) return { ok: false, reason: 'blocked' };
        const candidate = data.candidates?.[0];
        const text = (candidate?.content?.parts ?? [])
          .filter((part) => !part.thought && typeof part.text === 'string')
          .map((part) => part.text)
          .join('')
          .trim();
        if (!text)
          return {
            ok: false,
            reason: ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(
              candidate?.finishReason ?? '',
            )
              ? 'blocked'
              : 'error',
          };
        return { ok: true, text };
      } catch (error) {
        const name = (error as { name?: string })?.name;
        return { ok: false, reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'error' };
      }
    },
  };
}
