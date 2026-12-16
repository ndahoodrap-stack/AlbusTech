-- AlbusTech: textos con acentos y mensajes de error legibles
-- (la migración inicial se escribió sin acentos por compatibilidad de consola)

update public.services set
  name = 'Diagnóstico técnico',
  description = 'Revisión completa del equipo, informe de fallas y presupuesto de reparación antes de tocar nada.'
where slug = 'diagnostico';

update public.services set
  name = 'Reparación de PC de escritorio',
  description = 'Fuente, motherboard, discos, memoria y refrigeración. Incluye prueba de estabilidad al entregar.'
where slug = 'reparacion-pc';

update public.services set
  name = 'Reparación de notebook',
  description = 'Teclado, pantalla, bisagras, batería y limpieza interna con pasta térmica nueva.'
where slug = 'reparacion-notebook';

update public.services set
  name = 'Service de consolas',
  description = 'Limpieza profunda, cambio de pasta térmica y revisión de lectora o almacenamiento.'
where slug = 'consolas';

update public.services set
  name = 'Limpieza y mantenimiento',
  description = 'Desarme, soplado, cambio de pasta térmica y control de temperaturas con prueba de carga.'
where slug = 'limpieza';

update public.services set
  name = 'Recuperación de datos',
  description = 'Rescate de archivos de discos y memorias. Si no se recupera, no se cobra la recuperación.'
where slug = 'datos';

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
    raise exception 'El servicio elegido no está disponible.';
  end if;

  local_now := now() at time zone 'America/Argentina/Buenos_Aires';
  if p_day < local_now::date then
    raise exception 'No se puede reservar en una fecha pasada.';
  end if;
  if p_day > local_now::date + 90 then
    raise exception 'Solo se puede reservar con hasta 90 días de anticipación.';
  end if;

  if char_length(trim(p_name)) < 2 then
    raise exception 'Ingresá tu nombre completo.';
  end if;
  if char_length(regexp_replace(p_phone, '\D', '', 'g')) < 6 then
    raise exception 'Ingresá un teléfono de contacto válido.';
  end if;

  select * into w from public.day_window(p_day);
  if w is null or not w.is_open or w.closed_reason is not null then
    raise exception 'Ese día el taller está cerrado.';
  end if;

  end_t := (p_start_time + (svc.duration_min || ' minutes')::interval)::time;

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
    raise exception 'Ese horario no está dentro de la grilla de atención.';
  end if;

  if p_day = local_now::date and p_start_time < (local_now + interval '2 hours')::time then
    raise exception 'Necesitamos al menos 2 horas de anticipación para hoy.';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.day = p_day
      and b.status in ('pendiente', 'confirmada')
      and b.start_time < end_t
      and b.end_time > p_start_time
  ) then
    raise exception 'Ese horario se acaba de ocupar. Elegí otro.';
  end if;

  if exists (
    select 1 from public.time_blocks t
    where t.day = p_day
      and t.start_time < end_t
      and t.end_time > p_start_time
  ) then
    raise exception 'Ese horario no está disponible. Elegí otro.';
  end if;

  select count(*) into active_same_phone
    from public.bookings b
   where regexp_replace(b.phone, '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g')
     and b.status in ('pendiente', 'confirmada')
     and b.day >= local_now::date;

  if active_same_phone >= 2 then
    raise exception 'Ya hay dos turnos activos con ese teléfono. Escribinos para cambiarlos.';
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
