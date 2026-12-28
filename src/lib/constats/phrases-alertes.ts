import type { AlerteMontree, BriefMontre, Envoi } from '../alertes/journal.ts';
import { montant, montantOuNull, uneDecimale } from '../ca/lecteur.ts';
import { accorder } from '../format/accords.ts';
import { anneeCourante, formaterDecimale, formaterEuros, formaterEurosRonds, formaterHeure, formaterInstant, formaterJour, formaterNombre, formaterPct } from '../format/affichage.ts';
import { motifLisible } from '../format/motifs.ts';
import { enumerer } from '../format/noms.ts';
import { heureParis, jourParis } from '../temps/paris.ts';

import type { Phrase } from './phrases.ts';

/*
 * Textes de la page Alertes (lot 9.4b). AUCUN calcul : chaque chiffre est celui que le moteur a inscrit
 * au journal. Une valeur absente est une erreur nommée, jamais un chiffre inventé.
 */
type Valeurs = Record<string, unknown>;

const absente = (cle: string): never => {
  throw new Error(`alerte : valeur « ${cle} » illisible`);
};
const euros = (v: Valeurs, cle: string) => formaterEuros(montant(v[cle], cle));
/** Objectif : sans centimes quand il est rond, comme dans la maquette. */
const objectif = (v: Valeurs, cle: string) => {
  const m = montant(v[cle], cle);
  return m.endsWith('.00') ? formaterEurosRonds(m) : formaterEuros(m);
};
const nombre = (v: Valeurs, cle: string): number => (typeof v[cle] === 'number' && Number.isFinite(v[cle]) ? v[cle] : absente(cle));
const entier = (v: Valeurs, cle: string): number => (Number.isInteger(nombre(v, cle)) ? nombre(v, cle) : absente(cle));
const texte = (v: Valeurs, cle: string): string => (typeof v[cle] === 'string' ? v[cle] : absente(cle));
/** Seuil réglable : « 50 », « 7,5 ». */
const seuil = (v: Valeurs, cle: string) => String(nombre(v, cle)).replace('.', ',');
const decimale = (v: Valeurs, cle: string) => formaterDecimale(uneDecimale(v[cle], cle) ?? absente(cle));
const compter = (n: number, singulier: string, pluriel: string) => `${formaterNombre(n)} ${n > 1 ? pluriel : singulier}`;
export const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export type PhraseAlerte = { niveau: 'urgent' | 'a_relancer'; titre: string; detail: string };

