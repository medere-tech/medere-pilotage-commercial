/**
 * Sources collectées chaque heure, dans l'ordre d'affichage (lot 3 : Flunter lu à
 * sa source, ADR-001 amendée). « hubspot » reste admis par `collect_runs` pour la
 * seule reprise manuelle de l'historique Aircall (D2), jamais collecté chaque heure.
 */
export const SOURCES = ['airtable', 'aircall', 'flunter'] as const;

export type Source = (typeof SOURCES)[number];

export const LIBELLES_SOURCES: Record<Source, string> = {
  airtable: 'Airtable',
  aircall: 'Aircall',
  flunter: 'Flunter',
};

export function estSource(valeur: string): valeur is Source {
  return (SOURCES as readonly string[]).includes(valeur);
}

/** Sources admises par le journal `collect_runs` : les sources horaires, plus la reprise manuelle HubSpot (D2). */
export type SourceJournal = Source | 'hubspot';
