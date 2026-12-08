'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Sparkles, ArrowUpRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { useLocale } from '@/lib/i18n/provider';
import { assistantMessages } from './messages';
import { describeOperation } from './logic';
import { ASSISTANT_MAX_LENGTH, type AssistantMessage } from './models';
import { decideAssistantProposal, sendAssistantMessage } from './actions';

export function Assistant({
  homeId,
  timezone,
  initial,
  configured,
}: {
  homeId: string;
  timezone: string;
  initial: AssistantMessage[];
  configured: boolean;
}) {
  const locale = useLocale(),
    t = assistantMessages(locale);
  const [messages, setMessages] = useState(initial),
    [draft, setDraft] = useState(''),
    [pending, setPending] = useState(false),
    [question, setQuestion] = useState<string | null>(null),
    [deciding, setDeciding] = useState<string | null>(null),
    [error, setError] = useState(''),
    [hint, setHint] = useState('');
  // Refs síncronas: una segunda pulsación antes del siguiente render no vuelve a enviar.
  const busy = useRef(false),
    requestId = useRef<string | null>(null),
    input = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, question]);

  const time = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(value));

  const apply = (result: { messages: AssistantMessage[]; error?: string }) => {
    if (result.messages.length || !result.error) setMessages(result.messages);
    setError(result.error ?? '');
  };

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (busy.current) return;
    const text = draft.trim();
    if (!text) {
      setDraft('');
      setHint(t.emptyMessage);
      input.current?.focus();
      return;
    }
    if (text.length > ASSISTANT_MAX_LENGTH) {
      input.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setQuestion(text);
    setHint('');
    setError('');
    requestId.current ??= crypto.randomUUID();
    try {
      const result = await sendAssistantMessage(homeId, requestId.current, text);
      apply(result);
      if (!result.error) {
        setDraft('');
        requestId.current = null;
      }
    } catch {
      setError(t.error);
    } finally {
      busy.current = false;
      setPending(false);
      setQuestion(null);
      input.current?.focus();
    }
  }

  async function decide(messageId: string, decision: 'confirm' | 'cancel') {
    if (deciding) return;
    setDeciding(messageId);
    setError('');
    try {
      apply(await decideAssistantProposal(homeId, messageId, decision));
    } catch {
      setError(t.error);
    } finally {
      setDeciding(null);
    }
  }

  const suggestions = [
    { label: t.suggestionTasks, text: t.suggestionTasks },
    { label: t.suggestionBalances, text: t.suggestionBalances },
    { label: t.suggestionShopping, text: t.suggestionShoppingPrompt },
    { label: t.suggestionActivity, text: t.suggestionActivityPrompt },
  ];
  const empty = !messages.length && !question;
  const length = draft.trim().length;

  return (
    <div className={`chat-shell assistant-shell${empty ? ' is-empty' : ''}`}>
      {!configured && (
        <div role="status" className="notice assistant-unconfigured">
          <strong>{t.notConfiguredTitle}</strong>
          <span>{t.notConfigured}</span>
        </div>
      )}
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {configured && (
        <div className="assistant-suggestions" role="group" aria-label={t.suggestions}>
          {suggestions.map((s) => (
            <button
              key={s.label}
              type="button"
              disabled={pending}
              onClick={() => {
                setDraft(s.text);
                requestId.current = null;
                setHint('');
                requestAnimationFrame(() => {
                  const el = input.current;
                  if (el) {
                    el.focus();
                    el.setSelectionRange(el.value.length, el.value.length);
                  }
                });
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={log}
        className="chat-log assistant-log"
        role="log"
        aria-label={t.assistantTab}
        aria-live="polite"
        aria-busy={pending}
        tabIndex={0}
      >
        {empty && <EmptyState title={t.assistantName} description={t.empty} icon={<Sparkles size={24} />} />}
        {messages.map((m) => {
          if (m.role === 'user')
            return (
              <article key={m.id} className="chat-message own">
                <header className="row wrap">
                  <strong>{t.you}</strong>
                  <time dateTime={m.created_at} className="muted text-sm">
                    {time(m.created_at)}
                  </time>
                </header>
                <p className="chat-text">{m.body}</p>
              </article>
            );
          const status = m.proposal_status;
          return (
            <article
              key={m.id}
              className={`chat-message assistant-message${m.kind === 'error' ? ' is-error' : ''}${m.kind === 'result' ? ' is-result' : ''}`}
            >
              <header className="row wrap">
                <span className="badge assistant-badge">{t.assistantName}</span>
                <time dateTime={m.created_at} className="muted text-sm">
                  {time(m.created_at)}
                </time>
              </header>
              <p className="chat-text">{m.body}</p>
              {m.proposal && (
                <section className="assistant-proposal" aria-label={t.confirmTitle}>
                  <h3>{t.confirmTitle}</h3>
                  <ul>
                    {m.proposal.operations.map((op, index) => (
                      <li key={index}>{describeOperation(op, t, locale)}</li>
                    ))}
                  </ul>
                  {status === 'pending' ? (
                    <div className="row wrap">
                      <button
                        type="button"
                        className="primary"
                        disabled={deciding !== null}
                        aria-busy={deciding === m.id}
                        onClick={() => void decide(m.id, 'confirm')}
                      >
                        {deciding === m.id ? t.confirming : t.confirm}
                      </button>
                      <button
                        type="button"
                        disabled={deciding !== null}
                        onClick={() => void decide(m.id, 'cancel')}
                      >
                        {t.cancel}
                      </button>
                    </div>
                  ) : (
                    <>
                      <p
                        role="status"
                        className={`assistant-status is-${status ?? 'closed'}`}
                      >
                        {status === 'confirmed'
                          ? t.statusConfirmed
                          : status === 'cancelled'
                            ? t.statusCancelled
                            : status === 'failed'
                              ? t.statusFailed
                              : status === 'confirming'
                                ? t.confirming
                                : t.statusExpired}
                      </p>
                      {(m.proposal_result?.outcomes ?? []).some((o) => o.href) && (
                        <ul className="assistant-links">
                          {m.proposal_result?.outcomes
                            .filter((o) => o.href)
                            .map((o) => (
                              <li key={`${o.type}-${o.href}`}>
                                <Link className="text-link" href={o.href!}>
                                  {t.view}: {o.label}
                                  <ArrowUpRight size={16} aria-hidden="true" />
                                </Link>
                              </li>
                            ))}
                        </ul>
                      )}
                    </>
                  )}
                </section>
              )}
            </article>
          );
        })}
        {question && (
          <>
            <article className="chat-message own is-sending">
              <header className="row wrap">
                <strong>{t.you}</strong>
              </header>
              <p className="chat-text">{question}</p>
            </article>
            <article className="chat-message assistant-message is-thinking">
              <header className="row wrap">
                <span className="badge assistant-badge">{t.assistantName}</span>
              </header>
              <p className="chat-text">{t.thinking}</p>
            </article>
          </>
        )}
      </div>
      {configured && (
        <form onSubmit={send} className="panel stack chat-composer assistant-composer" noValidate>
          <label htmlFor="assistant-question" className="sr-only">
            {t.message}
          </label>
          <div className="assistant-input-row">
            <textarea
              id="assistant-question"
              ref={input}
              name="question"
              rows={2}
              maxLength={ASSISTANT_MAX_LENGTH}
              placeholder={t.placeholder}
              value={draft}
              aria-describedby="assistant-hint assistant-footnote"
              aria-invalid={hint ? true : undefined}
              readOnly={pending}
              onChange={(e) => {
                setDraft(e.target.value);
                requestId.current = null;
                if (hint) setHint('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button className="primary" disabled={pending || !length} aria-busy={pending}>
              {pending ? t.sending : t.send}
            </button>
          </div>
          <div className="assistant-meta">
            <small id="assistant-hint" className={hint ? 'assistant-hint is-error' : 'assistant-hint'} aria-live="polite">
              {hint}
            </small>
            <small className="muted" aria-hidden="true">
              {t.counter.replace('{n}', String(draft.length)).replace('{max}', String(ASSISTANT_MAX_LENGTH))}
            </small>
          </div>
          <small id="assistant-footnote" className="muted assistant-footnote">
            {t.footnote}
          </small>
        </form>
      )}
    </div>
  );
}
