import type { Journee } from '../journees/validation';
import type { Objectif } from '../objectifs/validation';

import { afficherValeurReglage, formaterObjectif, libelleObjectif, libelleObjectifTotal, periodeAbsence, texteJournee } from './affichage';
import { LIBELLES } from './libelles';
import type { Operation } from './modifications';
import { convertir, lireNombre, valeurFormulaire, type Reglage } from './validation';

/**
 * Brouillon de l'écran Réglages (lot 9.4a) : ce qui a été saisi et pas encore enregistré. Rien ici n'écrit
 * ni ne contrôle les bornes ; le serveur le fait (src/lib/reglages/modifications.ts).
 */
export type Entree = { operation: Operation; libelle: string; avant: string; apres: string; change: boolean };
export type Brouillon = Record<string, Entree>;

const deuxDecimales = (n: number) => n.toFixed(2);
const brut = (saisie: string) => `« ${saisie.trim()} »`;

/** Ce qui sera envoyé : une valeur remise comme avant ne compte pas. */
export const modifications = (b: Brouillon): [string, Entree][] => Object.entries(b).filter(([, e]) => e.change);

/** « Objectif de décembre, Karim : 7 000 € devient 6 500 €. » */
export const phrase = (e: Entree): string => `${e.libelle} : ${e.avant} devient ${e.apres}.`;

/** Valeur du champ : « 13 000 », « 5,5 », « 09:00 ». */
export function saisieReglage(r: Pick<Reglage, 'valeur' | 'unite'>): string {
  return r.unite === 'euros' ? saisieMontant(r.valeur) : valeurFormulaire(r).replace('.', ',');
}
export const saisieMontant = (montant: string | null): string => (montant === null ? '' : formaterObjectif(montant).replace(/\s€$/, ''));

export const cleReglage = (cle: string) => `reglage:${cle}`;
export function entreeReglage(r: Reglage, saisie: string): Entree {
  const valeur = convertir(r.unite, saisie);
  return {
    operation: { type: 'reglage', cle: r.cle, valeur: saisie },
    libelle: LIBELLES[r.cle] ?? r.libelle,
    avant: afficherValeurReglage(r.valeur, r.unite),
    apres: valeur !== null ? afficherValeurReglage(deuxDecimales(valeur), r.unite) : saisie.trim() === '' ? 'vide' : brut(saisie),
    change: valeur !== Number(r.valeur),
  };
}

export const cleObjectif = (mois: string, commercial: string) => `objectif:${mois}:${commercial}`;
export function entreeObjectif(mois: string, o: Objectif, saisie: string, nom: string): Entree {
  return { operation: { type: 'objectif', mois, commercial: o.commercialRecordId, montant: saisie }, libelle: libelleObjectif(mois, nom), ...avantApres(o.montant, saisie) };
}
function avantApres(montant: string | null, saisie: string): Pick<Entree, 'avant' | 'apres' | 'change'> {
  const vide = saisie.trim() === '';
  const valeur = lireNombre(saisie);
  return {
    avant: montant === null ? 'aucun' : formaterObjectif(montant),
    apres: vide ? 'aucun' : valeur !== null ? formaterObjectif(deuxDecimales(valeur)) : brut(saisie),
    change: vide ? montant !== null : montant === null || valeur !== Number(montant),
  };
}

/** Objectif mensuel total (C62) : un montant par mois. */
export const cleObjectifTotal = (mois: string) => `objectif_total:${mois}`;
export function entreeObjectifTotal(mois: string, montant: string | null, saisie: string): Entree {
  return { operation: { type: 'objectif_total', mois, montant: saisie }, libelle: libelleObjectifTotal(mois), ...avantApres(montant, saisie) };
}
export function montantTotalAffiche(b: Brouillon, mois: string, totaux: Record<string, string>): string {
  const op = b[cleObjectifTotal(mois)]?.operation;
  return op?.type === 'objectif_total' ? op.montant : saisieMontant(totaux[mois] ?? null);
}

/** Texte du champ d'un objectif : la saisie en cours, sinon le montant enregistré. */
export function montantAffiche(b: Brouillon, mois: string, o: Objectif): string {
  const op = b[cleObjectif(mois, o.commercialRecordId)]?.operation;
  return op?.type === 'objectif' ? op.montant : saisieMontant(o.montant);
}

