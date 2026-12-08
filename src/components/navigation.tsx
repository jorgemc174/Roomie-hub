'use client';
import Link from 'next/link';
import { NavigationHint } from './navigation-hint';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { House, CalendarDays, Wallet, Heart, MessageCircle, ChevronRight } from 'lucide-react';
import type { Messages } from '@/lib/i18n/dictionaries';
export const modules = [
  { key: 'calendar', icon: CalendarDays },
  { key: 'expenses', icon: Wallet },
  { key: 'community', icon: Heart },
  { key: 'chat', icon: MessageCircle },
] as const;
const sections = [{ key: 'home', icon: House } as const, ...modules];
type PopoverKey = 'calendar' | 'expenses' | 'community' | 'chat';
const COMPACT_MEDIA = '(max-width: 1050px)';

function subscribeCompact(onStoreChange: () => void) {
  if (typeof window === 'undefined') return () => {};
  const mq = window.matchMedia(COMPACT_MEDIA);
  mq.addEventListener('change', onStoreChange);
  return () => mq.removeEventListener('change', onStoreChange);
}

function getCompactSnapshot() {
  return typeof window !== 'undefined' && window.matchMedia(COMPACT_MEDIA).matches;
}

function getCompactServerSnapshot() {
  return false;
}

function subTabsFor(homeId: string, key: PopoverKey, t: Messages) {
  const base = `/homes/${homeId}`;
  if (key === 'calendar') {
    return [
      { id: 'month', href: `${base}/calendar`, label: t.navMonth },
      { id: 'upcoming', href: `${base}/calendar?view=upcoming`, label: t.navUpcoming },
      { id: 'history', href: `${base}/calendar?view=history`, label: t.navHistory },
    ];
  }
  if (key === 'expenses') {
    return [
      { id: 'expenses', href: `${base}/expenses?tab=expenses`, label: t.navMovements },
      { id: 'balances', href: `${base}/expenses?tab=balances`, label: t.navBalances },
      { id: 'recurring', href: `${base}/expenses?tab=recurring`, label: t.navRecurring },
      { id: 'shopping', href: `${base}/expenses?tab=shopping`, label: t.navShopping },
    ];
  }
  if (key === 'chat') {
    return [
      { id: 'chat', href: `${base}/chat`, label: t.navHomeChat },
      { id: 'assistant', href: `${base}/assistant`, label: t.navAssistant },
    ];
  }
  return [
    { id: 'points', href: `${base}/community?tab=points`, label: t.navRanking },
    { id: 'tasks', href: `${base}/community?tab=tasks`, label: t.navTasks },
    { id: 'punishments', href: `${base}/community?tab=punishments`, label: t.navPunishments },
  ];
}

function isSubTabCurrent(pathname: string, homeId: string, key: PopoverKey, id: string): boolean {
  if (typeof window === 'undefined') return false;
  if (key === 'chat') return pathname.startsWith(`/homes/${homeId}/${id}`);
  const search = new URLSearchParams(window.location.search);
  if (key === 'calendar' && pathname === `/homes/${homeId}/calendar`) {
    const view = search.get('view') || 'month';
    return id === view;
  }
  if (key === 'expenses' && pathname === `/homes/${homeId}/expenses`) {
    const tab = search.get('tab') || 'expenses';
    if (id === 'expenses') return tab === 'expenses' || tab === 'history';
    return id === tab;
  }
  if (key === 'community' && pathname === `/homes/${homeId}/community`) {
    const tab = search.get('tab') || 'points';
    if (id === 'points') return tab === 'points' || tab === 'ranking' || tab === 'reasons';
    if (id === 'tasks') return tab === 'tasks' || tab === 'absences';
    return id === tab;
  }
  return false;
}

