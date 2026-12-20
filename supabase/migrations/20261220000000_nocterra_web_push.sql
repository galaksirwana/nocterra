create table if not exists public.nocterra_push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 endpoint text not null unique,
 p256dh text not null,
 auth text not null,
 expiration_time bigint,
 user_id uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists nocterra_push_subscriptions_user_idx on public.nocterra_push_subscriptions(user_id);
alter table public.nocterra_push_subscriptions enable row level security;
revoke all on public.nocterra_push_subscriptions from anon, authenticated;
grant all on public.nocterra_push_subscriptions to service_role;

create table if not exists public.nocterra_push_config (
 id integer primary key check (id = 1),
 public_key text not null,
 private_secret_id uuid not null,
 created_at timestamptz not null default now()
);
alter table public.nocterra_push_config enable row level security;
revoke all on public.nocterra_push_config from public, anon, authenticated;
grant all on public.nocterra_push_config to service_role;

create or replace function public.nocterra_save_webpush_config(p_private_key text, p_public_key text)
returns text language plpgsql security definer set search_path = ''
as $$
declare existing_key text; secret_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('nocterra-webpush-vapid'));
  select public_key into existing_key from public.nocterra_push_config where id = 1;
  if existing_key is not null then return existing_key; end if;
  secret_id := vault.create_secret(p_private_key, 'nocterra_webpush_vapid_private', 'NOCTERRA Web Push VAPID private key');
  insert into public.nocterra_push_config(id, public_key, private_secret_id) values (1, p_public_key, secret_id);
  return p_public_key;
end;
$$;
revoke all on function public.nocterra_save_webpush_config(text,text) from public, anon, authenticated;
grant execute on function public.nocterra_save_webpush_config(text,text) to service_role;

create or replace function public.nocterra_get_webpush_config()
returns table(public_key text, private_key text)
language sql security definer set search_path = ''
as $$
  select c.public_key, d.decrypted_secret
  from public.nocterra_push_config c
  join vault.decrypted_secrets d on d.id = c.private_secret_id
  where c.id = 1
$$;
revoke all on function public.nocterra_get_webpush_config() from public, anon, authenticated;
grant execute on function public.nocterra_get_webpush_config() to service_role;
