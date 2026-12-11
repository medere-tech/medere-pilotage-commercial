import { AIRTABLE } from '../../airtable/ids.ts';
import { lireEnregistrements } from '../../airtable/lecture.ts';
import { lireSchemaAirtable } from '../../airtable/schema.ts';
import { decalerJour, jourParis } from '../../temps/paris.ts';
import type { DepotCollectes, ModeCollecte } from '../depot.ts';

import {
  CHAMPS_LUS,
  creerConvertisseurs,
  type AnomalieCommercial,
  type AnomalieInscription,
  type AnomalieTransaction,
  type LigneClient,
  type LigneInscription,
} from './conversion.ts';
import type { DepotAirtable } from './depot-airtable.ts';
import { lireRegleReinscription } from './regle-reinscription.ts';

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

/** Fenêtre relue à chaque heure : deal_closer est une formule, ses changements ne mettent pas à jour « Dernière modification ». */
export const JOURS_RELUS = 7;
/** Recouvrement de sécurité sous le filigrane de la collecte incrémentale (ADR-003). */
export const RECOUVREMENT_MS = 60 * 60 * 1000;

export type ResultatCollecteAirtable = {
  statut: 'succes';
  executionId: number;
  mode: ModeCollecte;
  lignes: number;
  avertissement: string | null;
};

