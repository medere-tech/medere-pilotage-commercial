import { AIRTABLE } from '../../airtable/ids.ts';
import type { EnregistrementAirtable } from '../../airtable/lecture.ts';
import { creerTraducteurOptions } from '../../airtable/options.ts';
import type { SchemaTable } from '../../airtable/schema.ts';
import type { ConfigChamp, ConfigTable } from '../../airtable/types.ts';

/*
 * Conversion des enregistrements Airtable (champs indexés par ID) en lignes des
 * tables brutes. Les options de select sont traduites NOM → ID par le schéma lu
 * à l'exécution, puis ID → CODE stable par la table ci-dessous, construite sur les
 * clés du module d'IDs : aucun nom d'option n'est écrit dans ce fichier (ADR-001).
 */

export type LigneCommercial = {
  record_id: string;
  hubspot_id: string | null;
  hubspot_name: string | null;
  email: string | null;
  statut: 'actif' | 'plus_actif' | null;
  perimetre: 'equipe' | 'equipe_ca_seulement' | 'freelance' | 'hors_dashboard' | null;
};

export type LigneTransaction = {
  record_id: string;
  date_ca: string | null;
  montant_final: string | null;
  type: 'inscription' | 'desinscription' | 'devis' | null;
  deal_closer: string | null;
  modifie_le: string | null;
  cree_le: string;
  /** Lot 6 : code du format (ID d'option), « inconnu » pour une option que le code ne connaît pas. */
  format: CodeFormat | 'inconnu' | null;
  /** Lot 6 : spécialité telle qu'Airtable la rend (texte libre, aucune donnée personnelle). */
  specialite: string | null;
  /** Lot 6 : inscription d'origine (exactement un lien, sinon null ; null si les liens ne sont pas vérifiés). */
  inscription_record_id: string | null;
  /** Lot 6 : désinscription d'origine (exactement un lien, sinon null ; null si les liens ne sont pas vérifiés). */
  desinscription_record_id: string | null;
};

export type LigneDevis = {
  record_id: string;
  statut: 'envoye' | 'signe' | null;
  cree_le: string | null;
  date_signature: string | null;
  montant_final: string | null;
  commercial_record_id: string | null;
};

/**
 * Client (C17, lot 6, lot 8) : identifiant, propriétaire, type de client (formule
 * Airtable, texte tel quel), dernier appel Aircall (champ Airtable) et numéro HACHÉ
 * (ADR-006 amendée : tous les clients). Ni nom, ni email, ni numéro en clair. Le rollup
 * des inscriptions n'est plus lu : C17 le recalcule en SQL depuis les inscriptions.
 */
export type LigneClient = {
  record_id: string;
  proprietaire_contact: string | null;
  type_client_2026: string | null;
  dernier_appel_aircall: string | null;
  telephone_hache: string | null;
  /** Lot 9.3.1a : spécialité de la dernière inscription, telle qu'Airtable l'affiche. */
  specialite: string | null;
};

/** Désinscription (lot 6) : l'inscription annulée (lien « Lien Inscriptions », exactement un). */
export type LigneDesinscription = {
  record_id: string;
  inscription_record_id: string | null;
};

/**
 * Inscription (C17, lot 8) : date et montant (« Frais ») du filtre et de l'agrégat du
 * rollup, client lié (un seul), désinscrite.
 */
export type LigneInscription = {
  record_id: string;
  date_inscription: string | null;
  frais: string | null;
  client_record_id: string | null;
  desinscrite: boolean;
};

export type AnomalieInscription = 'inscription_sans_client' | 'inscription_plusieurs_clients';

export type AnomalieCommercial = 'perimetre_vide' | 'perimetre_inconnu';
export type AnomalieTransaction = 'date_ca_absente' | 'montant_absent' | 'deal_closer_illisible' | 'format_inconnu';

/**
 * Valeur stockée quand la formule deal_closer rend une erreur : non vide, donc
 * jamais « en attente », et jamais égale à un nom, donc « non attribué ».
 */
export const DEAL_CLOSER_ILLISIBLE = '#ILLISIBLE';

const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;
const D = AIRTABLE.tables.devis;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;

