import type { ConfigChamp, ConfigTable } from './types.ts';

/** Un enregistrement dont les champs sont indexés par ID de champ, jamais par nom. */
export type EnregistrementAirtable = { id: string; champs: Record<string, unknown> };

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

/**
 * Lit tous les enregistrements d'une table, page par page, en ne désignant la
 * table et les champs QUE par leur ID, avec `returnFieldsByFieldId=true` : un
 * renommage dans Airtable ne change rien à la lecture. Le nom n'est utilisé que
 * dans les messages d'erreur. Une réponse indexée autrement que par les IDs
 * demandés est refusée (fail-closed).
 *
 * Une cellule de select contient le NOM de l'option : la traduire en ID avec
 * `creerTraducteurOptions` (options.ts).
 */
export async function lireEnregistrements(entree: {
  baseId: string;
  table: ConfigTable;
  champs: ConfigChamp[];
  jeton: string;
  fetch?: Fetch;
}): Promise<EnregistrementAirtable[]> {
  const { baseId, table, champs, jeton } = entree;
  const idsDemandes = new Set(champs.map((c) => c.id));
  const resultat: EnregistrementAirtable[] = [];
  let offset: string | undefined;

  do {
    const url = new URL(`https://api.airtable.com/v0/${baseId}/${table.id}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const champ of champs) url.searchParams.append('fields[]', champ.id);
    if (offset) url.searchParams.set('offset', offset);

    const reponse = await (entree.fetch ?? fetch)(url, { headers: { Authorization: `Bearer ${jeton}` } });
    if (!reponse.ok) {
      throw new Error(`Airtable, table « ${table.nom} » : réponse ${reponse.status} à la lecture des enregistrements`);
    }
    const corps = (await reponse.json()) as { records?: { id: string; fields: Record<string, unknown> }[]; offset?: string };
    if (!Array.isArray(corps.records)) throw new Error(`Airtable, table « ${table.nom} » : réponse sans enregistrements`);

    for (const record of corps.records) {
      for (const cle of Object.keys(record.fields)) {
        if (!idsDemandes.has(cle)) {
          throw new Error(`Airtable, table « ${table.nom} », enregistrement ${record.id} : champ « ${cle} » inattendu`);
        }
      }
      resultat.push({ id: record.id, champs: record.fields });
    }
    offset = corps.offset;
  } while (offset);

  return resultat;
}
