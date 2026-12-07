# blocksfinder

Este repositorio sirve para **catalogar las piezas (bloques) que tengo**.

Cuando se trabaje en este repo, el objetivo es ayudar a registrar, organizar y
buscar piezas del inventario personal: qué piezas hay, cuántas, de qué color,
dónde están guardadas, etc.

Las piezas **no son de LEGO**. Un objetivo es identificar cada pieza y, cuando
sea posible, relacionarla con su equivalente en LEGO (número de pieza LEGO /
BrickLink / Rebrickable), para saber con qué piezas de LEGO se corresponden.

## Idioma

Las conversaciones y la documentación son en español.

## Origen de las piezas

Vienen de estos paquetes comprados en Amazon (ASIN):
- B0BN28363D
- B0BZ8JX238
- B0BYP3XB4R

## Cómo se trabaja

- El usuario saca fotos con **muchas piezas juntas** y las guarda en `fotos/`
  (o las adjunta en la conversación).
- Claude identifica cada tipo de pieza en la foto, estima la cantidad y la
  agrega a `catalogo.csv`.
- Columnas de `catalogo.csv`:
  - `id`: identificador propio (P001, P002, ...)
  - `descripcion`, `tipo` (ladrillo, placa, teja, pendiente, técnica, ...),
    `medidas` (ej. 2x4), `color`, `cantidad`
  - `paquete_origen`: ASIN del paquete si se sabe
  - `lego_part_num` / `lego_nombre`: equivalente LEGO (numeración BrickLink/Rebrickable)
  - `coincidencia`: `exacta`, `parecida` o `sin_equivalente`
  - `foto`: archivo de `fotos/` donde aparece
  - `notas`

## App (`app/`)

Página web (Vite + React + TypeScript) para usar desde el celu: separa las
piezas de una foto, las identifica con Brickognize, arma el inventario y lo
exporta para Rebrickable. Se publica en **Cloudflare Workers** con archivos
estáticos (`app/wrangler.jsonc`; el repo es privado). Ver `app/README.md`.
