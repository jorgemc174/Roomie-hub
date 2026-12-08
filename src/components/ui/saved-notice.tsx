'use client';
import { useEffect, type ReactNode } from 'react';
import { Feedback } from './feedback';

// Shows a one-off success notice that arrived through the URL after a redirect and
// removes those parameters, so reloading or sharing the page does not repeat it.
export function SavedNotice({ params, children }: { params: string[]; children: ReactNode }) {
  const key = params.join(',');
  useEffect(() => {
    const url = new URL(window.location.href);
    let changed = false;
    for (const name of key.split(','))
      if (url.searchParams.has(name)) {
        url.searchParams.delete(name);
        changed = true;
      }
    if (changed) window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [key]);
  return (
    <div className="saved-notice">
      <Feedback kind="success">{children}</Feedback>
    </div>
  );
}
