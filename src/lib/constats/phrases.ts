import { montant } from '../ca/lecteur.ts';
import { accorder } from '../format/accords.ts';
import type { Fraicheur, JourPrecedent } from '../aujourdhui/lecteur.ts';
import { anneeCourante, formaterDecimale, formaterEuros, formaterEurosRonds, formaterHeure, formaterInstant, formaterJour, formaterPct } from '../format/affichage.ts';
import { enumerer } from '../format/noms.ts';
import { heureParis, jourParis } from '../temps/paris.ts';

/*
 * Phrases de l'écran Aujourd'hui (C31, C32), écrites pour la directrice commerciale : le
 * chiffre, ce qu'il veut dire, puis quoi faire. AUCUN calcul ni aucune décision ici : la base
 * choisit le constat et donne chaque valeur (constat_aujourdhui, a_traiter, ce_qui_va_bien).
 */
type Valeurs = Record<string, unknown>;

export type LigneConstat = { code: string; valeurs: Valeurs };
export type LigneATraiter = { categorie: string; nom: string | null; retour: string | null; motifs: { regle: string; valeurs: Valeurs }[] };
export type LigneQuiVaBien = { fait: string; nom: string | null; valeurs: Valeurs };

/** `accent` : le passage du titre à mettre en valeur, contenu tel quel dans `titre`. `court` : la version du téléphone. */
export type Phrase = { titre: string; accent: string | null; suite: string | null; court?: { titre: string; accent: string | null; suite: string | null } };

const euros = (v: Valeurs, cle: string) => formaterEuros(montant(v[cle], cle));
/** Sans centimes et sans signe, comme les titres de la maquette ; sous 1 €, le montant exact plutôt que « 0 € ». */
export function eurosTitre(v: Valeurs, cle: string): string {
  const m = montant(v[cle], cle).replace(/^-/, '');
  return Number(m) < 1 ? formaterEuros(m) : formaterEurosRonds(m);
}

function entier(v: Valeurs, cle: string): number {
  const n = v[cle];
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new Error(`phrase : valeur « ${cle} » illisible`);
  return n;
}

function decimale(v: Valeurs, cle: string): string {
  const n = v[cle];
  if (typeof n !== 'number') throw new Error(`phrase : valeur « ${cle} » illisible`);
  return formaterDecimale(n.toFixed(1));
}

const pct = (v: Valeurs, cle: string) => `${decimale(v, cle)}\u00a0%`;

function texte(v: Valeurs, cle: string): string {
  const t = v[cle];
  if (typeof t !== 'string') throw new Error(`phrase : valeur « ${cle} » absente`);
  return t;
}

/** Nom du CA de toutes les ventes, partout où il accompagne celui de l'équipe (lot 9.8). */
export const CA_TOTAL = 'CA total (toutes les ventes)';
/** La phrase qui suit un CA de l'équipe : celui de toutes les ventes. Vide s'il n'a pas été lu. */
export const phraseTotal = (total: string | null): string => (total === null ? '' : `${CA_TOTAL} : ${formaterEuros(total)}.`);
/** Réunit des phrases, sans les vides. */
export const joindre = (...phrases: (string | null)[]): string | null => phrases.filter(Boolean).join(' ') || null;

/** CA de toutes les ventes, déjà lus par l'écran : cités après celui de l'équipe. */
export type Totaux = { jour: string | null; semaine: string | null };

/** Personnes nommées dans le constat : celles que la base dit « Décroche » ou « Atteint » pour la semaine (C37). */
export type Situations = { decrochent: string[]; atteints: string[] };

/** Trois noms au plus : au-delà, le nombre suffit, le tableau est juste en dessous. */
function situation(s: Situations): { decrochent: string | null; atteints: string | null } {
  const qui = (noms: string[]) => (noms.length > 3 ? `${noms.length} personnes` : enumerer(noms));
  return {
    decrochent: s.decrochent.length === 0 ? null : `${qui(s.decrochent)} ${s.decrochent.length > 1 ? 'décrochent' : 'décroche'}.`,
    atteints: s.atteints.length === 0 ? null : `${qui(s.atteints)} ${s.atteints.length > 1 ? 'ont déjà atteint leur' : 'a déjà atteint son'} objectif de la semaine.`,
  };
}

/** Un instant du jour : l'heure seule ; un autre jour : la date entière. */
const depuisQuand = (instant: string, jour: string, annee: string) => {
  const d = new Date(instant);
  return jourParis(d) === jour ? formaterHeure(heureParis(d)) : `le ${formaterInstant(d, annee)}`;
};