export function phraseAlerte(a: AlerteMontree, court: (nom: string) => string, annee: string = anneeCourante()): PhraseAlerte {
  const v = a.valeurs;
  const qui = a.nom === null ? 'Commercial' : court(a.nom);
  const urgent = (titre: string, detail: string): PhraseAlerte => ({ niveau: 'urgent', titre, detail });
  switch (a.regle) {
    case 'jours_sans_vente':
      return urgent(
        `${qui} : ${accorder(entier(v, 'nb_jours'), 'jour ouvré', 'jours ouvrés')} sans vente`,
        typeof v.derniere_vente === 'string' ? `Dernière vente ${formaterJour(v.derniere_vente, annee)}` : 'Aucune vente retrouvée dans l’historique',
      );
    case 'premier_appel_tardif':
      return urgent(`${qui} : premier appel à ${formaterHeure(texte(v, 'heure_premier_appel'))}`, `${majuscule(formaterJour(texte(v, 'jour'), annee))}, seuil fixé à ${formaterHeure(texte(v, 'heure_limite'))}`);
    case 'activite_en_baisse':
      return urgent(`${qui} : activité en baisse`, `${compter(entier(v, 'nb_appels'), 'appel', 'appels')} ${formaterJour(texte(v, 'jour'), annee)}, contre ${decimale(v, 'moyenne_appels')} en moyenne`);
    case 'objectif_mi_mois': {
      const absents = entier(v, 'jours_absence');
      return urgent(
        `${qui} sous ${seuil(v, 'seuil_pct')} % de son objectif à mi-mois`,
        `${euros(v, 'ca')} sur ${objectif(v, 'objectif')}, soit ${formaterPct(uneDecimale(v.atteint_pct, 'atteint_pct') ?? absente('atteint_pct'))}${absents > 0 ? `, avec ${accorder(absents, 'jour ouvré', 'jours ouvrés')} d’absence` : ''}`,
      );
    }
    case 'equipe_mercredi':
      return urgent(`Équipe sous ${seuil(v, 'seuil_pct')} % de l’objectif de la semaine`, `${euros(v, 'ca_equipe')} sur ${objectif(v, 'objectif')}`);
    case 'baisse_n1':
      return urgent(
        `CA de la semaine en baisse de ${decimale(v, 'ecart_pct').replace(/^\u2212/, '')} % face à l’an dernier`,
        `${euros(v, 'ca')} contre ${euros(v, 'ca_reference')}, sur ${accorder(entier(v, 'k'), 'jour ouvré terminé', 'jours ouvrés terminés')}`,
      );
    case 'devis_franchis': {
      const nb = entier(v, 'nb');
      return {
        niveau: 'a_relancer',
        titre: `${compter(nb, 'devis non signé', 'devis non signés')} depuis plus de ${accorder(entier(v, 'seuil_jours'), 'jour', 'jours')}`,
        detail: `${a.noms.length > 0 ? `${enumerer(a.noms.map(court))}, ` : ''}${euros(v, 'montant')}${nb > 1 ? ' au total' : ''}`,
      };
    }
    default:
      throw new Error(`alerte : règle « ${a.regle} » inconnue`);
  }
}

