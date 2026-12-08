-- PA 4279: three consequence levels (leve, medio, grave) and consequences created by hand.
-- Additive and idempotent: existing rows keep their values. The stored code 'heavy' is shown as
-- «grave» (it was «fuerte»), 'light' stays «leve» and 'medium' («medio») is new.
-- Automatic thresholds: every multiple of 10 is still grave and the steps in between now alternate
-- leve (5, 25, 45…) and medio (15, 35, 55…). No consequence is lighter than under the old rule.
-- Already generated consequences are never rewritten.
begin;
alter table public.punishments add column if not exists origin text not null default 'automatic';
alter table public.punishments add column if not exists created_by uuid references public.profiles;
alter table public.punishments add column if not exists created_by_name text;
alter table public.punishments alter column threshold drop not null;

-- Replace the checks that tied the level to the threshold (and the old two-level list).
do $$ declare c record;
begin
 for c in select conname from pg_constraint
  where conrelid='public.punishments'::regclass and contype='c'
  and (pg_get_constraintdef(oid) ~ 'severity|threshold|origin')
 loop
  execute format('alter table public.punishments drop constraint %I',c.conname);
 end loop;
end $$;
alter table public.punishments add constraint punishments_level_check
 check(severity in ('light','medium','heavy'));
alter table public.punishments add constraint punishments_origin_check check(
 (origin='automatic' and threshold is not null and threshold>0 and threshold%5=0)
 or (origin='manual' and threshold is null and created_by is not null and created_by_name is not null));

create or replace function community_private.threshold_level(threshold integer) returns text
language sql immutable set search_path='' as $$
 select case when threshold%10=0 then 'heavy' when threshold%20=15 then 'medium' else 'light' end
$$;

-- Same body as 202609150007, only the level of new automatic consequences changes.
create or replace function community_private.reconcile_person(target uuid,person uuid) returns void language plpgsql security definer set search_path='' as $$
declare positives uuid[];negatives uuid[];triplet uuid[];neg uuid;n integer;idx integer;effective integer;nm text;
begin
 select coalesce(array_agg(id order by effective_at,id),'{}') into positives from public.ratings where home_id=target and target_user_id=person and deleted_at is null and kind='positive';
 select coalesce(array_agg(id order by effective_at,id),'{}') into negatives from public.ratings where home_id=target and target_user_id=person and deleted_at is null and kind='negative';
 n:=cardinality(positives)/3;
 update public.rating_redemptions r set revoked_at=now() where home_id=target and user_id=person and revoked_at is null
 and not exists(select 1 from generate_series(1,n) k where r.positive_ids=positives[(k*3-2):(k*3)] and r.negative_id is not distinct from negatives[k]);
 for idx in 1..n loop
 triplet:=positives[(idx*3-2):(idx*3)];neg:=negatives[idx];
 insert into public.rating_redemptions(home_id,user_id,positive_ids,negative_id) values(target,person,triplet,neg)
 on conflict(home_id,user_id,positive_ids) where revoked_at is null do nothing;
 end loop;
 effective:=greatest(0,cardinality(negatives)-n);
 if exists(select 1 from public.home_members where home_id=target and user_id=person and active) then
 select name into nm from public.profiles where id=person;
 insert into public.punishments(home_id,user_id,user_name,threshold,severity)
 select target,person,nm,k,community_private.threshold_level(k) from generate_series(5,effective,5) k
 on conflict(home_id,user_id,threshold) do nothing;
 end if;
end $$;

-- Create a consequence by hand (expected_version 0, idempotent retry) or configure a pending one:
-- level and description. The person never changes; completed consequences are read-only.
create or replace function public.configure_punishment(target uuid,item uuid,expected_version integer,person uuid,level text,notes text)
returns uuid language plpgsql security definer set search_path='' as $$
declare p public.punishments;txt text:=trim(coalesce(notes,''));nm text;me text;
begin
 perform public.organization_lock(target);
 if item is null or expected_version is null or level is null or level not in ('light','medium','heavy')
  or length(txt) not between 1 and 2000 then
  raise exception 'invalid_punishment';
 end if;
 select * into p from public.punishments where id=item;
 if found then
  if p.home_id<>target then raise exception 'not_found'; end if;
  if expected_version=0 and p.origin='manual' and row(p.user_id,p.severity,p.description) is not distinct from row(person,level,txt) then
   return item;
  end if;
  if p.version<>expected_version then raise exception 'stale_version'; end if;
  if person is not null and person<>p.user_id then raise exception 'invalid_punishment'; end if;
  if p.completed_at is not null then raise exception 'completed_punishment'; end if;
  update public.punishments set severity=level,description=txt,version=version+1 where id=item;
 else
  if expected_version<>0 then raise exception 'not_found'; end if;
  select pr.name into nm from public.home_members m join public.profiles pr on pr.id=m.user_id
   where m.home_id=target and m.user_id=person and m.active;
  if not found then raise exception 'invalid_punishment'; end if;
  select name into me from public.profiles where id=auth.uid();
  insert into public.punishments(id,home_id,user_id,user_name,threshold,severity,description,origin,created_by,created_by_name)
  values(item,target,person,nm,null,level,txt,'manual',auth.uid(),coalesce(me,''));
 end if;
 return item;
end $$;
revoke all on function public.configure_punishment(uuid,uuid,integer,uuid,text,text) from public,anon;
grant execute on function public.configure_punishment(uuid,uuid,integer,uuid,text,text) to authenticated;

-- Predefined consequences (202611260001) also accept «medio». Skipped if that table is absent.
do $outer$ declare c record;
begin
 if to_regclass('public.punishment_presets') is null then return; end if;
 for c in select conname from pg_constraint
  where conrelid='public.punishment_presets'::regclass and contype='c' and pg_get_constraintdef(oid) ~ 'severity'
 loop
  execute format('alter table public.punishment_presets drop constraint %I',c.conname);
 end loop;
 alter table public.punishment_presets add constraint punishment_presets_level_check
  check(severity in ('light','medium','heavy'));
 execute $fn$
create or replace function public.save_punishment_preset(target uuid,item uuid,expected_version integer,label text,level text)
returns uuid language plpgsql security definer set search_path='' as $$
declare p public.punishment_presets;txt text:=trim(regexp_replace(coalesce(label,''),'\s+',' ','g'));sev text:=nullif(trim(coalesce(level,'')),'');
begin
 perform public.organization_lock(target);
 if item is null or expected_version is null or length(txt) not between 1 and 500 or (sev is not null and sev not in ('light','medium','heavy')) then
  raise exception 'invalid_preset';
 end if;
 select * into p from public.punishment_presets where id=item;
 if found then
  if p.home_id<>target then raise exception 'not_found'; end if;
  if expected_version=0 and row(p.description,p.severity) is not distinct from row(txt,sev) then return item; end if;
  if p.version<>expected_version then raise exception 'stale_version'; end if;
  if exists(select 1 from public.punishment_presets where home_id=target and id<>item and lower(description)=lower(txt)) then raise exception 'duplicate_preset'; end if;
  update public.punishment_presets set description=txt,severity=sev,version=version+1 where id=item;
 else
  if expected_version<>0 then raise exception 'not_found'; end if;
  if exists(select 1 from public.punishment_presets where home_id=target and lower(description)=lower(txt)) then raise exception 'duplicate_preset'; end if;
  insert into public.punishment_presets(id,home_id,description,severity) values(item,target,txt,sev);
 end if;
 return item;
end $$;
$fn$;
end $outer$;
commit;
