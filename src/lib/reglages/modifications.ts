import type { DepotAbsences } from '../absences/depot-absences';
import { validerAbsence } from '../absences/validation';
import type { DepotJournees } from '../journees/depot-journees';
import { validerJournee } from '../journees/validation';
import type { DepotObjectifs } from '../objectifs/depot-objectifs';
import { lireObjectif, moisDemande } from '../objectifs/validation';

import type { DepotReglages, Modifications } from './depot-reglages';
import { validerReglages } from './validation';

/** Une modification en attente à l'écran. Les valeurs sont celles des champs, telles que saisies. */
export type Operation =
  | { type: 'reglage'; cle: string; valeur: string }
  | { type: 'objectif'; mois: string; commercial: string; montant: string }
  | { type: 'objectif_total'; mois: string; montant: string }
  | { type: 'absence'; id: number | null; commercial: string; du: string; au: string; supprimer: boolean }
  | { type: 'journee'; id: number | null; jour: string; libelle: string; supprimer: boolean };

export type EtatEnregistrement = {
  statut: 'enregistre' | 'refuse';
  message: string;
  /** Message par modification refusée, sous la clé envoyée. */
  erreurs: Record<string, string>;
};

export type DepotsReglages = { reglages: DepotReglages; objectifs: DepotObjectifs; absences: DepotAbsences; journees: DepotJournees };
type De<T extends Operation['type']> = Extract<Operation, { type: T }>;

const MAX_OPERATIONS = 500;
const FORMES: Record<Operation['type'], Record<string, 'string' | 'boolean' | 'id' | 'mois'>> = {
  reglage: { cle: 'string', valeur: 'string' },
  objectif: { mois: 'mois', commercial: 'string', montant: 'string' },
  objectif_total: { mois: 'mois', montant: 'string' },
  absence: { id: 'id', commercial: 'string', du: 'string', au: 'string', supprimer: 'boolean' },
  journee: { id: 'id', jour: 'string', libelle: 'string', supprimer: 'boolean' },
};

/** L'action est un point d'entrée public : la forme de ce qui arrive est contrôlée avant toute lecture. */
function lireOperations(brut: unknown): [string, Operation][] | null {
  if (typeof brut !== 'object' || brut === null || Array.isArray(brut)) return null;
  const entrees = Object.entries(brut);
  if (entrees.length > MAX_OPERATIONS) return null;
  const conforme = (v: unknown, forme: string) =>
    forme === 'id'
      ? v === null || (Number.isSafeInteger(v) && (v as number) > 0)
      : forme === 'mois'
        ? typeof v === 'string' && v.endsWith('-01') && moisDemande(v.slice(0, -3)) !== null
        : typeof v === forme;
  const lisible = ([, o]: [string, unknown]) => {
    if (typeof o !== 'object' || o === null) return false;
    const op = o as Record<string, unknown>;
    if (typeof op.type !== 'string' || !Object.hasOwn(FORMES, op.type)) return false;
    return Object.entries(FORMES[op.type as Operation['type']]).every(([champ, forme]) => conforme(op[champ], forme));
  };
  return entrees.every(lisible) ? (entrees as [string, Operation][]) : null;
}

/** Même ordre que la base : suppressions, modifications, ajouts. */
const rang = (o: { id: number | null; supprimer: boolean }) => (o.supprimer ? 0 : o.id !== null ? 1 : 2);

/**
 * Lot 9.4a : tout ce qui a été modifié à l'écran part en une fois. Chaque valeur est contrôlée ici, sur ce
 * qui est lu en base ; une seule erreur et rien n'est écrit. L'écriture est une seule transaction, et la
 * base ajoute une ligne à l'historique par modification (quand, qui, quoi, avant, après).
 */
