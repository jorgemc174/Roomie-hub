-- PA 4280: optional room label per membership, shown in Mi perfil. Additive and idempotent.
-- Visible to active members of the same home through the existing home_members RLS; only the member edits it.
begin;
alter table public.home_members add column if not exists room text;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='home_members_room_label' and conrelid='public.home_members'::regclass) then
  alter table public.home_members add constraint home_members_room_label
   check(room is null or (length(room) between 1 and 40 and room=btrim(room) and room !~ '[[:cntrl:]]'));
 end if;
end $$;

-- A departure clears the label so former members do not keep a room in the home.
create or replace function public.clear_member_room() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.active and not new.active then new.room:=null; end if;
 return new;
end $$;
drop trigger if exists home_members_clear_room on public.home_members;
create trigger home_members_clear_room before update of active on public.home_members
 for each row execute function public.clear_member_room();

create or replace function public.set_member_room(target uuid,room_label text) returns void
language plpgsql security definer set search_path='' as $$
declare label text:=nullif(btrim(regexp_replace(coalesce(room_label,''),'\s+',' ','g')),'');
begin
 perform public.organization_lock(target);
 if label is not null and (length(label)>40 or label ~ '[[:cntrl:]]') then raise exception 'invalid_room'; end if;
 update public.home_members set room=label where home_id=target and user_id=auth.uid() and active;
 if not found then raise exception 'unauthorized'; end if;
end $$;
revoke all on function public.clear_member_room() from public,anon,authenticated;
revoke all on function public.set_member_room(uuid,text) from public,anon;
grant execute on function public.set_member_room(uuid,text) to authenticated;
commit;
