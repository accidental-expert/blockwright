import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { createLibraryMiddleware } from './tools/library-middleware.js';

// The page is served next to the library/ folder. Relative asset URLs keep it
// working from any folder.
//
// The build goes to build/, not dist/, because tools/deploy.js can copy it into
// a site's dist/ folder, which also holds the model library.
//
// `npm run dev` serves /library from libraryFolder in blockwright.config.json
// (see tools/library-middleware.js). `npm start` and the desktop app serve
// the built page with tools/serve.js instead.
function serveLibrary() {
  return {
    name: 'serve-library',
    configureServer(server) {
      server.middlewares.use('/library', createLibraryMiddleware());
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [svelte(), serveLibrary()],
  build: {
    outDir: 'build',
    emptyOutDir: true,
    // online-3d-viewer bundles three.js, which is legitimately large.
    chunkSizeWarningLimit: 1500
  },
  test: {
    environment: 'node'
  }
});
