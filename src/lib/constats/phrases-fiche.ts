import { accorder } from '../format/accords.ts';
import { anneeCourante, formaterDecimale, formaterEuros, formaterEurosRonds, formaterHeure, formaterJour, formaterPct, formaterPctRond } from '../format/affichage.ts';
import type { ClePeriode } from '../kpi/periode.ts';
import { heureParis } from '../temps/paris.ts';

import type { LigneConstat, Phrase } from './phrases.ts';

/*
 * Phrases de la fiche d'un commercial (C53, C54), écrites pour la directrice commerciale. AUCUN calcul ni
 * aucune décision ici : la base choisit le constat et les sujets, et donne chaque chiffre (fiche_commercial).
 * Aucun accord selon la personne : la base ne connaît que son nom.
 */

const heure = (secondes: number) => formaterHeure(new Date(secondes * 1000).toISOString().slice(11, 16));

/** Pour chaque étape : son nom, comment son chiffre s'écrit, ce qu'on dit quand elle baisse ou monte, et le titre du sujet. */
const ETAPES: Record<string, { nom: string; valeur: (n: number) => string; moins: string; plus: string; sujet: string }> = {
  appels_par_jour: { nom: 'Appels par jour', valeur: (n) => formaterDecimale(n.toFixed(1)), moins: 'moins d’appels', plus: 'plus d’appels', sujet: 'Le nombre d’appels' },
  taux_decroche: { nom: 'Taux de décroché', valeur: (n) => formaterPctRond(n.toFixed(1)), moins: 'moins d’appels décrochés', plus: 'plus d’appels décrochés', sujet: 'Les appels décrochés' },
  conversion: { nom: 'Contacts qui achètent', valeur: (n) => formaterPct(n.toFixed(1)), moins: 'moins de contacts qui achètent', plus: 'plus de contacts qui achètent', sujet: 'La suite donnée aux appels' },
  signature: { nom: 'Devis signés', valeur: (n) => formaterPctRond(n.toFixed(1)), moins: 'moins de devis signés', plus: 'plus de devis signés', sujet: 'La signature des devis' },
  panier_moyen: { nom: 'Panier moyen', valeur: (n) => formaterEurosRonds(n.toFixed(2)), moins: 'un panier moyen plus bas', plus: 'un panier moyen plus haut', sujet: 'Le panier moyen' },
};

export function etapeFiche(cle: string) {
  const e = ETAPES[cle];
  if (!e) throw new Error(`fiche : étape « ${cle} » inconnue`);
  return e;
}

/** Ce que l'on compare (C47), dit à côté du titre et sous le constat. */
export const COMPARAISON: Record<ClePeriode, string> = {
  semaine: 'Cette semaine, face à la semaine précédente',
  semaine_precedente: 'Semaine précédente, face à celle d’avant',
  mois: 'Ce mois, face au mois précédent',
  mois_precedent: 'Mois précédent, face à celui d’avant',
  '90_jours': '90 jours, face aux 90 jours précédents',
  personnalisee: 'Dates choisies, face à autant de jours juste avant',
};

const STATUT: Record<string, [string, string]> = {
  atteint: ['a atteint', 'son objectif du mois en cours'],
  dans_le_rythme: ['est dans le rythme', 'de son objectif du mois en cours'],
  un_peu_en_retard: ['est un peu en retard', 'sur son objectif du mois en cours'],
  decroche: ['décroche', 'face à son objectif du mois en cours'],
  non_atteint: ['n’a pas atteint', 'son objectif du mois'],
};

