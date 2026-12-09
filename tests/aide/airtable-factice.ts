import type { SchemaTable } from '@/lib/airtable/schema';

/**
 * Simulateur de l'API Airtable, fidèle aux deux comportements relevés à la source
 * le 08/12/2026 (sonde en lecture seule sur la vraie base) :
 *  - une table s'adresse par son ID ou par son nom ;
 *  - les champs reviennent indexés par NOM, sauf avec `returnFieldsByFieldId=true`
 *    (alors par ID) ;
 *  - une cellule de select contient le NOM de l'option, jamais son ID.
 * Les renommages ne changent que les noms : les IDs restent.
 */
export type ChampFactice = { id: string; name: string; type: string; choices?: { id: string; name: string }[] };
type Enregistrement = { id: string; valeurs: Record<string, unknown> }; // indexé par ID de champ ; select = ID d'option

export class AirtableFactice {
  readonly requetes: URL[] = [];

  constructor(
    readonly baseId: string,
    readonly table: { id: string; name: string; fields: ChampFactice[] },
    readonly enregistrements: Enregistrement[],
    readonly taillePage = 2,
  ) {}

  renommerTable(nom: string) {
    this.table.name = nom;
  }

  renommerChamp(id: string, nom: string) {
    this.champ(id).name = nom;
  }

  renommerOption(champId: string, optionId: string, nom: string) {
    const option = this.champ(champId).choices?.find((c) => c.id === optionId);
    if (!option) throw new Error(`option ${optionId} inconnue`);
    option.name = nom;
  }

  supprimerChamp(id: string) {
    this.table.fields = this.table.fields.filter((f) => f.id !== id);
  }

  private champ(id: string): ChampFactice {
    const champ = this.table.fields.find((f) => f.id === id);
    if (!champ) throw new Error(`champ ${id} inconnu`);
    return champ;
  }

  schema(): SchemaTable[] {
    return [
      {
        id: this.table.id,
        name: this.table.name,
        fields: this.table.fields.map((f) => ({
          id: f.id,
          name: f.name,
          type: f.type,
          ...(f.choices ? { options: { choices: f.choices.map((c) => ({ ...c })) } } : {}),
        })),
      },
    ];
  }

  readonly fetch = async (entree: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof entree === 'string' ? entree : entree instanceof URL ? entree.href : entree.url);
    this.requetes.push(url);
    const morceaux = url.pathname.split('/').map(decodeURIComponent);
    if (url.pathname === `/v0/meta/bases/${this.baseId}/tables`) return Response.json({ tables: this.schema() });

    const [, , base, tableIdOuNom] = morceaux;
    if (base !== this.baseId || (tableIdOuNom !== this.table.id && tableIdOuNom !== this.table.name)) {
      return Response.json({ error: { type: 'TABLE_NOT_FOUND' } }, { status: 404 });
    }
    const parId = url.searchParams.get('returnFieldsByFieldId') === 'true';
    const demandes = url.searchParams.getAll('fields[]');
    const champs = demandes.map((d) => this.table.fields.find((f) => f.id === d || f.name === d));
    if (champs.some((c) => !c)) return Response.json({ error: { type: 'UNKNOWN_FIELD_NAME' } }, { status: 422 });

    const debut = Number(url.searchParams.get('offset') ?? '0');
    const page = this.enregistrements.slice(debut, debut + this.taillePage);
    const records = page.map((e) => ({
      id: e.id,
      createdTime: '2026-12-08T09:00:00.000Z',
      fields: Object.fromEntries(
        champs
          .filter((c) => e.valeurs[c!.id] !== undefined)
          .map((c) => {
            const brute = e.valeurs[c!.id];
            const valeur = c!.choices ? c!.choices.find((o) => o.id === brute)?.name : brute;
            return [parId ? c!.id : c!.name, valeur];
          }),
      ),
    }));
    const suite = debut + this.taillePage < this.enregistrements.length ? { offset: String(debut + this.taillePage) } : {};
    return Response.json({ records, ...suite });
  };
}
