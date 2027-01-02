-- Lista de precios AlbusTech (29-12-2026) como catálogo de servicios.
-- Los servicios base anteriores se conservan inactivos para no romper
-- reservas históricas, y se agrega "Otros" para pedidos fuera de la lista.

alter table public.services
  add column if not exists category text not null default 'General';

-- Legado: no se borra porque hay reservas que lo referencian.
update public.services
set active = false,
    category = 'Legado',
    sort_order = 1000 + sort_order
where slug in (
  'diagnostico',
  'reparacion-pc',
  'reparacion-notebook',
  'consolas',
  'limpieza',
  'datos'
);

insert into public.services (slug, name, description, duration_min, price_note, active, sort_order, category)
values
  ('diagnostico-general-taller', 'Diagnóstico general en taller',
   'Revisión completa en taller, informe de fallas y presupuesto antes de reparar.',
   45, '$25.000 – $35.000', true, 1, 'Diagnóstico'),
  ('diagnostico-domicilio', 'Diagnóstico a domicilio',
   'Visita a domicilio para revisar el equipo y preparar el presupuesto.',
   60, '$35.000 – $50.000', true, 2, 'Diagnóstico'),

  ('formateo-windows', 'Formateo + instalación de Windows',
   'Formateo del equipo e instalación limpia de Windows.',
   90, '$50.000 – $65.000', true, 3, 'Software'),
  ('formateo-backup-restauracion', 'Formateo + backup + restauración',
   'Copia de seguridad de tus datos, formateo e instalación con restauración.',
   120, '$70.000 – $90.000', true, 4, 'Software'),
  ('instalacion-drivers', 'Instalación de drivers',
   'Instalación y actualización de los drivers del equipo.',
   30, '$15.000 – $20.000', true, 5, 'Software'),
  ('instalacion-programas-basicos', 'Instalación de programas básicos',
   'Instalación y configuración de programas esenciales.',
   30, '$20.000 – $30.000', true, 6, 'Software'),
  ('limpieza-virus-optimizacion', 'Limpieza de virus / optimización',
   'Eliminación de virus y optimización del rendimiento del equipo.',
   60, '$30.000 – $45.000', true, 7, 'Software'),

  ('limpieza-interna-pc', 'Limpieza interna de PC',
   'Desarme, soplado y limpieza interna de PC de escritorio.',
   60, '$35.000 – $50.000', true, 8, 'Mantenimiento'),
  ('limpieza-interna-notebook', 'Limpieza interna de notebook',
   'Desarme, soplado y limpieza interna de notebook.',
   60, '$45.000 – $65.000', true, 9, 'Mantenimiento'),
  ('cambio-pasta-termica', 'Cambio de pasta térmica (sin limpieza completa)',
   'Renovación de pasta térmica sin desarme completo.',
   45, '$25.000 – $35.000', true, 10, 'Mantenimiento'),
  ('combo-limpieza-pasta-pc', 'Limpieza + pasta térmica (combo PC)',
   'Limpieza interna más cambio de pasta térmica para PC.',
   75, '$45.000 – $60.000', true, 11, 'Mantenimiento'),
  ('combo-limpieza-pasta-notebook', 'Limpieza + pasta térmica (combo notebook)',
   'Limpieza interna más cambio de pasta térmica para notebook.',
   90, '$55.000 – $75.000', true, 12, 'Mantenimiento'),

  ('instalacion-ram-ssd-hdd', 'Instalación de RAM / SSD / HDD',
   'Instalación de memoria RAM, SSD o disco rígido.',
   45, '$20.000 – $30.000', true, 13, 'Hardware'),
  ('armado-pc-desde-cero', 'Armado de PC desde cero',
   'Armado completo de PC con los componentes elegidos.',
   120, '$75.000 – $100.000', true, 14, 'Hardware'),
  ('cambio-fuente-motherboard', 'Cambio de fuente / motherboard',
   'Reemplazo de fuente o motherboard y prueba de estabilidad.',
   90, '$35.000 – $55.000', true, 15, 'Hardware'),
  ('cambio-pantalla-notebook', 'Cambio de pantalla de notebook (solo mano de obra)',
   'Cambio de pantalla de notebook. No incluye el repuesto.',
   60, '$45.000 – $65.000', true, 16, 'Hardware'),

  ('backup-50gb', 'Backup de información (hasta 50 GB)',
   'Copia de seguridad de hasta 50 GB de información.',
   45, '$15.000 – $20.000', true, 17, 'Datos'),
  ('backup-100gb', 'Backup de información (hasta 100 GB)',
   'Copia de seguridad de hasta 100 GB de información.',
   60, '$20.000 – $25.000', true, 18, 'Datos'),
  ('clonado-disco-ssd', 'Clonado de disco a SSD (sin incluir el SSD)',
   'Clonado del disco actual a SSD. El SSD se presupuesta aparte.',
   60, '$35.000 – $50.000', true, 19, 'Datos'),

  ('diagnostico-consola', 'Diagnóstico de consola',
   'Revisión completa de consola e informe de fallas.',
   45, '$25.000 – $35.000', true, 20, 'Consolas'),
  ('limpieza-consola', 'Limpieza interna + mantenimiento térmico',
   'Limpieza interna y mantenimiento térmico para consolas.',
   60, '$50.000 – $75.000', true, 21, 'Consolas'),
  ('reparacion-consola-general', 'Reparación general (fallas comunes)',
   'Reparación de fallas comunes en consolas, con presupuesto previo.',
   90, 'Desde $45.000', true, 22, 'Consolas'),
  ('reparacion-joystick-control', 'Reparación de joystick / control',
   'Reparación de joystick o control de consola.',
   45, '$25.000 – $45.000', true, 23, 'Consolas'),

  ('visita-tecnica-domicilio', 'Visita técnica (primera hora)',
   'Visita técnica a domicilio, primera hora de trabajo.',
   60, '$35.000 – $50.000', true, 24, 'A domicilio'),
  ('hora-extra-domicilio', 'Hora extra',
   'Hora adicional de trabajo a domicilio.',
   60, '$20.000 – $25.000', true, 25, 'A domicilio'),

  ('otros', 'Otros',
   'Contanos qué necesitás y te pasamos un presupuesto.',
   60, 'A presupuestar', true, 26, 'Otros')
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  duration_min = excluded.duration_min,
  price_note = excluded.price_note,
  active = excluded.active,
  sort_order = excluded.sort_order,
  category = excluded.category;

