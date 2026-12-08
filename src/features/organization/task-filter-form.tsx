'use client';
import Form from 'next/form';
import type { ReactNode } from 'react';

// PA 4273: changing the view or the date updates the list at once through a
// client-side GET navigation. Without JavaScript the form still submits natively
// with the Apply button rendered inside <noscript>.
export function TaskFilterForm({ action, children }: { action: string; children: ReactNode }) {
  return (
    <Form
      action={action}
      replace
      scroll={false}
      className="form"
      onChange={(event) => {
        const target = event.target;
        // A partially typed date is not a filter yet; wait until it is complete.
        if (target instanceof HTMLInputElement && !target.checkValidity()) return;
        event.currentTarget.requestSubmit();
      }}
    >
      {children}
    </Form>
  );
}