export function HomeSections({ homeId, t }: { homeId: string; t: Messages }) {
  return (
    <nav className="home-sections" aria-label={t.homeSections}>
      <ul>
        {sections.map(({ key, icon: Icon }) => {
          const href = `/homes/${homeId}${key === 'home' ? '' : `/${key}`}`;
          return (
            <li key={key}>
              <Link href={href}>
                <Icon size={20} aria-hidden="true" />
                {t[key]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function Navigation({ homeId, t }: { homeId: string; t: Messages }) {
  // Keep Navigation hook-free so callers using Navigation(props) directly get a valid React element.
  return <InteractiveNavigation homeId={homeId} t={t} />;
}

function InteractiveNavigation({ homeId, t }: { homeId: string; t: Messages }) {
  const pathname = usePathname();
  const isCompact = useSyncExternalStore(
    subscribeCompact,
    getCompactSnapshot,
    getCompactServerSnapshot,
  );
  const navRef = useRef<HTMLElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdOrigin = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef<PopoverKey | null>(null);
  const triggerRefs = useRef<Partial<Record<PopoverKey, HTMLButtonElement | null>>>({});
  const linkRefs = useRef<Partial<Record<PopoverKey, HTMLAnchorElement | null>>>({});
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [hoverState, setHoverState] = useState<{ path: string; key: PopoverKey } | null>(null);
  const [pinnedState, setPinnedState] = useState<{ path: string; key: PopoverKey } | null>(null);
  const hoverSection = hoverState?.path === pathname ? hoverState.key : null;
  const pinnedSection = pinnedState?.path === pathname ? pinnedState.key : null;
  const openSection = pinnedSection ?? hoverSection;
  const popoverBaseId = useId();

  const closeAll = () => {
    returnFocusRef.current = null;
    setPinnedState(null);
    setHoverState(null);
  };

  const clearHoverClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const clearHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    holdOrigin.current = null;
  };

  const clearSuppress = () => {
    if (suppressTimer.current) {
      clearTimeout(suppressTimer.current);
      suppressTimer.current = null;
    }
    suppressClick.current = null;
  };

  useEffect(() => {
    clearSuppress();
    clearHoverClose();
    clearHold();
    returnFocusRef.current = null;
  }, [pathname]);

  useEffect(() => {
    if (!openSection) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !navRef.current?.contains(event.target)) {
        returnFocusRef.current = null;
        setPinnedState(null);
        setHoverState(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && openSection) {
        event.preventDefault();
        if (pinnedSection === openSection || navRef.current?.contains(document.activeElement)) {
          const preferred =
            returnFocusRef.current ??
            triggerRefs.current[openSection] ??
            linkRefs.current[openSection];
          const target =
            preferred && preferred.offsetParent !== null
              ? preferred
              : linkRefs.current[openSection];
          target?.focus();
        }
        returnFocusRef.current = null;
        setPinnedState(null);
        setHoverState(null);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openSection, pinnedSection]);

  useEffect(
    () => () => {
      clearHoverClose();
      clearHold();
      clearSuppress();
    },
    [],
  );

  return (
    <nav className="side-nav" aria-label={t.home} ref={navRef}>
      {sections.map(({ key, icon: Icon }) => {
        const href = `/homes/${homeId}${key === 'home' ? '' : `/${key}`}`;
        // El asistente IA (UT 381) forma parte de la sección Chat.
        const active =
          pathname === href ||
          (key !== 'home' && pathname.startsWith(`${href}/`)) ||
          (key === 'chat' && pathname.startsWith(`/homes/${homeId}/assistant`));
        const hasSubTabs =
          key === 'calendar' || key === 'expenses' || key === 'community' || key === 'chat';
        const subKey = hasSubTabs ? (key as PopoverKey) : null;
        const isOpen = subKey !== null && openSection === subKey;
        return (
          <div
            key={key}
            className="nav-item"
            onMouseEnter={() => {
              if (!subKey || isCompact) return;
              clearHoverClose();
              setHoverState({ path: pathname, key: subKey });
            }}
            onMouseLeave={() => {
              if (!subKey || isCompact) return;
              clearHoverClose();
              closeTimer.current = setTimeout(() => {
                setHoverState((prev) => (prev?.key === subKey ? null : prev));
              }, 180);
            }}
          >
            <Link
              href={href}
              ref={(el) => {
                if (subKey) linkRefs.current[subKey] = el;
              }}
              className={active ? 'active' : ''}
              aria-label={t[key]}
              aria-current={active ? (pathname === href ? 'page' : 'location') : undefined}
              aria-haspopup={isCompact && active && subKey ? 'true' : undefined}
              aria-expanded={isCompact && active && subKey ? isOpen : undefined}
              aria-controls={
                isCompact && active && subKey ? `${popoverBaseId}-${subKey}` : undefined
              }
              onPointerDown={(event) => {
                if (!subKey || event.pointerType === 'mouse') return;
                clearHold();
                holdOrigin.current = { x: event.clientX, y: event.clientY };
                holdTimer.current = setTimeout(() => {
                  suppressClick.current = subKey;
                  returnFocusRef.current = linkRefs.current[subKey] ?? null;
                  setPinnedState({ path: pathname, key: subKey });
                  setHoverState(null);
                  holdTimer.current = null;
                  if (suppressTimer.current) clearTimeout(suppressTimer.current);
                  suppressTimer.current = setTimeout(() => {
                    suppressClick.current = null;
                    suppressTimer.current = null;
                  }, 800);
                }, 350);
              }}
              onPointerMove={(event) => {
                if (!holdOrigin.current) return;
                if (
                  Math.hypot(
                    event.clientX - holdOrigin.current.x,
                    event.clientY - holdOrigin.current.y,
                  ) > 10
                ) {
                  clearHold();
                }
              }}
              onPointerUp={clearHold}
              onPointerCancel={() => {
                clearHold();
                clearSuppress();
              }}
              onContextMenu={(event) => {
                if (subKey && isCompact) event.preventDefault();
              }}
              onClick={(event) => {
                if (!subKey) return;
                if (suppressClick.current === subKey) {
                  clearSuppress();
                  event.preventDefault();
                  return;
                }
                if (active && isCompact) {
                  event.preventDefault();
                  clearHoverClose();
                  if (pinnedSection === subKey) {
                    closeAll();
                  } else {
                    returnFocusRef.current = linkRefs.current[subKey] ?? null;
                    setPinnedState({ path: pathname, key: subKey });
                    setHoverState(null);
                  }
                }
              }}
            >
              <Icon size={21} aria-hidden="true" />
              <span className="nav-label">{t[key]}</span>
              <span className="nav-label-mobile" aria-hidden="true">
                {key === 'calendar'
                  ? t.calendarShort
                  : key === 'community'
                    ? t.liveTogether
                    : t[key]}
              </span>
              <NavigationHint />
            </Link>
            {subKey && (
              <button
                type="button"
                ref={(el) => {
                  triggerRefs.current[subKey] = el;
                }}
                className="nav-subtabs-trigger"
                aria-label={`${t[key]} · ${t.quickSections}`}
                aria-expanded={isOpen}
                aria-controls={`${popoverBaseId}-${subKey}`}
                onClick={() => {
                  clearHoverClose();
                  if (pinnedSection === subKey) {
                    closeAll();
                  } else {
                    returnFocusRef.current = triggerRefs.current[subKey] ?? null;
                    setPinnedState({ path: pathname, key: subKey });
                  }
                }}
              >
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            )}
            {isOpen && subKey && (
              <div
                id={`${popoverBaseId}-${subKey}`}
                className="nav-subtabs-popover"
                role="region"
                aria-label={`${t[key]} · ${t.quickSections}`}
                onMouseEnter={clearHoverClose}
              >
                <p className="nav-subtabs-title">{t[key]}</p>
                <div className="nav-subtabs-list">
                  {subTabsFor(homeId, subKey, t).map((sub) => {
                    const current = isSubTabCurrent(pathname, homeId, subKey, sub.id);
                    return (
                      <Link
                        key={sub.href}
                        href={sub.href}
                        aria-current={current ? 'page' : undefined}
                        onClick={closeAll}
                      >
                        {sub.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
