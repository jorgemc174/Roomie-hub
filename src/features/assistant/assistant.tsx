'use client';
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, SendHorizontal, Sparkles } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { useLocale } from '@/lib/i18n/provider';
import { dayKey, dayLabel } from '@/features/chat/logic';
import { assistantMessages } from './messages';
import { describeOperation } from './logic';
import { ASSISTANT_MAX_LENGTH, type AssistantMessage } from './models';
import { decideAssistantProposal, sendAssistantMessage } from './actions';

function AssistantAvatar() {
  return (
    <span className="chat-avatar assistant-avatar" aria-hidden="true">
      <Sparkles size={18} />
    </span>
  );
}

export function Assistant({
  homeId,
  timezone,
  initial,
  configured,
  tabs,
}: {
  homeId: string;
  timezone: string;
  initial: AssistantMessage[];
  configured: boolean;
  /** Links to the home chat and this page, shown in the same bar as the chat. */
  tabs?: ReactNode;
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
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const format = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(value));
  const clock = (value: string) =>
    new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: timezone }).format(
      new Date(value),
    );
  const today = dayKey(new Date().toISOString(), timezone);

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
    <div className={`chat-shell chat-room assistant-shell${empty ? ' is-empty' : ''}`}>
      <header className="chat-bar">
        <h1>{t.assistantTab}</h1>
        {tabs}
      </header>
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
      <div className="chat-window">
        <div
          ref={log}
          className="chat-log assistant-log"
          role="log"
          aria-label={t.assistantTab}
          aria-live="polite"
          aria-busy={pending}
          tabIndex={0}
        >
          <p className="assistant-about">
            {t.footnote} {t.privacy}
          </p>
          {empty && (
            <EmptyState
              title={t.assistantName}
              description={t.empty}
              icon={<Sparkles size={24} />}
            />
          )}
          {messages.map((m, index) => {
            const day = dayKey(m.created_at, timezone);
            const newDay = !index || dayKey(messages[index - 1].created_at, timezone) !== day;
            const separator = newDay && (
              <div className="chat-day" role="separator">
                <span>{dayLabel(day, today, locale)}</span>
              </div>
            );
            const sentAt = (
              <time dateTime={m.created_at} title={format(m.created_at)}>
                {clock(m.created_at)}
              </time>
            );
            if (m.role === 'user')
              return (
                <Fragment key={m.id}>
                  {separator}
                  <article className="chat-message own group-first">
                    <header className="chat-byline">
                      <strong className="sr-only">{t.you}</strong>
                      {sentAt}
                    </header>
                    <div className="chat-bubble">
                      <p className="chat-text">{m.body}</p>
                    </div>
                  </article>
                </Fragment>
              );
            const status = m.proposal_status;
            return (
              <Fragment key={m.id}>
                {separator}
                <article
                  className={`chat-message assistant-message group-first${m.kind === 'error' ? ' is-error' : ''}${m.kind === 'result' ? ' is-result' : ''}`}
                >
                  <AssistantAvatar />
                  <header className="chat-byline">
                    <strong className="chat-author">{t.assistantName}</strong>
                    {sentAt}
                  </header>
                  <div className="chat-bubble">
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
                  </div>
                </article>
              </Fragment>
            );
          })}
          {question && (
            <>
              <article className="chat-message own group-first is-sending">
                <strong className="sr-only">{t.you}</strong>
                <div className="chat-bubble">
                  <p className="chat-text">{question}</p>
                </div>
              </article>
              <article className="chat-message assistant-message group-first is-thinking">
                <AssistantAvatar />
                <header className="chat-byline">
                  <strong className="chat-author">{t.assistantName}</strong>
                </header>
                <div className="chat-bubble">
                  <p className="chat-text">{t.thinking}</p>
                </div>
              </article>
            </>
          )}
        </div>
        {configured && (
          <form onSubmit={send} className="chat-composer assistant-composer" noValidate>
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
            <label htmlFor="assistant-question" className="sr-only">
              {t.message}
            </label>
            <div className="chat-compose-row">
              <textarea
                id="assistant-question"
                ref={input}
                name="question"
                rows={1}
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
              <button
                className="primary chat-send"
                aria-label={pending ? t.sending : t.send}
                disabled={pending || !length}
                aria-busy={pending}
              >
                <SendHorizontal size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="assistant-meta">
              <small
                id="assistant-hint"
                className={hint ? 'assistant-hint is-error' : 'assistant-hint'}
                aria-live="polite"
              >
                {hint}
              </small>
              {!hint && <small id="assistant-footnote">{t.notice}</small>}
              {draft.length > ASSISTANT_MAX_LENGTH * 0.8 && (
                <small aria-hidden="true">
                  {t.counter
                    .replace('{n}', String(draft.length))
                    .replace('{max}', String(ASSISTANT_MAX_LENGTH))}
                </small>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