export async function enregistrerModifications(p: { auteur: string; operations: unknown; depots: DepotsReglages }): Promise<EtatEnregistrement> {
  const operations = lireOperations(p.operations);
  if (operations === null) return { statut: 'refuse', message: 'Saisie illisible, rien n’a été modifié : rechargez la page.', erreurs: {} };
  const de = <T extends Operation['type']>(type: T) => operations.filter((e): e is [string, De<T>] => e[1].type === type);
  try {
    const erreurs: Record<string, string> = {};
    const m: Modifications = {
      reglages: await reglages(de('reglage'), p.depots.reglages, erreurs),
      objectifs: await objectifs(de('objectif'), p.depots.objectifs, erreurs),
      objectifs_totaux: await objectifsTotaux(de('objectif_total'), p.depots.objectifs, erreurs),
      absences: await absences(de('absence'), p.depots.absences, erreurs),
      journees: await journees(de('journee'), p.depots.journees, erreurs),
    };
    const refusees = Object.keys(erreurs).length;
    if (refusees > 0) {
      return { statut: 'refuse', message: refusees === 1 ? 'Rien n’a été enregistré : corrigez la valeur signalée.' : `Rien n’a été enregistré : corrigez les ${refusees} valeurs signalées.`, erreurs };
    }
    const n = Object.keys(m.reglages).length + m.objectifs.length + m.objectifs_totaux.length + m.absences.length + m.journees.length;
    if (n === 0) return { statut: 'enregistre', message: 'Aucun changement à enregistrer.', erreurs: {} };
    await p.depots.reglages.enregistrer(p.auteur, m);
    return { statut: 'enregistre', message: n === 1 ? '1 modification enregistrée. Elle apparaît dans l’historique.' : `${n} modifications enregistrées. Elles apparaissent dans l’historique.`, erreurs: {} };
  } catch (erreur) {
    console.error(`réglages : enregistrement refusé : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    return { statut: 'refuse', message: 'La base n’a pas accepté l’enregistrement, rien n’a été modifié. Réessayez.', erreurs: {} };
  }
}

async function reglages(ops: [string, De<'reglage'>][], depot: DepotReglages, erreurs: Record<string, string>): Promise<Modifications['reglages']> {
  if (ops.length === 0) return {};
  const enBase = await depot.lire();
  const v = validerReglages(enBase, Object.fromEntries(ops.map(([, o]) => [o.cle, o.valeur])));
  for (const [cle, o] of ops) if (o.cle in v.erreurs) erreurs[cle] = v.erreurs[o.cle]!;
  const avant = new Map(enBase.map((r) => [r.cle, Number(r.valeur)]));
  return Object.fromEntries(Object.entries(v.valeurs).filter(([cle, valeur]) => avant.get(cle) !== valeur));
}

async function objectifs(ops: [string, De<'objectif'>][], depot: DepotObjectifs, erreurs: Record<string, string>): Promise<Modifications['objectifs']> {
  const mois = [...new Set(ops.map(([, o]) => o.mois))];
  const enBase = new Map(await Promise.all(mois.map(async (x) => [x, new Map((await depot.lister(x)).map((o) => [o.commercialRecordId, o.montant]))] as const)));
  const changes: Modifications['objectifs'] = [];
  for (const [cle, o] of ops) {
    const equipe = enBase.get(o.mois)!;
    const lu = lireObjectif(o.montant);
    if (!equipe.has(o.commercial)) erreurs[cle] = 'Personne introuvable dans l’équipe : rechargez la page.';
    else if ('erreur' in lu) erreurs[cle] = lu.erreur;
    else {
      const avant = equipe.get(o.commercial) ?? null;
      if (lu.montant !== (avant === null ? null : Number(avant))) changes.push({ commercial: o.commercial, mois: o.mois, montant: lu.montant });
    }
  }
  return changes;
}

/** Objectif mensuel total (C62) : mêmes bornes et mêmes messages qu'un objectif personnel. */
async function objectifsTotaux(ops: [string, De<'objectif_total'>][], depot: DepotObjectifs, erreurs: Record<string, string>): Promise<Modifications['objectifs_totaux']> {
  if (ops.length === 0) return [];
  const enBase = await depot.totaux(ops.map(([, o]) => o.mois).sort()[0]!);
  const changes: Modifications['objectifs_totaux'] = [];
  for (const [cle, o] of ops) {
    const lu = lireObjectif(o.montant);
    if ('erreur' in lu) erreurs[cle] = lu.erreur;
    else {
      const avant = enBase[o.mois] ?? null;
      if (lu.montant !== (avant === null ? null : Number(avant))) changes.push({ mois: o.mois, montant: lu.montant });
    }
  }
  return changes;
}

async function absences(ops: [string, De<'absence'>][], depot: DepotAbsences, erreurs: Record<string, string>): Promise<Modifications['absences']> {
  if (ops.length === 0) return [];
  const [commerciaux, enBase] = await Promise.all([depot.commerciaux(), depot.lister()]);
  const eligibles = commerciaux.map((c) => c.recordId);
  let etat: { id: number; commercialRecordId: string; du: string; au: string }[] = enBase;
  let provisoire = 0; // identifiants négatifs : ajouts du même envoi, comparés entre eux
  const changes: Modifications['absences'] = [];
  for (const [cle, o] of [...ops].sort((a, b) => rang(a[1]) - rang(b[1]))) {
    const existante = o.id === null ? undefined : etat.find((a) => a.id === o.id);
    if ((o.id !== null || o.supprimer) && !existante) {
      erreurs[cle] = 'Absence introuvable : rechargez la page.';
      continue;
    }
    if (o.supprimer) {
      etat = etat.filter((a) => a.id !== o.id);
      changes.push({ id: o.id, commercial: existante!.commercialRecordId, du: existante!.du, au: existante!.au, supprimer: true });
      continue;
    }
    // Le commercial d'une absence existante ne change pas.
    const commercial = existante?.commercialRecordId ?? o.commercial;
    const v = validerAbsence({ ...(o.id === null ? {} : { id: o.id }), commercial, du: o.du, au: o.au }, existante ? [commercial] : eligibles, etat);
    if (!v.ok) {
      erreurs[cle] = (v.erreurs.commercial ?? v.erreurs.du ?? v.erreurs.au)!;
      continue;
    }
    const inchangee = existante !== undefined && existante.du === o.du && existante.au === o.au;
    etat = [...etat.filter((a) => a.id !== o.id), { id: o.id ?? --provisoire, commercialRecordId: commercial, du: o.du, au: o.au }];
    if (!inchangee) changes.push({ id: o.id, commercial, du: o.du, au: o.au, supprimer: false });
  }
  return changes;
}

async function journees(ops: [string, De<'journee'>][], depot: DepotJournees, erreurs: Record<string, string>): Promise<Modifications['journees']> {
  if (ops.length === 0) return [];
  let etat = await depot.lister();
  let provisoire = 0;
  const changes: Modifications['journees'] = [];
  for (const [cle, o] of [...ops].sort((a, b) => rang(a[1]) - rang(b[1]))) {
    const existante = o.id === null ? undefined : etat.find((j) => j.id === o.id);
    if ((o.id !== null || o.supprimer) && !existante) {
      erreurs[cle] = 'Journée introuvable : rechargez la page.';
      continue;
    }
    if (o.supprimer) {
      etat = etat.filter((j) => j.id !== o.id);
      changes.push({ id: o.id, jour: existante!.jour, libelle: existante!.libelle, supprimer: true });
      continue;
    }
    const v = validerJournee({ ...(o.id === null ? {} : { id: o.id }), jour: o.jour, libelle: o.libelle }, etat);
    if (!v.ok) {
      erreurs[cle] = (v.erreurs.jour ?? v.erreurs.libelle)!;
      continue;
    }
    const inchangee = existante !== undefined && existante.jour === v.valeurs.jour && existante.libelle === v.valeurs.libelle;
    etat = [...etat.filter((j) => j.id !== o.id), { id: o.id ?? --provisoire, ...v.valeurs }];
    if (!inchangee) changes.push({ id: o.id, ...v.valeurs, supprimer: false });
  }
  return changes;
}
