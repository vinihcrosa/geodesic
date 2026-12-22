import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Serves the decoder of compressed textures, which Three.js downloads by name from `basis/`. */
function basisTranscoder(): Plugin {
  const loader = createRequire(import.meta.url).resolve('three/addons/loaders/KTX2Loader.js');
  const files = ['basis_transcoder.js', 'basis_transcoder.wasm'];
  const read = (name: string) => readFile(join(loader, '../../libs/basis', name));
  return {
    name: 'basis-transcoder',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = files.find((file) => request.url?.split('?')[0]?.endsWith(`/basis/${file}`));
        if (!name) {
          next();
          return;
        }
        response.setHeader(
          'Content-Type',
          name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        );
        read(name).then((data) => response.end(data), next);
      });
    },
    async generateBundle() {
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: `basis/${name}`, source: await read(name) });
      }
    },
  };
}

export default defineConfig({
  // Relative paths let the build be served from any directory.
  base: './',
  plugins: [react(), basisTranscoder()],
  worker: { format: 'es' },
  build: { target: 'es2023' },
});
