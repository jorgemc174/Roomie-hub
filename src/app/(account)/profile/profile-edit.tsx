'use client';
import { Pencil } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

const target = '#profile-language';

/** The profile reads first; the form stays mounted and opens with «Editar» or its deep link. */
export function ProfileEdit({ label, children }: { label: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const open = () => {
      if (details.current) details.current.open = true;
      document.querySelector(target)?.scrollIntoView({ block: 'center' });
    };
    const onHash = () => {
      if (location.hash === target) open();
    };
    // Following the same link twice does not change the hash.
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(`a[href="${target}"]`))
        requestAnimationFrame(open);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('click', onClick);
    };
  }, []);
  return (
    <details className="profile-edit" ref={details}>
      <summary className="button secondary">
        <Pencil size={16} aria-hidden="true" />
        {label}
      </summary>
      {children}
    </details>
  );
}
