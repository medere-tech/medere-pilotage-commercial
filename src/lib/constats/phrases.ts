import { montant } from '../ca/lecteur.ts';
import { accorder } from '../format/accords.ts';
import { anneeCourante, formaterDecimale, formaterEuros, formaterHeure, formaterInstant, formaterJour } from '../format/affichage.ts';
import { heureParis } from '../temps/paris.ts';

/*
 * Phrases de l'écran Aujourd'hui (C31, C32), écrites pour la directrice commerciale : le
 * chiffre, ce qu'il veut dire, puis quoi faire. AUCUN calcul ni aucune décision ici : la base
 * choisit le constat et donne chaque valeur (constat_aujourdhui, a_traiter, ce_qui_va_bien).
 */
type Valeurs = Record<string, unknown>;

export type LigneConstat = { code: string; valeurs: Valeurs };
export type LigneATraiter = { categorie: string; nom: string | null; retour: string | null; motifs: { regle: string; valeurs: Valeurs }[] };
export type LigneQuiVaBien = { fait: string; nom: string | null; valeurs: Valeurs };

const euros = (v: Valeurs, cle: string) => formaterEuros(montant(v[cle], cle));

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

function texte(v: Valeurs, cle: string): string {
  const t = v[cle];
  if (typeof t !== 'string') throw new Error(`phrase : valeur « ${cle} » absente`);
  return t;
}

/** `accent` : le passage du titre à mettre en valeur, toujours contenu tel quel dans `titre`. */
export function phraseConstat({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante()): { titre: string; accent: string | null; suite: string | null } {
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
        titre: Number(a.depassement) > 0 ? `L’objectif de la semaine est atteint, avec ${euros(a, 'depassement')} de plus.` : 'L’objectif de la semaine est atteint.',
        accent: Number(a.depassement) > 0 ? `${euros(a, 'depassement')} de plus` : 'atteint',
        suite: `CA de la semaine : ${euros(a, 'ca_equipe')}, pour un objectif de ${euros(a, 'objectif')}.`,
      };
    case 'projection_suffisante':
      return {
        titre: `La semaine tient son cap : ${Number(a.avance) > 0 ? `${euros(a, 'avance')} d’avance` : 'l’objectif serait atteint tout juste'} si le rythme se maintient.`,
        accent: Number(a.avance) > 0 ? `${euros(a, 'avance')} d’avance` : 'atteint tout juste',
        suite: `Il reste ${euros(a, 'reste_a_faire')} à faire pour atteindre l’objectif de ${euros(a, 'objectif')}.`,
      };
    case 'projection_insuffisante': {
      if (entier(a, 'jours_ouvres_restants') === 0) {
        return { titre: `Il manque ${euros(a, 'reste_a_faire')} pour atteindre l’objectif de la semaine.`, accent: euros(a, 'reste_a_faire'), suite: 'Il ne reste plus de jour ouvré cette semaine.' };
      }
      const fin = formaterJour(texte(a, 'dernier_jour_ouvre'), annee);
      const apres = entier(a, 'jours_ouvres_apres');
      return {
        titre: `Au rythme actuel, la semaine finirait à ${euros(a, 'avance').replace(/^-/, '')} sous l’objectif.`,
        accent: `${euros(a, 'avance').replace(/^-/, '')} sous l’objectif`,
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
        suite: a.objectif === null ? null : `Il reste ${euros(a, 'reste_a_faire')} à faire cette semaine, sur ${accorder(entier(a, 'jours_ouvres_restants'), 'jour ouvré', 'jours ouvrés')}.`,
      };
    default:
      throw new Error(`phrase : constat « ${code} » inconnu`);
  }
}

const ETIQUETTES: Record<string, string> = { urgent: 'Urgent', a_relancer: 'À relancer', non_verifie: 'Non vérifié' };

