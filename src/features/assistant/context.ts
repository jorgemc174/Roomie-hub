// UT 381 · PA 4312/4317: contexto del piso ACTIVO, leído con la sesión del usuario (RLS). Nunca se
// consulta otro piso ni se usan privilegios de servicio. Cada bloque falla de forma aislada.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { Home, Member } from '@/lib/models';
import type { ChoreInstance, ShoppingItem, ShoppingList } from '@/features/organization/models';
import type { Balance, Expense } from '@/features/expenses/models';
import type { Activity, Reservation } from '@/features/calendar/models';
import type { CommunityBalance, Punishment } from '@/features/community/models';
import { formatMoney } from '@/features/expenses/money';
import { homeDate } from '@/lib/timezones';
import type { ContextRefs, HomeContext } from './models';

type Rows<T> = { data: T[] | null; error: unknown };
export type ContextInput = {
  home: Home;
  userId: string;
  locale: string;
  now: Date;
  members: Member[];
  tasks: Rows<Pick<ChoreInstance, 'task_name' | 'assignee_id' | 'assignee_name' | 'period_start' | 'period_end' | 'deadline_at'>>;
  lists: Rows<Pick<ShoppingList, 'id' | 'name' | 'completed_at'>>;
  items: Rows<Pick<ShoppingItem, 'shopping_list_id' | 'name'>>;
  balances: Rows<Balance>;
  expenses: Rows<Pick<Expense, 'title' | 'amount' | 'currency' | 'payer_name' | 'expense_date'>>;
  activities: Rows<Pick<Activity, 'title' | 'starts_at' | 'ends_at' | 'location' | 'location_kind'>>;
  reservations: Rows<Pick<Reservation, 'title' | 'resource_name' | 'responsible_name' | 'starts_at' | 'ends_at'>>;
  community: Rows<CommunityBalance>;
  punishments: Rows<Pick<Punishment, 'user_name' | 'description' | 'severity'>>;
};

