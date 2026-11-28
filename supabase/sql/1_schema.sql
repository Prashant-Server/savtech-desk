-- Service Report Desk: database, logins and rules. Paste ALL of this into Supabase > SQL Editor > New query > Run.
-- Safe to run again.

create extension if not exists pgcrypto;

-- one row per login
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  role text not null default 'engineer' check (role in ('owner','site_incharge','finance','engineer')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- every shared record (reports, sites, contracts, visits, tasks, ...) is one row here
create sequence if not exists public.docs_rev;
create table if not exists public.docs (
  path text primary key,                      -- e.g. reports/abc123
  coll text not null,                         -- e.g. reports
  id text not null,
  data text not null default '{}',             -- the record as JSON text (keeps field order exactly)
  updated bigint not null default 0,          -- the app's own timestamp (ms)
  deleted boolean not null default false,
  owner_id uuid,
  updated_by uuid,
  rev bigint not null default 0,
  server_at timestamptz not null default now()
);
create index if not exists docs_coll_updated on public.docs (coll, updated desc);
create index if not exists docs_server_at on public.docs (server_at);

-- phones and computers that asked for notifications
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);

-- helpers
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() and active $$;

create or replace function public.is_office() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(
     (select role in ('owner','site_incharge','finance') from public.profiles where id = auth.uid() and active), false)
   or exists (select 1 from public.docs d
              where d.path = 'roles/' || auth.uid()::text and not d.deleted and (d.data::jsonb)->>'role' = 'Office'
                and exists (select 1 from public.profiles p where p.id = auth.uid() and p.active)) $$;

-- who may read / write which kind of record
--   fo_*  = Field Ops (purchase orders, contracts, visits, invoices ...)     pd_* = Spares Price Desk
create or replace function public.coll_ok(c text, w boolean) returns boolean
language sql stable security definer set search_path = public as
$$ select case
  when public.my_role() is null then false
  when public.my_role() = 'owner' then true
  when c in ('billing','quotes','deposits') then public.is_office()
  when c in ('settings','roles') then (not w) or public.is_office()
  when c like 'fo\_%' then case
      when public.my_role() in ('site_incharge','finance') then true
      when public.my_role() = 'engineer' then c in ('fo_visits','fo_reports') or (not w and c in ('fo_contracts','fo_settings'))
      else false end
  when c like 'pd\_%' then public.my_role() in ('site_incharge','finance')
  else true end $$;

-- stamp every change with who/when, in server time
create or replace function public.docs_stamp() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.rev := nextval('public.docs_rev');
  new.server_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' then new.owner_id := auth.uid(); else new.owner_id := old.owner_id; end if;
  return new;
end $$;
drop trigger if exists docs_stamp on public.docs;
create trigger docs_stamp before insert or update on public.docs for each row execute function public.docs_stamp();

-- a new login gets a profile; the very first login becomes the owner
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.profiles (id, name, role)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)),
          case when exists (select 1 from public.profiles) then 'engineer' else 'owner' end)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- rules: nobody is allowed anything unless a rule below says so
alter table public.profiles enable row level security;
alter table public.docs enable row level security;
alter table public.push_subs enable row level security;

drop policy if exists profiles_read_own on public.profiles;
create policy profiles_read_own on public.profiles for select to authenticated using (public.my_role() is not null);
drop policy if exists profiles_owner_update on public.profiles;
create policy profiles_owner_update on public.profiles for update to authenticated
  using (public.my_role() = 'owner')
  with check (public.my_role() = 'owner');

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated using (public.coll_ok(coll, false));
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated
  with check (public.coll_ok(coll, true));
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update to authenticated
  using (public.coll_ok(coll, true))
  with check (public.coll_ok(coll, true));
-- (no delete rule on purpose: the app marks records deleted instead)

grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update on public.docs to authenticated;
revoke all on public.push_subs from authenticated, anon;
revoke all on public.docs, public.profiles from anon;
grant update (name, role, active) on public.profiles to authenticated;

-- phones register themselves through these two functions only
create or replace function public.register_push(p_endpoint text, p_p256dh text, p_auth text, p_ua text default '')
returns void language plpgsql security definer set search_path = public as
$$ begin
  if public.my_role() is null then raise exception 'not active'; end if;
  insert into public.push_subs (endpoint, user_id, p256dh, auth, ua) values (p_endpoint, auth.uid(), p_p256dh, p_auth, p_ua)
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua;
end $$;
create or replace function public.unregister_push(p_endpoint text)
returns void language sql security definer set search_path = public as
$$ delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid() $$;
revoke all on function public.register_push(text,text,text,text), public.unregister_push(text) from public, anon;
grant execute on function public.register_push(text,text,text,text), public.unregister_push(text) to authenticated;
