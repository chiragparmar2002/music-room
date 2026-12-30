import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { buildManifest, type BackendConfig } from './manifest';

const readJson = (path: string | URL): unknown => JSON.parse(readFileSync(path, 'utf8'));

const { version } = readJson(new URL('package.json', import.meta.url)) as { version: string };
// The one place the backend address lives. Tests point MUSIC_ROOM_CONFIG elsewhere.
const backend: BackendConfig = {
  googleAuthUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  ...(readJson(
    process.env.MUSIC_ROOM_CONFIG ?? new URL('backend.config.json', import.meta.url),
  ) as Omit<BackendConfig, 'googleAuthUrl'>),
};

export default defineConfig({
  define: { __BACKEND__: JSON.stringify(backend) },
  plugins: [
    react(),
    {
      name: 'manifest',
      buildStart() {
        if (!backend.googleClientId) this.warn('googleClientId is empty in backend.config.json, so nobody can sign in yet.');
      },
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'manifest.json',
          source: JSON.stringify(buildManifest(version, backend), null, 2),
        });
      },
    },
  ],
  build: {
    target: 'chrome120',
    modulePreload: false,
    rollupOptions: {
      input: { sidepanel: 'sidepanel.html', join: 'join.html', background: 'src/background/index.ts' },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: { include: ['src/**/*.test.ts'] },
});