/** Fecha y hora local del piso en formato «YYYY-MM-DD HH:MM». */
export function localStamp(timezone: string, iso: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const v = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${v('year')}-${v('month')}-${v('day')} ${v('hour')}:${v('minute')}`;
}

export function buildHomeContext(input: ContextInput): { context: HomeContext; refs: ContextRefs } {
  const { home, userId, locale, now } = input;
  const zone = home.timezone || 'UTC';
  const today = homeDate(zone, now);
  const unavailable: string[] = [];
  const ok = <T,>(rows: Rows<T>, label: string): T[] => {
    if (rows.error || !rows.data) {
      unavailable.push(label);
      return [];
    }
    return rows.data;
  };
  const meName =
    input.members.find((m) => m.user_id === userId)?.profiles?.name?.trim() || 'usuario';
  const tasks = ok(input.tasks, 'tareas').map((task) => ({
    task: task.task_name,
    assignee: task.assignee_name,
    mine: task.assignee_id === userId,
    from: task.period_start,
    to: task.period_end,
    deadline: task.deadline_at ? localStamp(zone, task.deadline_at) : null,
    overdue: task.deadline_at ? Date.parse(task.deadline_at) < now.getTime() : task.period_end < today,
  }));
  const refs: ContextRefs = { lists: new Map() };
  const pendingByList = new Map<string, string[]>();
  for (const item of ok(input.items, 'productos de compra'))
    pendingByList.set(item.shopping_list_id, [...(pendingByList.get(item.shopping_list_id) ?? []), item.name]);
  const shopping = ok(input.lists, 'listas de compra').map((list, index) => {
    const ref = `L${index + 1}`;
    refs.lists.set(ref, { id: list.id, name: list.name, completed: Boolean(list.completed_at) });
    const pending = pendingByList.get(list.id) ?? [];
    return {
      ref,
      name: list.name,
      completed: Boolean(list.completed_at),
      pending: pending.slice(0, 25),
      pendingCount: pending.length,
    };
  });
  const balances = ok(input.balances, 'saldos')
    .filter((b) => b.active || BigInt(b.balance) !== 0n)
    .map((b) => {
      const value = BigInt(b.balance);
      return {
        person: b.user_id === userId ? `${b.name} (tú)` : b.name,
        balance: formatMoney(value < 0n ? -value : value, home.currency, locale),
        status: (value > 0n ? 'owed' : value < 0n ? 'owes' : 'settled') as 'owed' | 'owes' | 'settled',
      };
    });
  const recentExpenses = ok(input.expenses, 'gastos').map((e) => ({
    title: e.title,
    amount: formatMoney(e.amount, e.currency, locale),
    payer: e.payer_name,
    date: e.expense_date,
  }));
  const events = [
    ...ok(input.activities, 'actividades').map((a) => ({
      type: 'activity' as const,
      title: a.title,
      starts: localStamp(zone, a.starts_at),
      ends: a.ends_at ? localStamp(zone, a.ends_at) : null,
      place: a.location_kind === 'outside' ? a.location : 'en el piso',
    })),
    ...ok(input.reservations, 'reservas').map((r) => ({
      type: 'reservation' as const,
      title: `${r.resource_name}${r.title ? ` · ${r.title}` : ''} (${r.responsible_name})`,
      starts: localStamp(zone, r.starts_at),
      ends: localStamp(zone, r.ends_at),
      place: r.resource_name,
    })),
  ]
    .sort((a, b) => a.starts.localeCompare(b.starts))
    .slice(0, 20);
  const community = ok(input.community, 'puntos')
    .filter((c) => c.active)
    .map((c) => ({
      person: c.user_id === userId ? `${c.user_name} (tú)` : c.user_name,
      positives: Number(c.positive_available),
      negatives: Number(c.negative_effective),
      pendingPunishments: Number(c.pending_punishments),
    }));
  const pendingPunishments = ok(input.punishments, 'castigos').map((p) => ({
    person: p.user_name,
    description: p.description,
    severity: p.severity === 'heavy' ? 'fuerte' : 'leve',
  }));
  return {
    refs,
    context: {
      home: {
        name: home.name,
        timezone: zone,
        currency: home.currency,
        today,
        weekday: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: zone }).format(now),
      },
      me: meName,
      members: input.members.filter((m) => m.active).map((m) => m.profiles?.name ?? '—'),
      tasks,
      shopping,
      balances,
      recentExpenses,
      events,
      community,
      pendingPunishments,
      unavailable,
    },
  };
}

function plusDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Lee el piso activo con el cliente de Supabase de la sesión del usuario (RLS). */
export async function loadHomeContext(
  db: SupabaseClient<Database>,
  home: Home,
  members: Member[],
  userId: string,
  locale: string,
  now = new Date(),
) {
  const homeId = home.id;
  const today = homeDate(home.timezone || 'UTC', now);
  const horizon = new Date(now.getTime() + 30 * 86400000).toISOString();
  const [tasks, lists, items, balances, expenses, activities, reservations, community, punishments] =
    await Promise.all([
      db
        .from('chore_instances')
        .select('task_name,assignee_id,assignee_name,period_start,period_end,deadline_at')
        .eq('home_id', homeId)
        .is('completed_at', null)
        .is('cancelled_at', null)
        .lte('period_start', plusDays(today, 7))
        .order('period_start')
        .order('id')
        .limit(60),
      db
        .from('shopping_lists')
        .select('id,name,completed_at')
        .eq('home_id', homeId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .order('id')
        .limit(15),
      db
        .from('shopping_items')
        .select('shopping_list_id,name')
        .eq('home_id', homeId)
        .is('deleted_at', null)
        .eq('purchased', false)
        .order('created_at')
        .order('id')
        .limit(300),
      db.rpc('expense_balances', { target: homeId }),
      db
        .from('expenses')
        .select('title,amount,currency,payer_name,expense_date')
        .eq('home_id', homeId)
        .is('deleted_at', null)
        .order('expense_date', { ascending: false })
        .order('id')
        .limit(5),
      db
        .from('activities')
        .select('title,starts_at,ends_at,location,location_kind')
        .eq('home_id', homeId)
        .is('cancelled_at', null)
        .gte('starts_at', now.toISOString())
        .lte('starts_at', horizon)
        .order('starts_at')
        .order('id')
        .limit(15),
      db
        .from('reservations')
        .select('title,resource_name,responsible_name,starts_at,ends_at')
        .eq('home_id', homeId)
        .is('cancelled_at', null)
        .gte('ends_at', now.toISOString())
        .lte('starts_at', horizon)
        .order('starts_at')
        .order('id')
        .limit(10),
      db.rpc('community_balances', { target: homeId }),
      db
        .from('punishments')
        .select('user_name,description,severity')
        .eq('home_id', homeId)
        .is('completed_at', null)
        .order('triggered_at')
        .order('id')
        .limit(20),
    ]);
  return buildHomeContext({
    home,
    userId,
    locale,
    now,
    members,
    tasks,
    lists,
    items,
    balances: balances as Rows<Balance>,
    expenses,
    activities,
    reservations,
    community: community as Rows<CommunityBalance>,
    punishments,
  });
}
