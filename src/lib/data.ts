import { cache } from 'react';
import { redirect, notFound } from 'next/navigation';
import { configured } from './supabase/config';
import { supabase } from './supabase/server';
import type { Home, Profile, Member } from './models';
// Validate JWT claims locally via JWKS (HS256 falls back to getUser()) for SSR reads, Server Actions and receipt/photo routes; revocation is bounded by Supabase jwt_expiry. Explicit getUser() remains in post-login, invite/[code] and chat/file.
export const requireUser = cache(async function requireUser() {
  if (!configured()) redirect('/setup');
  const db = await supabase();
  const { data, error } = await db.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) redirect('/login');
  return {
    db,
    user: {
      id: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : undefined,
    },
  };
});
export const getProfile = cache(async function getProfile() {
  const { db, user } = await requireUser();
  const { data, error } = await db.from('profiles').select('*').eq('id', user.id).single();
  if (error) throw new Error('profile_read_failed');
  return data as Profile;
});
export const getHome = cache(async function getHome(id: string) {
  const { db } = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data, error } = await db.from('homes').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error('home_read_failed');
  if (!data) notFound();
  return data as Home;
});
// Homes where the user is an active member (RLS), for the header selector.
export const getMyHomes = cache(async function getMyHomes() {
  const { db } = await requireUser();
  const { data, error } = await db.from('homes').select('id,name').order('created_at');
  return error ? [] : (data as Pick<Home, 'id' | 'name'>[]);
});
export const getMembers = cache(async function getMembers(id: string) {
  const { db } = await requireUser();
  const { data, error } = await db
    .from('home_members')
    .select('user_id,active,joined_at,profiles(name,avatar_path)')
    .eq('home_id', id)
    .eq('active', true)
    .order('joined_at');
  if (error) throw new Error('members_read_failed');
  return data as unknown as Member[];
});
export const signedImage = cache(async function signedImage(
  bucket: 'avatars' | 'home-images',
  path: string | null,
) {
  if (!path) return null;
  const db = await supabase();
  const { data } = await db.storage.from(bucket).createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
});
export async function signedImages(
  bucket: 'avatars' | 'home-images',
  paths: readonly (string | null | undefined)[],
): Promise<Map<string, string | null>> {
  const unique = [...new Set(paths.filter((path): path is string => Boolean(path)))];
  const urls = new Map<string, string | null>();
  if (!unique.length) return urls;
  if (unique.length === 1) {
    urls.set(unique[0], await signedImage(bucket, unique[0]));
    return urls;
  }
  const db = await supabase();
  const storage = db.storage.from(bucket);
  if (typeof storage.createSignedUrls === 'function') {
    const { data, error } = await storage.createSignedUrls(unique, 300);
    if (!error && Array.isArray(data)) {
      for (const entry of data) {
        if (entry?.path) urls.set(entry.path, entry.signedUrl ?? null);
      }
      if (unique.every((path) => urls.has(path))) return urls;
    }
  }
  const entries = await Promise.all(
    unique.map(async (path) => [path, await signedImage(bucket, path)] as const),
  );
  return new Map(entries);
}
