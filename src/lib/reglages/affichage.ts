import { anneeCourante, formaterEuros, formaterEurosRonds, formaterHeure, formaterJour, formaterReglage } from '@/lib/format/affichage';

import { montant } from '../ca/lecteur';
import { nomsCourts } from '../format/noms';

import type { AbsenceJournal, JourneeJournal, LigneJournalReglage, ObjectifJournal } from './depot-reglages';
import { LIBELLES } from './libelles';
import { champDuReglage, valeurFormulaire } from './validation';

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });

/** « 2027-01-01 » → « janvier 2027 » ; l'année n'est écrite que si ce n'est pas l'année en cours. */
export function nomMois(mois: string, annee: string = anneeCourante()): string {
  const nom = MOIS.format(new Date(`${mois}T12:00:00Z`));
  return mois.slice(0, 4) === annee ? nom : `${nom} ${mois.slice(0, 4)}`;
}
const deMois = (mois: string): string => `${/^[aeiou]/.test(nomMois(mois)) ? 'd’' : 'de '}${nomMois(mois)}`;
/** « Objectif de décembre, Karim », « Objectif d’avril, Karim ». */
export const libelleObjectif = (mois: string, nom: string): string => `Objectif ${deMois(mois)}, ${nom}`;

/** « Objectif mensuel total de décembre ». */
export const libelleObjectifTotal = (mois: string): string => `Objectif mensuel total ${deMois(mois)}`;

/** Montant d'un objectif : sans centimes quand il est rond, comme dans la maquette. */
export const formaterObjectif = (valeur: string): string => (/\.00$/.test(valeur) ? formaterEurosRonds(valeur) : formaterEuros(valeur));
export const periodeAbsence = (x: { du: string; au: string }, annee?: string): string => `du ${formaterJour(x.du, annee)} au ${formaterJour(x.au, annee)}`;
export const texteJournee = (x: { jour: string; libelle: string }, annee?: string): string => `${formaterJour(x.jour, annee)}, ${x.libelle}`;

const SINGULIERS: Record<string, string> = { jours: 'jour', 'jours ouvrés': 'jour ouvré', heures: 'heure', secondes: 'seconde', contacts: 'contact' };

/** Valeur lisible d'un réglage (journal, page Alertes) : « 9 h 00 », « dimanche 01/02 », ou nombre et unité. Mise en forme seule. */
export function afficherValeurReglage(valeur: string, unite: string): string {
  const champ = champDuReglage({ unite });
  if (champ?.type === 'time') return formaterHeure(valeurFormulaire({ valeur, unite }));
  if (champ?.type === 'date') return formaterJour(valeurFormulaire({ valeur, unite }));
  if (unite === 'euros') return formaterObjectif(valeur);
  if (Number(valeur) === 1 && unite in SINGULIERS) return `1 ${SINGULIERS[unite]}`;
  return `${formaterReglage(valeur)} ${champ?.type === 'number' ? champ.suffixe : unite}`.trim();
}

/** Avant et après d'une ligne du journal ; « aucune » ou « aucun » quand il n'y a rien (ajout, suppression). */
export function afficherJournal(l: LigneJournalReglage, annee: string = anneeCourante()): { avant: string; apres: string } {
  const absence = (x: AbsenceJournal | null) => (x ? periodeAbsence(x, annee) : 'aucune');
  const journee = (x: JourneeJournal | null) => (x ? texteJournee(x, annee) : 'aucune');
  const objectif = (x: ObjectifJournal | null) => (x ? formaterObjectif(montant(x.montant, 'objectif mensuel')) : 'aucun');
  if (l.objet === 'objectif' || l.objet === 'objectif_total') return { avant: objectif(l.objectifAvant), apres: objectif(l.objectifApres) };
  if (l.objet === 'absence') return { avant: absence(l.absenceAvant), apres: absence(l.absenceApres) };
  if (l.objet === 'journee') return { avant: journee(l.journeeAvant), apres: journee(l.journeeApres) };
  return { avant: afficherValeurReglage(l.ancienneValeur ?? '', l.unite), apres: afficherValeurReglage(l.nouvelleValeur ?? '', l.unite) };
}

/** Ce qui a été modifié, en mots courts : « Objectif de décembre, Léa », « Absence, Sophie ». `noms` : l'équipe, pour n'écrire que le prénom. */
export function libelleJournal(l: LigneJournalReglage, noms: readonly (string | null)[]): string {
  if (l.objet === 'objectif_total') return libelleObjectifTotal((l.objectifApres ?? l.objectifAvant)!.mois);
  // La base écrit « Absence : <nom> » et « Objectif du mois : <nom> ».
  const nom = nomsCourts(noms)(l.libelle.slice(l.libelle.indexOf(' : ') + 3));
  if (l.objet === 'absence') return `Absence, ${nom}`;
  if (l.objet === 'objectif') return libelleObjectif((l.objectifApres ?? l.objectifAvant)!.mois, nom);
  return l.objet === 'reglage' ? (LIBELLES[l.cle] ?? l.libelle) : l.libelle;
}