/** « Reprendre ces objectifs » : les montants affichés d'un mois vont dans le brouillon d'un autre. Rien n'est écrit ; un champ vide ou illisible n'efface rien. */
export function reprendre(b: Brouillon, source: string, objectifsSource: readonly Objectif[], cible: string, objectifsCible: readonly Objectif[], nomCourt: (nom: string) => string, totaux: Record<string, string> | null = null): Brouillon {
  const apres = { ...b };
  const total = totaux === null ? '' : montantTotalAffiche(b, source, totaux);
  if (lireNombre(total) !== null) apres[cleObjectifTotal(cible)] = entreeObjectifTotal(cible, totaux?.[cible] ?? null, total);
  for (const o of objectifsSource) {
    const montant = montantAffiche(b, source, o);
    const destination = objectifsCible.find((c) => c.commercialRecordId === o.commercialRecordId);
    if (lireNombre(montant) === null || !destination) continue;
    apres[cleObjectif(cible, o.commercialRecordId)] = entreeObjectif(cible, destination, montant, nomCourt(o.nom ?? 'Sans nom'));
  }
  return apres;
}

/** Somme des montants affichés, au centime ; null tant qu'il en manque un ou qu'un montant est illisible. */
export function totalObjectifs(saisies: readonly string[]): { total: string | null; nbSaisis: number } {
  const montants = saisies.map(lireNombre).filter((n): n is number => n !== null);
  const complet = saisies.length > 0 && montants.length === saisies.length;
  const centimes = montants.reduce((somme, n) => somme + Math.round(n * 100), 0);
  return { total: complet ? deuxDecimales(centimes / 100) : null, nbSaisis: montants.length };
}

export type AbsenceSaisie = { id: number | null; commercialRecordId: string; nom: string | null; du: string; au: string };
export type Attente = 'ajout' | 'modification' | 'suppression' | null;

export function entreeAbsence(a: AbsenceSaisie, avant: AbsenceSaisie | null, supprimer = false): Entree {
  return {
    operation: { type: 'absence', id: a.id, commercial: a.commercialRecordId, du: a.du, au: a.au, supprimer },
    libelle: `Absence, ${a.nom ?? 'sans nom'}`,
    avant: avant ? periodeAbsence(avant) : 'aucune',
    apres: supprimer ? 'aucune' : a.du && a.au ? periodeAbsence(a) : 'dates incomplètes',
    change: supprimer || avant === null || avant.du !== a.du || avant.au !== a.au,
  };
}

export type JourneeSaisie = Omit<Journee, 'id'> & { id: number | null };
export function entreeJournee(j: JourneeSaisie, avant: JourneeSaisie | null, supprimer = false): Entree {
  return {
    operation: { type: 'journee', id: j.id, jour: j.jour, libelle: j.libelle, supprimer },
    libelle: 'Journée spéciale',
    avant: avant ? texteJournee(avant) : 'aucune',
    apres: supprimer ? 'aucune' : j.jour ? texteJournee(j) : 'date incomplète',
    change: supprimer || avant === null || avant.jour !== j.jour || avant.libelle !== j.libelle.trim(),
  };
}

const attenteDe = (e: Entree | undefined, supprimer: boolean): Attente => (!e?.change ? null : supprimer ? 'suppression' : 'modification');

/** Absences à montrer : les ajouts en attente d'abord, puis celles de la base avec leurs dates en cours de saisie. */
export function absencesAffichees<T extends AbsenceSaisie>(enBase: readonly T[], b: Brouillon): (AbsenceSaisie & { cle: string; attente: Attente; origine: T | null })[] {
  const ajouts = Object.entries(b).flatMap(([cle, e]) => {
    const o = e.operation;
    if (o.type !== 'absence' || o.id !== null) return [];
    return [{ id: null, commercialRecordId: o.commercial, nom: e.libelle.replace('Absence, ', ''), du: o.du, au: o.au, cle, attente: 'ajout' as const, origine: null }];
  });
  return [
    ...ajouts,
    ...enBase.map((a) => {
      const cle = `absence:${a.id}`;
      const o = b[cle]?.operation;
      const saisie = o?.type === 'absence' ? o : null;
      return { id: a.id, commercialRecordId: a.commercialRecordId, nom: a.nom, du: saisie?.du ?? a.du, au: saisie?.au ?? a.au, cle, attente: attenteDe(b[cle], saisie?.supprimer ?? false), origine: a };
    }),
  ];
}

export function journeesAffichees(enBase: readonly Journee[], b: Brouillon): (JourneeSaisie & { cle: string; attente: Attente; origine: Journee | null })[] {
  const ajouts = Object.entries(b).flatMap(([cle, { operation: o }]) =>
    o.type === 'journee' && o.id === null ? [{ id: null, jour: o.jour, libelle: o.libelle, cle, attente: 'ajout' as const, origine: null }] : [],
  );
  return [
    ...ajouts,
    ...enBase.map((j) => {
      const cle = `journee:${j.id}`;
      const o = b[cle]?.operation;
      const saisie = o?.type === 'journee' ? o : null;
      return { id: j.id, jour: saisie?.jour ?? j.jour, libelle: saisie?.libelle ?? j.libelle, cle, attente: attenteDe(b[cle], saisie?.supprimer ?? false), origine: j };
    }),
  ];
}
