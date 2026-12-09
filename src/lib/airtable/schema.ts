/** Une table telle que la rend `GET /v0/meta/bases/{baseId}/tables` (API de schéma Airtable). */
export type SchemaTable = {
  id: string;
  name: string;
  fields: { id: string; name: string; type: string; options?: { choices?: { id: string; name: string }[] } }[];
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
