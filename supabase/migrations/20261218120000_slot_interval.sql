-- Intervalo configurable entre turnos de la agenda.
-- Configuracion global de una sola fila (id = 1). Default 30 minutos.

create table if not exists public.booking_settings (
  id smallint primary key default 1 check (id = 1),
  slot_minutes integer not null default 30 check (slot_minutes in (15, 30, 45, 60))
);

insert into public.booking_settings (id, slot_minutes)
values (1, 30)
on conflict (id) do nothing;

alter table public.booking_settings enable row level security;

drop policy if exists booking_settings_public_read on public.booking_settings;
create policy booking_settings_public_read
  on public.booking_settings for select
  to anon, authenticated
  using (true);

drop policy if exists booking_settings_admin_write on public.booking_settings;
create policy booking_settings_admin_write
  on public.booking_settings for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select on public.booking_settings to anon, authenticated;
grant insert, update, delete on public.booking_settings to authenticated;

-- Agenda visible: cada franja del dia vuelve con su estado real.
-- El paso entre franjas sale de public.booking_settings.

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
  slot_step integer;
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

    cursor_time := (cursor_time + (slot_step || ' minutes')::interval)::time;
  end loop;

  return jsonb_build_object(
    'closed', false,
    'status', public.day_status(p_day),
    'slots', result
  );
end;
$$;

grant execute on function public.get_day_slots(date, uuid) to anon, authenticated;
