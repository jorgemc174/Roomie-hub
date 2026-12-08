-- PA 4288: pinned chat messages. Any active member may pin or unpin (same permissions for everyone);
-- at most three pins per home. Additive and idempotent; the app hides pinning until this is applied.
begin;
alter table public.chat_messages
 add column if not exists pinned_at timestamptz,
 add column if not exists pinned_by uuid,
 add column if not exists pinned_by_name text;
create index if not exists chat_messages_pinned on public.chat_messages(home_id,pinned_at desc)
 where pinned_at is not null and deleted_at is null;

-- Removing a message also removes its pin; existing delete_chat_message stays unchanged.
create or replace function messaging_private.clear_deleted_pin() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.deleted_at is not null then new.pinned_at:=null;new.pinned_by:=null;new.pinned_by_name:=null;end if;
 return new;
end $$;
drop trigger if exists chat_messages_clear_deleted_pin on public.chat_messages;
create trigger chat_messages_clear_deleted_pin before update of deleted_at on public.chat_messages
 for each row execute function messaging_private.clear_deleted_pin();

create or replace function public.set_chat_pin(target uuid,item uuid,pinned boolean) returns void
language plpgsql security definer set search_path='' as $$
declare m public.chat_messages;nm text;
begin
 perform public.organization_lock(target);
 if item is null or pinned is null then raise exception 'invalid_pin';end if;
 select * into m from public.chat_messages where home_id=target and id=item;
 if not found or m.deleted_at is not null then raise exception 'not_found';end if;
 if (m.pinned_at is not null)=pinned then return;end if;
 if pinned and (select count(*) from public.chat_messages where home_id=target and pinned_at is not null and deleted_at is null)>=3 then
  raise exception 'pin_limit';
 end if;
 perform messaging_private.throttle(target,'pin',30);
 select name into nm from public.profiles where id=auth.uid();
 update public.chat_messages
  set pinned_at=case when pinned then now() end,
      pinned_by=case when pinned then auth.uid() end,
      pinned_by_name=case when pinned then nm end
  where id=item;
end $$;
revoke all on function messaging_private.clear_deleted_pin() from public,anon,authenticated;
revoke all on function public.set_chat_pin(uuid,uuid,boolean) from public,anon;
grant execute on function public.set_chat_pin(uuid,uuid,boolean) to authenticated;
commit;
