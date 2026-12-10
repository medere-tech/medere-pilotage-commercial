import type { ConfigChamp, ConfigTable } from './types.ts';

/**
 * Un enregistrement dont les champs sont indexés par ID de champ, jamais par nom.
 * `creeLe` : heure de création native rendue par l'API (`createdTime`, ISO 8601 en
 * UTC), seule date de création fiable : les formules « Created_at » de la base sont
 * au format JJ/MM/AAAA, que Date.parse lit en MM/JJ (défaut trouvé au lot 3).
 */
export type EnregistrementAirtable = { id: string; creeLe: string; champs: Record<string, unknown> };

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

/**
 * Airtable limite à 5 requêtes par seconde et par base ; au-delà, il répond 429 et
 * demande d'attendre 30 secondes (documentation « Rate limits » de l'API web).
 */
const PAUSE_ENTRE_PAGES_MS = 220;
const ATTENTE_APRES_429_MS = 30_000;
const ESSAIS_APRES_429 = 3;

const attendreVraiment = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Lit tous les enregistrements d'une table, page par page, en ne désignant la
 * table et les champs QUE par leur ID, avec `returnFieldsByFieldId=true` : un
 * renommage dans Airtable ne change rien à la lecture. Le nom n'est utilisé que
 * dans les messages d'erreur. Une réponse indexée autrement que par les IDs
 * demandés est refusée (fail-closed).
 *
 * `formule` (facultative) est transmise en `filterByFormula` ; elle désigne les
 * champs par leur ID (`{fld…}`), ce que l'API accepte (vérifié le 09/12/2026).
 *
 * Une cellule de select contient le NOM de l'option : la traduire en ID avec
 * `creerTraducteurOptions` (options.ts).
 */
export async function lireEnregistrements(entree: {
  baseId: string;
  table: ConfigTable;
  champs: ConfigChamp[];
  jeton: string;
  formule?: string;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
}): Promise<EnregistrementAirtable[]> {
  const { baseId, table, champs, jeton } = entree;
  const attendre = entree.attendre ?? attendreVraiment;
  const idsDemandes = new Set(champs.map((c) => c.id));
  const resultat: EnregistrementAirtable[] = [];
  let offset: string | undefined;
  let premiere = true;

  do {
    const url = new URL(`https://api.airtable.com/v0/${baseId}/${table.id}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const champ of champs) url.searchParams.append('fields[]', champ.id);
    if (entree.formule) url.searchParams.set('filterByFormula', entree.formule);
    if (offset) url.searchParams.set('offset', offset);

    if (!premiere) await attendre(PAUSE_ENTRE_PAGES_MS);
    premiere = false;

    let reponse = await (entree.fetch ?? fetch)(url, { headers: { Authorization: `Bearer ${jeton}` } });
    for (let essai = 0; reponse.status === 429 && essai < ESSAIS_APRES_429; essai++) {
      await attendre(ATTENTE_APRES_429_MS);
      reponse = await (entree.fetch ?? fetch)(url, { headers: { Authorization: `Bearer ${jeton}` } });
    }
    if (!reponse.ok) {
      throw new Error(`Airtable, table « ${table.nom} » : réponse ${reponse.status} à la lecture des enregistrements`);
    }
    const corps = (await reponse.json()) as {
      records?: { id: string; createdTime: string; fields: Record<string, unknown> }[];
      offset?: string;
    };
    if (!Array.isArray(corps.records)) throw new Error(`Airtable, table « ${table.nom} » : réponse sans enregistrements`);

    for (const record of corps.records) {
      for (const cle of Object.keys(record.fields)) {
        if (!idsDemandes.has(cle)) {
          throw new Error(`Airtable, table « ${table.nom} », enregistrement ${record.id} : champ « ${cle} » inattendu`);
        }
      }
      resultat.push({ id: record.id, creeLe: record.createdTime, champs: record.fields });
    }
    offset = corps.offset;
  } while (offset);

  return resultat;
}
