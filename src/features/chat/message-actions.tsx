'use client';
import { ChevronDown, Copy, Pencil, Pin, PinOff, Reply, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Locale } from '@/lib/i18n/dictionaries';
import { chatMessages } from './messages';
import { emojis, type ChatPage } from './models';

/**
 * Message menu: a small chevron next to the bubble (also opened by long-press or
 * right-click on the bubble) with quick reactions and the message actions. Built on <details> so it
 * works without JavaScript and keeps keyboard access.
 */
export function MessageActions({
  locale,
  pending,
  own,
  reactions,
  onReply,
  onEdit,
  onRemove,
  onReaction,
  onCopy,
  pinned = false,
  onPin,
}: {
  locale: Locale;
  pending: boolean;
  own: boolean;
  pinned?: boolean;
  /** Absent while the pins migration is not applied, so the option stays hidden. */
  onPin?: () => void;
  /** Absent for messages without text. */
  onCopy?: () => void;
  reactions: ChatPage['reactions'];
  onReply: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onReaction: (emoji: string, enabled: boolean) => void;
}) {
  const t = chatMessages(locale);
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [start, setStart] = useState(false);
  const close = () => {
    if (ref.current) ref.current.open = false;
  };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      close();
      ref.current?.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const run = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <details
      ref={ref}
      className={`message-actions${up ? ' opens-up' : ''}${start ? ' opens-start' : ''}`}
      onToggle={(event) => {
        const details = event.currentTarget;
        setOpen(details.open);
        if (!details.open) return;
        // Only one menu at a time, opening upwards when there is no room below.
        for (const other of document.querySelectorAll<HTMLDetailsElement>(
          'details.message-actions[open]',
        ))
          if (other !== details) other.open = false;
        const log = details.closest('.chat-log')?.getBoundingClientRect();
        const box = details.getBoundingClientRect();
        setUp(
          !!log && log.bottom - box.bottom < 300 && box.top - log.top > log.bottom - box.bottom,
        );
        // Open towards the side with room so the menu never leaves the screen.
        setStart(box.right < 260);
        requestAnimationFrame(() =>
          details
            .querySelector('.message-actions-body')
            ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
        );
      }}
    >
      <summary>
        <ChevronDown size={18} aria-hidden="true" />
        <span className="sr-only">{t.actions}</span>
      </summary>
      <div className="message-actions-body" role="group" aria-label={t.actions}>
        <div
          className="chat-reactions message-reaction-options"
          role="group"
          aria-label={t.reaction}
        >
          {emojis.map((emoji) => {
            const reaction = reactions.find((r) => r.emoji === emoji);
            return (
              <button
                type="button"
                key={emoji}
                disabled={pending}
                aria-label={`${t.reaction} ${emoji}`}
                aria-pressed={reaction?.mine ?? false}
                onClick={run(() => onReaction(emoji, !reaction?.mine))}
              >
                {emoji}
              </button>
            );
          })}
        </div>
        <ul className="message-actions-list">
          <li>
            <button type="button" disabled={pending} onClick={run(onReply)}>
              <Reply size={18} aria-hidden="true" />
              {t.reply}
            </button>
          </li>
          {onCopy && (
            <li>
              <button type="button" disabled={pending} onClick={run(onCopy)}>
                <Copy size={18} aria-hidden="true" />
                {t.copy}
              </button>
            </li>
          )}
          {own && (
            <li>
              <button type="button" disabled={pending} onClick={run(onEdit)}>
                <Pencil size={18} aria-hidden="true" />
                {t.edit}
              </button>
            </li>
          )}
          {onPin && (
            <li>
              <button type="button" disabled={pending} onClick={run(onPin)}>
                {pinned ? (
                  <PinOff size={18} aria-hidden="true" />
                ) : (
                  <Pin size={18} aria-hidden="true" />
                )}
                {pinned ? t.unpin : t.pin}
              </button>
            </li>
          )}
          <li>
            <button type="button" className="danger" disabled={pending} onClick={run(onRemove)}>
              <Trash2 size={18} aria-hidden="true" />
              {t.remove}
            </button>
          </li>
        </ul>
        <p className="message-actions-note">{t.removedPolicy}</p>
      </div>
    </details>
  );
}
