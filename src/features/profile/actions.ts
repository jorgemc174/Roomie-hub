'use server';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import type { ActionState } from '@/app/actions';
import { validUuid } from '@/features/chat/logic';
import { requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { profileMessages } from './messages';
import { normalizeRoom } from './room';

export async function roomAction(_state: ActionState, form: FormData): Promise<ActionState> {
  const { locale } = await i18n(),
    t = profileMessages(locale);
  try {
    const { db } = await requireUser();
    const home = String(form.get('home') ?? '');
    const room = normalizeRoom(form.get('room'));
    if (!validUuid(home)) return { error: t.roomError };
    if (room === null) return { error: t.roomInvalid, fieldErrors: { room: t.roomInvalid } };
    const { error } = await db.rpc('set_member_room', { target: home, room_label: room });
    if (error)
      return {
        error: ['PGRST202', '42883'].includes(error.code ?? '') ? t.roomPending : t.roomError,
      };
    revalidatePath('/profile');
    return { success: t.roomSaved };
  } catch (e) {
    unstable_rethrow(e);
    return { error: t.roomError };
  }
}
