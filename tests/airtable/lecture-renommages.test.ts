import { describe, expect, it } from 'vitest';

import { lireEnregistrements } from '@/lib/airtable/lecture';
import { creerTraducteurOptions } from '@/lib/airtable/options';
import { lireSchemaAirtable } from '@/lib/airtable/schema';
import type { ConfigTable } from '@/lib/airtable/types';

import { AirtableFactice } from '../aide/airtable-factice';

// IDs inventés, de la forme Airtable.
const BASE = 'appFACTICE000001';
const TABLE: ConfigTable = {
  id: 'tblFACTICE000001',
  nom: 'Ventes',
  champs: {
    montant: { id: 'fldFACTICE000001', nom: 'Montant', type: 'currency' },
    type: {
      id: 'fldFACTICE000002',
      nom: 'Type',
      type: 'singleSelect',
      options: { achat: { id: 'selFACTICE000001', nom: 'Achat' }, retour: { id: 'selFACTICE000002', nom: 'Retour' } },
    },
  },
};
const MONTANT = TABLE.champs.montant!;
const TYPE = TABLE.champs.type!;
const JETON = 'jeton-factice';

function airtable() {
  return new AirtableFactice(
    BASE,
    {
      id: TABLE.id,
      name: TABLE.nom,
      fields: [
        { id: MONTANT.id, name: MONTANT.nom, type: 'currency' },
        {
          id: TYPE.id,
          name: TYPE.nom,
          type: 'singleSelect',
          choices: [
            { id: 'selFACTICE000001', name: 'Achat' },
            { id: 'selFACTICE000002', name: 'Retour' },
          ],
        },
      ],
    },
    [
      { id: 'recFACTICE000001', valeurs: { [MONTANT.id]: 100, [TYPE.id]: 'selFACTICE000001' } },
      { id: 'recFACTICE000002', valeurs: { [MONTANT.id]: -40, [TYPE.id]: 'selFACTICE000002' } },
      { id: 'recFACTICE000003', valeurs: { [MONTANT.id]: 75.5, [TYPE.id]: 'selFACTICE000001' } },
    ],
  );
}

/** Ce qu'une collecte retiendrait : montant et ID d'option, par enregistrement. */
async function lire(source: AirtableFactice) {
  const schema = await lireSchemaAirtable({ baseId: BASE, jeton: JETON, fetch: source.fetch });
  const idOption = creerTraducteurOptions(schema, TABLE, TYPE);
  const enregistrements = await lireEnregistrements({
    baseId: BASE,
    table: TABLE,
    champs: [MONTANT, TYPE],
    jeton: JETON,
    fetch: source.fetch,
  });
  return enregistrements.map((e) => ({ id: e.id, montant: e.champs[MONTANT.id], type: idOption(e.champs[TYPE.id]) }));
}

const ATTENDU = [
  { id: 'recFACTICE000001', montant: 100, type: 'selFACTICE000001' },
  { id: 'recFACTICE000002', montant: -40, type: 'selFACTICE000002' },
  { id: 'recFACTICE000003', montant: 75.5, type: 'selFACTICE000001' },
];