const EN_LETTRES = ['zéro', 'une', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix'];

export type SituationDuJour = {
  alertes: AlerteMontree[];
  briefDuJour: BriefMontre | null;
  /** null : calendrier non lu. */
  jourOuvre: boolean | null;
  heureBrief: string | null;
  /** La fenêtre d'envoi du brief est close. */
  fenetrePassee: boolean;
};

/** Constat de tête : combien d'alertes, pour qui, et si elles sont vraiment parties. */
export function phraseConstatAlertes({ alertes, briefDuJour, jourOuvre, heureBrief, fenetrePassee }: SituationDuJour, court: (nom: string) => string, annee: string = anneeCourante()): Phrase {
  const n = alertes.length;
  if (n > 0) {
    const personnelles = alertes.filter((a) => a.commercialRecordId !== null);
    const personnes = new Map(personnelles.map((a) => [a.commercialRecordId, a.nom]));
    const debut = `${accorder(n, 'alerte', 'alertes')} aujourd’hui`;
    const nb = personnes.size;
    const accent = nb === 0 ? accorder(n, 'alerte', 'alertes') : `${personnelles.length === n ? '' : `dont ${personnelles.length} `}pour ${EN_LETTRES[nb] ?? nb} ${nb > 1 ? 'personnes' : 'personne'}`;
    const recues = alertes.every((a) => a.envoi.statut === 'envoye');
    const envoi = recues
      ? `Vous avez reçu ${n > 1 ? 'ces alertes' : 'cette alerte'} sur Slack à l’heure indiquée.`
      : n > 1
        ? 'Elles ne sont pas toutes parties sur Slack : vous pouvez les lire ici.'
        : 'Elle n’est pas partie sur Slack : vous pouvez la lire ici.';
    const noms = [...personnes.values()].filter((x) => x !== null).map(court);
    return { titre: nb === 0 ? `${debut}.` : `${debut}, ${accent}.`, accent, suite: noms.length > 0 ? `${enumerer(noms)}. ${envoi}` : envoi };
  }
  if (briefDuJour !== null) {
    const activite = briefDuJour.valeurs.activite as Valeurs | undefined;
    const suite =
      activite && activite.evaluee !== true
        ? `Les alertes d’appels n’ont pas pu être vérifiées${typeof activite.motif === 'string' ? ` : ${motifLisible(activite.motif, annee)}` : ''}.`
        : 'Le brief du matin n’a rien relevé.';
    return { titre: 'Aucune alerte aujourd’hui.', accent: 'Aucune alerte', suite };
  }
  if (jourOuvre === null) return { titre: 'Aucune alerte enregistrée aujourd’hui.', accent: 'Aucune alerte enregistrée', suite: null };
  if (!jourOuvre) return { titre: 'Pas d’alerte aujourd’hui.', accent: 'Pas d’alerte', suite: 'Le brief et les alertes du matin partent les jours ouvrés.' };
  if (fenetrePassee) return { titre: 'Pas de brief aujourd’hui.', accent: 'Pas de brief', suite: 'Il n’a pas pu être préparé : les alertes du matin n’ont pas été vérifiées.' };
  return {
    titre: 'Le brief du jour n’est pas encore parti.',
    accent: 'pas encore parti',
    suite: `Les alertes du matin partent avec lui${heureBrief === null ? '' : `, à partir de ${formaterHeure(heureBrief)}`}.`,
  };
}

/** État réel d'un envoi. `titre` et `raison` : bandeau d'un brief qui n'est pas arrivé (maquette « Brief non envoyé »). */
export type TexteEnvoi = { court: string; titre: string | null; raison: string | null };

export function texteEnvoi(envoi: Envoi, annee: string = anneeCourante(), feminin = false): TexteEnvoi {
  const e = feminin ? 'e' : '';
  const prepare = formaterHeure(heureParis(new Date(envoi.prepareLe)));
  switch (envoi.statut) {
    case 'envoye': {
      if (envoi.le === null) return { court: `Envoyé${e} sur Slack`, titre: null, raison: null };
      const le = new Date(envoi.le);
      const memeJour = jourParis(le) === jourParis(new Date(envoi.prepareLe));
      return { court: `Envoyé${e} sur Slack ${memeJour ? `à ${formaterHeure(heureParis(le))}` : `le ${formaterInstant(le, annee)}`}`, titre: null, raison: null };
    }
    case 'a_envoyer':
      return { court: 'En attente d’envoi', titre: null, raison: null };
    case 'envoi_en_cours':
      return { court: 'Envoi non confirmé', titre: 'Envoi du brief non confirmé', raison: `L’envoi de ${prepare} n’est pas confirmé. Le brief est lisible ici.` };
    case 'echec':
      return { court: `Non reçu${e} sur Slack`, titre: 'Brief non reçu sur Slack', raison: `Slack n’a pas répondu à ${prepare}. Le brief est lisible ici.` };
    case 'expiree':
      return { court: `Non reçu${e} sur Slack`, titre: 'Brief non reçu sur Slack', raison: `Le brief préparé à ${prepare} n’a pas pu partir à temps. Il est lisible ici.` };
    case 'non_configure':
      return { court: 'Slack pas encore branché', titre: 'Brief non envoyé sur Slack', raison: 'L’envoi sur Slack n’était pas encore branché. Le brief est lisible ici.' };
    default:
      return absente('statut d’envoi');
  }
}

export type DetailBrief = {
  /** Jour du CA annoncé en tête. `quand` : ce jour en clair, ou « veille » pour les premiers briefs. */
  quand: string;
  ca: string | null;
  semaine: { ca: string; objectif: string; reste: string; projection: string | null; projectionLe: string | null };
  comparaison: { pct: string | null; texte: string };
  devis: string;
  franchis: string | null;
  /** null : brief antérieur au suivi de l'activité. */
  activite: { jour: string | null; nonVerifiee: string | null; sansAppel: string[]; absents: string[] } | null;
};

/** CA annoncé en tête du brief : jour concerné et montant inscrits. */
export function caDuBrief(v: Valeurs, annee: string = anneeCourante()): { quand: string; ca: string | null; dernierJourOuvre: boolean } {
  const ancien = !('dernier_jour_ouvre' in v) && 'ca_veille' in v;
  const ca = montantOuNull(ancien ? v.ca_veille : v.ca_dernier_jour_ouvre, 'CA du brief');
  const quand = ancien ? 'veille' : typeof v.dernier_jour_ouvre === 'string' ? formaterJour(v.dernier_jour_ouvre, annee) : 'dernier jour ouvré';
  return { quand, ca: ca === null ? null : formaterEuros(ca), dernierJourOuvre: !ancien };
}

/** Tout ce qu'un brief a annoncé, hors alertes, depuis ses seules valeurs inscrites. */
export function detailBrief(v: Valeurs, court: (nom: string) => string, annee: string = anneeCourante()): DetailBrief {
  const { quand, ca } = caDuBrief(v, annee);
  const s = (v.semaine ?? absente('semaine')) as Valeurs;
  const c = (v.comparaison_semaine_precedente ?? {}) as Valeurs;
  const d = (v.devis_en_attente ?? {}) as Valeurs;
  const f = v.devis_franchis as Valeurs | null | undefined;
  const a = v.activite as Valeurs | null | undefined;
  const projection = montantOuNull(s.projection, 'projection');
  const personnes = (cle: string) => (Array.isArray(a?.[cle]) ? (a[cle] as { nom?: unknown; retour?: unknown }[]) : []);
  const nom = (p: { nom?: unknown }) => (typeof p.nom === 'string' ? court(p.nom) : 'Commercial');
  const nbDevis = d.nb_devis === undefined || d.nb_devis === null ? 0 : entier(d, 'nb_devis');
  const nbFranchis = f ? entier(f, 'nb') : 0;
  return {
    quand,
    ca,
    semaine: {
      ca: euros(s, 'ca_equipe'),
      objectif: objectif(s, 'objectif'),
      reste: euros(s, 'reste_a_faire'),
      projection: projection === null ? null : formaterEuros(projection),
      projectionLe: typeof s.projection_disponible_le === 'string' ? formaterJour(s.projection_disponible_le, annee) : null,
    },
    comparaison:
      c.disponible === true
        ? { pct: uneDecimale(c.ecart_pct, 'ecart_pct'), texte: `${euros(c, 'ca')} contre ${euros(c, 'ca_reference')}, sur ${accorder(entier(c, 'k'), 'jour ouvré terminé', 'jours ouvrés terminés')}` }
        : { pct: null, texte: typeof c.motif === 'string' ? majuscule(motifLisible(c.motif, annee)) : 'Non disponible' },
    devis: `${formaterNombre(nbDevis)} devis pour ${nbDevis === 0 ? formaterEuros('0.00') : euros(d, 'montant')}`,
    franchis: f
      ? nbFranchis === 0
        ? `Aucun n’a dépassé ${accorder(entier(f, 'seuil_jours'), 'jour', 'jours')} depuis le brief précédent`
        : `${formaterNombre(nbFranchis)} ${nbFranchis > 1 ? 'ont' : 'a'} dépassé ${accorder(entier(f, 'seuil_jours'), 'jour', 'jours')} depuis le brief précédent, pour ${euros(f, 'montant')}`
      : null,
    activite: a
      ? {
          jour: typeof a.jour === 'string' ? formaterJour(a.jour, annee) : null,
          nonVerifiee: a.evaluee === true ? null : typeof a.motif === 'string' ? motifLisible(a.motif, annee) : 'motif non inscrit',
          sansAppel: personnes('sans_appel').map(nom),
          absents: personnes('en_conge').map((p) => (typeof p.retour === 'string' ? `${nom(p)}, retour ${formaterJour(p.retour, annee)}` : nom(p))),
        }
      : null,
  };
}
