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

-- Only authenticated users can manage settings and read/manage orders.
-- Public visitors can still insert new orders.
drop policy if exists "Public read settings" on public.store_settings;
drop policy if exists "Public write settings" on public.store_settings;
drop policy if exists "Authenticated admins manage settings" on public.store_settings;
create policy "Authenticated admins manage settings"
on public.store_settings for all
to authenticated
using (true)
with check (true);

drop policy if exists "Public read orders" on public.orders;
drop policy if exists "Authenticated admins read orders" on public.orders;
create policy "Authenticated admins read orders"
on public.orders for select
to authenticated
using (true);

drop policy if exists "Public insert orders" on public.orders;
create policy "Public insert orders"
on public.orders for insert
to anon, authenticated
with check (true);

drop policy if exists "Public update orders" on public.orders;
drop policy if exists "Authenticated admins update orders" on public.orders;
create policy "Authenticated admins update orders"
on public.orders for update
to authenticated
using (true)
with check (true);

drop policy if exists "Public delete orders" on public.orders;
drop policy if exists "Authenticated admins delete orders" on public.orders;
create policy "Authenticated admins delete orders"
on public.orders for delete
to authenticated
using (true);