-- Precio base conservador (tramo mínimo de la lista) para la calculadora
-- de costos. El texto público con el rango vive en services.price_note.
insert into public.service_pricing (service_id, price, cost)
select s.id, v.price, 0
from (values
  ('diagnostico-general-taller', 25000),
  ('diagnostico-domicilio', 35000),
  ('formateo-windows', 50000),
  ('formateo-backup-restauracion', 70000),
  ('instalacion-drivers', 15000),
  ('instalacion-programas-basicos', 20000),
  ('limpieza-virus-optimizacion', 30000),
  ('limpieza-interna-pc', 35000),
  ('limpieza-interna-notebook', 45000),
  ('cambio-pasta-termica', 25000),
  ('combo-limpieza-pasta-pc', 45000),
  ('combo-limpieza-pasta-notebook', 55000),
  ('instalacion-ram-ssd-hdd', 20000),
  ('armado-pc-desde-cero', 75000),
  ('cambio-fuente-motherboard', 35000),
  ('cambio-pantalla-notebook', 45000),
  ('backup-50gb', 15000),
  ('backup-100gb', 20000),
  ('clonado-disco-ssd', 35000),
  ('diagnostico-consola', 25000),
  ('limpieza-consola', 50000),
  ('reparacion-consola-general', 45000),
  ('reparacion-joystick-control', 25000),
  ('visita-tecnica-domicilio', 35000),
  ('hora-extra-domicilio', 20000),
  ('otros', 0)
) as v(slug, price)
join public.services s on s.slug = v.slug
on conflict (service_id) do nothing;
