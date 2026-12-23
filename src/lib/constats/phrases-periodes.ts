import { montant } from '../ca/lecteur.ts';
import { accorder } from '../format/accords.ts';
import { anneeCourante, formaterEuros, formaterHeure, formaterInstant, formaterJour } from '../format/affichage.ts';
import { heureParis } from '../temps/paris.ts';

import type { LigneConstat } from './phrases.ts';

/*
 * Phrases de Semaine en cours, Mois en cours et Historique (C39 à C41), écrites pour la directrice
 * commerciale. AUCUN calcul ni aucune décision ici : la base choisit le constat et donne chaque
 * valeur (constat_periode, constat_historique, disponibilite_n1).
 */
type Valeurs = Record<string, unknown>;
/** `accent` : le passage du titre à mettre en valeur, toujours contenu tel quel dans `titre`. */
export type Phrase = { titre: string; accent: string | null; suite: string | null };
export type DisponibiliteN1 = { couverture: string | null; semaines_a_partir_du: string | null; mois_a_partir_du: string | null };

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const midi = (jour: string) => new Date(`${jour}T12:00:00Z`);

const euros = (v: Valeurs, cle: string) => formaterEuros(montant(v[cle], cle));
const sansSigne = (v: Valeurs, cle: string) => euros(v, cle).replace(/^-/, '');

function texte(v: Valeurs, cle: string): string {
  const t = v[cle];
  if (typeof t !== 'string') throw new Error(`phrase : valeur « ${cle} » absente`);
  return t;
}

function entier(v: Valeurs, cle: string): number {
  const n = v[cle];
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new Error(`phrase : valeur « ${cle} » illisible`);
  return n;
}

function enRetard(v: Valeurs, annee: string): Phrase {
  const prochaine = formaterHeure(heureParis(new Date(texte(v, 'prochaine_mise_a_jour'))));
  return {
    titre: v.ventes_le === null ? 'Les ventes ne sont pas encore disponibles.' : `Les ventes ne sont pas à jour depuis le ${formaterInstant(new Date(texte(v, 'ventes_le')), annee)}.`,
    accent: null,
    suite: `Ne tirez pas de conclusion avant la prochaine mise à jour, vers ${prochaine}.`,
  };
}

