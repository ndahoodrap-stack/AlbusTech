# Product

## Plataforma

Web estática, un solo archivo HTML con CSS y JavaScript. Sin build, sin servidor y sin dependencias de ejecución.

## Usuarios

- Admin (Editor): elige las casillas con descuento, edita el texto de cada premio y los textos del anverso y del reverso, cambia el estilo, los datos del negocio y la preferencia de movimiento de General. Previsualiza la tarjeta sin sellos: los contadores de Admin clientes no aparecen aquí.
- Admin clientes: añade, selecciona, renombra y quita clientes locales; asigna entre 0 y 15 sellos por cliente.
- Vista Cliente: lee el progreso y gira la tarjeta para ver los sellos. No puede marcar cortes ni cambiar la configuración.

## Alcance

Tarjeta de fidelización de 15 cortes para As de Picas. El premio se ve desde el inicio. Solo Admin clientes marca cortes. Cada cliente tiene su propio contador de sellos dentro del navegador donde se abre el archivo. Los textos configurados en Admin (Editor) se reflejan en la previsualización, en Vista cliente, en el PNG y en la impresión.

## Límites

No hay cuentas reales, contraseñas ni sincronización entre dispositivos. El arranque incluye un cliente demo explícitamente etiquetado porque no se proporcionaron nombres reales.

## Persistencia

Clave local `as_de_picas_loyalty_card_v2`. Si existe, se migran los contadores de la clave anterior sin borrar los premios configurados.

## Assets

Logo original `AsDePicasLOGO.png` y sello original `Sello-Logo.jpg`. En `sello_b64.js` se generan una versión blanca para la casilla negra y una marrón para la casilla de canjeo en camel.
