-- Facturas emitidas desde el panel de administracion.
-- Guarda una copia de los datos del cliente, conceptos, totales y datos del
-- emisor para que las facturas historicas se puedan ver y editar sin cambiar
-- cuando se actualicen los datos de contacto o los servicios.

create table if not exists public.invoices (
  id             uuid primary key default gen_random_uuid(),
  number         text not null check (char_length(btrim(number)) between 1 and 40),
  issued_at      date not null default (now() at time zone 'America/Argentina/Buenos_Aires')::date,
  due_at         date,
  status         text not null default 'emitida'
                 check (status in ('emitida', 'pagada', 'anulada')),
  client_id      uuid references public.loyalty_clients(id) on delete set null,
  client_name    text not null check (char_length(btrim(client_name)) between 2 and 120),
  client_doc     text not null default '',
  client_email   text not null default '',
  client_phone   text not null default '',
  client_address text not null default '',
  items          jsonb not null default '[]'::jsonb
                 check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  discount       numeric(12, 2) not null default 0 check (discount >= 0),
  tax_rate       numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
  subtotal       numeric(12, 2) not null default 0 check (subtotal >= 0),
  total          numeric(12, 2) not null default 0 check (total >= 0),
  notes          text not null default '',
  issuer         jsonb not null default '{}'::jsonb check (jsonb_typeof(issuer) = 'object'),
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint invoices_number_key unique (number)
);

create index if not exists invoices_issued_idx
  on public.invoices (issued_at desc, created_at desc);

drop trigger if exists trg_invoices_touch on public.invoices;
create trigger trg_invoices_touch before update on public.invoices
for each row execute function public.touch_updated_at();

alter table public.invoices enable row level security;

drop policy if exists invoices_admin_all on public.invoices;
create policy invoices_admin_all on public.invoices
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on table public.invoices from public, anon, authenticated;
grant select, insert, update, delete on table public.invoices to authenticated;