function message(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

/**
 * Formule de la collecte incrémentale : transactions modifiées depuis le
 * filigrane (moins le recouvrement), OU datées des JOURS_RELUS derniers jours.
 * Les champs sont désignés par leur ID (accepté par l'API, vérifié le 09/12/2026).
 */
export function formuleIncrementale(filigrane: string | null, maintenant: Date): string {
  const T = AIRTABLE.tables.transactions.champs;
  const recent = `NOT(IS_BEFORE({${T.dateCa.id}}, '${decalerJour(jourParis(maintenant), -JOURS_RELUS)}'))`;
  if (filigrane === null) return recent;
  const depuis = new Date(Date.parse(filigrane) - RECOUVREMENT_MS).toISOString();
  return `OR(IS_AFTER({${T.derniereModification.id}}, '${depuis}'), ${recent})`;
}

function compter<T extends string>(valeurs: T[]): Map<T, number> {
  const n = new Map<T, number>();
  for (const v of valeurs) n.set(v, (n.get(v) ?? 0) + 1);
  return n;
}

type Anomalie = AnomalieCommercial | AnomalieTransaction | AnomalieInscription;

const LIBELLES_ANOMALIES: Record<Anomalie, string> = {
  perimetre_vide: 'commercial(aux) actif(s) au périmètre vide (CA en non attribué)',
  perimetre_inconnu: 'commercial(aux) actif(s) au périmètre inconnu (CA en non attribué)',
  date_ca_absente: 'transaction(s) sans date CA (hors de tout jour)',
  montant_absent: 'transaction(s) sans montant (comptée(s) pour zéro)',
  deal_closer_illisible: 'transaction(s) au deal_closer en erreur (non attribuée(s))',
  inscription_sans_client: 'inscription(s) sans client lié',
  inscription_plusieurs_clients: 'inscription(s) liée(s) à plusieurs clients (rattachée(s) à aucun)',
};

/** Clients de l'année de référence : rollup « 2025 - Total inscriptions » strictement positif (C17). */
export function formuleClients(): string {
  return `{${AIRTABLE.tables.clients.champs.totalInscriptions2025.id}} > 0`;
}

/** Inscriptions de l'année qui suit l'année de référence, sur le champ de date du filtre du rollup. */
export function formuleInscriptions(champDateId: string, annee: number): string {
  return `YEAR({${champDateId}}) = ${annee}`;
}

/**
 * Collecte Airtable (route `POST /api/collecte/airtable`, appelée chaque heure).
 *
 *  - Commerciaux et Devis : lus en entier à chaque exécution (une et six pages) ;
 *    seuls les commerciaux ACTIFS sont gardés (cadrage §2).
 *  - Transactions : reprise complète la nuit (fonction SQL `reprise_complete_due`),
 *    sinon collecte incrémentale (`formuleIncrementale`).
 *  - Upsert par identifiant d'enregistrement ; une suppression ne suit qu'une lecture
 *    complète de la table, et la base refuse une suppression massive (fail-closed).
 *  - Toute erreur termine l'exécution en échec avec son contexte, et rien n'est
 *    supprimé ; les lignes déjà enregistrées sont des données exactes de la source.
 *  - Lot 5 (C17) : la règle de réinscription est relue dans le schéma ; si elle est
 *    vérifiée, Clients (rollup > 0) et Inscriptions (année suivante) sont lus en entier,
 *    enregistrés et rapprochés ; sinon rien n'est lu, la règle passe « en attente »
 *    avec son motif, et le CA est collecté comme avant. Une lecture vide n'efface rien.
 */
export async function executerCollecteAirtable(entree: {
  depotCollectes: DepotCollectes;
  creerDepot: () => DepotAirtable;
  lireJeton: () => string;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
  maintenant?: () => Date;
}): Promise<ResultatCollecteAirtable> {
  const maintenant = (entree.maintenant ?? (() => new Date()))();
  let depot: DepotAirtable;
  let mode: ModeCollecte;
  try {
    depot = entree.creerDepot();
    mode = (await depot.repriseCompleteDue()) ? 'complete' : 'incrementale';
  } catch (erreur) {
    throw new Error(`collecte airtable : choix du mode impossible : ${message(erreur)}`, { cause: erreur });
  }

  let executionId: number;
  try {
    executionId = await entree.depotCollectes.ouvrirExecution('airtable', mode);
  } catch (erreur) {
    throw new Error(`collecte airtable : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }

  let etape = 'lecture du jeton';
  try {
    const jeton = entree.lireJeton();
    const lecture = { baseId: AIRTABLE.base.id, jeton, fetch: entree.fetch, attendre: entree.attendre };

    etape = 'lecture du schéma';
    const schema = await lireSchemaAirtable({ baseId: AIRTABLE.base.id, jeton, fetch: entree.fetch });
    const convertir = creerConvertisseurs(schema);
    const regle = lireRegleReinscription(schema);

    etape = 'lecture des commerciaux';
    const commerciaux = (await lireEnregistrements({ ...lecture, table: AIRTABLE.tables.commerciaux, champs: [...CHAMPS_LUS.commerciaux] }))
      .map((e) => convertir.commercial(e))
      .filter((c) => c.ligne.statut === 'actif');
    if (commerciaux.length === 0) throw new Error('aucun commercial actif lu : réponse refusée, rien n’est écrit');

    etape = 'lecture des devis';
    const devis = (await lireEnregistrements({ ...lecture, table: AIRTABLE.tables.devis, champs: [...CHAMPS_LUS.devis] })).map((e) =>
      convertir.devis(e),
    );

    etape = 'lecture des transactions';
    const formule = mode === 'complete' ? undefined : formuleIncrementale(await depot.filigrane(), maintenant);
    const transactions = (
      await lireEnregistrements({ ...lecture, table: AIRTABLE.tables.transactions, champs: [...CHAMPS_LUS.transactions], formule })
    ).map((e) => convertir.transaction(e));

    let clients: LigneClient[] = [];
    let inscriptions: { ligne: LigneInscription; anomalie: AnomalieInscription | null }[] = [];
    if (regle.etat === 'ok') {
      etape = 'lecture des clients';
      clients = (
        await lireEnregistrements({ ...lecture, table: AIRTABLE.tables.clients, champs: [...CHAMPS_LUS.clients], formule: formuleClients() })
      ).map((e) => convertir.client(e));
      etape = 'lecture des inscriptions';
      const champDate = { id: regle.champDateId, nom: 'date du filtre du rollup', type: 'date' };
      inscriptions = (
        await lireEnregistrements({
          ...lecture,
          table: AIRTABLE.tables.inscriptions,
          champs: [champDate, ...CHAMPS_LUS.inscriptions],
          formule: formuleInscriptions(regle.champDateId, regle.anneeReference + 1),
        })
      ).map((e) => convertir.inscription(e, regle.champDateId));
    }

    etape = 'enregistrement des commerciaux';
    await depot.enregistrer('airtable_commerciaux', commerciaux.map((c) => c.ligne));
    etape = 'enregistrement des devis';
    await depot.enregistrer('airtable_devis', devis);
    etape = 'enregistrement des transactions';
    await depot.enregistrer('airtable_transactions', transactions.map((t) => t.ligne));

    // Commerciaux et devis sont lus en entier à chaque fois ; les transactions la nuit seulement.
    etape = 'rapprochement des commerciaux';
    await depot.rapprocher('airtable_commerciaux', commerciaux.map((c) => c.ligne.record_id));
    etape = 'rapprochement des devis';
    await depot.rapprocher('airtable_devis', devis.map((d) => d.record_id));
    if (mode === 'complete') {
      etape = 'rapprochement des transactions';
      await depot.rapprocher('airtable_transactions', transactions.map((t) => t.ligne.record_id));
    }

    // C17 : clients et inscriptions, lus en entier (dans leur filtre) à chaque exécution.
    const avertissementsRegle: string[] = [];
    if (regle.etat === 'ok') {
      for (const [table, lignesTable, libelle] of [
        ['airtable_clients', clients, 'clients'],
        ['airtable_inscriptions', inscriptions.map((i) => i.ligne), 'inscriptions'],
      ] as const) {
        if (lignesTable.length === 0) {
          avertissementsRegle.push(`lecture des ${libelle} vide : rien n’est remplacé ni supprimé`);
          continue;
        }
        etape = `enregistrement des ${libelle}`;
        await depot.enregistrer(table, lignesTable);
        etape = `rapprochement des ${libelle}`;
        await depot.rapprocher(table, lignesTable.map((l) => l.record_id));
      }
    } else {
      avertissementsRegle.push(`règle C17 en attente : ${regle.motif}`);
    }
    etape = 'enregistrement de la règle C17';
    await depot.enregistrerRegleReinscription(regle, maintenant);

    const anomalies = compter<Anomalie>([
      ...commerciaux.flatMap((c) => (c.anomalie ? [c.anomalie] : [])),
      ...transactions.flatMap((t) => t.anomalies),
      ...inscriptions.flatMap((i) => (i.anomalie ? [i.anomalie] : [])),
    ]);
    const morceaux = [...avertissementsRegle, ...[...anomalies].map(([anomalie, n]) => `${n} ${LIBELLES_ANOMALIES[anomalie]}`)];
    const avertissement = morceaux.length === 0 ? null : morceaux.join(' ; ');
    const lignes = commerciaux.length + devis.length + transactions.length + clients.length + inscriptions.length;

    etape = 'clôture';
    await entree.depotCollectes.terminerExecution(executionId, { statut: 'succes', lignes, avertissement });
    return { statut: 'succes', executionId, mode, lignes, avertissement };
  } catch (erreur) {
    const texte = `collecte airtable (${mode}), exécution ${executionId}, ${etape} : ${message(erreur)}`;
    if (etape !== 'clôture') {
      try {
        await entree.depotCollectes.terminerExecution(executionId, { statut: 'echec', message: texte });
      } catch (erreurCloture) {
        throw new Error(`${texte} ; clôture en échec impossible : ${message(erreurCloture)}`, { cause: erreur });
      }
    }
    throw new Error(texte, { cause: erreur });
  }
}
