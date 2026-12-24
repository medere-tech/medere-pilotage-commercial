import { anneeCourante, formaterEuros, formaterHeure, formaterJour, formaterReglage } from '@/lib/format/affichage';

import { montant } from '../ca/lecteur';

import type { AbsenceJournal, JourneeJournal, LigneJournalReglage, ObjectifJournal } from './depot-reglages';
import { champDuReglage, valeurFormulaire } from './validation';

const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

const SINGULIERS: Record<string, string> = { jours: 'jour', 'jours ouvrés': 'jour ouvré', heures: 'heure', secondes: 'seconde', contacts: 'contact' };

/** Valeur lisible d'un réglage (journal, page Alertes) : « 9 h 00 », « dimanche 01/02 », ou nombre et unité. Mise en forme seule. */
export function afficherValeurReglage(valeur: string, unite: string): string {
  const champ = champDuReglage({ unite });
  if (champ?.type === 'time') return formaterHeure(valeurFormulaire({ valeur, unite }));
  if (champ?.type === 'date') return formaterJour(valeurFormulaire({ valeur, unite }));
  if (unite === 'euros') return formaterEuros(valeur);
  if (Number(valeur) === 1 && unite in SINGULIERS) return `1 ${SINGULIERS[unite]}`;
  return `${formaterReglage(valeur)} ${champ?.type === 'number' ? champ.suffixe : unite}`.trim();
}

/**
 * Avant et après d'une ligne du journal : valeur d'un réglage, « du lundi 21/12 au mardi 22/12 »
 * pour une absence, « jeudi 17/12, libellé » pour une journée spéciale, « janvier 2027 : 1 000,00 € »
 * pour un objectif mensuel ; « aucune » ou « aucun » quand il n'y a rien (ajout, suppression).
 */
export function afficherJournal(l: LigneJournalReglage, annee: string = anneeCourante()): { avant: string; apres: string } {
  const periode = (x: AbsenceJournal | null) => (x ? `du ${formaterJour(x.du, annee)} au ${formaterJour(x.au, annee)}` : 'aucune');
  const journee = (x: JourneeJournal | null) => (x ? `${formaterJour(x.jour, annee)}, ${x.libelle}` : 'aucune');
  const objectif = (x: ObjectifJournal | null) => (x ? `${MOIS_ANNEE.format(new Date(`${x.mois}T12:00:00Z`))} : ${formaterEuros(montant(x.montant, 'objectif mensuel'))}` : 'aucun');
  if (l.objet === 'objectif') return { avant: objectif(l.objectifAvant), apres: objectif(l.objectifApres) };
  if (l.objet === 'absence') return { avant: periode(l.absenceAvant), apres: periode(l.absenceApres) };
  if (l.objet === 'journee') return { avant: journee(l.journeeAvant), apres: journee(l.journeeApres) };
  return { avant: afficherValeurReglage(l.ancienneValeur ?? '', l.unite), apres: afficherValeurReglage(l.nouvelleValeur ?? '', l.unite) };
}
