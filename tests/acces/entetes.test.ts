import { describe, expect, it } from 'vitest';

import nextConfig from '../../next.config';

/*
 * En-têtes de sécurité de base sur toutes les réponses (lot 7, ADR-004) : pas d'affichage
 * dans une iframe, pas d'indexation par les moteurs de recherche.
 */
describe('en-têtes de sécurité', () => {
  it('s’appliquent à tous les chemins', async () => {
    const regles = await nextConfig.headers!();
    const tous = regles.find((r) => r.source === '/:path*');
    expect(tous).toBeDefined();
    const entetes = Object.fromEntries(tous!.headers.map((h) => [h.key, h.value]));
    expect(entetes['X-Frame-Options']).toBe('DENY');
    expect(entetes['Content-Security-Policy']).toBe("frame-ancestors 'none'");
    expect(entetes['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(entetes['X-Content-Type-Options']).toBe('nosniff');
    expect(entetes['Referrer-Policy']).toBe('same-origin');
  });

  it('les métadonnées de la mise en page interdisent aussi l’indexation', async () => {
    const { metadata } = await import('@/app/layout');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
