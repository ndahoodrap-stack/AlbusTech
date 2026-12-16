# DESIGN

Dirección visual tomada del `index.html` que el usuario eligió como base. Esta carpeta es una derivación, no una reescritura.

## Dials

`ENERGY 2 / RHYTHM 2 / MOTION 2`

El motor es la tarjeta, no los controles. El movimiento existe solo para el giro entre anverso y reverso en Vista cliente y la entrada del sello. Por defecto se respeta `prefers-reduced-motion`; General permite forzar las animaciones cuando se quiere una vista idéntica en todos los dispositivos.

## Decisiones y razones

- **Interfaz blanca, tarjeta en modo Atelier.** El escritorio pasó de negro a blanco para que el trabajo se lea como una ficha de papel. El primer estilo de tarjeta es blanco por defecto; Bicolor y Noir siguen disponibles en el selector.
- **Blanco y negro como sistema.** El salón usa un logotipo monocromo, y el sello debe leerse igual en pantalla y en impresión.
- **Sello invertido sobre casilla negra.** El JPG original tiene tinta negra sobre fondo claro. La versión blanca derivada en `sello_b64.js` invierte ese contraste para que la casilla pase de blanca a negra al sellarse.
- **Canjeo en camel madera.** La casilla de premio sellada usa `#b08d57`, borde `#7a5a36` y sello marrón `#3b2414`. El cambio de tono distingue el canjeo sin romper la paleta del salón y mantiene contraste 4.7:1.
- **Casilla sellada sin etiquetas en ninguna vista.** Se eliminaron `SELLADO`, `CORTE OK`, `CANJEADO` y el texto del premio sobre la casilla sellada en las tres rejillas. Queda el sello grande, con el número de casilla como única referencia de posición.
- **Anverso cliente igual al de admin.** Se quitó el forzado de altura del logotipo que hacía que el cliente mostrara una imagen desproporcionada frente a la vista de edición.
- **Cinzel para la marca.** Su forma de grabado editorial encaja con una barbería que presenta la tarjeta como un pasaporte.
- **JetBrains Mono para datos y estado.** Números, teléfonos y estados quedan alineados como en una ficha de mostrador.
- **Inter para controles.** Es legible en tamaños pequeños y mantiene el panel subordinado a la tarjeta.
- **Rejilla de 5 x 3.** Representa los 15 cortes sin inventar otra metáfora.
- **Descuento visible desde el inicio.** La casilla premiada se distingue por inversión de color y etiqueta, antes de que exista cualquier sello.
- **Giro de tarjeta en Vista cliente.** Es la forma directa de cumplir la lectura física de anverso y reverso; el botón ofrece la misma acción por teclado.
- **Tres vistas en la cabecera.** Admin (Editor) edita datos de la tarjeta y previsualiza sin sellos; Admin clientes asigna sellos; Vista Cliente solo lee. Cada vista responde a una decisión distinta.
- **Textos de tarjeta editables.** Anverso y reverso exponen etiqueta, número/año, titular, pie del código, etiqueta del club e instrucción. Se propagan a la vista cliente, al PNG y a la impresión.
- **Cliente demo explícito.** No se inventaron nombres reales. El prototipo arranca con un cliente marcado como demo y permite añadir otros.
- **Sin login ni sincronización.** El propio pie de página lo declara para no sugerir una cuenta que no existe.

## Procedencia de assets

- `AsDePicasLOGO.png` y `logo_b64.js`: copiados de la base original.
- `Sello-Logo.jpg`: copiado del archivo proporcionado.
- `sello_b64.js`: derivado local de `Sello-Logo.jpg`, recortado a la tinta y convertido a blanco y a marrón sobre transparente. No sustituye al JPG original.
- No se han generado avatares, testimonios, estadísticas ni logotipos nuevos.
