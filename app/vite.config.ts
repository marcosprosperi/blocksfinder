import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// El motor de IA (onnxruntime-web) trae archivos .wasm de más de 25 MB, el límite
// de Cloudflare por archivo. No se publican con la app: transformers.js los baja
// de jsDelivr por su cuenta.
const dropWasm = (): Plugin => ({
  name: 'drop-onnx-wasm',
  generateBundle(_, bundle) {
    for (const name of Object.keys(bundle)) if (name.endsWith('.wasm')) delete bundle[name];
  },
});

export default defineConfig({
  plugins: [react(), dropWasm()],
  build: { chunkSizeWarningLimit: 1000 },
});
