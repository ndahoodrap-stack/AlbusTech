-- Tipo y valor del descuento en facturas: permite guardar un porcentaje o un
-- monto fijo y conservar en discount el monto calculado que usan los totales.

alter table public.invoices
  add column if not exists discount_type text not null default 'amount',
  add column if not exists discount_value numeric(12, 2) not null default 0;

alter table public.invoices drop constraint if exists invoices_discount_type_check;
alter table public.invoices
  add constraint invoices_discount_type_check
  check (discount_type in ('amount', 'percent'));

alter table public.invoices drop constraint if exists invoices_discount_value_check;
alter table public.invoices
  add constraint invoices_discount_value_check
  check (discount_value >= 0);

update public.invoices
set discount_value = discount
where discount_value = 0 and discount > 0;
