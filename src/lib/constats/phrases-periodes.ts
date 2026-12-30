import { montant } from '../ca/lecteur.ts';
import { accorder } from '../format/accords.ts';
import { anneeCourante, formaterEcartPct, formaterEuros, formaterEurosRonds, formaterHeure, formaterInstant, formaterJour, formaterPct } from '../format/affichage.ts';
import { enumerer } from '../format/noms.ts';
import { heureParis } from '../temps/paris.ts';

import { CA_TOTAL, eurosTitre, joindre, phraseTotal, type LigneConstat, type Phrase } from './phrases.ts';

/*
 * Phrases de Semaine en cours, Mois en cours et Historique (C39 à C41), écrites pour la directrice
 * commerciale. AUCUN calcul ni aucune décision ici : la base choisit le constat et donne chaque
 * valeur (constat_periode, constat_historique, disponibilite_n1).
 */
type Valeurs = Record<string, unknown>;
export type DisponibiliteN1 = { couverture: string | null; semaines_a_partir_du: string | null; mois_a_partir_du: string | null };

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const midi = (jour: string) => new Date(`${jour}T12:00:00Z`);

const euros = (v: Valeurs, cle: string) => formaterEuros(montant(v[cle], cle));
const sansSigne = (v: Valeurs, cle: string) => euros(v, cle).replace(/^\u2212/, '');
const SEMAINE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long' });
const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const jourSeul = (jour: string) => SEMAINE.format(midi(jour));

/** Ce que l'écran affiche déjà et que la phrase peut citer : jours ouvrés qui restent, fériés, écart avec le mois précédent, CA de toutes les ventes. */
export type Contexte = { joursRestants?: string[]; feries?: string[]; precedent?: { debut: string; ecartPct: string; ecartTotalPct?: string | null } | null; total?: string | null };

