import { requireUser, getProfile } from '@/lib/data';
import { getMemberships } from '@/features/profile/memberships';

export const dynamic = 'force-dynamic';

// Personal data export (Privacy in Mi perfil). Only rows RLS already shows to this user;
// push keys and endpoints are never included.
export async function GET() {
  const { db, user } = await requireUser();
  const [profile, memberships, preferences, devices, messages] = await Promise.all([
    getProfile(),
    getMemberships(),
    db
      .from('notification_preferences')
      .select('category,in_app,email,push,reminder_minutes')
      .eq('user_id', user.id),
    db
      .from('push_subscriptions')
      .select('label,active,created_at')
      .eq('user_id', user.id)
      .order('created_at'),
    db
      .from('chat_messages')
      .select('home_id,body,created_at,edited_at,deleted_at')
      .eq('author_user_id', user.id)
      .order('created_at')
      .limit(5000),
  ]);
  const homeNames = new Map(memberships.rows.map((m) => [m.home_id, m.home_name]));
  const body = {
    exported_at: new Date().toISOString(),
    account: { email: user.email ?? null },
    profile: { name: profile.name, locale: profile.locale, theme: profile.theme },
    homes: memberships.rows.map(({ home_name, joined_at, room }) => ({
      name: home_name,
      joined_at,
      room,
    })),
    notification_preferences: preferences.data ?? [],
    push_devices: devices.data ?? [],
    chat_messages: (messages.data ?? []).map((m) => ({
      home: homeNames.get(m.home_id) ?? null,
      body: m.deleted_at ? null : m.body,
      created_at: m.created_at,
      edited_at: m.edited_at,
      deleted_at: m.deleted_at,
    })),
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="roomiehub-mis-datos.json"',
      'cache-control': 'private, no-store, max-age=0',
      'x-content-type-options': 'nosniff',
    },
  });
}
