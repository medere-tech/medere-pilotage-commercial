import { describe, expect, it } from 'vitest';

import { lignesEtatCollectes } from '@/lib/collecte/etat-collectes';

describe('lignesEtatCollectes', () => {
  it('liste chaque source, dans l’ordre fixe, avec l’heure de Paris de sa dernière collecte réussie', () => {
    const lignes = lignesEtatCollectes([
      { source: 'hubspot', termineeLe: new Date('2026-12-08T09:00:00Z') },
      { source: 'airtable', termineeLe: new Date('2026-12-07T23:30:00Z') },
    ]);
    expect(lignes).toEqual([
      { source: 'airtable', libelle: 'Airtable', derniereReussite: '08/12/2026 00:30' },
      { source: 'aircall', libelle: 'Aircall', derniereReussite: null },
      { source: 'hubspot', libelle: 'HubSpot (appels Flunter)', derniereReussite: '08/12/2026 10:00' },
    ]);
  });

  it('ignore une source que l’application ne connaît pas', () => {
    const lignes = lignesEtatCollectes([{ source: 'notion', termineeLe: new Date('2026-12-08T09:00:00Z') }]);
    expect(lignes.map((l) => l.derniereReussite)).toEqual([null, null, null]);
  });

  it('rend toutes les sources sans heure quand aucune collecte n’a réussi', () => {
    expect(lignesEtatCollectes([]).every((l) => l.derniereReussite === null)).toBe(true);
  });
});
