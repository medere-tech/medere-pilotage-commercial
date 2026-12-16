import type { NextConfig } from 'next';

/*
 * En-têtes de sécurité de base sur toutes les réponses (lot 7, ADR-004) :
 * - pas d'affichage dans une iframe (X-Frame-Options pour les anciens navigateurs,
 *   frame-ancestors pour les autres) ;
 * - pas d'indexation par les moteurs de recherche (X-Robots-Tag, en plus de la balise
 *   robots posée par src/app/layout.tsx) ;
 * - pas d'interprétation d'un type de fichier différent de celui annoncé ;
 * - l'adresse des pages (qui porte les dates choisies) n'est jamais transmise à un
 *   autre site.
 */
const ENTETES_SECURITE = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
];

const config: NextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  async headers() {
    return [{ source: '/:path*', headers: ENTETES_SECURITE }];
  },
};

export default config;
