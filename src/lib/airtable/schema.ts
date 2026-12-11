/**
 * Options d'un champ telles que les rend l'API de schéma (relevé du 11/12/2026) :
 * `choices` pour un select ; `linkedTableId` et `inverseLinkFieldId` pour un lien ;
 * `recordLinkFieldId`, `fieldIdInLinkedTable` et `filters` pour un rollup.
 */
export type OptionsChamp = {
  choices?: { id: string; name: string }[];
  linkedTableId?: string;
  inverseLinkFieldId?: string;
  recordLinkFieldId?: string;
  fieldIdInLinkedTable?: string;
  filters?: unknown;
};

/** Une table telle que la rend `GET /v0/meta/bases/{baseId}/tables` (API de schéma Airtable). */
export type SchemaTable = {
  id: string;
  name: string;
  fields: { id: string; name: string; type: string; options?: OptionsChamp }[];
};

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

/** Lit le schéma de la base à l'exécution (scope `schema.bases:read`). */
export async function lireSchemaAirtable(entree: { baseId: string; jeton: string; fetch?: Fetch }): Promise<SchemaTable[]> {
  const url = new URL(`https://api.airtable.com/v0/meta/bases/${entree.baseId}/tables`);
  const reponse = await (entree.fetch ?? fetch)(url, { headers: { Authorization: `Bearer ${entree.jeton}` } });
  if (!reponse.ok) throw new Error(`Airtable, API de schéma : réponse ${reponse.status}`);
  const corps = (await reponse.json()) as { tables?: SchemaTable[] };
  if (!Array.isArray(corps.tables)) throw new Error('Airtable, API de schéma : réponse sans liste de tables');
  return corps.tables;
}
