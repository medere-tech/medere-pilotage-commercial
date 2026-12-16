import { describe, expect, it } from 'vitest';

import { AIRTABLE } from '@/lib/airtable/ids';
import type { ConfigAirtable } from '@/lib/airtable/types';

// Vue élargie du module, pour le parcourir sans les types littéraux de chaque ID.
const CONFIG: ConfigAirtable = AIRTABLE;

function tousLesIds(): { chemin: string; id: string }[] {
  const ids: { chemin: string; id: string }[] = [{ chemin: 'base', id: CONFIG.base.id }];
  for (const [cleTable, table] of Object.entries(CONFIG.tables)) {
    ids.push({ chemin: cleTable, id: table.id });
    for (const [cleChamp, champ] of Object.entries(table.champs)) {
      ids.push({ chemin: `${cleTable}.${cleChamp}`, id: champ.id });
      for (const [cleOption, option] of Object.entries(champ.options ?? {})) {
        ids.push({ chemin: `${cleTable}.${cleChamp}.${cleOption}`, id: option.id });
      }
    }
  }
  return ids;
}

describe('module de configuration des IDs Airtable', () => {
  it('ne contient que des IDs de base, table, champ ou option, au format Airtable (aucun ID d’enregistrement)', () => {
    expect(AIRTABLE.base.id).toMatch(/^app[A-Za-z0-9]{14}$/);
    for (const table of Object.values(CONFIG.tables)) {
      expect(table.id).toMatch(/^tbl[A-Za-z0-9]{14}$/);
      for (const champ of Object.values(table.champs)) {
        expect(champ.id).toMatch(/^fld[A-Za-z0-9]{14}$/);
        for (const option of Object.values(champ.options ?? {})) expect(option.id).toMatch(/^sel[A-Za-z0-9]{14}$/);
      }
    }
    expect(tousLesIds().filter(({ id }) => id.startsWith('rec'))).toEqual([]);
  });

  it('ne référence jamais deux fois le même ID', () => {
    const ids = tousLesIds().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Seule exception : le select « Commercial » de la référence de recette « Appels commerciaux »,
  // dont les options sont des emails (jamais dans le code) ; seul scripts/recette-appels.ts le lit,
  // en comparant sa valeur en mémoire à l'email de la table Commerciaux (correctif 6 bis).
  const SELECTS_SANS_OPTIONS = new Set(['Appels commerciaux.Commercial']);

  it('donne ses options à chaque champ select (sauf le select d’emails de la référence de recette)', () => {
    for (const table of Object.values(CONFIG.tables)) {
      for (const champ of Object.values(table.champs)) {
        if (SELECTS_SANS_OPTIONS.has(`${table.nom}.${champ.nom}`)) {
          expect(champ.options, champ.nom).toBeUndefined();
          continue;
        }
        if (champ.type === 'singleSelect') expect(Object.keys(champ.options ?? {}).length, champ.nom).toBeGreaterThan(0);
      }
    }
  });

  it('couvre les tables sources du cadrage', () => {
    expect(Object.values(CONFIG.tables).map((t) => t.nom).sort()).toEqual(
      ['Appels commerciaux', 'Clients', 'Commerciaux', 'Devis', 'Désinscriptions', 'Inscriptions', 'Transactions'].sort(),
    );
  });

  it('ne référence pas « Date du dernier appel » de Clients, qui contient la date de la dernière inscription (docs/donnees.md)', () => {
    expect(Object.values(AIRTABLE.tables.clients.champs).map((c) => c.nom)).not.toContain('Date du dernier appel');
  });

  it('référence les options dont dépendent les règles de calcul', () => {
    expect(Object.values(AIRTABLE.tables.transactions.champs.type.options).map((o) => o.nom)).toEqual(['Inscription', 'Désinscription', 'Devis']);
    expect(Object.values(AIRTABLE.tables.devis.champs.statut.options).map((o) => o.nom)).toEqual(['Envoyé', 'Signé']);
    expect(Object.values(AIRTABLE.tables.commerciaux.champs.statut.options).map((o) => o.nom)).toEqual(['Actif', 'Plus actif']);
  });

  it('référence le champ « Périmètre dashboard » de Commerciaux et ses quatre options (lot 2, cadrage §2)', () => {
    const champ = (CONFIG.tables.commerciaux?.champs as Record<string, ConfigAirtable['tables'][string]['champs'][string]>)
      .perimetre;
    expect(champ?.nom).toBe('Périmètre dashboard');
    expect(champ?.type).toBe('singleSelect');
    expect(Object.entries(champ?.options ?? {}).map(([cle, o]) => [cle, o.nom])).toEqual([
      ['equipe', 'Équipe'],
      ['equipeCaSeulement', 'Équipe - CA seulement'],
      ['freelance', 'Freelance'],
      ['horsDashboard', 'Hors dashboard'],
    ]);
  });
});