/**
 * Bandeau des données en retard (maquette) : ce qui manque, depuis quand, et ce qui reste juste. Rien si
 * tout est à jour. Ventes et devis viennent de la même lecture d'Airtable.
 */
export function phraseRetard(fraicheur: readonly Fraicheur[], jour: string, annee: string = anneeCourante()): Phrase | null {
  const retards = fraicheur.filter((f) => f.enRetard);
  if (retards.length === 0) return null;
  const appels = retards.find((f) => f.donnee === 'appels');
  const ventes = retards.find((f) => f.donnee !== 'appels');
  const quand = depuisQuand(retards[0]!.prochaineMiseAJour, jour, annee);
  const prochaine = quand.startsWith('le ') ? quand : `à ${quand}`;
  if (appels && ventes) {
    const suite = `Ne tirez pas de conclusion avant la prochaine mise à jour, ${prochaine}.`;
    const titre = 'Les ventes, les devis et les appels ne sont plus à jour.';
    return { titre, accent: null, suite, court: { titre, accent: null, suite } };
  }
  const [sujet, court, justes, attente] = appels
    ? ['Les appels', 'Appels', 'Le CA et les devis', 'Les heures d’appel, les durées et les alertes d’activité attendent']
    : ['Les ventes et les devis', 'Ventes et devis', 'Les appels', 'Le CA et les devis attendent'];
  const le = (appels ?? ventes)!.derniereMiseAJour;
  const depuis = le === null ? null : depuisQuand(le, jour, annee);
  return {
    titre: depuis === null ? `${sujet} ne sont pas encore disponibles.` : `${sujet} ne sont plus à jour depuis ${depuis}.`,
    accent: null,
    suite: `${justes} sont justes. ${attente} la prochaine mise à jour, ${prochaine}.`,
    court: {
      titre: depuis === null ? `${sujet} ne sont pas encore disponibles.` : `${court} arrêtés ${depuis.startsWith('le ') ? '' : 'à '}${depuis}.`,
      accent: null,
      suite: `${justes} sont justes. Prochaine mise à jour ${prochaine}.`,
    },
  };
}

/** Matin, avant le premier appel (maquette) : ce qui reste à faire. Null : le constat de la base reste seul. */
export function phraseMatin({ code, valeurs: v }: LigneConstat, veille: JourPrecedent | null, annee: string = anneeCourante()): Phrase | null {
  const a = v.avancement as Valeurs;
  if (code === 'donnees_en_retard' || a.objectif === null || !(Number(a.reste_a_faire) > 0) || !(Number(a.jours_ouvres_restants) > 0)) return null;
  return {
    titre: `Il reste ${euros(a, 'reste_a_faire')} à faire cette semaine, sur ${accorder(entier(a, 'jours_ouvres_restants'), 'jour ouvré', 'jours ouvrés')}.`,
    accent: euros(a, 'reste_a_faire'),
    suite: `Aucun appel pour l’instant.${veille === null ? '' : ` La journée du ${formaterJour(veille.jour, annee)} s’est terminée à ${formaterEuros(veille.caEquipe)}. ${phraseTotal(veille.caTotal)}`}`,
  };
}

