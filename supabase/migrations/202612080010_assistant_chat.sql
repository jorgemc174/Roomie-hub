-- UT 381 · Chat con IA (decisión de Jorge, 2026-12-08). Aditiva e idempotente.
-- Una conversación privada por piso y usuario: cada fila pertenece a (home_id,user_id) y solo su
-- autor, mientras sea miembro activo del piso, puede leerla. Los clientes no escriben en la tabla:
-- todas las escrituras pasan por RPC con auth.uid(), límite de frecuencia y protección contra
-- envíos duplicados. Las propuestas de acción solo guardan datos; la acción real se ejecuta después
-- con las RPC normales del módulo y los permisos del usuario.
begin;
create table if not exists public.assistant_messages (
 id uuid primary key default gen_random_uuid(),
 home_id uuid not null references public.homes on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 role text not null check(role in ('user','assistant')),
 kind text not null default 'text' check(kind in ('text','error','result')),
 body text not null check(char_length(body) between 1 and 8000 and body ~ '[^[:space:]]'),
 request_id uuid,
 reply_to uuid references public.assistant_messages(id) on delete cascade,
 proposal jsonb,
 proposal_status text check(proposal_status in ('pending','confirming','confirmed','cancelled','failed')),
 proposal_result jsonb,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check((proposal is null) = (proposal_status is null)),
 check(role='assistant' or (kind='text' and proposal is null and reply_to is null and request_id is not null and char_length(body)<=1000)),
 unique(home_id,user_id,request_id)
);
create unique index if not exists assistant_messages_one_reply on public.assistant_messages(reply_to) where reply_to is not null;
create index if not exists assistant_messages_conversation on public.assistant_messages(home_id,user_id,created_at desc,id desc);
create index if not exists assistant_messages_rate on public.assistant_messages(user_id,created_at desc) where role='user';
alter table public.assistant_messages enable row level security;
revoke all on public.assistant_messages from public,anon,authenticated;
grant select on public.assistant_messages to authenticated;
drop policy if exists assistant_own_read on public.assistant_messages;
create policy assistant_own_read on public.assistant_messages for select to authenticated
 using(user_id=(select auth.uid()) and public.is_home_member(home_id));

-- Registra la pregunta del usuario. Devuelve {id, duplicate}. Rechaza: no miembro, texto vacío o
-- solo espacios, más de 1000 caracteres, otra pregunta aún sin respuesta (doble envío) y exceso de
-- frecuencia (5 por minuto y 60 al día por usuario, sumando todos sus pisos).
create or replace function public.assistant_post_message(target uuid,request uuid,message_body text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); txt text:=btrim(coalesce(message_body,''),E' \t\r\n'); old public.assistant_messages; result uuid;
begin
 if me is null or target is null or not public.is_home_member(target) then raise exception 'unauthorized'; end if;
 if request is null or txt !~ '[^[:space:]]' or char_length(txt)>1000 then raise exception 'invalid_message'; end if;
 perform pg_advisory_xact_lock(hashtextextended('assistant:'||me::text,0));
 select * into old from public.assistant_messages where home_id=target and user_id=me and request_id=request;
 if found then
  if old.body<>txt then raise exception 'idempotency_conflict'; end if;
  return jsonb_build_object('id',old.id,'duplicate',true);
 end if;
 if exists(select 1 from public.assistant_messages q where q.home_id=target and q.user_id=me and q.role='user'
   and q.created_at>now()-interval '90 seconds'
   and not exists(select 1 from public.assistant_messages r where r.reply_to=q.id)) then
  raise exception 'assistant_busy';
 end if;
 if (select count(*) from public.assistant_messages where user_id=me and role='user' and created_at>now()-interval '1 minute')>=5 then
  raise exception 'rate_limited';
 end if;
 if (select count(*) from public.assistant_messages where user_id=me and role='user' and created_at>now()-interval '1 day')>=60 then
  raise exception 'daily_limit';
 end if;
 insert into public.assistant_messages(home_id,user_id,role,body,request_id) values(target,me,'user',txt,request) returning id into result;
 return jsonb_build_object('id',result,'duplicate',false);
end $$;

-- Guarda la respuesta del asistente a una pregunta propia todavía sin responder.
create or replace function public.assistant_save_reply(target uuid,question uuid,reply_body text,reply_kind text default 'text',action_proposal jsonb default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); result uuid;
begin
 if me is null or target is null or not public.is_home_member(target) then raise exception 'unauthorized'; end if;
 if reply_kind not in ('text','error') or reply_body is null or char_length(reply_body) not between 1 and 8000
   or (action_proposal is not null and (jsonb_typeof(action_proposal)<>'object' or reply_kind<>'text')) then
  raise exception 'invalid_message';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('assistant:'||me::text,0));
 if not exists(select 1 from public.assistant_messages where id=question and home_id=target and user_id=me and role='user') then
  raise exception 'not_found';
 end if;
 select id into result from public.assistant_messages where reply_to=question;
 if found then return result; end if;
 insert into public.assistant_messages(home_id,user_id,role,kind,body,reply_to,proposal,proposal_status)
 values(target,me,'assistant',reply_kind,reply_body,question,action_proposal,case when action_proposal is null then null else 'pending' end)
 returning id into result;
 return result;
end $$;

-- Reserva una propuesta pendiente para ejecutarla una sola vez (pending -> confirming).
-- Devuelve null si ya se confirmó, canceló o caducó (24 h).
create or replace function public.assistant_claim_proposal(target uuid,item uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); p jsonb;
begin
 if me is null or target is null or not public.is_home_member(target) then raise exception 'unauthorized'; end if;
 update public.assistant_messages set proposal_status='confirming',updated_at=now()
 where id=item and home_id=target and user_id=me and role='assistant' and proposal_status='pending' and created_at>now()-interval '1 day'
 returning proposal into p;
 return p;
end $$;

-- Cierra una propuesta: confirmed/failed tras ejecutarla (con nota de resultado) o cancelled.
create or replace function public.assistant_finish_proposal(target uuid,item uuid,outcome text,outcome_detail jsonb default null,note text default null)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); m public.assistant_messages;
begin
 if me is null or target is null or not public.is_home_member(target) then raise exception 'unauthorized'; end if;
 if outcome not in ('confirmed','failed','cancelled') or (note is not null and char_length(note) not between 1 and 8000) then raise exception 'invalid_message'; end if;
 select * into m from public.assistant_messages where id=item and home_id=target and user_id=me and role='assistant' for update;
 if not found or m.proposal_status is null then raise exception 'not_found'; end if;
 if outcome='cancelled' then
  if m.proposal_status<>'pending' then raise exception 'proposal_closed'; end if;
 elsif m.proposal_status<>'confirming' then raise exception 'proposal_closed';
 end if;
 update public.assistant_messages set proposal_status=outcome,proposal_result=outcome_detail,updated_at=now() where id=item;
 if note is not null then
  insert into public.assistant_messages(home_id,user_id,role,kind,body,reply_to) values(target,me,'assistant','result',note,item)
  on conflict do nothing;
 end if;
end $$;

revoke all on function public.assistant_post_message(uuid,uuid,text),public.assistant_save_reply(uuid,uuid,text,text,jsonb),
 public.assistant_claim_proposal(uuid,uuid),public.assistant_finish_proposal(uuid,uuid,text,jsonb,text) from public,anon;
grant execute on function public.assistant_post_message(uuid,uuid,text),public.assistant_save_reply(uuid,uuid,text,text,jsonb),
 public.assistant_claim_proposal(uuid,uuid),public.assistant_finish_proposal(uuid,uuid,text,jsonb,text) to authenticated;
commit;
