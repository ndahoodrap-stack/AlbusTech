-- Corrige el cálculo de horarios cuando la duración del servicio coincide con
-- el cierre (por ejemplo 60 minutos con cierre 23:00): al sumar sobre `time`
-- el resultado vuelve a 00:00 y el bucle no terminaba. Se usa timestamp base
-- para que la comparación con el cierre no dé la vuelta.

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
  duration interval;
  slot_step integer;
  cursor_at timestamp;
  close_at timestamp;
  slot_start time;
  slot_end time;
  local_now timestamp;
  result jsonb := '[]'::jsonb;
  slot_state text;
  slot_free boolean;
  booking_state text;
begin
  select * into svc from public.services s where s.id = p_service_id and s.active;
  if svc is null then
    return jsonb_build_object('error', 'Servicio no encontrado');
  end if;

  select * into w from public.day_window(p_day);
  if w is null or not w.is_open or w.closed_reason is not null then
    return jsonb_build_object('closed', true, 'reason', coalesce(w.closed_reason, 'Cerrado'), 'slots', '[]'::jsonb);
  end if;

  select coalesce((select s.slot_minutes from public.booking_settings s where s.id = 1), 30)
    into slot_step;

  duration := make_interval(mins => svc.duration_min);
  cursor_at := timestamp '2000-01-01' + w.open_time;
  close_at := timestamp '2000-01-01' + w.close_time;
  local_now := now() at time zone 'America/Argentina/Buenos_Aires';

  while cursor_at + duration <= close_at loop
    slot_start := cursor_at::time;
    slot_end := (cursor_at + duration)::time;

    if not (w.break_start is not null and w.break_end is not null
            and slot_start < w.break_end and slot_end > w.break_start) then
      slot_free := (p_day > local_now::date)
                   or (p_day = local_now::date and slot_start >= (local_now + interval '2 hours')::time);
      slot_state := 'libre';

      select b.status into booking_state
        from public.bookings b
       where b.day = p_day
         and b.status in ('pendiente', 'confirmada', 'completada')
         and b.start_time < slot_end
         and b.end_time > slot_start
       limit 1;

      if booking_state is not null then
        slot_state := booking_state;
        slot_free := false;
      elsif exists (
        select 1 from public.time_blocks t
         where t.day = p_day
           and t.start_time < slot_end
           and t.end_time > slot_start
      ) then
        slot_state := 'ocupado';
        slot_free := false;
      elsif not slot_free then
        slot_state := 'sin_anticipacion';
      end if;

      result := result || jsonb_build_array(jsonb_build_object(
        'time', to_char(slot_start, 'HH24:MI'),
        'end', to_char(slot_end, 'HH24:MI'),
        'free', slot_free,
        'status', slot_state
      ));
    end if;

    cursor_at := cursor_at + make_interval(mins => slot_step);
  end loop;

  return jsonb_build_object(
    'closed', false,
    'status', public.day_status(p_day),
    'slots', result
  );
end;
$$;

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
  duration interval;
  end_t time;
  new_code text;
  local_now timestamp;
  active_same_phone int;
  valid_slot boolean := false;
  candidate_at timestamp;
  close_at timestamp;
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

  duration := make_interval(mins => svc.duration_min);
  close_at := timestamp '2000-01-01' + w.close_time;
  end_t := (timestamp '2000-01-01' + p_start_time + duration)::time;

  candidate_at := timestamp '2000-01-01' + w.open_time;
  while candidate_at + duration <= close_at loop
    if candidate_at::time = p_start_time
       and not (w.break_start is not null and w.break_end is not null
                and candidate_at::time < w.break_end
                and (candidate_at + duration)::time > w.break_start) then
      valid_slot := true;
    end if;
    candidate_at := candidate_at + interval '30 minutes';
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

grant execute on function public.get_day_slots(date, uuid) to anon, authenticated;
grant execute on function public.create_booking(uuid, date, time, text, text, text, text) to anon, authenticated;
