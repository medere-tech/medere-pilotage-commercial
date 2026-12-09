/** Sources collectées, dans l'ordre d'affichage. Même liste que la contrainte `collect_runs_source_check`. */
export const SOURCES = ['airtable', 'aircall', 'hubspot'] as const;

export type Source = (typeof SOURCES)[number];

export const LIBELLES_SOURCES: Record<Source, string> = {
  airtable: 'Airtable',
  aircall: 'Aircall',
  hubspot: 'HubSpot (appels Flunter)',
};

export function estSource(valeur: string): valeur is Source {
  return (SOURCES as readonly string[]).includes(valeur);
}