export function phraseFiche({ code, valeurs: v }: LigneConstat, qui: string, cle: ClePeriode, annee: string = anneeCourante()): Phrase {
  const suite = `${COMPARAISON[cle]}.`;
  const texte = (x: unknown) => (typeof x === 'string' ? x : null);
  switch (code) {
    case 'donnees_en_retard': {
      const quoi = ['appels', 'ventes'].filter((s) => (v.sources_en_retard as string[]).includes(s)).map((s) => `les ${s}`).join(' et ');
      return {
        titre: `${quoi.charAt(0).toUpperCase()}${quoi.slice(1)} ne sont pas à jour.`,
        accent: null,
        suite: `Ne tirez pas de conclusion avant la prochaine mise à jour, vers ${formaterHeure(heureParis(new Date(String(v.prochaine_mise_a_jour))))}.`,
      };
    }
    case 'en_conge':
      return {
        titre: `${qui} est en congé jusqu’au ${formaterJour(String(v.conge_jusquau), annee)}.`,
        accent: 'en congé',
        suite: `Retour ${formaterJour(String(v.retour), annee)}. Les moyennes excluent ses jours d’absence.`,
      };
    case 'ca_seulement': {
      const seul = 'Suivi sur le CA seulement : aucun indicateur d’appels.';
      const statut = texte(v.statut_mois);
      if (statut === null) return { titre: `Pour ${qui}, pas encore de repère ce mois-ci.`, accent: null, suite: seul };
      const [verbe, reste] = STATUT[statut] ?? [];
      if (!verbe) throw new Error(`fiche : statut « ${statut} » inconnu`);
      return { titre: `${qui} ${verbe} ${reste}.`, accent: verbe, suite: seul };
    }
    case 'sans_comparaison':
      return { titre: `Pour ${qui}, la comparaison n’est pas encore possible.`, accent: null, suite: 'L’une des deux périodes n’a pas de données, ou ses données ne sont pas complètes.' };
    case 'stable':
      return { titre: `Chez ${qui}, pas de changement net.`, accent: 'pas de changement net', suite };
    case 'baisse': {
      const accent = etapeFiche(String(v.premiere)).moins;
      const seconde = texte(v.seconde);
      return { titre: seconde === null ? `Chez ${qui}, ce qui recule : ${accent}.` : `Chez ${qui}, d’abord ${accent}, puis ${etapeFiche(seconde).moins}.`, accent, suite };
    }
    case 'hausse': {
      if (v.partout === true) return { titre: `${qui} progresse à chaque étape.`, accent: 'à chaque étape', suite };
      const accent = etapeFiche(String(v.meilleure)).plus;
      return { titre: `Chez ${qui}, ce qui progresse : ${accent}.`, accent, suite };
    }
    default:
      throw new Error(`fiche : constat « ${code} » inconnu`);
  }
}

export type Sujet = { titre: string; detail: string };

export function sujetEntretien({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante()): Sujet {
  const euros = (x: unknown) => formaterEuros(Number(x).toFixed(2));
  const mouvement = () => {
    const e = etapeFiche(String(v.nom));
    const equipe = v.equipe === null ? '' : `, et ${e.valeur(Number(v.equipe))} pour l’équipe`;
    return { e, detail: `${e.nom} : ${e.valeur(Number(v.maintenant))}, contre ${e.valeur(Number(v.avant))} avant${equipe}.` };
  };
  switch (code) {
    case 'conge':
      return { titre: 'Le retour de congé', detail: `Absence jusqu’au ${formaterJour(String(v.au), annee)}, retour ${formaterJour(String(v.retour), annee)}.` };
    case 'serie_sans_vente':
      return {
        titre: 'La série sans vente',
        detail: `${accorder(Number(v.nb_jours), 'jour ouvré', 'jours ouvrés')} sans vente, absences non comptées. ${v.derniere_vente === null ? 'Aucune vente connue avant.' : `Dernière vente : ${formaterJour(String(v.derniere_vente), annee)}.`}`,
      };
    case 'premier_appel_tardif':
      return { titre: 'Le démarrage des journées', detail: `Premier appel à ${heure(Number(v.secondes))} en moyenne${v.equipe === null ? '' : `, contre ${heure(Number(v.equipe))} pour l’équipe`}.` };
    case 'baisse': {
      const { e, detail } = mouvement();
      return { titre: e.sujet, detail };
    }
    case 'hausse':
      return { titre: 'Ce qui progresse', detail: mouvement().detail };
    case 'devis_a_relancer': {
      const n = Number(v.nb);
      const jours = accorder(Number(v.anciennete_max_jours), 'jour', 'jours');
      return { titre: 'Les devis qui traînent', detail: `${n} devis de plus de ${Number(v.seuil_jours)} jours, pour ${euros(v.montant)}. ${n > 1 ? 'Le plus ancien' : 'Il'} a ${jours}.` };
    }
    case 'mois_en_retard':
      return { titre: 'Le mois à finir', detail: `Il reste ${euros(v.reste)} à faire sur l’objectif du mois en cours${v.par_jour === null ? '' : `, soit ${euros(v.par_jour)} par jour ouvré après aujourd’hui`}.` };
    case 'clients_a_reinscrire':
      return { titre: `Les clients de ${Number(v.annee)}`, detail: `${accorder(Number(v.nb), 'client pas encore réinscrit', 'clients pas encore réinscrits')}, pour ${euros(v.montant)} l’an dernier.` };
    default:
      throw new Error(`fiche : sujet « ${code} » inconnu`);
  }
}
