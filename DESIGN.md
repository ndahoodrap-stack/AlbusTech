# AlbusTech, sistema visual

Dial: **ENERGY 2 / RHYTHM 2 / MOTION 2**

## Idea

Un taller ordenado, no una landing de software. El sitio toma prestado el lenguaje de la ficha de trabajo de un banco de servicio técnico: papel cálido, tinta grafito, reglas de 1 px, etiquetas en monoespaciada, marcas de registro en las esquinas de los paneles y sellos de estado. La agenda no es un widget pegado: es la ficha central.

Motivo de identidad, repetido en todo el sitio: **marcas de registro en las esquinas + reglas de 1 px + metadatos en mono con versalitas**. El dorado del logo entra sólo como acento (trazo, subrayado, sello activo), nunca como fondo de sección.

## Color

Estrategia: **Restrained**. Neutros cálidos + un acento dorado, más cuatro colores semánticos de estado que son información, no decoración.

| Rol | Día | Noche |
|---|---|---|
| Fondo | `#F2ECE1` papel | `#12100D` grafito |
| Superficie | `#EAE2D3` | `#1B1814` |
| Tinta | `#191510` | `#F1E9DB` |
| Tinta secundaria | `#4A4238` | `#C4B9A8` |
| Tinta terciaria | `#6B6156` | `#9C9080` |
| Línea | `rgba(25,21,16,.16)` | `rgba(241,233,219,.18)` |
| Acento (texto) | `#8A5312` | `#E8B45C` |
| Dorado (trazo, relleno no textual) | `#C9903F` | `#E5AE5D` |

Estados (siempre con texto, nunca sólo color):

| Estado | Día | Noche |
|---|---|---|
| Disponible | `#2E6B4E` | `#86C9A2` |
| Pendiente | `#8A5312` | `#E8B45C` |
| Ocupado | `#9C2E22` | `#E89180` |
| Cerrado | `#5F574C` | `#A79C8C` |

Contraste verificado: tinta sobre fondo 14:1, acento sobre papel 5.3:1, estados 5:1 o más. Dorado puro nunca se usa como texto.

## Tipografía

- **Archivo** (variable 400-700): titulares y texto de interfaz. Grotesca de señalética industrial, con pesos duros que aguantan tamaños grandes. Titulares con `letter-spacing: -0.03em` y altura de línea 0.98.
- **IBM Plex Mono** (400/500/600): horas, códigos de turno, sellos de estado, numeración de servicios y etiquetas de sección. Razón funcional: los turnos son una tabla de tiempos y números que tiene que alinear en columna, y el código de reserva se dicta por teléfono.
- Ambas servidas desde `assets/fonts`, sin pedidos a terceros.

Escala: 12 / 14 / 16 / 18 / 24 / 32 / clamp(2.2rem, 5vw, 4.2rem).

## Forma

- Radio base 3 px. Nada de píldoras. El único redondeo grande es el chip del logo en la carga.
- Sombras casi nulas: la jerarquía la hacen las líneas y el peso tipográfico. Sólo el panel de agenda elevado usa una sombra corta.
- Botón primario: bloque de tinta con texto papel; hover desplaza 1 px y cambia a dorado el borde inferior.
- El sello de estado es un rectángulo de 1 px de borde, mono 11 px, versalitas, rotado -1.5°, como estampado a mano.

## Composición

- Contenedor 1180 px, gutters `clamp(1rem, 4vw, 2.5rem)`.
- Hero asimétrico: 1.15fr de texto contra 0.85fr de ficha "Hoy".
- Agenda en dos columnas (calendario 1.25fr, panel del día 1fr) que colapsa a una columna en 960 px.
- Ritmo de secciones distinto: servicios en filas tipo libro mayor, agenda en panel con marcas de registro, proceso en línea horizontal numerada, contacto en dos bloques desiguales.

## Movimiento

MOTION 2. Todo movimiento tiene una razón:
- Carga: placa de circuito que se dibuja y alimenta el logo. Explica que hay un sistema técnico detrás y cubre la espera real de datos.
- Aparición de secciones: 12 px de desplazamiento y opacidad, una vez, con `IntersectionObserver`.
- Sello de estado: micro "prensado" al elegir un día.
- Nada flota, nada rebota, nada gira en loop.

## Regla general de movimiento reducido (obligatoria)

Si el sistema operativo pide `prefers-reduced-motion: reduce`, **o** si la persona apaga el movimiento con el control del pie de página, el sitio tiene que ser **igual de funcional y completo**:

1. La pantalla de carga aparece y se resuelve igual, sin trazas animadas ni pulsos: se muestra la placa ya dibujada, el logo y el progreso al 100 %. Nunca se saltea la carga ni se deja el contenido bloqueado.
2. Ninguna animación es requisito para entender o cambiar un estado. El estado de un día, el horario elegido, el error y el éxito se comunican con texto, borde y posición, no con movimiento.
3. Todo control sigue disponible: navegación, cambio de mes, selección de día y hora, reserva, tema y panel.
4. Las transiciones quedan en 0 ms o en un fundido de opacidad de 120 ms como máximo. No hay desplazamientos, escalas, parallax ni autoplay.
5. El foco de teclado sigue siendo visible y el orden de tabulación no cambia.
6. La preferencia se detecta al cargar, se puede cambiar en el sitio (se guarda en `localStorage`) y se aplica a CSS y JS a la vez mediante `data-motion="reduced"` en `<html>`. El CSS cubre los dos caminos: la media query y el atributo.

## Accesibilidad

- Un solo `h1`, jerarquía sin saltos, landmarks `header/nav/main/footer`.
- Calendario navegable con flechas, `Home`/`End`, `Enter`/`Espacio`; cada día anuncia fecha completa y estado.
- Diálogos y menú móvil cierran con `Escape` y devuelven el foco.
- Foco visible propio: contorno de 2 px dorado con offset de 2 px.
- Errores de formulario junto al campo, con `aria-describedby` y `role="alert"`.
- Estados vacío, cargando y error en calendario, lista de turnos, panel del taller y horarios.

## Panel del taller

El panel privado usa el mismo mundo visual, sin convertirse en un dashboard genérico:

- Login centrado en una ficha con marcas de registro, una sola columna y el foco puesto en el título al salir.
- Resumen en cuatro celdas separadas por reglas de 1 px: pendientes, hoy, próximo turno y turnos por delante.
- Pestañas con subrayado dorado y contador de pendientes. En celular se desplazan en horizontal, nunca se apilan en dos filas.
- Turnos como fichas de trabajo: código en mono, día y horario en tinta, sello de estado a la derecha y acciones al pie. El color del borde izquierdo repite el estado, pero el sello y el texto ya lo dicen.
- Cierres y bloqueos en dos columnas que colapsan a una. La tabla de horarios se convierte en fichas por día en pantallas chicas, con la etiqueta de cada campo visible.
- Diálogo nativo `<dialog>` para confirmar acciones destructivas. El resultado de cada acción se anuncia en un `role="status"` visible y breve.

