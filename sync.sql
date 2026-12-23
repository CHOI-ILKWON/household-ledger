-- Run once in a dedicated Supabase project. Create the owner in Auth, disable signups.
begin;
create table public.ledger_sync (
 owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
 rev integer not null check (rev > 0),
 snapshot text not null check (jsonb_typeof(snapshot::jsonb) = 'object'),
 updated_at timestamptz not null default now()
);
alter table public.ledger_sync enable row level security;
revoke all on public.ledger_sync from public, anon, authenticated;
grant select, insert(rev,snapshot), update(rev,snapshot) on public.ledger_sync to authenticated;
create policy own_ledger on public.ledger_sync for all to authenticated
 using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
create function public.ledger_revision() returns trigger language plpgsql set search_path = '' as $$
begin
 if new.rev <> (case when tg_op = 'INSERT' then 1 else old.rev + 1 end)
 then raise exception 'invalid revision'; end if;
 new.updated_at := now();
 return new;
end $$;
create trigger check_revision before insert or update on public.ledger_sync
 for each row execute function public.ledger_revision();
commit;
