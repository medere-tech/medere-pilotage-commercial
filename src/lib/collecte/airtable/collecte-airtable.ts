import { accorder } from '../../format/accords.ts';
import { AIRTABLE } from '../../airtable/ids.ts';
import { lireEnregistrements } from '../../airtable/lecture.ts';
import { creerHacheurNumeros } from '../../appels/hachage.ts';
import { lireSchemaAirtable } from '../../airtable/schema.ts';
import { decalerJour, jourParis } from '../../temps/paris.ts';
import type { DepotCollectes, ModeCollecte } from '../depot.ts';

import {
  CHAMPS_LUS,
  creerConvertisseurs,
  type AnomalieCommercial,
  type AnomalieInscription,
  type AnomalieTransaction,
  type HacheurNumeros,
  type LigneClient,
  type LigneDesinscription,
  type LigneInscription,
} from './conversion.ts';
import type { DepotAirtable } from './depot-airtable.ts';
import { lireRegleLiensClients } from './regle-liens-clients.ts';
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

/** Texte de l'écran, singulier puis pluriel. */
const LIBELLES_ANOMALIES: Record<Anomalie, [string, string]> = {
  perimetre_vide: ['commercial actif sans périmètre (CA en non attribué)', 'commerciaux actifs sans périmètre (CA en non attribué)'],
  perimetre_inconnu: ['commercial actif au périmètre inconnu (CA en non attribué)', 'commerciaux actifs au périmètre inconnu (CA en non attribué)'],
  date_ca_absente: ['vente sans date de comptabilisation (comptée dans aucun jour)', 'ventes sans date de comptabilisation (comptées dans aucun jour)'],
  montant_absent: ['vente sans montant (comptée pour zéro)', 'ventes sans montant (comptées pour zéro)'],
  deal_closer_illisible: ['vente au commercial illisible (non attribuée)', 'ventes au commercial illisible (non attribuées)'],
  format_inconnu: ['vente au format inconnu (comptée en « inconnu »)', 'ventes au format inconnu (comptées en « inconnu »)'],
  inscription_sans_client: ['inscription sans client lié', 'inscriptions sans client lié'],
  inscription_plusieurs_clients: ['inscription liée à plusieurs clients (rattachée à aucun)', 'inscriptions liées à plusieurs clients (rattachées à aucun)'],
};

/**
 * Hachage des numéros des clients (C23, ADR-006), avec le même secret que les appels :
 * PHONE_HASH_SECRET absent ou vide → null (la collecte continue sans numéro et le dit) ;
 * présent mais invalide → erreur de creerHacheurNumeros, qui ne recopie jamais la valeur.
 */
export function hacheurClientsDepuisEnv(env: Record<string, string | undefined>): HacheurNumeros {
  return env.PHONE_HASH_SECRET?.trim() ? creerHacheurNumeros(env.PHONE_HASH_SECRET) : null;
}

/** Année N (C17 amendée, lot 8) : l'année civile de la date du jour à Paris. */
export function anneeEnCours(maintenant: Date): number {
  return Number(jourParis(maintenant).slice(0, 4));
}

/**
 * Inscriptions lues (lot 8) : celles des années N-1 et N (C17 amendée, sur le champ de
 * date du filtre du rollup), et celles liées à une transaction ou à une désinscription
 * (lot 6 : rattachement transaction → client). La forme à une année a été vérifiée sur la
 * vraie API le 15/12/2026 ; la forme à deux années par la recette du lot 8.
 */
