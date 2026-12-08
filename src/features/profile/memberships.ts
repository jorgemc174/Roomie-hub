import 'server-only';
import { requireUser } from '@/lib/data';

export type Membership = {
  home_id: string;
  home_name: string;
  joined_at: string;
  room: string | null;
};
type Row = {
  home_id: string;
  joined_at: string;
  room?: string | null;
  homes: { name: string } | { name: string }[] | null;
};
const missingColumn = (code?: string) => code === '42703' || code === 'PGRST204';

/** Active memberships with the optional room label; rooms stay hidden until migration 202612080011. */
export async function getMemberships(): Promise<{ rows: Membership[]; roomsEnabled: boolean }> {
  const { db, user } = await requireUser();
  const read = (columns: string) =>
    db
      .from('home_members')
      .select(columns)
      .eq('user_id', user.id)
      .eq('active', true)
      .order('joined_at');
  let roomsEnabled = true;
  let result = await read('home_id,joined_at,room,homes(name)');
  if (result.error && missingColumn(result.error.code)) {
    roomsEnabled = false;
    result = await read('home_id,joined_at,homes(name)');
  }
  if (result.error) return { rows: [], roomsEnabled: false };
  const rows = (result.data as unknown as Row[]).map((row) => {
    const home = Array.isArray(row.homes) ? row.homes[0] : row.homes;
    return {
      home_id: row.home_id,
      home_name: home?.name ?? '',
      joined_at: row.joined_at,
      room: row.room ?? null,
    };
  });
  return { rows, roomsEnabled };
}
