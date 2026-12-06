create table if not exists public.site_settings (
  id boolean primary key default true check (id = true),
  tagline text not null default 'Where Forgotten Words Find Eternity.',
  site_notice text not null default 'Setiap karya memiliki hak untuk dikenang. Nocterra menjaga asal-usulnya, memahami maknanya, dan membuka jalan agar dapat diwariskan.',
  updated_at timestamptz not null default now()
);

alter table public.site_settings enable row level security;
revoke all on public.site_settings from anon, authenticated;

insert into public.site_settings (id)
values (true)
on conflict (id) do nothing;
