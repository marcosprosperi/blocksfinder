# Blocksfinder (app)

Página web para usar en el celu: sacás una foto de varias piezas sobre un fondo
liso, la app las separa en recortes, las identifica con
[Brickognize](https://brickognize.com) (número de pieza LEGO equivalente) y las
suma al inventario. El inventario se puede exportar para
[Rebrickable](https://rebrickable.com) y ver qué se puede armar.

## Cómo funciona

| Parte | Dónde |
|---|---|
| Separar piezas (sin IA, en el celu) | `src/segment.ts` |
| Identificar con Brickognize | `src/brickognize.ts` + intermediario `worker/index.js` |
| Inventario guardado en el navegador (IndexedDB) | `src/db.ts` |
| Exportar / importar CSV | `src/csv.ts` |
| Aviso de foto repetida | `src/photoHash.ts` |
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
