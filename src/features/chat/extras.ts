import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { ChatAttachment, ChatMessage } from './models';

type Db = SupabaseClient<Database>;
export type PinnedMessage = Pick<
  ChatMessage,
  'id' | 'author_name' | 'author_user_id' | 'body' | 'created_at' | 'pinned_at' | 'pinned_by_name'
>;
export type SharedFile = Pick<
  ChatAttachment,
  'id' | 'message_id' | 'file_name' | 'mime' | 'size' | 'created_at'
> & { author_name: string };

export const maxPins = 3;

/** Pinned messages, newest pin first; `enabled` is false until 202612080012_chat_pins.sql exists. */
export async function loadPins(db: Db, homeId: string) {
  const { data, error } = await db
    .from('chat_messages')
    .select('id,author_name,author_user_id,body,created_at,pinned_at,pinned_by_name')
    .eq('home_id', homeId)
    .not('pinned_at', 'is', null)
    .is('deleted_at', null)
    .order('pinned_at', { ascending: false })
    .limit(maxPins);
  return { enabled: !error, pins: (error ? [] : data) as PinnedMessage[] };
}

/** Files shared in visible messages (RLS hides those of removed messages), newest first. */
export async function loadFiles(db: Db, homeId: string): Promise<SharedFile[] | null> {
  const { data, error } = await db
    .from('chat_attachments')
    .select('id,message_id,file_name,mime,size,created_at')
    .eq('home_id', homeId)
    .not('message_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(60);
  if (error) return null;
  const ids = [...new Set(data.map((a) => a.message_id).filter((id): id is string => !!id))];
  const authors = new Map<string, string>();
  if (ids.length) {
    const messages = await db.from('chat_messages').select('id,author_name').in('id', ids);
    for (const m of messages.data ?? []) authors.set(m.id, m.author_name);
  }
  return data.map((a) => ({ ...a, author_name: authors.get(a.message_id ?? '') ?? '' }));
}
