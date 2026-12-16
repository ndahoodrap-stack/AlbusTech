# AlbusTech

## Qué es

Sitio de una sola página para un taller de servicio técnico. Funciona como carta de presentación y como agenda: el cliente ve qué días hay lugar, elige un servicio, reserva un turno y recibe un código. El dueño del taller entra a un panel privado para confirmar, completar o cancelar reservas, cerrar días y bloquear franjas horarias.

## Audiencia y escena

Personas de la zona que tienen una notebook, una PC de escritorio o una consola rota y necesitan saber rápido si hay turno y cuánto va a llevar. Suelen entrar desde el celular, muchas veces apurados y con el equipo a medio usar. El taller atiende de lunes a viernes de 9 a 18 y sábados de 9 a 13.

## Trabajo del visitante

1. Entender qué servicios hay y cuánto dura cada uno.
2. Ver la disponibilidad real del mes de un vistazo, con el estado de cada día.
3. Elegir día y horario libre, dejar nombre y teléfono, y quedarse con un código de turno.
4. Consultar el horario de atención y cómo contactar al taller.

## Verdad del producto (lo que no se inventa)

- El logo y el nombre vienen del cliente: `AlbusTech.png`, acento dorado.
- Teléfono, email, dirección y redes quedan como placeholders visibles (`[TELÉFONO]`, `[EMAIL]`, `[WHATSAPP]`, `[DIRECCIÓN]`) hasta que el cliente los pase. No se inventan datos de contacto.
- No hay precios: cada servicio dice "Consultar". No se inventan importes, garantías, años de experiencia, cantidad de clientes ni testimonios.
- Los servicios y sus duraciones son datos semilla editables en la base. No se presentan como una promesa cerrada.
- Los únicos estados de un día son los reales del sistema: Disponible, Pendiente, Ocupado, Cerrado.

## Restricciones

- Español rioplatense, sin em dashes.
- Funciona en celular, tablet y escritorio, con teclado y con lector de pantalla.
- Modo día y modo noche, ambos completos.
- Si el sistema operativo pide menos movimiento, o si la persona lo apaga desde el sitio, toda la funcionalidad sigue igual: la carga se resuelve, el calendario y la reserva funcionan igual.
- Sin backend propio: Supabase (Postgres + Auth) con RLS. Las reservas se escriben sólo por RPC y el panel exige sesión de administrador.

## Supuestos (declarados)

- Zona horaria del taller: `America/Argentina/Buenos_Aires`.
- Anticipación mínima para reservar el mismo día: 2 horas. Máximo: 90 días.
- Una misma persona puede tener hasta 2 turnos activos.
- La confirmación del turno es manual por teléfono; por eso toda reserva nueva nace en estado "Pendiente".
- Los horarios de atención, feriados y bloqueos los administra el dueño desde el panel.
