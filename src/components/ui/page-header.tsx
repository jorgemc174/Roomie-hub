import type { ReactNode } from 'react';
export function PageHeader({
  title,
  description,
  eyebrow,
  action,
  tabs,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  action?: ReactNode;
  // Section tabs share one compact bar with the title and its menu, as in the chat.
  tabs?: ReactNode;
}) {
  return (
    <header className={`page-head ui-page-header${tabs ? ' page-bar' : ''}`}>
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {tabs}
      {action && <div className="actions">{action}</div>}
    </header>
  );
}