/** Clé du module d'IDs → code stocké en base (contraintes de la migration du lot 2). */
const CODES = {
  statutCommercial: { actif: 'actif', plusActif: 'plus_actif' },
  perimetre: { equipe: 'equipe', equipeCaSeulement: 'equipe_ca_seulement', freelance: 'freelance', horsDashboard: 'hors_dashboard' },
  typeTransaction: { inscription: 'inscription', desinscription: 'desinscription', devis: 'devis' },
  statutDevis: { envoye: 'envoye', signe: 'signe' },
  format: {
    eLearning: 'e_learning',
    classeVirtuelle: 'classe_virtuelle',
    presentiel: 'presentiel',
    hybride: 'hybride',
    classeVirtuelleEnDouble: 'classe_virtuelle_en_double',
  },
} as const;

type CodeFormat = (typeof CODES.format)[keyof typeof CODES.format];

/** Identifiant d'un lien qui en porte exactement un ; zéro ou plusieurs : null (jamais deviné). */
function lienUnique(valeur: unknown): string | null {
  return Array.isArray(valeur) && valeur.length === 1 && typeof valeur[0] === 'string' ? valeur[0] : null;
}

/** Hachage des numéros (src/lib/appels/hachage.ts) ; null si PHONE_HASH_SECRET manque. */
export type HacheurNumeros = ((brut: unknown) => string | null) | null;

function codeParIdOption<K extends string, V extends string>(champ: ConfigChamp, codes: Record<K, V>): Map<string, V> {
  const map = new Map<string, V>();
  for (const [cle, option] of Object.entries(champ.options ?? {})) {
    const code = (codes as Record<string, V | undefined>)[cle];
    if (!code) throw new Error(`conversion Airtable : option « ${champ.nom} › ${cle} » sans code`);
    map.set(option.id, code);
  }
  return map;
}

function creerSelect<V extends string>(schema: SchemaTable[], table: ConfigTable, champ: ConfigChamp, codes: Record<string, V>) {
  const idOption = creerTraducteurOptions(schema, table, champ);
  const codeParId = codeParIdOption(champ, codes);
  /** `absent` : cellule vide ; `inconnu` : option que le code ne connaît pas. */
  return (valeur: unknown): { code: V | null; etat: 'ok' | 'absent' | 'inconnu' } => {
    if (valeur === undefined || valeur === null || valeur === '') return { code: null, etat: 'absent' };
    const id = idOption(valeur);
    const code = id ? codeParId.get(id) : undefined;
    return code ? { code, etat: 'ok' } : { code: null, etat: 'inconnu' };
  };
}

function texte(valeur: unknown): string | null {
  return typeof valeur === 'string' ? valeur : null;
}

