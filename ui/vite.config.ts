import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const env = loadEnv(mode, fileURLToPath(new URL('..', import.meta.url)), '');
  const proxy = Object.fromEntries(
    ['/state', '/tx', '/trust', '/roles', '/block/', '/attack/'].map((path) => [
      path, `http://127.0.0.1:${env.API_PORT || 3000}`,
    ]),
  );
  return { root, server: { host: '127.0.0.1', proxy } };
});
