import { AIRTABLE } from '../../airtable/ids.ts';
import type { SchemaTable } from '../../airtable/schema.ts';

/*
 * Règle C17 (décision de Déthié du 11/12/2026) : un client de l'année de référence est
 * un client dont le rollup « 2025 - Total inscriptions » est strictement positif ; il
 * est réinscrit s'il a au moins une inscription datée de l'année suivante qui n'est pas
 * désinscrite. La date d'une inscription est LE CHAMP DU FILTRE de ce rollup, lu ici
 * dans le schéma à chaque collecte, jamais recopié dans le code. Le lien inscription ↔
 * désinscription doit être un lien Airtable vérifié (champ de lien et son inverse).
 * Tout écart rend la règle « en attente » avec un motif : on ne devine jamais.
 */

export type RegleReinscription =
  | { etat: 'ok'; champDateId: string; anneeReference: number }
  | { etat: 'en_attente'; motif: string };

const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;

type Champ = SchemaTable['fields'][number];

function champ(schema: SchemaTable[], tableId: string, champId: string): Champ | undefined {
  return schema.find((t) => t.id === tableId)?.fields.find((f) => f.id === champId);
}

/** Vrai si `lien` est un champ de lien vers `tableCible`, dont l'inverse est `inverse`. */
// Les messages nomment tables et champs par leur nom (module d'IDs), jamais par leur ID.
export function lienVerifie(
  schema: SchemaTable[],
  table: { id: string; nom: string },
  lienConfig: { id: string; nom: string },
  cible: { id: string; nom: string },
  inverseId: string,
): string | null {
  const tableId = table.id;
  const lienId = lienConfig.id;
  const tableCible = cible.id;
  const lien = champ(schema, tableId, lienId);
  const nom = `${table.nom} › ${lienConfig.nom}`;
  if (!lien) return `absent du schéma (${nom})`;
  if (lien.type !== 'multipleRecordLinks') return `« ${nom} » n’est pas un champ de lien`;
  if (lien.options?.linkedTableId !== tableCible) return `« ${nom} » ne lie pas ${cible.nom}`;
  if (lien.options?.inverseLinkFieldId !== inverseId) return `« ${nom} » : inverse attendu absent ou différent`;
  const inverse = champ(schema, tableCible, inverseId);
  if (!inverse || inverse.type !== 'multipleRecordLinks' || inverse.options?.linkedTableId !== tableId || inverse.options?.inverseLinkFieldId !== lienId) {
    return `« ${nom} » : inverse attendu absent ou différent`;
  }
  return null;
}

type Condition = { operator?: unknown; operands?: unknown[] };
type DateExacte = { mode?: unknown; exactDate?: unknown; timeZone?: unknown };

/** Jour « AAAA-MM-JJ » d'une borne `exactDate` du filtre, ou null. */
function jourBorne(borne: unknown): string | null {
  const b = borne as DateExacte | null;
  if (!b || b.mode !== 'exactDate' || typeof b.exactDate !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})T/.exec(b.exactDate);
  return m ? m[1]! : null;
}

export function lireRegleReinscription(schema: SchemaTable[]): RegleReinscription {
  const attente = (motif: string): RegleReinscription => ({ etat: 'en_attente', motif });

  // 1. Le lien inscription ↔ désinscription (exigé par la décision : sinon en attente).
  const lienDesinscription = lienVerifie(schema, I, I.champs.desinscriptions, DS, DS.champs.lienInscriptions.id);
  if (lienDesinscription) {
    return attente(
      lienDesinscription.startsWith('absent')
        ? `lien inscription ↔ désinscription ${lienDesinscription}`
        : `lien inscription ↔ désinscription non vérifié : ${lienDesinscription}`,
    );
  }

  // 2. Le lien client ↔ inscriptions sur lequel porte le rollup.
  const lienClient = lienVerifie(schema, CL, CL.champs.inscriptions, I, I.champs.rpps.id);
  if (lienClient) return attente(`lien client ↔ inscriptions non vérifié : ${lienClient}`);

  // 3. Le rollup et son filtre.
  const rollup = champ(schema, CL.id, CL.champs.totalInscriptions2025.id);
  if (!rollup || rollup.type !== 'rollup') return attente('rollup « 2025 - Total inscriptions » absent du schéma ou d’un autre type');
  if (rollup.options?.recordLinkFieldId !== CL.champs.inscriptions.id) {
    return attente('le rollup « 2025 - Total inscriptions » ne porte pas sur le lien Clients › Inscriptions');
  }
  const filtre = rollup.options?.filters as Condition | undefined;
  const conditions = Array.isArray(filtre?.operands) ? (filtre!.operands as Condition[]) : [];
  if (!filtre || filtre.operator !== 'and' || conditions.length !== 2) {
    return attente('filtre du rollup « 2025 - Total inscriptions » absent ou de forme inattendue (attendu : date ≥ début ET date ≤ fin)');
  }
  const debut = conditions.find((c) => c.operator === '>=');
  const fin = conditions.find((c) => c.operator === '<=');
  const champDebut = debut?.operands?.[0];
  const champFin = fin?.operands?.[0];
  if (typeof champDebut !== 'string' || champDebut !== champFin) {
    return attente('filtre du rollup « 2025 - Total inscriptions » : les deux bornes ne portent pas sur le même champ');
  }
  const champDate = champ(schema, I.id, champDebut);
  if (!champDate) return attente('filtre du rollup « 2025 - Total inscriptions » : champ de date absent de la table Inscriptions');
  if (champDate.type !== 'date') return attente(`filtre du rollup « 2025 - Total inscriptions » : « ${champDate.name} » n’est pas un champ date`);
  const jourDebut = jourBorne(debut!.operands![1]);
  const jourFin = jourBorne(fin!.operands![1]);
  const annee = jourDebut ? Number(jourDebut.slice(0, 4)) : NaN;
  if (!jourDebut || !jourFin || jourDebut !== `${annee}-01-01` || jourFin !== `${annee}-12-31`) {
    return attente('filtre du rollup « 2025 - Total inscriptions » : les bornes ne font pas une année civile (1er janvier au 31 décembre)');
  }
  return { etat: 'ok', champDateId: champDate.id, anneeReference: annee };
}