/** Constat de la semaine ou du mois affiché. */
export function phrasePeriode({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante()): Phrase {
  const a = v.avancement as Valeurs;
  const mois = texte(a, 'periode') === 'mois';
  const nomMois = MOIS.format(midi(texte(a, 'debut')));
  const sujet = mois ? nomMois : 'la semaine';
  const duree = mois ? 'du mois' : 'de la semaine';
  switch (code) {
    case 'donnees_en_retard':
      return enRetard(v, annee);
    case 'objectif_atteint': {
      const plus = Number(a.depassement) > 0;
      return {
        titre: plus ? `L’objectif ${duree} est atteint, avec ${euros(a, 'depassement')} de plus.` : `L’objectif ${duree} est atteint.`,
        accent: plus ? `${euros(a, 'depassement')} de plus` : 'atteint',
        suite: `CA : ${euros(a, 'ca_equipe')}, pour un objectif de ${euros(a, 'objectif')}.`,
      };
    }
    case 'objectif_manque':
      return {
        titre: `L’objectif ${duree} n’a pas été atteint : il a manqué ${euros(a, 'reste_a_faire')}.`,
        accent: euros(a, 'reste_a_faire'),
        suite: `CA : ${euros(a, 'ca_equipe')}, pour un objectif de ${euros(a, 'objectif')}.`,
      };
    case 'sans_projection':
      return {
        titre: `CA ${duree} : ${euros(a, 'ca_equipe')}.`,
        accent: euros(a, 'ca_equipe'),
        suite: 'La projection sera disponible après un premier jour ouvré terminé.',
      };
    case 'sans_objectif': {
      const nb = entier(v, 'nb_objectifs_saisis');
      const finie = texte(a, 'fin') < texte(a, 'aujourdhui');
      return {
        titre: finie ? `CA ${duree} : ${euros(a, 'ca_equipe')}.` : `Au rythme actuel, ${sujet} finirait à ${euros(a, 'projection')}.`,
        accent: finie ? euros(a, 'ca_equipe') : euros(a, 'projection'),
        suite: `L’objectif ${duree} n’est pas encore disponible${mois ? ` : ${accorder(nb, 'objectif saisi', 'objectifs saisis')} sur ${entier(v, 'nb_personnes')}` : ''}.`,
      };
    }
    case 'projection_suffisante': {
      const avance = Number(a.avance) > 0;
      return {
        titre: `Au rythme actuel, ${sujet} finirait à ${euros(a, 'projection')}, ${avance ? `soit ${euros(a, 'avance')} au-dessus de l’objectif` : 'juste à l’objectif'}.`,
        accent: avance ? `${euros(a, 'avance')} au-dessus de l’objectif` : 'juste à l’objectif',
        suite: `Il reste ${euros(a, 'reste_a_faire')} à faire pour atteindre l’objectif de ${euros(a, 'objectif')}.`,
      };
    }
    case 'projection_insuffisante': {
      const suite = `Au rythme actuel, ${sujet} finirait à ${euros(a, 'projection')}, soit ${sansSigne(a, 'avance')} sous l’objectif.`;
      if (a.manque_par_jour === null) {
        return { titre: `Il manque ${euros(a, 'reste_a_faire')} pour atteindre l’objectif ${duree}.`, accent: euros(a, 'reste_a_faire'), suite: 'Il ne reste plus de jour ouvré après aujourd’hui.' };
      }
      const fin = formaterJour(texte(a, 'dernier_jour_ouvre'), annee);
      return entier(a, 'jours_ouvres_apres') === 1
        ? { titre: `Il manque ${euros(a, 'reste_a_faire')} d’ici au ${fin} pour atteindre l’objectif.`, accent: euros(a, 'reste_a_faire'), suite }
        : { titre: `Il manque ${euros(a, 'manque_par_jour')} par jour jusqu’au ${fin} pour atteindre l’objectif.`, accent: `${euros(a, 'manque_par_jour')} par jour`, suite };
    }
    default:
      throw new Error(`phrase : constat « ${code} » inconnu`);
  }
}

/** Constat de l'Historique : la dernière semaine terminée face à l'objectif. */
export function phraseHistorique({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante()): Phrase {
  if (code === 'donnees_en_retard') return enRetard(v, annee);
  if (code === 'sans_donnee') return { titre: 'Aucune semaine complète à montrer pour l’instant.', accent: null, suite: null };
  const semaine = `La semaine du ${formaterJour(texte(v, 'lundi'), annee)} au ${formaterJour(texte(v, 'dimanche'), annee)}`;
  switch (code) {
    case 'objectif_atteint':
      return { titre: `${semaine} a atteint l’objectif : ${euros(v, 'ca')}.`, accent: euros(v, 'ca'), suite: `Objectif de la semaine : ${euros(v, 'objectif')}.` };
    case 'objectif_manque':
      return { titre: `${semaine} a fini ${euros(v, 'manque')} sous l’objectif.`, accent: `${euros(v, 'manque')} sous l’objectif`, suite: `CA : ${euros(v, 'ca')}, pour un objectif de ${euros(v, 'objectif')}.` };
    default:
      throw new Error(`phrase : constat « ${code} » inconnu`);
  }
}

/** Pourquoi la comparaison avec l'an dernier manque, et à partir de quand elle sera là. */
export function raisonN1(d: DisponibiliteN1, periode: 'semaine' | 'mois', annee: string = anneeCourante()): string {
  const debut = periode === 'mois' ? d.mois_a_partir_du : d.semaines_a_partir_du;
  if (d.couverture === null || debut === null) return 'Comparaison avec l’an dernier pas encore disponible.';
  const quand = periode === 'mois' ? `de ${MOIS_ANNEE.format(midi(debut))}` : `du ${formaterJour(debut, annee)}`;
  return `Comparaison avec l’an dernier disponible à partir ${quand} : les ventes ne sont complètes que depuis ${MOIS_ANNEE.format(midi(d.couverture))}.`;
}

/**
 * Note de saisonnalité (brief) : décembre et janvier seulement, sans date d'ouverture des budgets
 * (elle n'est pas connue). `debutMois` : premier jour du mois affiché ; null pour l'Historique, qui
 * couvre toute l'année.
 */
export function noteSaisonnalite(debutMois: string | null, n1Disponible: boolean): string | null {
  if (debutMois !== null && !['12', '01'].includes(debutMois.slice(5, 7))) return null;
  const constat = 'L’ouverture des budgets DPC gonfle décembre et janvier.';
  return n1Disponible
    ? `${constat} Comparez plutôt à la même période de l’an dernier qu’au mois précédent.`
    : `${constat} Comparez avec prudence au mois précédent : la même période de l’an dernier est plus parlante, mais elle n’est pas encore disponible.`;
}
