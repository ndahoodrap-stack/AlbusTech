-- Costos internos por servicio (solo admin) y detalle de servicio/cobro
-- en el historial de la tarjeta del cliente.

-- ---------------------------------------------------------------------------
-- Precios y costos por servicio (privado: RLS solo para administradores)
-- ---------------------------------------------------------------------------

create table if not exists public.service_pricing (
  service_id uuid primary key references public.services(id) on delete cascade,
  price numeric(12, 2) not null default 0 check (price >= 0),
  cost numeric(12, 2) not null default 0 check (cost >= 0),
  updated_at timestamptz not null default now()
);

alter table public.service_pricing enable row level security;

drop policy if exists service_pricing_admin_all on public.service_pricing;
create policy service_pricing_admin_all on public.service_pricing
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on table public.service_pricing from public, anon;
grant select, insert, update, delete on table public.service_pricing to authenticated;

drop trigger if exists trg_service_pricing_touch on public.service_pricing;
create trigger trg_service_pricing_touch before update on public.service_pricing
for each row execute function public.touch_updated_at();

insert into public.service_pricing (service_id)
select s.id from public.services s
on conflict (service_id) do nothing;

-- ---------------------------------------------------------------------------
-- Historial: servicio realizado y monto cobrado
-- ---------------------------------------------------------------------------

alter table public.loyalty_history add column if not exists service_name text;
alter table public.loyalty_history add column if not exists amount numeric(12, 2);
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'loyalty_history_amount_non_negative'
  ) then
    alter table public.loyalty_history
      add constraint loyalty_history_amount_non_negative
      check (amount is null or amount >= 0);
  end if;
end;
$$;

create or replace function public.log_loyalty_client_history()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tier_name text;
  v_discounts jsonb;
  v_reward text;
  v_diff int;
  v_service text;
  v_amount_text text;
  v_amount numeric;
  i int;
begin
  if tg_op = 'INSERT' then
    insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
    values (
      new.id,
      'card',
      'Tarjeta creada',
      'Tu tarjeta de fidelización quedó activa.',
      0,
      new.stamps,
      new.tier,
      coalesce(new.created_at, now())
    );
    if new.stamps > 0 then
      insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
      values (
        new.id,
        'stamp',
        case when new.stamps = 1 then 'Sello registrado' else 'Sellos registrados' end,
        format('%s %s acumulados en tu tarjeta.', new.stamps, case when new.stamps = 1 then 'sello' else 'sellos' end),
        new.stamps,
        new.stamps,
        new.tier,
        coalesce(new.created_at, now())
      );
    end if;
    return new;
  end if;

  if new.stamps > old.stamps then
    v_diff := new.stamps - old.stamps;
    v_service := nullif(btrim(coalesce(current_setting('app.loyalty_service', true), '')), '');
    v_amount_text := nullif(btrim(coalesce(current_setting('app.loyalty_amount', true), '')), '');
    if v_amount_text is not null then
      begin
        v_amount := v_amount_text::numeric;
      exception when others then
        v_amount := null;
      end;
    end if;

    insert into public.loyalty_history
      (client_id, kind, title, detail, stamps_delta, stamps_after, tier, service_name, amount, created_at)
    values (
      new.id,
      'stamp',
      case when v_diff = 1 then 'Sello registrado' else format('%s sellos registrados', v_diff) end,
      format('Pasaste de %s a %s sellos.', old.stamps, new.stamps),
      v_diff,
      new.stamps,
      new.tier,
      v_service,
      v_amount,
      now()
    );

    select coalesce(discounts, '{}'::jsonb) into v_discounts
    from public.loyalty_tiers where tier = new.tier;

    for i in (old.stamps + 1)..new.stamps loop
      v_reward := btrim(coalesce(v_discounts ->> i::text, ''));
      if v_reward <> '' then
        insert into public.loyalty_history
          (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
        values (
          new.id,
          'benefit',
          'Beneficio desbloqueado',
          format('Con el sello %s: %s.', i, v_reward),
          0,
          new.stamps,
          new.tier,
          now()
        );
      end if;
    end loop;
  elsif new.stamps < old.stamps then
    insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
    values (
      new.id,
      'stamp',
      'Ajuste de sellos',
      format('Pasaste de %s a %s sellos.', old.stamps, new.stamps),
      new.stamps - old.stamps,
      new.stamps,
      new.tier,
      now()
    );
  end if;

  if new.tier is distinct from old.tier then
    select name into v_tier_name from public.loyalty_tiers where tier = new.tier;
    insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
    values (
      new.id,
      'tier',
      'Nivel actualizado',
      format('Tu tarjeta ahora es %s.', coalesce(v_tier_name, new.tier)),
      0,
      new.stamps,
      new.tier,
      now()
    );
  end if;

  return new;
end;
$$;

-- RPC: el admin guarda nivel y sellos y, si suma sellos, registra servicio y
-- monto cobrado en la misma entrada del historial (vía GUC de transacción).
create or replace function public.save_loyalty_card(
  p_client_id uuid,
  p_tier text,
  p_stamps int,
  p_service text default null,
  p_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.loyalty_clients%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Solo administradores';
  end if;

  if p_tier not in ('gold', 'green', 'violet') then
    raise exception 'Nivel inválido';
  end if;
  if p_stamps is null or p_stamps < 0 or p_stamps > 8 then
    raise exception 'La cantidad de sellos debe estar entre 0 y 8';
  end if;
  if p_amount is not null and p_amount < 0 then
    raise exception 'El monto cobrado no puede ser negativo';
  end if;

  perform set_config('app.loyalty_service', coalesce(nullif(btrim(p_service), ''), ''), true);
  perform set_config('app.loyalty_amount', case when p_amount is null then '' else p_amount::text end, true);

  update public.loyalty_clients
     set tier = p_tier,
         stamps = p_stamps
   where id = p_client_id
  returning * into v_client;

  if not found then
    perform set_config('app.loyalty_service', '', true);
    perform set_config('app.loyalty_amount', '', true);
    raise exception 'Cliente no encontrado';
  end if;

  perform set_config('app.loyalty_service', '', true);
  perform set_config('app.loyalty_amount', '', true);

  return jsonb_build_object(
    'id', v_client.id,
    'tier', v_client.tier,
    'stamps', v_client.stamps
  );
end;
$$;

revoke all on function public.save_loyalty_card(uuid, text, int, text, numeric) from public, anon, authenticated;
grant execute on function public.save_loyalty_card(uuid, text, int, text, numeric) to authenticated;

-- RPC: historial de la tarjeta del cliente autenticado, con servicio y cobro.
create or replace function public.get_my_loyalty_history()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', h.id,
        'kind', h.kind,
        'title', h.title,
        'detail', h.detail,
        'service_name', h.service_name,
        'amount', h.amount,
        'stamps_delta', h.stamps_delta,
        'stamps_after', h.stamps_after,
        'tier', h.tier,
        'created_at', h.created_at
      )
      order by h.created_at desc, h.id desc
    ),
    '[]'::jsonb
  )
  from public.loyalty_history h
  join public.loyalty_clients c on c.id = h.client_id
  where c.auth_user_id = auth.uid() and c.active = true;
$$;

revoke all on function public.get_my_loyalty_history() from public, anon, authenticated;
grant execute on function public.get_my_loyalty_history() to authenticated;
