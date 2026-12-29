-- Datos de contacto editables desde el panel de administración.
-- Una sola fila (id = 1) con los campos que se muestran en la sección
-- "04 / Contacto" de la página principal.

create table if not exists public.contact_settings (
  id         smallint primary key default 1 check (id = 1),
  phone      text not null default '',
  whatsapp   text not null default '',
  email      text not null default '',
  address    text not null default '',
  updated_at timestamptz not null default now()
);

insert into public.contact_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.contact_settings enable row level security;

drop policy if exists contact_settings_public_read on public.contact_settings;
create policy contact_settings_public_read
  on public.contact_settings for select
  to anon, authenticated
  using (true);

drop policy if exists contact_settings_admin_write on public.contact_settings;
create policy contact_settings_admin_write
  on public.contact_settings for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select on public.contact_settings to anon, authenticated;
grant insert, update, delete on public.contact_settings to authenticated;