describe('lecture Airtable par identifiants', () => {
  it('adresse la table par son ID, les champs par leur ID, et demande returnFieldsByFieldId', async () => {
    const source = airtable();
    await lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT, TYPE], jeton: JETON, fetch: source.fetch });
    const requete = source.requetes[0]!;
    expect(requete.pathname).toBe(`/v0/${BASE}/${TABLE.id}`);
    expect(requete.searchParams.get('returnFieldsByFieldId')).toBe('true');
    expect(requete.searchParams.getAll('fields[]')).toEqual([MONTANT.id, TYPE.id]);
  });

  it('transmet la formule de filtre telle quelle (filterByFormula), et n’en met aucune par défaut', async () => {
    const source = airtable();
    const formule = `IS_AFTER({${MONTANT.id}}, '2026-12-08T00:00:00.000Z')`;
    await lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: source.fetch, formule });
    await lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: source.fetch });
    const avecFormule = source.requetes.filter((r) => r.searchParams.get('filterByFormula') === formule);
    expect(avecFormule.length).toBe(2); // deux pages, la formule est reprise à chaque page
    expect(source.requetes.filter((r) => r.searchParams.has('filterByFormula')).length).toBe(2);
  });

  it('attend puis réessaie la même page sur un refus de débit (429), au plus 3 fois', async () => {
    const source = airtable();
    let refus = 2;
    const attentes: number[] = [];
    const fetchLimite = async (url: URL) => (refus-- > 0 ? new Response('{}', { status: 429 }) : source.fetch(url));
    const lus = await lireEnregistrements({
      baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: fetchLimite,
      attendre: async (ms) => { attentes.push(ms); },
    });
    expect(lus.length).toBe(3);
    expect(attentes.filter((ms) => ms === 30_000).length).toBe(2);

    let toujours = 0;
    const toujoursLimite = async () => { toujours++; return new Response('{}', { status: 429 }); };
    await expect(
      lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: toujoursLimite, attendre: async () => {} }),
    ).rejects.toThrow(/table « Ventes » : réponse 429 à la lecture des enregistrements/);
    expect(toujours).toBe(4);
  });

  it('suit la pagination jusqu’au dernier enregistrement', async () => {
    const source = airtable();
    expect(await lire(source)).toEqual(ATTENDU);
    expect(source.requetes.filter((r) => r.pathname.startsWith(`/v0/${BASE}/`)).length).toBe(2);
  });

  it('lit les mêmes données après le renommage de la table', async () => {
    const source = airtable();
    source.renommerTable('Ventes 2027');
    expect(await lire(source)).toEqual(ATTENDU);
  });

  it('lit les mêmes données après le renommage des champs', async () => {
    const source = airtable();
    source.renommerChamp(MONTANT.id, 'Montant TTC');
    source.renommerChamp(TYPE.id, 'Nature de la vente');
    expect(await lire(source)).toEqual(ATTENDU);
  });

  it('rend le même ID d’option après le renommage d’une option', async () => {
    const source = airtable();
    source.renommerOption(TYPE.id, 'selFACTICE000001', 'Achat direct');
    expect(await lire(source)).toEqual(ATTENDU);
  });

  it('rend le même résultat après le renommage simultané de la table, des champs et d’une option', async () => {
    const source = airtable();
    source.renommerTable('Ventes 2027');
    source.renommerChamp(TYPE.id, 'Nature');
    source.renommerOption(TYPE.id, 'selFACTICE000002', 'Remboursement');
    expect(await lire(source)).toEqual(ATTENDU);
  });

  it('échoue avec le contexte (table, statut HTTP) si l’API refuse, sans recopier le jeton', async () => {
    const source = airtable();
    const refus = async () => Response.json({ error: { type: 'AUTHENTICATION_REQUIRED' } }, { status: 401 });
    await expect(
      lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: refus }),
    ).rejects.toThrow(/table « Ventes » .*401/);
    await expect(
      lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: refus }),
    ).rejects.not.toThrow(JETON);
    expect(source.requetes).toEqual([]);
  });

  it('refuse une réponse dont les champs ne sont pas indexés par ID (fail-closed)', async () => {
    const parNom = async () => Response.json({ records: [{ id: 'recFACTICE000001', createdTime: '', fields: { Montant: 100 } }] });
    await expect(
      lireEnregistrements({ baseId: BASE, table: TABLE, champs: [MONTANT], jeton: JETON, fetch: parNom }),
    ).rejects.toThrow(/champ « Montant » inattendu/);
  });
});

describe('creerTraducteurOptions', () => {
  it('traduit un nom d’option reçu en ID, d’après le schéma lu à l’exécution', async () => {
    const source = airtable();
    source.renommerOption(TYPE.id, 'selFACTICE000002', 'Remboursement');
    const idOption = creerTraducteurOptions(source.schema(), TABLE, TYPE);
    expect(idOption('Remboursement')).toBe('selFACTICE000002');
    // L'ancien nom, encore dans la configuration, ne désigne plus rien.
    expect(idOption('Retour')).toBeNull();
  });

  it('rend null pour une cellule vide ou une option inconnue du schéma', () => {
    const idOption = creerTraducteurOptions(airtable().schema(), TABLE, TYPE);
    expect(idOption(undefined)).toBeNull();
    expect(idOption('Option inconnue')).toBeNull();
  });

  it('refuse de traduire si le champ a disparu du schéma', () => {
    const source = airtable();
    source.supprimerChamp(TYPE.id);
    expect(() => creerTraducteurOptions(source.schema(), TABLE, TYPE)).toThrow(/champ « Ventes › Type » absent du schéma/);
  });
});
