-- AlbusTech: esquema base de agenda de servicio tecnico
-- Zona horaria de referencia: America/Argentina/Buenos_Aires

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tablas
-- ---------------------------------------------------------------------------

create table if not exists public.services (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique,
  name          text not null,
  description   text not null default '',
  duration_min  int  not null default 60 check (duration_min between 15 and 480),
  price_note    text not null default 'Consultar',
  active        boolean not null default true,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists public.business_hours (
  weekday     smallint primary key check (weekday between 0 and 6),
  is_open     boolean not null default true,
  open_time   time not null default '09:00',
  close_time  time not null default '18:00',
  break_start time,
  break_end   time
);

create table if not exists public.closures (
  id         uuid primary key default gen_random_uuid(),
  day        date not null unique,
  reason     text not null default 'Cerrado',
  created_at timestamptz not null default now()
);

create table if not exists public.time_blocks (
  id         uuid primary key default gen_random_uuid(),
  day        date not null,
  start_time time not null,
  end_time   time not null,
  reason     text not null default 'No disponible',
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);

create table if not exists public.bookings (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique,
  service_id     uuid not null references public.services(id) on delete restrict,
  day            date not null,
  start_time     time not null,
  end_time       time not null,
  customer_name  text not null check (char_length(customer_name) between 2 and 80),
  phone          text not null check (char_length(phone) between 5 and 30),
  email          text,
  notes          text check (notes is null or char_length(notes) <= 600),
  status         text not null default 'pendiente'
                 check (status in ('pendiente', 'confirmada', 'cancelada', 'completada')),
  created_at     timestamptz not null default now(),
  check (end_time > start_time)
);

create index if not exists bookings_day_idx on public.bookings (day, start_time);
create index if not exists time_blocks_day_idx on public.time_blocks (day);

create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Disponibilidad
-- ---------------------------------------------------------------------------

create or replace function public.day_window(p_day date)
returns table (is_open boolean, open_time time, close_time time,
               break_start time, break_end time, closed_reason text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select h.is_open, h.open_time, h.close_time, h.break_start, h.break_end, c.reason
  from public.business_hours h
  left join public.closures c on c.day = p_day
  where h.weekday = extract(dow from p_day)::int;
$$;

create or replace function public.day_capacity_minutes(p_day date)
returns int
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  w record;
  cap int;
begin
  select * into w from public.day_window(p_day);
  if w is null or not w.is_open or w.closed_reason is not null then
    return 0;
  end if;
  cap := extract(epoch from (w.close_time - w.open_time)) / 60;
  if w.break_start is not null and w.break_end is not null then
    cap := cap - extract(epoch from (w.break_end - w.break_start)) / 60;
  end if;
  return greatest(0, cap::int);
end;
$$;

create or replace function public.day_status(p_day date)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  cap int;
  used int;
  active_count int;
begin
  cap := public.day_capacity_minutes(p_day);
  if cap = 0 then
    return 'cerrado';
  end if;

  select coalesce(sum(extract(epoch from (b.end_time - b.start_time)) / 60), 0)::int,
         count(*)
    into used, active_count
    from public.bookings b
   where b.day = p_day and b.status in ('pendiente', 'confirmada');

  select used + coalesce(sum(extract(epoch from (t.end_time - t.start_time)) / 60), 0)::int
    into used
    from public.time_blocks t
   where t.day = p_day;

  if used >= cap then
    return 'ocupado';
  end if;
  if active_count > 0 then
    return 'pendiente';
  end if;
  return 'disponible';
end;
$$;

create or replace function public.get_month_availability(p_year int, p_month int)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select make_date(p_year, p_month, 1) as first_day
  ),
  days as (
    select gs::date as day
    from bounds, generate_series(
      bounds.first_day,
      (bounds.first_day + interval '1 month - 1 day')::date,
      interval '1 day'
    ) as gs
  )
  select jsonb_agg(jsonb_build_object(
           'day', to_char(d.day, 'YYYY-MM-DD'),
           'status', public.day_status(d.day),
           'capacity', public.day_capacity_minutes(d.day)
         ) order by d.day)
  from days d;
$$;

create or replace function public.get_day_slots(p_day date, p_service_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  w record;
  svc record;
  slot_start time;
  slot_end time;
  cursor_time time;
  local_now timestamp;
  result jsonb := '[]'::jsonb;
begin
  select * into svc from public.services s where s.id = p_service_id and s.active;
  if svc is null then
    return jsonb_build_object('error', 'Servicio no encontrado');
  end if;

  select * into w from public.day_window(p_day);
  if w is null or not w.is_open or w.closed_reason is not null then
    return jsonb_build_object('closed', true, 'reason', coalesce(w.closed_reason, 'Cerrado'), 'slots', '[]'::jsonb);
  end if;

  local_now := now() at time zone 'America/Argentina/Buenos_Aires';
  cursor_time := w.open_time;

  while cursor_time + (svc.duration_min || ' minutes')::interval <= w.close_time loop
    slot_start := cursor_time;
    slot_end := (cursor_time + (svc.duration_min || ' minutes')::interval)::time;

    if not (w.break_start is not null and w.break_end is not null
            and slot_start < w.break_end and slot_end > w.break_start) then
      if not exists (
        select 1 from public.bookings b
        where b.day = p_day
          and b.status in ('pendiente', 'confirmada')
          and b.start_time < slot_end
          and b.end_time > slot_start
      ) and not exists (
        select 1 from public.time_blocks t
        where t.day = p_day
          and t.start_time < slot_end
          and t.end_time > slot_start
      ) then
        result := result || jsonb_build_array(jsonb_build_object(
          'time', to_char(slot_start, 'HH24:MI'),
          'end', to_char(slot_end, 'HH24:MI'),
          'free', (p_day > local_now::date)
                  or (p_day = local_now::date and slot_start >= (local_now + interval '2 hours')::time)
        ));
      end if;
    end if;

    cursor_time := (cursor_time + interval '30 minutes')::time;
  end loop;

  return jsonb_build_object(
    'closed', false,
    'status', public.day_status(p_day),
    'slots', result
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Reserva publica
-- ---------------------------------------------------------------------------

create or replace function public.create_booking(
  p_service_id uuid,
  p_day date,
  p_start_time time,
  p_name text,
  p_phone text,
  p_email text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  svc record;
  w record;
  end_t time;
  new_code text;
  local_now timestamp;
  active_same_phone int;
  valid_slot boolean := false;
  candidate time;
begin
  select * into svc from public.services s where s.id = p_service_id and s.active;
  if svc is null then
    raise exception 'El servicio elegido no esta disponible.';
  end if;

  local_now := now() at time zone 'America/Argentina/Buenos_Aires';
  if p_day < local_now::date then
    raise exception 'No se puede reservar en una fecha pasada.';
  end if;
  if p_day > local_now::date + 90 then
    raise exception 'Solo se puede reservar con hasta 90 dias de anticipacion.';
  end if;

  if char_length(trim(p_name)) < 2 then
    raise exception 'Ingresa tu nombre completo.';
  end if;
  if char_length(regexp_replace(p_phone, '\D', '', 'g')) < 6 then
    raise exception 'Ingresa un telefono de contacto valido.';
  end if;

  select * into w from public.day_window(p_day);
  if w is null or not w.is_open or w.closed_reason is not null then
    raise exception 'Ese dia el taller esta cerrado.';
  end if;

  end_t := (p_start_time + (svc.duration_min || ' minutes')::interval)::time;

  -- el horario debe pertenecer a la grilla de 30 minutos dentro del horario de atencion
  candidate := w.open_time;
  while candidate + (svc.duration_min || ' minutes')::interval <= w.close_time loop
    if candidate = p_start_time
       and not (w.break_start is not null and w.break_end is not null
                and candidate < w.break_end
                and (candidate + (svc.duration_min || ' minutes')::interval)::time > w.break_start) then
      valid_slot := true;
    end if;
    candidate := (candidate + interval '30 minutes')::time;
  end loop;

  if not valid_slot then
    raise exception 'Ese horario no esta dentro de la grilla de atencion.';
  end if;

  if p_day = local_now::date and p_start_time < (local_now + interval '2 hours')::time then
    raise exception 'Necesitamos al menos 2 horas de anticipacion para hoy.';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.day = p_day
      and b.status in ('pendiente', 'confirmada')
      and b.start_time < end_t
      and b.end_time > p_start_time
  ) then
    raise exception 'Ese horario se acaba de ocupar. Elige otro.';
  end if;

  if exists (
    select 1 from public.time_blocks t
    where t.day = p_day
      and t.start_time < end_t
      and t.end_time > p_start_time
  ) then
    raise exception 'Ese horario no esta disponible. Elige otro.';
  end if;

  select count(*) into active_same_phone
    from public.bookings b
   where regexp_replace(b.phone, '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g')
     and b.status in ('pendiente', 'confirmada')
     and b.day >= local_now::date;

  if active_same_phone >= 2 then
    raise exception 'Ya hay dos turnos activos con ese telefono. Escribinos para cambiarlos.';
  end if;

  new_code := 'AT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.bookings (code, service_id, day, start_time, end_time,
                               customer_name, phone, email, notes)
  values (new_code, p_service_id, p_day, p_start_time, end_t,
          trim(p_name), trim(p_phone), nullif(trim(p_email), ''), nullif(trim(p_notes), ''));

  return jsonb_build_object(
    'code', new_code,
    'day', to_char(p_day, 'YYYY-MM-DD'),
    'start', to_char(p_start_time, 'HH24:MI'),
    'end', to_char(end_t, 'HH24:MI'),
    'service', svc.name
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Seguridad
-- ---------------------------------------------------------------------------

alter table public.services       enable row level security;
alter table public.business_hours enable row level security;
alter table public.closures       enable row level security;
alter table public.time_blocks    enable row level security;
alter table public.bookings       enable row level security;
alter table public.admins         enable row level security;

drop policy if exists services_public_read on public.services;
create policy services_public_read on public.services
  for select to anon, authenticated using (true);

drop policy if exists services_admin_write on public.services;
create policy services_admin_write on public.services
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists hours_public_read on public.business_hours;
create policy hours_public_read on public.business_hours
  for select to anon, authenticated using (true);

drop policy if exists hours_admin_write on public.business_hours;
create policy hours_admin_write on public.business_hours
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists closures_admin_all on public.closures;
create policy closures_admin_all on public.closures
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists blocks_admin_all on public.time_blocks;
create policy blocks_admin_all on public.time_blocks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists bookings_admin_all on public.bookings;
create policy bookings_admin_all on public.bookings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists admins_admin_read on public.admins;
create policy admins_admin_read on public.admins
  for select to authenticated using (public.is_admin());

revoke execute on function public.day_window(date) from public, anon, authenticated;
revoke execute on function public.day_capacity_minutes(date) from public, anon, authenticated;
revoke execute on function public.day_status(date) from public, anon, authenticated;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.get_month_availability(int, int) to anon, authenticated;
grant execute on function public.get_day_slots(date, uuid) to anon, authenticated;
grant execute on function public.create_booking(uuid, date, time, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Datos iniciales
-- ---------------------------------------------------------------------------

insert into public.business_hours (weekday, is_open, open_time, close_time, break_start, break_end)
values
  (0, false, '09:00', '13:00', null, null),
  (1, true,  '09:00', '18:00', '13:00', '14:00'),
  (2, true,  '09:00', '18:00', '13:00', '14:00'),
  (3, true,  '09:00', '18:00', '13:00', '14:00'),
  (4, true,  '09:00', '18:00', '13:00', '14:00'),
  (5, true,  '09:00', '18:00', '13:00', '14:00'),
  (6, true,  '09:00', '13:00', null, null)
on conflict (weekday) do nothing;

insert into public.services (slug, name, description, duration_min, price_note, sort_order)
values
  ('diagnostico', 'Diagnostico tecnico',
   'Revision completa del equipo, informe de fallas y presupuesto de reparacion antes de tocar nada.',
   45, 'Consultar', 1),
  ('reparacion-pc', 'Reparacion de PC de escritorio',
   'Fuente, mother, discos, memoria y refrigeracion. Incluye prueba de estabilidad al entregar.',
   90, 'Consultar', 2),
  ('reparacion-notebook', 'Reparacion de notebook',
   'Cambio de teclado, pantalla, bisagras, bateria y limpieza interna con pasta termica nueva.',
   90, 'Consultar', 3),
  ('consolas', 'Service de consolas',
   'Limpieza profunda, cambio de pasta termica y revision de lectora o almacenamiento.',
   60, 'Consultar', 4),
  ('limpieza', 'Limpieza y mantenimiento',
   'Desarme, soplado, cambio de pasta termica y control de temperaturas con prueba de carga.',
   60, 'Consultar', 5),
  ('datos', 'Recuperacion de datos',
   'Rescate de archivos de discos y memorias. Si no se recupera, no se cobra la recuperacion.',
   120, 'Consultar', 6)
on conflict (slug) do nothing;