/** « lundi et mardi » : trois jours au plus, au-delà la liste ne se lit plus. */
export const nommerJours = (jours: readonly string[]): string => enumerer(jours.map(jourSeul));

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
export function phrasePeriode({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante(), contexte: Contexte = {}): Phrase {
  const a = v.avancement as Valeurs;
  const mois = texte(a, 'periode') === 'mois';
  const nomMois = MOIS.format(midi(texte(a, 'debut')));
  const sujet = mois ? nomMois : 'la semaine';
  const duree = mois ? 'du mois' : 'de la semaine';
  const total = phraseTotal(contexte.total ?? null);
  switch (code) {
    case 'donnees_en_retard':
      return enRetard(v, annee);
    case 'objectif_atteint': {
      const plus = Number(a.depassement) > 0;
      return {
        titre: plus ? `L’objectif ${duree} est atteint, avec ${euros(a, 'depassement')} de plus.` : `L’objectif ${duree} est atteint.`,
        accent: plus ? `${euros(a, 'depassement')} de plus` : 'atteint',
        suite: joindre(`CA : ${euros(a, 'ca_equipe')}, pour un objectif de ${euros(a, 'objectif')}.`, total),
      };
    }
    case 'objectif_manque':
      return {
        titre: `L’objectif ${duree} n’a pas été atteint : il a manqué ${euros(a, 'reste_a_faire')}.`,
        accent: euros(a, 'reste_a_faire'),
        suite: joindre(`CA : ${euros(a, 'ca_equipe')}, pour un objectif de ${euros(a, 'objectif')}.`, total),
      };
    case 'sans_projection':
      return {
        titre: `CA ${duree} : ${euros(a, 'ca_equipe')}.`,
        accent: euros(a, 'ca_equipe'),
        suite: joindre(total, 'La projection sera disponible après un premier jour ouvré terminé.'),
      };
    case 'sans_objectif': {
      const nb = entier(v, 'nb_objectifs_saisis');
      const finie = texte(a, 'fin') < texte(a, 'aujourdhui');
      return {
        titre: finie ? `CA ${duree} : ${euros(a, 'ca_equipe')}.` : `Au rythme actuel, ${sujet} finirait à ${euros(a, 'projection')}.`,
        accent: finie ? euros(a, 'ca_equipe') : euros(a, 'projection'),
        suite: joindre(finie ? total : null, `L’objectif ${duree} n’est pas encore disponible${mois ? ` : ${accorder(nb, 'objectif saisi', 'objectifs saisis')} sur ${entier(v, 'nb_personnes')}` : ''}.`),
      };
    }
    case 'projection_suffisante':
      if (mois || a.manque_par_jour === null) {
        const avance = Number(a.avance) > 0 ? `${eurosTitre(a, 'avance')} au-dessus de l’objectif` : 'juste à l’objectif';
        const fin = eurosTitre(a, 'projection');
        return { titre: `${mois ? majuscule(nomMois) : 'La semaine'} finirait à ${fin}, ${avance}.`, accent: fin, suite: face(contexte) ?? `Il reste ${euros(a, 'reste_a_faire')} à faire pour atteindre l’objectif de ${formaterEurosRonds(montant(a.objectif, 'objectif'))}.` };
      }
      return ilManque(a, `Au rythme actuel, la semaine finirait à ${euros(a, 'projection')}${Number(a.avance) > 0 ? `, soit ${euros(a, 'avance')} au-dessus de l’objectif` : ', juste à l’objectif'}.`, contexte, annee);
    case 'projection_insuffisante': {
      const suite = `Au rythme actuel, ${sujet} finirait à ${euros(a, 'projection')}, soit ${sansSigne(a, 'avance')} sous l’objectif.`;
      if (a.manque_par_jour === null) {
        return { titre: `Il manque ${euros(a, 'reste_a_faire')} pour atteindre l’objectif ${duree}.`, accent: euros(a, 'reste_a_faire'), suite: 'Il ne reste plus de jour ouvré après aujourd’hui.' };
      }
      return ilManque(a, suite, contexte, annee);
    }
    default:
      throw new Error(`phrase : constat « ${code} » inconnu`);
  }
}

/** Le mois face au précédent (C15), tel qu'affiché dans « Comparaisons à date équivalente ». */
function face({ precedent }: Contexte): string | null {
  if (!precedent) return null;
  const pct = Number(precedent.ecartPct);
  const mois = MOIS.format(midi(precedent.debut));
  const equipe = pct === 0 ? `Le mois est au niveau de ${mois}, à date équivalente.` : `Le mois ${pct > 0 ? 'progresse' : 'recule'} de ${formaterPct(precedent.ecartPct.replace(/^-/, ''))} face à ${mois}, à date équivalente.`;
  return joindre(equipe, precedent.ecartTotalPct ? `${CA_TOTAL} : ${formaterEcartPct(precedent.ecartTotalPct)}.` : null);
}

/** Ce qu'il manque par jour (C28), avec les jours nommés s'ils sont trois au plus, et le férié de la semaine. */
function ilManque(a: Valeurs, suite: string, { joursRestants = [], feries = [] }: Contexte, annee: string): Phrase {
  const fin = formaterJour(texte(a, 'dernier_jour_ouvre'), annee);
  const apres = entier(a, 'jours_ouvres_apres');
  const ferie = feries.length === 0 ? '' : ` ${majuscule(enumerer(feries.map((j) => formaterJour(j, annee))))} ${feries.length > 1 ? 'sont fériés' : 'est férié'} : il reste ${accorder(apres, 'jour ouvré', 'jours ouvrés')} après aujourd’hui.`;
  if (apres === 1) return { titre: `Il manque ${euros(a, 'reste_a_faire')} d’ici au ${fin} pour atteindre l’objectif.`, accent: euros(a, 'reste_a_faire'), suite: suite + ferie };
  const quand = joursRestants.length > 0 && joursRestants.length <= 3 ? nommerJours(joursRestants) : `jusqu’au ${fin}`;
  const accent = `${euros(a, 'manque_par_jour')} par jour`;
  // Téléphone (maquette T_Semaine) : la même phrase, plus courte.
  return { titre: `Il manque ${accent} ${quand} pour atteindre l’objectif.`, accent, suite: suite + ferie, court: { titre: `Il manque ${accent} ${quand}.`, accent, suite: suite + ferie } };
}

/** Constat de l'Historique : la dernière semaine terminée face à l'objectif. */
export function phraseHistorique({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante(), total: string | null = null): Phrase {
  if (code === 'donnees_en_retard') return enRetard(v, annee);
  if (code === 'sans_donnee') return { titre: 'Aucune semaine complète à montrer pour l’instant.', accent: null, suite: null };
  const semaine = `La semaine du ${formaterJour(texte(v, 'lundi'), annee)} au ${formaterJour(texte(v, 'dimanche'), annee)}`;
  switch (code) {
    case 'objectif_atteint':
      return { titre: `${semaine} a atteint l’objectif : ${euros(v, 'ca')}.`, accent: euros(v, 'ca'), suite: joindre(`Objectif de la semaine : ${euros(v, 'objectif')}.`, phraseTotal(total)) };
    case 'objectif_manque':
      return { titre: `${semaine} a fini ${euros(v, 'manque')} sous l’objectif.`, accent: `${euros(v, 'manque')} sous l’objectif`, suite: joindre(`CA : ${euros(v, 'ca')}, pour un objectif de ${euros(v, 'objectif')}.`, phraseTotal(total)) };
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

/** Sous l'état « pas encore disponible » d'une comparaison avec l'an dernier : pourquoi il ne faut pas la montrer. */
export const raisonFausse = (d: DisponibiliteN1): string | null => (d.couverture === null ? null : `Les ventes d’avant ${MOIS_ANNEE.format(midi(d.couverture))} ne sont pas complètes. Une comparaison serait fausse.`);

/**
 * Note de saisonnalité (brief) : décembre et janvier seulement, sans date d'ouverture des budgets
 * (elle n'est pas connue). `debutMois` : premier jour du mois affiché ; null pour l'Historique, qui
 * couvre toute l'année.
 */
export function noteSaisonnalite(debutMois: string | null, n1Disponible: boolean): string | null {
  if (debutMois !== null && !['12', '01'].includes(debutMois.slice(5, 7))) return null;
  const constat = 'L’ouverture des budgets DPC gonfle décembre et janvier.';
  return n1Disponible
    ? `${constat} L’an dernier est donc la bonne référence.`
    : `${constat} Comparez avec prudence au mois précédent : la même période de l’an dernier est plus parlante, mais elle n’est pas encore disponible.`;
}
