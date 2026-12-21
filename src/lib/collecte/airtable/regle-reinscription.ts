import { AIRTABLE } from '../../airtable/ids.ts';
import type { SchemaTable } from '../../airtable/schema.ts';

/*
 * Règle C17 (décision de Déthié du 11/12/2026), amendée le 18/12/2026 (lot 8, année
 * glissante) : un client de l'année N-1 est un client dont la somme des inscriptions
 * datées de N-1 est strictement positive, avec EXACTEMENT la définition du rollup
 * « Total inscriptions » de Clients (relevé le 21/12/2026 : lien Clients › Inscriptions,
 * champ agrégé « Frais », filtre « date ≥ 1er janvier ET date ≤ 31 décembre », aucune
 * condition sur le montant). Réinscrit = au moins une inscription datée de N non
 * désinscrite. N est l'année de la date du jour à Paris, calculée en SQL : l'année des
 * bornes du filtre n'est PAS reprise. Le champ de date (celui du filtre) et le champ du
 * montant (celui que le rollup agrège) sont lus ici dans le schéma à chaque collecte,
 * jamais recopiés. Le lien inscription ↔ désinscription doit être un lien Airtable
 * vérifié. Tout écart rend la règle « en attente » avec un motif : on ne devine jamais.
 */

export type RegleReinscription =
  | { etat: 'ok'; champDateId: string; champMontantId: string }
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

  // 3. Le rollup, le champ qu'il agrège et son filtre.
  const R = `« ${CL.champs.totalInscriptions2025.nom} »`;
  const rollup = champ(schema, CL.id, CL.champs.totalInscriptions2025.id);
  if (!rollup || rollup.type !== 'rollup') return attente(`rollup ${R} absent du schéma ou d’un autre type`);
  if (rollup.options?.recordLinkFieldId !== CL.champs.inscriptions.id) {
    return attente(`le rollup ${R} ne porte pas sur le lien Clients › Inscriptions`);
  }
  // Lot 8 : le montant est recalculé depuis les inscriptions ; si le rollup agrège un
  // autre champ que « Frais », la définition a changé : on ne suit pas aveuglément.
  if (rollup.options?.fieldIdInLinkedTable !== I.champs.frais.id) {
    return attente(`le rollup ${R} n’agrège plus « ${I.champs.frais.nom} » des inscriptions`);
  }
  const filtre = rollup.options?.filters as Condition | undefined;
  const conditions = Array.isArray(filtre?.operands) ? (filtre!.operands as Condition[]) : [];
  if (!filtre || filtre.operator !== 'and' || conditions.length !== 2) {
    return attente(`filtre du rollup ${R} absent ou de forme inattendue (attendu : date ≥ début ET date ≤ fin, sans autre condition)`);
  }
  const debut = conditions.find((c) => c.operator === '>=');
  const fin = conditions.find((c) => c.operator === '<=');
  const champDebut = debut?.operands?.[0];
  const champFin = fin?.operands?.[0];
  if (typeof champDebut !== 'string' || champDebut !== champFin) {
    return attente(`filtre du rollup ${R} : les deux bornes ne portent pas sur le même champ`);
  }
  const champDate = champ(schema, I.id, champDebut);
  if (!champDate) return attente(`filtre du rollup ${R} : champ de date absent de la table Inscriptions`);
  if (champDate.type !== 'date') return attente(`filtre du rollup ${R} : « ${champDate.name} » n’est pas un champ date`);
  const jourDebut = jourBorne(debut!.operands![1]);
  const jourFin = jourBorne(fin!.operands![1]);
  const annee = jourDebut ? Number(jourDebut.slice(0, 4)) : NaN;
  if (!jourDebut || !jourFin || jourDebut !== `${annee}-01-01` || jourFin !== `${annee}-12-31`) {
    return attente(`filtre du rollup ${R} : les bornes ne font pas une année civile (1er janvier au 31 décembre)`);
  }
  // Seule la FORME (année civile) est exigée ; l'année vient de la date du jour à Paris.
  return { etat: 'ok', champDateId: champDate.id, champMontantId: I.champs.frais.id };
}
