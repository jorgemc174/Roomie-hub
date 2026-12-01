import Link from 'next/link';
import { ListChecks } from 'lucide-react';
import { requireUser, getHome } from '@/lib/data';
import { homeDate } from '@/lib/timezones';
import { i18n } from '@/lib/i18n/server';
import { organizationMessages } from './messages';
import { readRows } from './read-rows';
export async function OrganizationSummary({ homeId }: { homeId: string }) {
  const [{ db, user }, home, { locale }] = await Promise.all([
    requireUser(),
    getHome(homeId),
    i18n(),
  ]);
  const t = organizationMessages(locale);
  const now = new Date().getTime();
  const [tasks, items] = await Promise.all([
    readRows(
      db
        .from('chore_instances')
        .select('id,deadline_at')
        .eq('home_id', homeId)
        .eq('assignee_id', user.id)
        .is('completed_at', null)
        .is('cancelled_at', null)
        .lte('period_start', homeDate(home.timezone ?? 'UTC'))
        .order('id'),
    ),
    db
      .from('shopping_items')
      .select('id', { count: 'exact', head: true })
      .eq('home_id', homeId)
      .is('deleted_at', null)
      .eq('purchased', false),
  ]);
  return (
    <section className="panel org-summary">
      <h2 className="summary-heading">
        <span className="summary-icon" aria-hidden="true">
          <ListChecks size={20} />
        </span>
        {t.summary}
      </h2>
      {tasks.error || items.error ? (
        <p>
          {['42P01', 'PGRST205'].includes(tasks.error?.code ?? items.error?.code ?? '')
            ? t.migration
            : t.loadError}
        </p>
      ) : (
        <div className="summary-counts">
          <Link className="summary-task-counts" href={`/homes/${homeId}/community?tab=tasks`}>
            <span>
              <strong>{tasks.data?.length ?? 0}</strong>
              {t.pendingTasks}
            </span>
            <span>
              <strong>
                {tasks.data?.filter((i) => i.deadline_at && Date.parse(i.deadline_at) < now)
                  .length ?? 0}
              </strong>
              {t.overdueTasks}
            </span>
          </Link>
          <Link href={`/homes/${homeId}/expenses?tab=shopping`}>
            <strong>{items.count ?? 0}</strong>
            {t.pendingItems}
          </Link>
        </div>
      )}
      {(tasks.error || items.error) && (
        <Link className="text-link" href={`/homes/${homeId}/community?tab=tasks`}>
          {t.tasks} →
        </Link>
      )}
    </section>
  );
}
