-- Agenda visible: cada franja del día vuelve con su estado real.
-- Los datos del cliente nunca salen de la base.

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

  local_now := now() at time zone 'America/Argentina/Buenos_Aires';
  cursor_time := w.open_time;

  while cursor_time + (svc.duration_min || ' minutes')::interval <= w.close_time loop
    slot_start := cursor_time;
    slot_end := (cursor_time + (svc.duration_min || ' minutes')::interval)::time;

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

    cursor_time := (cursor_time + interval '30 minutes')::time;
  end loop;

  return jsonb_build_object(
    'closed', false,
    'status', public.day_status(p_day),
    'slots', result
  );
end;
$$;

grant execute on function public.get_day_slots(date, uuid) to anon, authenticated;
