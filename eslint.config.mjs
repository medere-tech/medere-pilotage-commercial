// Configuration plate d'ESLint 10, au format de la documentation Next.js
// (« ESLint Plugin », eslint-config-next ≥ 16.4 compatible ESLint 10).
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  globalIgnores([
    // Ignorés par défaut par eslint-config-next, redéclarés car la liste les remplace.
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'coverage/**',
    // Scripts d'exploration du lot 0 : jetables, ignorés par git.
    'scripts/explore-*',
  ]),
]);