/** Constat du jour (C32), choisi par la base. */
export function phraseConstat({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante(), personnes: Situations = { decrochent: [], atteints: [] }, totaux: Totaux = { jour: null, semaine: null }): Phrase {
  const a = v.avancement as Valeurs;
  const depuis = (cle: string) => formaterInstant(new Date(texte(v, cle)), annee);
  switch (code) {
    case 'donnees_en_retard': {
      const prochaine = formaterHeure(heureParis(new Date(texte(v, 'prochaine_mise_a_jour'))));
      if (v.ventes_en_retard === true && v.appels_en_retard === true) {
        return { titre: 'Les ventes, les devis et les appels ne sont pas à jour.', accent: null, suite: `Ne tirez pas de conclusion avant la prochaine mise à jour, vers ${prochaine}.` };
      }
      const [sujet, cle, reste] = v.ventes_en_retard === true ? ['Les ventes et les devis', 'ventes_le', 'Les appels'] : ['Les appels', 'appels_le', 'Le CA et les devis'];
      return {
        titre: v[cle!] === null ? `${sujet} ne sont pas encore disponibles.` : `${sujet} ne sont pas à jour depuis le ${depuis(cle!)}.`,
        accent: null,
        suite: `${reste} sont justes. Prochaine mise à jour vers ${prochaine}.`,
      };
    }
    case 'objectif_atteint':
      return {
        titre: Number(a.depassement) > 0 ? `L’objectif de la semaine est atteint, avec ${eurosTitre(a, 'depassement')} de plus.` : 'L’objectif de la semaine est atteint.',
        accent: Number(a.depassement) > 0 ? `${eurosTitre(a, 'depassement')} de plus` : 'atteint',
        suite: joindre(`CA de la semaine : ${euros(a, 'ca_equipe')}, pour un objectif de ${eurosTitre(a, 'objectif')}.`, phraseTotal(totaux.semaine)),
      };
    case 'projection_suffisante': {
      const avance = Number(a.avance) > 0 ? `${eurosTitre(a, 'avance')} d’avance` : null;
      const titre = `La semaine tient son cap : ${avance ?? 'l’objectif serait atteint tout juste'} si le rythme se maintient.`;
      const accent = avance ?? 'atteint tout juste';
      const s = situation(personnes);
      const suite = [s.decrochent, s.atteints].filter((x) => x !== null).join(' ') || `Il reste ${euros(a, 'reste_a_faire')} à faire pour atteindre l’objectif de ${eurosTitre(a, 'objectif')}.`;
      return { titre, accent, suite, court: { titre, accent, suite: s.decrochent ?? suite } };
    }
    case 'projection_insuffisante': {
      if (entier(a, 'jours_ouvres_restants') === 0) {
        return { titre: `Il manque ${euros(a, 'reste_a_faire')} pour atteindre l’objectif de la semaine.`, accent: euros(a, 'reste_a_faire'), suite: 'Il ne reste plus de jour ouvré cette semaine.' };
      }
      const fin = formaterJour(texte(a, 'dernier_jour_ouvre'), annee);
      const apres = entier(a, 'jours_ouvres_apres');
      return {
        titre: `Au rythme actuel, la semaine finirait à ${eurosTitre(a, 'avance')} sous l’objectif.`,
        accent: `${eurosTitre(a, 'avance')} sous l’objectif`,
        suite:
          apres > 1
            ? `Pour l’atteindre, il faut ${euros(a, 'manque_par_jour')} par jour ouvré, de demain au ${fin}.`
            : `Pour l’atteindre, il faut encore ${euros(a, 'reste_a_faire')} ${apres === 1 ? `d’ici au ${fin}` : 'aujourd’hui'}.`,
      };
    }
    case 'ca_du_jour':
      return {
        titre: `CA du jour : ${euros(v, 'ca_jour')}.`,
        accent: euros(v, 'ca_jour'),
        suite: joindre(phraseTotal(totaux.jour), a.objectif === null ? null : `Il reste ${euros(a, 'reste_a_faire')} à faire cette semaine, sur ${accorder(entier(a, 'jours_ouvres_restants'), 'jour ouvré', 'jours ouvrés')}.`),
      };
    default:
      throw new Error(`phrase : constat « ${code} » inconnu`);
  }
}

const ETIQUETTES: Record<string, string> = { urgent: 'Urgent', a_relancer: 'À relancer', non_verifie: 'Non vérifié' };

/** Où en est la personne, d'après la base (C37) : CA de la semaine, part de ses objectifs de la semaine et du mois. */
export type SemainePersonne = { ca: string; semainePct: string | null; moisPct: string | null };

/** Un motif : son titre quand il vient en premier, sa phrase quand il complète un autre. */
function motif(regle: string, v: Valeurs, qui: string, annee: string, semaine: SemainePersonne | null): { titre: string; precision: string; complement: string; court?: string } {
  const jour = () => formaterJour(texte(v, 'jour'), annee);
  switch (regle) {
    case 'jours_sans_vente': {
      const duree = accorder(entier(v, 'nb_jours'), 'jour ouvré', 'jours ouvrés');
      if (v.derniere_vente === null) return { titre: `${qui} n’a rien vendu depuis ${duree}`, precision: 'Aucune vente retrouvée dans l’historique.', complement: '', court: 'Aucune vente retrouvée dans l’historique' };
      // La base ne regarde que les jours ouvrés : une vente du week-end ne doit pas rendre la phrase fausse.
      const complets = `${accorder(entier(v, 'nb_jours'), 'jour ouvré complet', 'jours ouvrés complets')} sans vente.`;
      return { titre: `${qui} n’a rien vendu un jour ouvré depuis ${formaterJour(texte(v, 'derniere_vente'), annee)}`, precision: complets, complement: complets, court: duree };
    }
    case 'premier_appel_tardif': {
      const heure = formaterHeure(texte(v, 'heure_premier_appel'));
      const limite = `L’heure limite est ${formaterHeure(texte(v, 'heure_limite'))}.`;
      const objectif = semaine?.semainePct ? `${formaterPct(semaine.semainePct)} de son objectif` : null;
      return {
        titre: `${qui} a passé son premier appel à ${heure} ${jour()}`,
        precision: objectif === null ? limite : `${formaterEuros(semaine!.ca)} cette semaine, soit ${objectif}${semaine!.moisPct === null ? '' : `, et ${formaterPct(semaine!.moisPct)} sur le mois`}.`,
        complement: `Premier appel à ${heure} le ${jour()}.`,
        court: objectif === null ? limite.slice(0, -1) : `${objectif} de la semaine`,
      };
    }
    case 'activite_en_baisse': {
      const appels = accorder(entier(v, 'nb_appels'), 'appel', 'appels');
      const moyenne = decimale(v, 'moyenne_appels');
      return { titre: `${qui} a passé ${appels} ${jour()}`, precision: `Sa moyenne est de ${moyenne} appels par jour.`, complement: `${appels} le ${jour()}, contre ${moyenne} en moyenne.`, court: `${moyenne} en moyenne` };
    }
    case 'devis_a_relancer': {
      const nb = entier(v, 'nb');
      const age = accorder(entier(v, 'anciennete_max_jours'), 'jour', 'jours');
      const precision = nb > 1 ? `${euros(v, 'montant')} au total, le plus ancien date de ${age}.` : `${euros(v, 'montant')}, créé il y a ${age}.`;
      return { titre: `${nb} devis ${nb > 1 ? 'attendent' : 'attend'} une signature depuis plus de ${accorder(entier(v, 'seuil_jours'), 'jour', 'jours')}`, precision, complement: precision, court: `${euros(v, 'montant')}${nb > 1 ? ' au total' : ''}` };
    }
    case 'ventes_en_retard':
      return { titre: 'Les jours sans vente et les devis à relancer', precision: 'Les ventes ne sont pas à jour.', complement: '' };
    case 'appels_en_retard':
      return { titre: 'Les premiers appels et les baisses d’activité', precision: 'Les appels ne sont pas à jour.', complement: '' };
    case 'appels_non_verifies':
      return {
        titre: 'Les premiers appels et les baisses d’activité',
        precision: `Les appels du ${jour()} n’ont pas encore été vérifiés. Ils le sont avec le brief du matin.`,
        complement: '',
      };
    default:
      throw new Error(`phrase : motif « ${regle} » inconnu`);
  }
}

/** `court` : la seule précision gardée sur téléphone. */
export function phraseATraiter(l: LigneATraiter, annee: string = anneeCourante(), semaine: SemainePersonne | null = null): { etiquette: string; titre: string; details: string[]; court: string; action: string | null } {
  const etiquette = ETIQUETTES[l.categorie];
  if (!etiquette) throw new Error(`phrase : catégorie « ${l.categorie} » inconnue`);
  const [premier, ...autres] = l.motifs.map((m) => motif(m.regle, m.valeurs, l.nom ?? 'Ce commercial', annee, semaine));
  if (!premier) throw new Error('phrase : aucun motif');
  const details = [premier.precision, ...autres.map((m) => m.complement)];
  if (l.retour !== null) details.push(`En congé aujourd’hui, retour ${formaterJour(l.retour, annee)}.`);
  return { etiquette, titre: premier.titre, details, court: premier.court ?? premier.precision.replace(/\.$/, ''), action: l.categorie === 'urgent' ? 'Préparer un point' : l.categorie === 'a_relancer' ? 'Voir les devis' : null };
}

/** `fort` : le fait, en gras. */
export function phraseQuiVaBien({ fait, nom, valeurs: v }: LigneQuiVaBien): { fort: string; suite: string } {
  const qui = nom ?? 'L’équipe';
  switch (fait) {
    case 'objectif_semaine_equipe':
      return { fort: `${qui} est à ${pct(v, 'atteint_pct')}`, suite: ' de son objectif de la semaine' };
    case 'objectif_mois_personne':
      return { fort: `${qui} est à ${pct(v, 'atteint_pct')}`, suite: ' de son objectif du mois' };
    case 'hausse_semaine':
      return { fort: `${qui} est en hausse de ${pct(v, 'ecart_pct')}`, suite: ` sur la semaine précédente, à la même date (${accorder(entier(v, 'jours'), 'jour ouvré', 'jours ouvrés')})` };
    default:
      throw new Error(`phrase : fait « ${fait} » inconnu`);
  }
}
