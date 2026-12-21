import type { SchemaTable } from '@/lib/airtable/schema';
import type { ConfigTable } from '@/lib/airtable/types';

import { schemaDepuisConfig } from './schema-airtable';

/**
 * Simulateur de l'API Airtable pour plusieurs tables du module d'IDs, fidèle à
 * ce qui a été relevé sur la vraie API (08 et 09/12/2026) :
 *  - réponse indexée par ID de champ avec `returnFieldsByFieldId=true` ;
 *  - un champ vide est absent de l'objet ; un select arrive sous le NOM de l'option ;
 *  - pagination par `offset` ;
 *  - `filterByFormula` : seule la forme émise par la collecte est comprise, et
 *    évaluée (IS_AFTER sur un horodatage, NOT(IS_BEFORE) sur une date) ; toute
 *    autre formule rend 422, comme une formule invalide sur la vraie API.
 * Les cellules sont décrites par ID de champ ; un select par ID d'option.
 */
export type CellulesFactices = Record<string, unknown>;

export class AirtableBaseFactice {
  readonly requetes: URL[] = [];
  readonly tables = new Map<string, { config: ConfigTable; enregistrements: { id: string; cellules: CellulesFactices }[] }>();
  /** Statut HTTP imposé à la prochaine lecture d'une table (par ID de table). */
  readonly pannes = new Map<string, number>();

  constructor(
    readonly baseId: string,
    readonly taillePage = 100,
    private readonly schema: SchemaTable[] = schemaDepuisConfig(),
  ) {}

  definir(config: ConfigTable, enregistrements: { id: string; cellules: CellulesFactices }[]): void {
    this.tables.set(config.id, { config, enregistrements });
  }

  readonly fetch = async (entree: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof entree === 'string' ? entree : entree instanceof URL ? entree.href : entree.url);
    this.requetes.push(url);
    if (url.pathname === `/v0/meta/bases/${this.baseId}/tables`) return Response.json({ tables: this.schema });

    const [, , base, tableId] = url.pathname.split('/');
    const table = tableId ? this.tables.get(tableId) : undefined;
    if (base !== this.baseId || !table) return Response.json({ error: { type: 'TABLE_NOT_FOUND' } }, { status: 404 });
    const panne = this.pannes.get(tableId!);
    if (panne) return Response.json({ error: { type: 'PANNE_FACTICE' } }, { status: panne });
    if (url.searchParams.get('returnFieldsByFieldId') !== 'true') return Response.json({ error: 'attendu par ID' }, { status: 400 });

    const champs = Object.values(table.config.champs);
    const demandes = url.searchParams.getAll('fields[]');
    if (demandes.some((d) => !champs.some((c) => c.id === d))) return Response.json({ error: { type: 'UNKNOWN_FIELD_NAME' } }, { status: 422 });

    let filtre: (c: CellulesFactices) => boolean = () => true;
    const formule = url.searchParams.get('filterByFormula');
    if (formule !== null) {
      const evalue = evaluateur(formule);
      if (!evalue) return Response.json({ error: { type: 'INVALID_FILTER_BY_FORMULA' } }, { status: 422 });
      filtre = evalue;
    }

    const retenus = table.enregistrements.filter((e) => filtre(e.cellules));
    const debut = Number(url.searchParams.get('offset') ?? '0');
    const page = retenus.slice(debut, debut + this.taillePage);
    const records = page.map((e) => ({
      id: e.id,
      createdTime: '2026-12-01T09:00:00.000Z',
      fields: Object.fromEntries(
        demandes
          .filter((id) => e.cellules[id] !== undefined && e.cellules[id] !== null)
          .map((id) => {
            const champ = champs.find((c) => c.id === id)!;
            const brute = e.cellules[id];
            if (!champ.options) return [id, brute];
            const nom = this.schema.flatMap((t) => t.fields).find((f) => f.id === id)?.options?.choices?.find((o) => o.id === brute)?.name;
            return [id, nom ?? brute];
          }),
      ),
    }));
    const suite = debut + this.taillePage < retenus.length ? { offset: String(debut + this.taillePage) } : {};
    return Response.json({ records, ...suite });
  };
}

const FORMULE = /^OR\(IS_AFTER\(\{(fld\w+)\}, '([^']+)'\), NOT\(IS_BEFORE\(\{(fld\w+)\}, '(\d{4}-\d{2}-\d{2})'\)\)\)$/;
const FORMULE_DATE_SEULE = /^NOT\(IS_BEFORE\(\{(fld\w+)\}, '(\d{4}-\d{2}-\d{2})'\)\)$/;

const FORMULE_POSITIF = /^\{(fld\w+)\} > 0$/;
const FORMULE_ANNEE = /^YEAR\(\{(fld\w+)\}\) = (\d{4})$/;
/** Lot 8 : inscriptions des années N-1 et N (même champ) OU liées à une transaction OU à une désinscription. */
const FORMULE_ANNEES_OU_LIENS =
  /^OR\(YEAR\(\{(fld\w+)\}\) = (\d{4}), YEAR\(\{(fld\w+)\}\) = (\d{4}), LEN\(ARRAYJOIN\(\{(fld\w+)\}\)\) > 0, LEN\(ARRAYJOIN\(\{(fld\w+)\}\)\) > 0\)$/;

function evaluateur(formule: string): ((c: CellulesFactices) => boolean) | null {
  const dateApres = (c: CellulesFactices, champ: string, jour: string) => typeof c[champ] === 'string' && (c[champ] as string) >= jour;
  const m = FORMULE.exec(formule);
  if (m) {
    const [, champModif, instant, champDate, jour] = m as unknown as [string, string, string, string, string];
    return (c) =>
      (typeof c[champModif] === 'string' && Date.parse(c[champModif] as string) > Date.parse(instant)) || dateApres(c, champDate, jour);
  }
  const d = FORMULE_DATE_SEULE.exec(formule);
  if (d) {
    const [, champDate, jour] = d as unknown as [string, string, string];
    return (c) => dateApres(c, champDate, jour);
  }
  // Lot 5 : « {champ} > 0 » (rollup des clients) et « YEAR({date}) = AAAA » (inscriptions).
  const positif = FORMULE_POSITIF.exec(formule);
  if (positif) {
    const champ = positif[1]!;
    return (c) => typeof c[champ] === 'number' && (c[champ] as number) > 0;
  }
  // Lot 8 : inscriptions des années N-1 et N OU liées à une transaction OU à une désinscription.
  const ou = FORMULE_ANNEES_OU_LIENS.exec(formule);
  if (ou && ou[1] === ou[3]) {
    const [, champ, an1, , an2, lien1, lien2] = ou as unknown as [string, string, string, string, string, string, string];
    const nonVide = (v: unknown) => Array.isArray(v) && v.length > 0;
    const datee = (c: CellulesFactices, an: string) => typeof c[champ] === 'string' && (c[champ] as string).startsWith(`${an}-`);
    return (c) => datee(c, an1) || datee(c, an2) || nonVide(c[lien1]) || nonVide(c[lien2]);
  }
  const annee = FORMULE_ANNEE.exec(formule);
  if (annee) {
    const [, champ, an] = annee as unknown as [string, string, string];
    return (c) => typeof c[champ] === 'string' && (c[champ] as string).startsWith(`${an}-`);
  }
  return null;
}
