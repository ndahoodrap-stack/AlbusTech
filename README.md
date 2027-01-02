# AlbusTech

Sitio de agenda para un taller de servicio técnico. Una página pública para ver disponibilidad y reservar, más un panel privado para administrar los turnos.

No tiene build ni dependencias: son archivos estáticos que hablan con Supabase por HTTP.

## Archivos

```
index.html                  Página pública
admin.html                  Panel del taller (pestañas "Tarjetas" y "Facturas" incluidas)
tarjeta.html                Vista del cliente: su tarjeta de fidelización
assets/
  styles.css                Sistema visual completo (sitio y panel)
  app.js                    Lógica pública: carga, calendario, reserva
  admin.js                  Lógica del panel: sesión, turnos, cierres, horarios
  loyalty-admin.js          Panel de tarjetas: clientes, sellos y beneficios
  loyalty-client.js         Vista del cliente: login y tarjeta
  costs-admin.js            Panel de costos y precios por servicio
  contact-admin.js          Editor de datos de contacto del sitio
  invoices-admin.js         Panel de facturas: editor, vista previa e historial
  invoice.css               Estilos del editor de facturas y de la hoja imprimible
  lib.js                    Fechas, estados y helpers de DOM
  config.js                 URL y clave publicable de Supabase
  logo.png                  Logo del taller
  fonts/                    Archivo e IBM Plex Mono, servidas localmente
supabase/migrations/        Esquema, RPC, RLS y datos iniciales
supabase/functions/         Edge Function para crear clientes (solo admin)
PRODUCT.md                  Qué es y qué no se inventa
DESIGN.md                   Sistema visual y reglas de movimiento
```

## Ver el sitio en local

Cualquier servidor estático sirve. Por ejemplo, desde la raíz del proyecto:

```powershell
python -m http.server 4173 --bind 127.0.0.1
```

Después abrí `http://127.0.0.1:4173/index.html` y `http://127.0.0.1:4173/admin.html`.

Abrir los HTML con doble clic también carga la página, pero algunos navegadores bloquean los módulos ES y `fetch` desde `file://`. Para probar la reserva y el panel, usá un servidor.

## Supabase

- Proyecto: `AlbusTech`
- Ref: `pwftdebojimlwgvdfcid`
- Región: `sa-east-1`
- URL: `https://pwftdebojimlwgvdfcid.supabase.co`

La clave que usa el sitio (`assets/config.js`) es la **publishable key**. Está pensada para vivir en el navegador: no da acceso a nada por sí sola, porque las tablas tienen RLS y las escrituras públicas pasan sólo por funciones `SECURITY DEFINER`.

Nunca pongas la **service role key** en el proyecto ni en el repositorio. Sólo se usa desde la CLI o el servidor.

### Aplicar cambios de esquema

Las migraciones ya están aplicadas en el proyecto remoto. Para volver a aplicarlas o sumar una nueva:

```powershell
supabase link --project-ref pwftdebojimlwgvdfcid
supabase --yes db query --remote --file supabase/migrations/<archivo>.sql
```

Cada cambio nuevo va en un archivo aparte dentro de `supabase/migrations/`. No edites una migración que ya se aplicó.

## Acceso al panel

- URL: `/admin.html`
- Usuario: `Admin` (se mapea al email interno `admin@alubstech.app` en Supabase Auth)
- La contraseña se gestiona en Supabase Dashboard → Authentication → Users. No se guarda en este repositorio; rotala cuando hagas cambios de acceso.

Si el repositorio es público, no pongas contraseñas en archivos ni en el README.

Para sumar otra persona al taller:

1. Authentication → Users → Add user, con email y contraseña, confirmado.
2. Copiá el UUID del usuario.
3. Insertá una fila en `public.admins` con ese `user_id`.

Sin fila en `admins`, la cuenta puede iniciar sesión pero no ve ni modifica nada del taller.

La sesión se guarda en `localStorage` y se renueva sola. Si el refresh token vence o se revoca, el panel vuelve al login.

## Qué se administra desde el panel