/** Champ de recherche (tableau) : sa valeur si elle est unique ; aucune ou plusieurs différentes : null (jamais deviné). */
function valeurUnique(valeur: unknown): string | null {
  if (!Array.isArray(valeur)) return null;
  const valeurs = new Set(valeur.map((v) => (typeof v === 'string' ? v.trim() : '')).filter((v) => v !== ''));
  return valeurs.size === 1 ? [...valeurs][0]! : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateJour(valeur: unknown, recordId: string): string | null {
  if (valeur === undefined || valeur === null) return null;
  if (typeof valeur !== 'string' || !DATE.test(valeur) || Number.isNaN(Date.parse(`${valeur}T00:00:00Z`))) {
    throw new Error(`conversion Airtable, enregistrement ${recordId} : date « ${String(valeur)} » invalide`);
  }
  return valeur;
}

function instant(valeur: unknown, recordId: string): string | null {
  if (valeur === undefined || valeur === null) return null;
  if (typeof valeur !== 'string' || Number.isNaN(Date.parse(valeur))) {
    throw new Error(`conversion Airtable, enregistrement ${recordId} : horodatage « ${String(valeur)} » invalide`);
  }
  return valeur;
}

/**
 * Heure de création native (`createdTime`), stricte : ISO 8601 en UTC, rien d'autre.
 * La formule « Created_at » (JJ/MM/AAAA hh:mm:ss, heure de Paris) n'est JAMAIS lue :
 * Date.parse la prendrait en MM/JJ (le 10/12 deviendrait le 12 octobre).
 */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
function heureCreation(e: EnregistrementAirtable): string {
  if (typeof e.creeLe !== 'string' || !ISO_UTC.test(e.creeLe) || Number.isNaN(Date.parse(e.creeLe))) {
    throw new Error(`conversion Airtable, enregistrement ${e.id} : heure de création « ${String(e.creeLe)} » invalide`);
  }
  return e.creeLe;
}

/**
 * Montant Airtable (nombre flottant) → texte exact au centime, pour une colonne
 * numeric(12, 2). Un montant qui n'est pas un nombre entier de centimes est
 * refusé : l'arrondir ferait diverger le CA de la somme Airtable.
 */
export function montantEnTexte(valeur: unknown, recordId: string): string | null {
  if (valeur === undefined || valeur === null) return null;
  if (typeof valeur !== 'number' || !Number.isFinite(valeur)) {
    throw new Error(`conversion Airtable, enregistrement ${recordId} : montant illisible`);
  }
  const centimes = Math.round(valeur * 100);
  if (Math.abs(valeur * 100 - centimes) > 1e-6) {
    throw new Error(`conversion Airtable, enregistrement ${recordId} : montant ${valeur} hors centime`);
  }
  const signe = centimes < 0 ? '-' : '';
  const absolu = Math.abs(centimes);
  return `${signe}${Math.floor(absolu / 100)}.${String(absolu % 100).padStart(2, '0')}`;
}

/** Les convertisseurs des trois tables collectées au lot 2, liés au schéma lu à l'exécution. */
export function creerConvertisseurs(schema: SchemaTable[], options: { liensTransactions: boolean; hacherNumero: HacheurNumeros } = { liensTransactions: false, hacherNumero: null }) {
  const statutCommercial = creerSelect(schema, C, C.champs.statut, CODES.statutCommercial);
  const perimetre = creerSelect(schema, C, C.champs.perimetre, CODES.perimetre);
  const typeTransaction = creerSelect(schema, T, T.champs.type, CODES.typeTransaction);
  const statutDevis = creerSelect(schema, D, D.champs.statut, CODES.statutDevis);
  const format = creerSelect(schema, T, T.champs.format, CODES.format);

  return {
    commercial(e: EnregistrementAirtable): { ligne: LigneCommercial; anomalie: AnomalieCommercial | null } {
      const statut = statutCommercial(e.champs[C.champs.statut.id]).code;
      const p = perimetre(e.champs[C.champs.perimetre.id]);
      const anomalie =
        statut !== 'actif' || p.etat === 'ok' ? null : p.etat === 'absent' ? 'perimetre_vide' : 'perimetre_inconnu';
      return {
        ligne: {
          record_id: e.id,
          hubspot_id: texte(e.champs[C.champs.hubspotId.id]),
          hubspot_name: texte(e.champs[C.champs.hubspotName.id]),
          email: texte(e.champs[C.champs.email.id]),
          statut,
          perimetre: p.code,
        },
        anomalie,
      };
    },

    transaction(e: EnregistrementAirtable): { ligne: LigneTransaction; anomalies: AnomalieTransaction[] } {
      const anomalies: AnomalieTransaction[] = [];
      const date_ca = dateJour(e.champs[T.champs.dateCa.id], e.id);
      if (date_ca === null) anomalies.push('date_ca_absente');
      const montant_final = montantEnTexte(e.champs[T.champs.montantFinal.id], e.id);
      if (montant_final === null) anomalies.push('montant_absent');
      const brut = e.champs[T.champs.dealCloser.id];
      let deal_closer: string | null = texte(brut);
      if (brut !== undefined && brut !== null && deal_closer === null) {
        deal_closer = DEAL_CLOSER_ILLISIBLE;
        anomalies.push('deal_closer_illisible');
      }
      const f = format(e.champs[T.champs.format.id]);
      if (f.etat === 'inconnu') anomalies.push('format_inconnu');
      const specialite = texte(e.champs[T.champs.specialite.id]);
      const liens = options.liensTransactions
        ? {
            inscription_record_id: lienUnique(e.champs[T.champs.inscriptions.id]),
            desinscription_record_id: lienUnique(e.champs[T.champs.desinscriptions.id]),
          }
        : { inscription_record_id: null, desinscription_record_id: null };
      return {
        ligne: {
          record_id: e.id,
          date_ca,
          montant_final,
          type: typeTransaction(e.champs[T.champs.type.id]).code,
          deal_closer,
          modifie_le: instant(e.champs[T.champs.derniereModification.id], e.id),
          cree_le: heureCreation(e),
          format: f.etat === 'inconnu' ? 'inconnu' : f.code,
          specialite,
          ...liens,
        },
        anomalies,
      };
    },

    devis(e: EnregistrementAirtable): LigneDevis {
      const liens = e.champs[D.champs.commercial.id];
      return {
        record_id: e.id,
        statut: statutDevis(e.champs[D.champs.statut.id]).code,
        cree_le: instant(e.champs[D.champs.createdAt.id], e.id),
        date_signature: dateJour(e.champs[D.champs.dateSignature.id], e.id),
        montant_final: montantEnTexte(e.champs[D.champs.montantFinal.id], e.id),
        commercial_record_id: Array.isArray(liens) && typeof liens[0] === 'string' ? liens[0] : null,
      };
    },

    client(e: EnregistrementAirtable): LigneClient {
      // Lot 8 (ADR-006 amendée) : le numéro de TOUS les clients est haché (C23 et C26).
      return {
        record_id: e.id,
        proprietaire_contact: texte(e.champs[CL.champs.proprietaireContact.id]),
        type_client_2026: texte(e.champs[CL.champs.typeClient2026.id]),
        dernier_appel_aircall: instant(e.champs[CL.champs.dernierAppelAircall.id], e.id),
        telephone_hache: options.hacherNumero ? options.hacherNumero(e.champs[CL.champs.numeroTelephone.id]) : null,
        specialite: valeurUnique(e.champs[CL.champs.specialite.id]),
      };
    },

    desinscription(e: EnregistrementAirtable): LigneDesinscription {
      return { record_id: e.id, inscription_record_id: lienUnique(e.champs[DS.champs.lienInscriptions.id]) };
    },

    /**
     * `champDateId` et `champMontantId` : le champ du filtre et le champ agrégé du rollup,
     * lus dans le schéma (regle-reinscription.ts). Une inscription liée à zéro ou plusieurs clients n'est rattachée à aucun : signalée, jamais devinée.
     */
    inscription(e: EnregistrementAirtable, champDateId: string, champMontantId: string): { ligne: LigneInscription; anomalie: AnomalieInscription | null } {
      const clients = e.champs[I.champs.rpps.id];
      const liste = Array.isArray(clients) ? clients.filter((c): c is string => typeof c === 'string') : [];
      const desinscriptions = e.champs[I.champs.desinscriptions.id];
      return {
        ligne: {
          record_id: e.id,
          date_inscription: dateJour(e.champs[champDateId], e.id),
          frais: montantEnTexte(e.champs[champMontantId], e.id),
          client_record_id: liste.length === 1 ? liste[0]! : null,
          desinscrite: Array.isArray(desinscriptions) && desinscriptions.length > 0,
        },
        anomalie: liste.length === 0 ? 'inscription_sans_client' : liste.length > 1 ? 'inscription_plusieurs_clients' : null,
      };
    },
  };
}

/** Champs lus pour chaque table : les seuls dont les lignes ci-dessus ont besoin (ADR-006). */
export const CHAMPS_LUS = {
  commerciaux: [C.champs.hubspotId, C.champs.hubspotName, C.champs.email, C.champs.statut, C.champs.perimetre],
  transactions: [T.champs.dateCa, T.champs.montantFinal, T.champs.type, T.champs.dealCloser, T.champs.derniereModification, T.champs.format, T.champs.specialite],
  /** Lot 6 : seulement si les liens transaction → client sont vérifiés dans le schéma. */
  liensTransactions: [T.champs.inscriptions, T.champs.desinscriptions],
  devis: [D.champs.statut, D.champs.createdAt, D.champs.dateSignature, D.champs.montantFinal, D.champs.commercial],
  clients: [CL.champs.proprietaireContact, CL.champs.typeClient2026, CL.champs.dernierAppelAircall, CL.champs.specialite],
  /** Lu seulement si PHONE_HASH_SECRET est présent ; haché aussitôt, jamais stocké en clair. */
  numeroClient: [CL.champs.numeroTelephone],
  desinscriptions: [DS.champs.lienInscriptions],
  /** Plus le champ de date du filtre et le champ agrégé du rollup, lus dans le schéma à l'exécution. */
  inscriptions: [I.champs.rpps, I.champs.desinscriptions],
} as const;
