-- Historial de la tarjeta de fidelización.
-- Registra automáticamente altas, cambios de sellos, beneficios alcanzados y cambios de nivel.
-- El cliente lo consulta sólo a través de get_my_loyalty_history (security definer).

create table if not exists public.loyalty_history (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.loyalty_clients(id) on delete cascade,
  kind text not null check (kind in ('card', 'stamp', 'tier', 'benefit')),
  title text not null,
  detail text,
  stamps_delta int not null default 0,
  stamps_after int,
  tier text,
  created_at timestamptz not null default now()
);

create index if not exists loyalty_history_client_idx
  on public.loyalty_history (client_id, created_at desc, id desc);

alter table public.loyalty_history enable row level security;

drop policy if exists loyalty_history_admin_read on public.loyalty_history;
create policy loyalty_history_admin_read on public.loyalty_history
  for select to authenticated using (public.is_admin());

grant select on public.loyalty_history to authenticated;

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
    insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
    values (
      new.id,
      'stamp',
      case when v_diff = 1 then 'Sello registrado' else format('%s sellos registrados', v_diff) end,
      format('Pasaste de %s a %s sellos.', old.stamps, new.stamps),
      v_diff,
      new.stamps,
      new.tier,
      now()
    );

    select coalesce(discounts, '{}'::jsonb) into v_discounts
    from public.loyalty_tiers where tier = new.tier;

    for i in (old.stamps + 1)..new.stamps loop
      v_reward := btrim(coalesce(v_discounts ->> i::text, ''));
      if v_reward <> '' then
        insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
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

drop trigger if exists trg_loyalty_clients_history on public.loyalty_clients;
create trigger trg_loyalty_clients_history
after insert or update of stamps, tier on public.loyalty_clients
for each row execute function public.log_loyalty_client_history();

-- Punto de partida para las tarjetas que ya existían antes de la bitácora.
insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
select c.id,
       'card',
       'Tarjeta creada',
       'Tu tarjeta de fidelización quedó activa.',
       0,
       c.stamps,
       c.tier,
       c.created_at
from public.loyalty_clients c
where not exists (
  select 1 from public.loyalty_history h where h.client_id = c.id
);

insert into public.loyalty_history (client_id, kind, title, detail, stamps_delta, stamps_after, tier, created_at)
select c.id,
       'stamp',
       case when c.stamps = 1 then 'Sello registrado' else 'Sellos registrados' end,
       format('%s %s acumulados en tu tarjeta.', c.stamps, case when c.stamps = 1 then 'sello' else 'sellos' end),
       c.stamps,
       c.stamps,
       c.tier,
       c.updated_at
from public.loyalty_clients c
where c.stamps > 0
  and not exists (
    select 1 from public.loyalty_history h
    where h.client_id = c.id and h.kind in ('stamp', 'benefit')
  );

-- RPC: historial de la tarjeta del cliente autenticado.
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