export function formuleInscriptions(champDateId: string, anneeN: number): string {
  const I = AIRTABLE.tables.inscriptions.champs;
  return (
    `OR(YEAR({${champDateId}}) = ${anneeN - 1}, YEAR({${champDateId}}) = ${anneeN}, ` +
    `LEN(ARRAYJOIN({${I.transactions.id}})) > 0, LEN(ARRAYJOIN({${I.desinscriptions.id}})) > 0)`
  );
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
 *    vérifiée, Clients et Inscriptions (années N-1 et N, lot 8) sont lus en entier,
 *    enregistrés et rapprochés ; sinon rien n'est lu, la règle passe « en attente »
 *    avec son motif, et le CA est collecté comme avant. Une lecture vide n'efface rien.
 *  - Lot 6 : format, spécialité et liens d'origine des transactions (liens lus seulement
 *    s'ils sont vérifiés dans le schéma, règle regle_liens_clients) ; tous les clients
 *    (type, dernier appel Aircall Airtable, numéro haché de tous les clients, lot 8) ; les
 *    désinscriptions ; les inscriptions liées à une transaction ou une désinscription.
 */
export async function executerCollecteAirtable(entree: {
  depotCollectes: DepotCollectes;
  creerDepot: () => DepotAirtable;
  lireJeton: () => string;
  /** Hachage des numéros des clients (ADR-006) ; null si PHONE_HASH_SECRET manque : aucun numéro lu. */
  hacherNumero?: HacheurNumeros;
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
    const regle = lireRegleReinscription(schema);
    const regleLiens = lireRegleLiensClients(schema);
    const hacherNumero = entree.hacherNumero ?? null;
    const convertir = creerConvertisseurs(schema, { liensTransactions: regleLiens.etat === 'ok', hacherNumero });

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
      await lireEnregistrements({
        ...lecture,
        table: AIRTABLE.tables.transactions,
        champs: [...CHAMPS_LUS.transactions, ...(regleLiens.etat === 'ok' ? CHAMPS_LUS.liensTransactions : [])],
        formule,
      })
    ).map((e) => convertir.transaction(e));

    let clients: LigneClient[] = [];
    let inscriptions: { ligne: LigneInscription; anomalie: AnomalieInscription | null }[] = [];
    let desinscriptions: LigneDesinscription[] = [];
    if (regle.etat === 'ok') {
      // Lot 6 : TOUS les clients (type de client pour le CA par type) ; le numéro n'est
      // demandé que si on peut le hacher, et il est haché pour tous (lot 8, C23 et C26).
      etape = 'lecture des clients';
      clients = (
        await lireEnregistrements({
          ...lecture,
          table: AIRTABLE.tables.clients,
          champs: [...CHAMPS_LUS.clients, ...(hacherNumero ? CHAMPS_LUS.numeroClient : [])],
        })
      ).map((e) => convertir.client(e));
      etape = 'lecture des désinscriptions';
      desinscriptions = (
        await lireEnregistrements({ ...lecture, table: AIRTABLE.tables.desinscriptions, champs: [...CHAMPS_LUS.desinscriptions] })
      ).map((e) => convertir.desinscription(e));
      etape = 'lecture des inscriptions';
      const champDate = { id: regle.champDateId, nom: 'date du filtre du rollup', type: 'date' };
      const champMontant = { id: regle.champMontantId, nom: 'champ agrégé du rollup', type: 'currency' };
      inscriptions = (
        await lireEnregistrements({
          ...lecture,
          table: AIRTABLE.tables.inscriptions,
          champs: [champDate, champMontant, ...CHAMPS_LUS.inscriptions],
          formule: formuleInscriptions(regle.champDateId, anneeEnCours(maintenant)),
        })
      ).map((e) => convertir.inscription(e, regle.champDateId, regle.champMontantId));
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
        ['airtable_desinscriptions', desinscriptions, 'désinscriptions'],
      ] as const) {
        if (lignesTable.length === 0) {
          avertissementsRegle.push(`lecture des ${libelle} vide : rien n’est remplacé ni supprimé`);
          continue;
        }
        etape = `enregistrement des ${libelle}`;
        await depot.enregistrer(table, lignesTable);
        etape = `rapprochement des ${libelle}`;
        const ids = lignesTable.map((l) => l.record_id);
        // Lot 8 : les inscriptions ne sont rapprochées que dans la fenêtre lue (N-1 et après) ;
        // celles de l'année qui en sort au 1er janvier restent en base, hors de tout calcul.
        if (table === 'airtable_inscriptions') await depot.rapprocherInscriptions(ids, anneeEnCours(maintenant) - 1);
        else await depot.rapprocher(table, ids);
      }
    } else {
      avertissementsRegle.push('la liste des clients et de leurs inscriptions n’a pas pu être vérifiée dans Airtable, elle n’est pas mise à jour');
    }
    etape = 'enregistrement de la règle de réinscription';
    await depot.enregistrerRegleReinscription(regle, maintenant);
    etape = 'enregistrement des liens entre transactions et clients';
    await depot.enregistrerRegleLiensClients(regleLiens, maintenant);
    if (regleLiens.etat !== 'ok') avertissementsRegle.push('le lien entre les ventes et les clients n’a pas pu être vérifié dans Airtable');
    if (regle.etat === 'ok' && !hacherNumero) {
      avertissementsRegle.push('les numéros des clients ne sont pas exploitables : pas de rapprochement avec les appels');
    }

    const anomalies = compter<Anomalie>([
      ...commerciaux.flatMap((c) => (c.anomalie ? [c.anomalie] : [])),
      ...transactions.flatMap((t) => t.anomalies),
      ...inscriptions.flatMap((i) => (i.anomalie ? [i.anomalie] : [])),
    ]);
    const morceaux = [...avertissementsRegle, ...[...anomalies].map(([anomalie, n]) => accorder(n, ...LIBELLES_ANOMALIES[anomalie]))];
    const avertissement = morceaux.length === 0 ? null : morceaux.join(' ; ');
    const lignes = commerciaux.length + devis.length + transactions.length + clients.length + inscriptions.length + desinscriptions.length;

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
