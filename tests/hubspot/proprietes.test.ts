import { describe, expect, it } from 'vitest';

import { PROPRIETES_APPEL, verifierProprietesHubspot } from '@/lib/hubspot/proprietes';

describe('propriétés HubSpot des appels', () => {
  it('sont désignées par leur nom interne (minuscules, chiffres, soulignés), jamais par un libellé', () => {
    for (const nom of Object.values(PROPRIETES_APPEL)) expect(nom).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('reprennent les propriétés lues au lot 0', () => {
    expect(Object.values(PROPRIETES_APPEL).sort()).toEqual(
      [
        'hs_call_body',
        'hs_call_direction',
        'hs_call_duration',
        'hs_call_from_number',
        'hs_call_to_number',
        'hs_object_source_detail_1',
        'hs_timestamp',
        'hubspot_owner_id',
      ].sort(),
    );
  });
});

describe('verifierProprietesHubspot', () => {
  const reelles = Object.values(PROPRIETES_APPEL).map((name) => ({ name, label: `Libellé de ${name}` }));

  it('ne signale rien quand chaque nom interne existe, quel que soit son libellé', () => {
    expect(verifierProprietesHubspot(reelles)).toEqual([]);
  });

  it('signale une propriété disparue', () => {
    const sansDirection = reelles.filter((p) => p.name !== 'hs_call_direction');
    expect(verifierProprietesHubspot(sansDirection)).toEqual(['propriété HubSpot « hs_call_direction » absente']);
  });

  it('ne se contente pas d’un libellé identique au nom cherché : seul le nom interne compte', () => {
    const remplacee = reelles.map((p) =>
      p.name === 'hs_call_direction' ? { name: 'direction_personnalisee', label: 'hs_call_direction' } : p,
    );
    expect(verifierProprietesHubspot(remplacee)).toEqual(['propriété HubSpot « hs_call_direction » absente']);
  });
});
