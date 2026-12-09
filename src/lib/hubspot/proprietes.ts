/**
 * Propriétés HubSpot de l'objet CALL lues par ce projet, désignées par leur
 * NOM INTERNE (stable), jamais par leur libellé (modifiable dans HubSpot).
 * Liste relevée au lot 0 ; vérifiée par `npm run ids:verify`.
 */
export const PROPRIETES_APPEL = {
  horodatage: 'hs_timestamp',
  duree: 'hs_call_duration',
  direction: 'hs_call_direction',
  proprietaire: 'hubspot_owner_id',
  sourceDetail: 'hs_object_source_detail_1',
  numeroAppele: 'hs_call_to_number',
  numeroAppelant: 'hs_call_from_number',
  corps: 'hs_call_body',
} as const;

/** Rend la liste des propriétés absentes, comparées par nom interne uniquement. */
export function verifierProprietesHubspot(reelles: { name: string; label: string }[]): string[] {
  const noms = new Set(reelles.map((p) => p.name));
  return Object.values(PROPRIETES_APPEL)
    .filter((nom) => !noms.has(nom))
    .map((nom) => `propriété HubSpot « ${nom} » absente`);
}
