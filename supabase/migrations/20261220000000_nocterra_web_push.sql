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
