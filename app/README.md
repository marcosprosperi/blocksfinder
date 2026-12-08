# Blocksfinder (app)

Página web para usar en el celu: sacás una foto de varias piezas sobre un fondo
liso, la app las separa en recortes, las identifica con
[Brickognize](https://brickognize.com) (número de pieza LEGO equivalente) y las
suma al inventario. El inventario se puede exportar para
[Rebrickable](https://rebrickable.com) y ver qué se puede armar.

## Cómo funciona

| Parte | Dónde |
|---|---|
| Separar piezas (en el celu) | `src/segment.ts` |
| Separar con IA las piezas que se tocan (SlimSAM con transformers.js, en el celu) | `src/sam.ts` |
| Identificar con Brickognize | `src/brickognize.ts` + intermediario `worker/index.js` |
| Inventario guardado en el navegador (IndexedDB) | `src/db.ts` |
| Exportar / importar CSV | `src/csv.ts` |
| Aviso de foto repetida | `src/photoHash.ts` |
| Botón Instalar + service worker | `src/Install.tsx`, `public/sw.js` |
| Pantallas | `src/Scan.tsx`, `src/Inventory.tsx`, `src/Export.tsx` |

El inventario vive **en el navegador del celu**. Para tener copia, exportá
`catalogo.csv` desde la pestaña "¿Qué armo?" y subilo al repo.

## Desarrollo local

```bash
cd app
npm install
npm run dev
```

## Publicación en Cloudflare (Workers)

La app se publica como un **Worker con archivos estáticos** (`wrangler.jsonc`):
el Worker sirve la carpeta `dist` y atiende `/api/identify`, que reenvía las
fotos a Brickognize.

Configuración en Cloudflare (proyecto conectado al repo de GitHub):

- **Root directory**: `/app`
- **Build command**: `npm run build`
- **Deploy command**: `npx wrangler deploy`
- El campo `name` de `wrangler.jsonc` tiene que ser igual al nombre del Worker en Cloudflare.

Cada cambio que se suba a la rama configurada se publica solo. En el celu,
abrir la dirección `https://<nombre>.<cuenta>.workers.dev` y elegir
**Agregar a pantalla de inicio**.

Para probar localmente igual que en Cloudflare: `npm run build && npx wrangler dev`.

## IA para piezas que se tocan

`src/sam.ts` usa SlimSAM (`Xenova/slimsam-77-uniform`) en el navegador. El
modelo (Hugging Face) y el motor onnxruntime-web (jsDelivr) se bajan **a través
del Worker** (`/hf/...` y `/ort/...` en `worker/index.js`), así el celu solo
habla con este sitio; Cloudflare los guarda en caché. Los `.wasm` del motor
superan los 25 MB que acepta Cloudflare por archivo estático, por eso
`vite.config.ts` los saca del build. Si
la IA falla, la app sigue con la separación normal.

## Medir qué tan bien separa las piezas

`test/ejemplo_0N.gt.json` tiene marcado a mano el centro de cada pieza de
`fotos/ejemplo_0N.jpg` (01: 15 piezas sobre madera, 02: 91 piezas sobre madera,
03: 20 piezas sobre una base de corte cuadriculada). `test/evaluar.cjs` corre la
separación real (con Playwright y el servidor de desarrollo) y cuenta:

- **bien**: piezas que quedaron solas en un recorte;
- **juntas**: piezas que quedaron en el mismo recorte que otra;
- **perdidas**: piezas sin recorte;
- **sobrantes**: recortes que no tienen ninguna pieza (pedazos, sombras).

```
npx vite --port 5173 &
node test/evaluar.cjs test/ejemplo_02.gt.json /tmp/salida.json 1 <carpeta-modelos> '{"tie":0.1}'
```

`<carpeta-modelos>` tiene la misma estructura que `/hf/...` y `/ort/...` del
Worker (los archivos del modelo y del motor bajados a disco). El último
argumento cambia los parámetros de `DEFAULTS` en `src/sam.ts` sin tocar el
código (también acepta `threshold`, la sensibilidad, y `thinR`).

Con los valores actuales (bien / juntas / perdidas / sobrantes):

| Foto | Sin IA | Con IA |
|---|---|---|
| 01 (15 piezas) | 12 / 2 / 1 / 3 | 14 / 0 / 1 / 4-6 |
| 02 (91 piezas) | 19 / 72 / 0 / 0 | 82 / 9 / 0 / 10-11 |
| 03 (20 piezas) | 17 / 3 / 0 / 1 | 20 / 0 / 0 / 3 |

Qué hace la separación (`src/segment.ts` y `src/sam.ts`), en orden:

1. Diferencia de color con el fondo local (umbral 17).
2. Saca las **sombras**: zonas donde el fondo se oscurece pero mantiene su color.
3. Saca lo **fino** (líneas de una base cuadriculada, marcas de una regla).
4. La IA revisa solo las manchas más grandes que una pieza típica de la foto: en
   una pieza sola la IA a veces la corta en dos.
5. Los pedazos chicos o rodeados por otra pieza (agujeros, un brazo de un
   conector) se unen a la pieza que tocan.