- **Turnos:** confirmar, completar, cancelar y reabrir. Los filtros son estado, fechas y búsqueda por nombre, teléfono, email o código.
- **Cierres:** bloquean un día completo aunque el horario habitual esté abierto.
- **Bloqueos:** cortan una franja de un día (un trámite, un retiro, una reparación larga).
- **Servicios:** nombre, duración, precio y activo/inactivo, agrupados por categoría. Un servicio inactivo deja de aparecer en el sitio pero no se borra.
- **Costos:** costo interno y precio base por servicio para calcular el margen. Arriba de la lista hay una vista rápida con dos accesos, PC y consola, que muestra los servicios, precios públicos, costos y ganancia de cada equipo sin recorrer toda la lista. La vista se actualiza en vivo al editar precios o costos y al recargar servicios nuevos. En los servicios con rango de precios, editar solo el costo conserva el rango público; si se cambia el precio base, la nota pública pasa a mostrar ese valor.
- **Horarios:** apertura, cierre y pausa por día de la semana.
- **Tarjetas:** crear clientes con usuario/contraseña (solo admin), asignar nivel, marcar sellos y configurar los beneficios de cada nivel.
- **Facturas:** armar facturas para clientes, previsualizarlas, descargarlas en PDF y guardarlas en el historial para consultarlas o editarlas.

Los turnos cancelados no se borran: quedan como historial. Para liberar el horario alcanza con cancelarlos.

## Servicios y costos

- La lista de precios del taller vive en `public.services` (categoría, nombre, descripción, duración, nota de precio y orden) y se muestra agrupada por categoría en la página principal y en la agenda.
- `public.service_pricing` guarda el precio base y el costo interno de cada servicio. El precio público con rango vive en `services.price_note`; el precio base se usa como tramo mínimo para la calculadora de costos y para las facturas.
- La migración `20270102120000_lista_precios_servicios.sql` carga la lista de precios del 29-12-2026 con las categorías Diagnóstico, Software, Mantenimiento, Hardware, Datos, Consolas, A domicilio y Otros. Los seis servicios genéricos anteriores quedan inactivos como legado para no romper reservas históricas.
- **Otros** es el servicio comodín para trabajos fuera de la lista: se puede reservar desde la agenda y pide una descripción obligatoria de lo que necesita el cliente.
- La vista rápida de **Costos** separa los servicios de PC y notebooks de los de consolas: las categorías de consola van a la vista de consolas, y las categorías generales A domicilio y Otros se muestran en ambas para cubrir trabajos que aplican a cualquier equipo.
- La sección pública muestra las condiciones del presupuesto (mano de obra orientativa, repuestos aparte, presupuesto previo, viáticos, validez de 7 días, garantía de 1 mes y variaciones por cliente o sellos).

## Tarjetas de fidelización

- `/tarjeta.html`: el cliente ingresa con el usuario y la contraseña que creó el admin y ve **solo su tarjeta** (nivel, sellos y próximo beneficio), el historial de movimientos y un acceso para agendar un nuevo turno. No puede editar nada.
- `/admin.html` → pestaña **Tarjetas**: el admin crea el usuario del cliente, elige el nivel, marca los sellos y edita los beneficios por casilla de cada nivel (Dorado, Verde y Violeta).
- Los datos viven en Supabase: `loyalty_tiers` (beneficios por nivel), `loyalty_clients` (nombre, usuario, nivel y sellos) y `loyalty_history` (movimientos de la tarjeta). El cliente lee su tarjeta e historial vía RPC `get_my_loyalty_card` y `get_my_loyalty_history` con RLS.
- La creación, el cambio de contraseña y la baja de clientes pasan por la Edge Function `admin-create-client` con service role en el servidor; la clave service role **nunca** viaja al navegador.
- Los usuarios cliente se crean con email interno `usuario@clientes.albustech.app` y confirman automáticamente; el login es por usuario (sin `@dominio`).

El sello marcado se adapta de `albustechsello.svg` como SVG inline que hereda el color y el tono de pantalla de cada nivel (Dorado, Verde y Violeta) y del tema claro u oscuro.

## Facturas

