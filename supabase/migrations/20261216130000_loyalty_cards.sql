-- Tarjeta de fidelización: clientes, configuración por nivel y sellos
-- Integrada al proyecto AlbusTech (misma base Supabase)

create table if not exists public.loyalty_tiers (
  tier text primary key check (tier in ('gold','green','violet')),
  name text not null,
  discounts jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.loyalty_tiers (tier, name, discounts) values
  ('gold', 'Nivel 1 - Dorado', '{"4":"40%","8":"70%"}'::jsonb),
  ('green', 'Nivel 2 - Verde', '{"3":"20%","6":"35%","8":"50%"}'::jsonb),
  ('violet', 'Nivel 3 - Violeta', '{"2":"15%","4":"30%","6":"45%","8":"SERVICIO GRATIS"}'::jsonb)
on conflict (tier) do nothing;

create table if not exists public.loyalty_clients (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 2 and 80),
  username text not null unique,
  tier text not null default 'gold' references public.loyalty_tiers(tier),
  stamps int not null default 0 check (stamps between 0 and 8),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists loyalty_clients_auth_user_idx on public.loyalty_clients (auth_user_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_loyalty_tiers_touch on public.loyalty_tiers;
create trigger trg_loyalty_tiers_touch before update on public.loyalty_tiers
for each row execute function public.touch_updated_at();

drop trigger if exists trg_loyalty_clients_touch on public.loyalty_clients;
create trigger trg_loyalty_clients_touch before update on public.loyalty_clients
for each row execute function public.touch_updated_at();

-- RPC: perfil del cliente autenticado (para "Vista cliente")
create or replace function public.get_my_loyalty_card()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'name', c.name,
    'username', c.username,
    'tier', c.tier,
    'stamps', c.stamps,
    'discounts', coalesce(t.discounts, '{}'::jsonb)
  )
  from public.loyalty_clients c
  join public.loyalty_tiers t on t.tier = c.tier
  where c.auth_user_id = auth.uid() and c.active = true
  limit 1;
$$;

alter table public.loyalty_tiers enable row level security;
alter table public.loyalty_clients enable row level security;

-- Tiers: lectura pública (la tarjeta del cliente la necesita), escritura solo admin
drop policy if exists loyalty_tiers_read on public.loyalty_tiers;
create policy loyalty_tiers_read on public.loyalty_tiers
  for select to anon, authenticated using (true);

drop policy if exists loyalty_tiers_admin_write on public.loyalty_tiers;
create policy loyalty_tiers_admin_write on public.loyalty_tiers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Clientes: admin gestiona todo; el cliente autenticado solo lee su propia fila
drop policy if exists loyalty_clients_admin_all on public.loyalty_clients;
create policy loyalty_clients_admin_all on public.loyalty_clients
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists loyalty_clients_self_read on public.loyalty_clients;
create policy loyalty_clients_self_read on public.loyalty_clients
  for select to authenticated using (auth_user_id = auth.uid());

grant select on public.loyalty_tiers to anon, authenticated;
grant select on public.loyalty_clients to authenticated;
grant execute on function public.get_my_loyalty_card() to authenticated;