/** Un motif : son titre quand il vient en premier, sa phrase quand il complète un autre. */
function motif(regle: string, v: Valeurs, qui: string, annee: string): { titre: string; precision: string; complement: string } {
  const jour = () => formaterJour(texte(v, 'jour'), annee);
  switch (regle) {
    case 'jours_sans_vente': {
      const derniere = v.derniere_vente === null ? 'Aucune vente retrouvée dans l’historique.' : `Dernière vente un jour ouvré : le ${formaterJour(texte(v, 'derniere_vente'), annee)}.`;
      return { titre: `${qui} n’a rien vendu depuis ${accorder(entier(v, 'nb_jours'), 'jour ouvré', 'jours ouvrés')}`, precision: derniere, complement: derniere };
    }
    case 'premier_appel_tardif': {
      const heure = formaterHeure(texte(v, 'heure_premier_appel'));
      return {
        titre: `${qui} a passé son premier appel à ${heure} le ${jour()}`,
        precision: `L’heure limite est ${formaterHeure(texte(v, 'heure_limite'))}.`,
        complement: `Premier appel à ${heure} le ${jour()}.`,
      };
    }
    case 'activite_en_baisse': {
      const appels = accorder(entier(v, 'nb_appels'), 'appel', 'appels');
      const moyenne = decimale(v, 'moyenne_appels');
      return { titre: `${qui} a passé ${appels} le ${jour()}`, precision: `Sa moyenne est de ${moyenne} appels par jour.`, complement: `${appels} le ${jour()}, contre ${moyenne} en moyenne.` };
    }
    case 'devis_a_relancer': {
      const nb = entier(v, 'nb');
      const age = accorder(entier(v, 'anciennete_max_jours'), 'jour', 'jours');
      const precision = nb > 1 ? `${euros(v, 'montant')} au total, le plus ancien date de ${age}.` : `${euros(v, 'montant')}, créé il y a ${age}.`;
      return { titre: `${nb} devis ${nb > 1 ? 'attendent' : 'attend'} une signature depuis plus de ${accorder(entier(v, 'seuil_jours'), 'jour', 'jours')}`, precision, complement: precision };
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

export function phraseATraiter(l: LigneATraiter, annee: string = anneeCourante()): { etiquette: string; titre: string; details: string[]; action: string | null } {
  const etiquette = ETIQUETTES[l.categorie];
  if (!etiquette) throw new Error(`phrase : catégorie « ${l.categorie} » inconnue`);
  const [premier, ...autres] = l.motifs.map((m) => motif(m.regle, m.valeurs, l.nom ?? 'Ce commercial', annee));
  if (!premier) throw new Error('phrase : aucun motif');
  const details = [premier.precision, ...autres.map((m) => m.complement)];
  if (l.retour !== null) details.push(`En congé aujourd’hui, retour le ${formaterJour(l.retour, annee)}.`);
  return { etiquette, titre: premier.titre, details, action: l.categorie === 'urgent' ? 'Préparer un point' : l.categorie === 'a_relancer' ? 'Voir les devis' : null };
}

export function phraseQuiVaBien({ fait, nom, valeurs: v }: LigneQuiVaBien): string {
  switch (fait) {
    case 'objectif_semaine_equipe':
      return `L’équipe a atteint son objectif de la semaine : ${euros(v, 'ca')}, soit ${decimale(v, 'atteint_pct')} %.`;
    case 'objectif_mois_personne':
      return `${nom} a atteint son objectif du mois : ${euros(v, 'ca')}, soit ${decimale(v, 'atteint_pct')} %.`;
    case 'hausse_semaine':
      return `${nom === null ? 'Le CA de l’équipe est' : `${nom} : CA`} en hausse de ${decimale(v, 'ecart_pct')} % sur la semaine précédente, à la même date (${accorder(entier(v, 'jours'), 'jour ouvré', 'jours ouvrés')}).`;
    default:
      throw new Error(`phrase : fait « ${fait} » inconnu`);
  }
}