- `/admin.html` → pestaña **Facturas**: el admin elige un cliente guardado (de Tarjetas o de Turnos) o completa los datos a mano, agrega conceptos con cantidad y precio, aplica descuento o IVA, guarda la factura y la descarga en PDF desde el diálogo de impresión del navegador.
- El descuento se puede cargar como porcentaje o como monto fijo. La factura guarda el tipo y el valor ingresado, además del monto calculado que se resta del subtotal.
- Debajo del historial se muestran los beneficios vigentes por nivel y sello, leídos de `loyalty_tiers` (la misma configuración de la pestaña **Tarjetas**).
- Las facturas se guardan en Supabase (`public.invoices`) con una copia de los datos del cliente, los conceptos, los totales y los datos del emisor. Así el historial no cambia si después se actualizan Contacto o los servicios.
- La tabla es solo para administradores: RLS con `public.is_admin()` y permisos únicamente para `authenticated`.
- Es un comprobante simple para enviar al cliente. No emite comprobantes fiscales electrónicos ni se conecta con AFIP.

## Datos de contacto

Teléfono, WhatsApp, email y dirección se editan desde `/admin.html` → pestaña **Contacto** y se guardan en `public.contact_settings`. El sitio público los lee de ahí; si un campo queda vacío se muestra como placeholder.

Cuando el cliente pase los datos reales, el panel ya los publica en la sección `#contacto` con enlaces de teléfono, WhatsApp y email.

## Reglas de la agenda

- Zona horaria: `America/Argentina/Buenos_Aires`.
- Turnos cada 30 minutos, dentro del horario de atención y salteando la pausa.
- Anticipación mínima para reservar el mismo día: 2 horas.
- Máximo: 90 días hacia adelante.
- Hasta 2 turnos activos por teléfono.
- Toda reserva nueva nace **Pendiente**; la confirmación es manual.
- Estados de un día: Disponible, Pendiente, Ocupado, Cerrado.
- Un cierre gana sobre el horario habitual; un bloqueo gana sobre los slots de esa franja.

Las duraciones, los nombres y los precios de los servicios son datos semilla editables desde el panel. No son una promesa cerrada del taller.

## Movimiento y accesibilidad

El estado base es estático. Toda animación vive bajo `html[data-motion="full"]`. Si el sistema pide `prefers-reduced-motion: reduce`, o si se apaga el movimiento desde el pie, la carga se resuelve igual, el contenido aparece completo y el calendario, la reserva y el panel funcionan igual. La preferencia se guarda en `localStorage`.

El calendario se maneja con flechas, `Home`, `End`, `PageUp`, `PageDown`, `Enter` y `Espacio`. El menú móvil y los diálogos cierran con `Escape` y devuelven el foco. Los errores de formulario se anuncian junto al campo.

## Publicar

Es un sitio estático. No hay variables de entorno ni paso de compilación. El include `render.yaml` describe el servicio para Render:

- **Build command:** vacío
- **Publish directory:** `.`
- Rutas: `/admin` → `/admin.html`, `/tarjeta` → `/tarjeta.html`

También funciona en Netlify, Vercel, Cloudflare Pages o GitHub Pages sirviendo la raíz del repositorio.

Después de publicar, agregá la URL resultante en Supabase → Authentication → URL Configuration (Site URL y Redirect URLs). Los datos no viven en Render: Render solo sirve los archivos; todo lo que se guarda (turnos, clientes, sellos y beneficios) queda en Supabase Postgres/Auth y sobrevive a cualquier redeploy.

Checklist antes de publicar:

1. Rotar la contraseña del administrador en Supabase Auth (y no ponerla en el repositorio).
2. Reemplazar los placeholders de contacto.
3. Revisar servicios, duraciones y precios.
4. Confirmar los horarios de atención.
5. Probar una reserva real de punta a punta y cancelarla desde el panel.
6. Probar crear un cliente, poner sellos y entrar con esa cuenta en `/tarjeta.html`.

## Herramientas de diseño

El proyecto se armó con las skills de diseño instaladas (Impeccable y Anti Slop). Si querés actualizarlas, `npx impeccable update` trae la versión nueva; no hace falta para que el sitio funcione.
