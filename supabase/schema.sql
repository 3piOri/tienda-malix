create table if not exists public.store_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key,
  status text not null default 'Pendiente de pago',
  created_at timestamptz not null default now(),
  order_data jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_created_at
  on public.orders (created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists store_settings_set_updated_at on public.store_settings;
create trigger store_settings_set_updated_at
before update on public.store_settings
for each row execute function public.set_updated_at();

drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at
before update on public.orders
for each row execute function public.set_updated_at();

alter table public.store_settings enable row level security;
alter table public.orders enable row level security;

-- Public site policies. The anon key is public and suitable for a site with a PIN
-- only if the database is never used to store secrets.
drop policy if exists "Public read settings" on public.store_settings;
create policy "Public read settings"
on public.store_settings for select
to anon, authenticated
using (true);

drop policy if exists "Public write settings" on public.store_settings;
create policy "Public write settings"
on public.store_settings for all
to anon, authenticated
using (true)
with check (true);

drop policy if exists "Public read orders" on public.orders;
create policy "Public read orders"
on public.orders for select
to anon, authenticated
using (true);

drop policy if exists "Public insert orders" on public.orders;
create policy "Public insert orders"
on public.orders for insert
to anon, authenticated
with check (true);

drop policy if exists "Public update orders" on public.orders;
create policy "Public update orders"
on public.orders for update
to anon, authenticated
using (true)
with check (true);

drop policy if exists "Public delete orders" on public.orders;
create policy "Public delete orders"
on public.orders for delete
to anon, authenticated
using (true);
