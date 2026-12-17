# AlbusTech, sistema visual

Dial: **ENERGY 3 / RHYTHM 2 / MOTION 3**

## Idea

El index es una terminal de servicio, no una brochure. Una sola pista horizontal recorre boot, servicios, agenda, proceso, contacto y cierre. Cada panel es una estación con profundidad propia: rejilla, códigos y glow detrás; datos reales y acciones delante. La agenda es el centro de gravedad.

Motivo de identidad, repetido en todo el index: **esquinas recortadas + reglas de 1 px + metadatos mono en versalitas + marcas de registro**. El acento eléctrico estructura; el rojo y el magenta sólo hablan de estados.

## Color

Estrategia: **terminal**. Grafito casi negro, cian de circuito, ámbar de alerta, magenta de ocupado. Los colores de estado siempre van con texto.

| Rol | Día | Noche |
|---|---|---|
| Fondo | `#E7F6FA` | `#05070B` |
| Superficie | `#F4FDFF` | `#0A1018` |
| Superficie 2 | `#D9EEF4` | `#101A25` |
| Tinta | `#04141B` | `#EAFAFF` |
| Tinta secundaria | `#22505E` | `#A9C4CE` |
| Tinta terciaria | `#4E707B` | `#6F8B96` |
| Línea | `rgba(0,107,127,.22)` | `rgba(103,232,249,.18)` |
| Acento | `#007F91` | `#22D3EE` |
| Acento suave | `#00677A` | `#67E8F9` |

Estados en la agenda (siempre con texto, nunca sólo color):

| Estado | Día | Noche |
|---|---|---|
| Disponible / Libre | `#0F7A59` | `#34D399` |
| Pendiente | `#935400` | `#F5B544` |
| Aceptada | `#00677A` | `#67E8F9` |
| Ocupado | `#A31B69` | `#F472B6` |
| Cerrado | `#5B6A70` | `#7F9299` |

`--gold` y `--accent` apuntan al cian en el index. El panel privado sigue usando el tema base de `styles.css` y no adopta esta capa; comparte reglas, sellos y jerarquía, no el neón.

## Tipografía

- **Archivo** (variable 400-700): titulares y texto de interfaz. Titulares en versalitas, `letter-spacing: -.045em`, altura de línea 0.84 en el hero.
- **IBM Plex Mono** (400/500/600): horas, códigos, estados, numeración de pasos, etiquetas de sección y HUD de la pista. Razón funcional: turnos y códigos se leen en columna y se dictan por teléfono.
- Ambas servidas desde `assets/fonts`, sin pedidos a terceros.

Escala: 10 / 12 / 14 / 16 / 18 / 24 / 32 / clamp(2.8rem, 13vw, 7rem).

## Forma

- Sin radio: esquinas recortadas con `clip-path`, bordes de 1 px y marcas de registro en los paneles.
- Botón primario: bloque de cian con texto oscuro, glow corto y esquina recortada.
- Sello de estado: rectángulo de 1 px, mono 10 px, versalitas, sin rotación. Color + texto.
- Sombras largas y difusas sólo para separar paneles del fondo; la jerarquía la hacen líneas, peso y glow.

## Composición

- Pista horizontal: `.page-rail` con `scroll-snap-type: x mandatory`; un panel por viewport. La rueda vertical se convierte en avance horizontal y `Home`/`End`/flechas navegan cuando el foco no está en un control.
- HUD fijo abajo con contador `01 / 06`, barra de progreso y flechas. Las flechas son complementarias; la navegación real son los enlaces y el teclado.
- Hero asimétrico: 1.15fr de texto contra 0.85fr de ficha "Hoy", con oral de estado y leyenda de estados al pie.
- Servicios en tarjetas de 190 px con índice, nombre, descripción corta, duración y nota de precio real de la base.
- Agenda en dos columnas (calendario 1.15fr, panel del día 0.85fr) que colapsa a una. El calendario y la lista de horarios son la prueba del producto.
- Proceso en cuatro celdas; contacto en dos bloques desiguales; cierre con enlaces y control de movimiento.
- Contenedor 1280 px, gutters `clamp(1rem, 3.5vw, 2.75rem)`.

## Agenda y estados

- Un día público es **Disponible** salvo que el administrador lo marque como **Cerrado**. Pasado y fuera de plazo son estados de navegación, no etiquetas de reserva.
- Los estados de turnos viven en la lista de horarios: **Disponible**, **Pendiente**, **Aceptada**, **Ocupado** y **Sin anticipación**. Ninguna franja se oculta por estar tomada.
- `get_day_slots` devuelve `status` y `free` por franja sin datos de clientes. `free` habilita la reserva; `status` informa. Los cupos ocupados se deshabilitan pero siguen visibles.

## Movimiento

MOTION 3. Todo movimiento tiene una razón:

- Carga: placa de circuito y barrido de líneas que alimentan el logo y cubren la espera real de datos.
- Revelado: 14 px de desplazamiento y opacidad, una vez, con `IntersectionObserver`.
- Parallax: capas de rejilla, orbes y códigos responden a la posición de la pista, nunca al contenido ni a las acciones.
- Glitch cromático breve en el título y spotlight cian bajo el puntero en paneles, días y horarios.
- Nada gira en loop sobre el contenido; el HUD y la barra de carga son los únicos inductores visibles.

## Regla general de movimiento reducido (obligatoria)

Si el sistema operativo pide `prefers-reduced-motion: reduce`, **o** si la persona apaga el movimiento con el control del pie de página, el sitio tiene que ser **igual de funcional y completo**:

1. La pantalla de carga aparece y se resuelve igual, sin barridos ni pulsos: placa dibujada, logo y progreso al 100 %. Nunca se saltea la carga ni se deja el contenido bloqueado.
2. Ninguna animación es requisito para entender o cambiar un estado. Día, franja, error y éxito se comunican con texto, borde y posición.
3. Todo control sigue disponible: pista, navegación, cambio de mes, selección de día y hora, reserva, tema y panel.
4. No hay parallax, translate, glow reactivo ni autoplay. Las transiciones quedan en 0 ms.
5. El foco de teclado sigue siendo visible y el orden de tabulación no cambia.
6. La preferencia se detecta al cargar, se puede cambiar en el sitio (se guarda en `localStorage`) y se aplica a CSS y JS a la vez mediante `data-motion="reduced"` en `<html>`. El CSS cubre los dos caminos: la media query y el atributo.

## Accesibilidad

- Un solo `h1`, jerarquía sin saltos, landmarks `header/nav/main/footer`.
- Calendario navegable con flechas, `Home`/`End`, `Enter`/`Espacio`; cada día anuncia fecha completa y estado. La pista no intercepta teclas cuando el foco está en el calendario.
- Diálogos y menú móvil cierran con `Escape` y devuelven el foco.
- Foco visible propio: contorno de 2 px cian con offset de 3 px y halo suave.
- Errores de formulario junto al campo, con `aria-describedby` y `role="alert"`.
- Estados vacío, cargando y error en calendario, lista de turnos, panel del taller y horarios.
- Sin datos de contacto reales: los placeholders `[TELÉFONO]`, `[WHATSAPP]`, `[EMAIL]` y `[DIRECCIÓN]` permanecen hasta que el administrador los cargue.
