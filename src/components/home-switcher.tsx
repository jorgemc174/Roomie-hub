'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Check, ChevronDown, House, Settings2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

export type SwitcherHome = { id: string; name: string };

const workspaceSections = new Set(['calendar', 'expenses', 'community', 'chat', 'settings']);

/** Keeps the current section when switching homes, but never an item that belongs to the old home. */
export function switchHref(pathname: string, from: string, to: string) {
  const [, , current, section] = pathname.split('/');
  return current === from && section && workspaceSections.has(section)
    ? `/homes/${to}/${section}`
    : `/homes/${to}`;
}

/**
 * Header home selector (PA 4359): a disclosure with plain links, not an ARIA menu.
 * The current home is marked with aria-current and "My homes" stays available to manage them.
 */
export function HomeSwitcher({
  homeId,
  homeName,
  homes,
  labels,
}: {
  homeId: string;
  homeName: string;
  homes: SwitcherHome[];
  labels: { brand: string; switchHome: string; currentHome: string; manageHomes: string };
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname() ?? `/homes/${homeId}`;
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const list = homes.some((h) => h.id === homeId)
    ? homes
    : [{ id: homeId, name: homeName }, ...homes];

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[aria-current="page"], a')?.focus();
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !wrap.current?.contains(event.target)) setOpen(false);
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Arrow keys move between options as in a list; Tab keeps the normal order.
  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const links = Array.from(panel.current?.querySelectorAll<HTMLElement>('a') ?? []);
    if (!links.length) return;
    event.preventDefault();
    const index = links.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? links.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
    links[next]?.focus();
  }

  return (
    <div className="home-switcher" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className="workspace-identity home-switcher-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${labels.switchHome}. ${labels.currentHome}: ${homeName}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="workspace-brand">{labels.brand}</span>
        <strong>{homeName}</strong>
        <ChevronDown className="home-switcher-chevron" size={16} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          className="home-switcher-panel"
          role="region"
          aria-label={labels.switchHome}
          onKeyDown={moveFocus}
        >
          <p className="home-switcher-title">{labels.switchHome}</p>
          <ul>
            {list.map((home) => {
              const current = home.id === homeId;
              return (
                <li key={home.id}>
                  <Link
                    className="home-switcher-option"
                    href={current ? `/homes/${home.id}` : switchHref(pathname, homeId, home.id)}
                    aria-current={current ? 'page' : undefined}
                    onClick={() => setOpen(false)}
                  >
                    <House size={18} aria-hidden="true" />
                    <span>{home.name}</span>
                    {current && (
                      <>
                        <Check className="home-switcher-check" size={18} aria-hidden="true" />
                        <span className="sr-only">{labels.currentHome}</span>
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link className="home-switcher-manage" href="/homes" onClick={() => setOpen(false)}>
            <Settings2 size={18} aria-hidden="true" />
            {labels.manageHomes}
          </Link>
        </div>
      )}
    </div>
  );
}
