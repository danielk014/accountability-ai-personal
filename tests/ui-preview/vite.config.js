import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mock = fileURLToPath(new URL('./supabase.mock.js', import.meta.url));
// Separate, explicitly selected config. Never imported by the production build.
export default defineConfig({
  root,
  resolve: { alias: { '@': `${root}src` } },
  plugins: [{
    name: 'local-fixture-only',
    enforce: 'pre',
    resolveId(source) { if (/(^|\/)supabaseClient(?:\.js)?$/.test(source)) return mock; },
    transformIndexHtml(html) {
      return html.replace('<title>Accountable</title>', '<title>Accountable · LOCAL TEST DATA</title>');
    },
  }, react()],
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
});
