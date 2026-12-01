'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Plus, X, ChevronDown } from 'lucide-react';

const SHEET_FOCUSABLE =
  'a[href], button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

export function CreatePanel({
  title,
  closeLabel,
  id,
  defaultOpen = false,
  presentation = 'inline',
  children,
}: {
  title: string;
  closeLabel: string;
  id?: string;
  defaultOpen?: boolean;
  presentation?: 'inline' | 'sheet';
  children: ReactNode;
}) {
  const titleId = useId();
  const details = useRef<HTMLDetailsElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const isSheet = presentation === 'sheet';
  const [sheetOpen, setSheetOpen] = useState(isSheet && defaultOpen);

  function close() {
    if (!details.current) return;
    if (isSheet) {
      restoreFocus.current = true;
      details.current.open = false;
      setSheetOpen(false);
      return;
    }
    details.current.open = false;
    details.current.querySelector('summary')?.focus();
  }

  useEffect(() => {
    if (!isSheet || !sheetOpen) return;
    const element = details.current;
    const panelBody = body.current;
    if (!element || !panelBody) return;

    const inerted: HTMLElement[] = [];
    for (
      let current: HTMLElement | null = panelBody;
      current && current !== document.body;
      current = current.parentElement
    ) {
      const parent: HTMLElement | null = current.parentElement;
      if (!parent) break;
      const siblings: Element[] = Array.from(parent.children);
      for (const child of siblings) {
        if (
          child instanceof HTMLElement &&
          child !== current &&
          !child.classList.contains('ui-sheet-backdrop') &&
          !child.inert
        ) {
          child.inert = true;
          inerted.push(child);
        }
      }
    }

    const root = document.documentElement;
    const previousLocks = Number(root.dataset.sheetLocks || '0');
    root.dataset.sheetLocks = String(previousLocks + 1);

    const frame = requestAnimationFrame(() => {
      const fields = Array.from(
        panelBody.querySelectorAll<HTMLElement>(
          'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)',
        ),
      );
      const firstField =
        fields.find((field) => field.getClientRects().length > 0) ??
        panelBody.querySelector<HTMLElement>('button.ui-create-close');
      firstField?.focus();
    });

    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        restoreFocus.current = true;
        element!.open = false;
        setSheetOpen(false);
        return;
      }
      if (event.key === 'Tab') {
        const focusable = Array.from(
          panelBody!.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE),
        ).filter(
          (item) =>
            item.getClientRects().length > 0 && getComputedStyle(item).visibility !== 'hidden',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const activeEl = document.activeElement;
        if (event.shiftKey) {
          if (activeEl === first || !(activeEl instanceof Node) || !panelBody!.contains(activeEl)) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          activeEl === last ||
          !(activeEl instanceof Node) ||
          !panelBody!.contains(activeEl)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      for (const el of inerted) el.inert = false;
      const remaining = Number(root.dataset.sheetLocks || '1') - 1;
      if (remaining <= 0) delete root.dataset.sheetLocks;
      else root.dataset.sheetLocks = String(remaining);
      if (restoreFocus.current) {
        restoreFocus.current = false;
        element.querySelector('summary')?.focus();
      }
    };
  }, [isSheet, sheetOpen]);

  return (
    <details
      className="panel ui-create-panel"
      data-presentation={isSheet ? 'sheet' : undefined}
      id={id}
      open={defaultOpen}
      ref={details}
      onToggle={(event) => {
        if (!isSheet || event.target !== event.currentTarget) return;
        setSheetOpen(event.currentTarget.open);
      }}
    >
      <summary>
        <Plus size={20} aria-hidden="true" />
        <span>{title}</span>
        {!isSheet && <ChevronDown className="ui-disclosure-chevron" size={18} aria-hidden="true" />}
      </summary>
      {isSheet && <div className="ui-sheet-backdrop" aria-hidden="true" onClick={close} />}
      <div
        className="ui-create-body"
        ref={body}
        role={isSheet && sheetOpen ? 'dialog' : undefined}
        aria-modal={isSheet && sheetOpen ? true : undefined}
        aria-labelledby={isSheet && sheetOpen ? titleId : undefined}
      >
        {isSheet && (
          <div className="ui-sheet-header">
            <span className="ui-sheet-handle" aria-hidden="true" />
            <div className="ui-sheet-title-row">
              <strong id={titleId} className="ui-sheet-title">
                {title}
              </strong>
              <button
                className="button secondary ui-create-close"
                type="button"
                aria-label={closeLabel}
                onClick={close}
              >
                <X size={16} aria-hidden="true" />
                <span>{closeLabel}</span>
              </button>
            </div>
          </div>
        )}
        {children}
        {!isSheet && (
          <button className="button secondary ui-create-close" type="button" onClick={close}>
            <X size={16} aria-hidden="true" />
            {closeLabel}
          </button>
        )}
      </div>
    </details>
  );
}
