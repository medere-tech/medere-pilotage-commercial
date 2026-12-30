import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // `next/font/local` est remplacé par le compilateur de Next ; hors de lui, le module lève à l'appel.
      'next/font/local': fileURLToPath(new URL('./tests/aide/police-factice.ts', import.meta.url)),
      // `unstable_cache` lève hors du serveur de Next.
      'next/cache': fileURLToPath(new URL('./tests/aide/cache-factice.ts', import.meta.url)),
      /*
       * `server-only` lève à l'import, sauf sous la condition `react-server`, où il
       * se résout vers `empty.js` : c'est ce que fait Next pour un module serveur.
       * On reproduit la résolution réelle pour pouvoir tester ces modules.
       */
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
    // Poste de 8 Go : un fichier de test à la fois (chaque test SQL démarre une
    // base Postgres en mémoire).
    fileParallelism: false,
    testTimeout: 30_000,
    // Démarrer Postgres en mémoire (PGlite) prend plusieurs secondes sur ce poste.
    hookTimeout: 60_000,
  },
});
