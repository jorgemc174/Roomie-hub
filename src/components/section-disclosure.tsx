import type { ReactNode } from 'react';
import { Settings2, SlidersHorizontal, History, ChartPie, ChevronDown } from 'lucide-react';

// Inline disclosure, not an ARIA menu: children can contain normal forms and links.
// Native details keeps drafts mounted and supports keyboard activation without JS.
export function SectionDisclosure({
  title,
  children,
  kind = 'settings',
  defaultOpen = false,
  id,
}: {
  title: string;
  children: ReactNode;
  kind?: 'settings' | 'filters' | 'history' | 'chart';
  defaultOpen?: boolean;
  id?: string;
}) {
  const Icon = {
    settings: Settings2,
    filters: SlidersHorizontal,
    history: History,
    chart: ChartPie,
  }[kind];
  return (
    <details className="section-disclosure" id={id} open={defaultOpen}>
      <summary>
        <Icon size={18} aria-hidden="true" />
        <span>{title}</span>
        <ChevronDown className="ui-disclosure-chevron" size={16} aria-hidden="true" />
      </summary>
      <div className="section-disclosure-body stack">{children}</div>
    </details>
  );
}
