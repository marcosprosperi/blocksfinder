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
| Identificar con Brickognize | `src/brickognize.ts` + intermediario `functions/api/identify.js` |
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

## Publicar en Cloudflare Pages (una sola vez)

1. Entrar a https://dash.cloudflare.com → **Workers & Pages** → **Create** →
   pestaña **Pages** → **Connect to Git**.
2. Autorizar GitHub y elegir el repo `blocksfinder`.
3. Configuración del build:
   - **Production branch**: la rama donde esté la app (por ahora `claude/trusting-darwin-4s03av`; si después se pasa a `main`, cambiarla).
   - **Framework preset**: Vite (o "None")
   - **Root directory**: `app`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. **Save and Deploy**. Queda en una dirección `https://<nombre>.pages.dev`.
5. En el celu, abrir esa dirección y elegir **Agregar a pantalla de inicio**.

Cada cambio que se suba a esa rama se publica solo.
