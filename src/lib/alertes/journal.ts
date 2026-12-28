import { anneeCourante, formaterJour } from '../format/affichage.ts';
import { motifLisible } from '../format/motifs.ts';
import { jourParis } from '../temps/paris.ts';

import type { LigneJournal } from './lecteur-pilotage.ts';

/*
 * Page Alertes (lot 9.4b) : le journal rangé comme la maquette. Alertes du jour, briefs, alertes
 * passées ; chaque alerte une seule fois. Aucun calcul d'indicateur : les valeurs sont celles que le
 * moteur a inscrites, jamais relues à la source. Ce qui n'a pas déclenché d'alerte va dans le détail.
 */
const REGLES: Record<string, string> = {
  equipe_mercredi: 'Équipe sous le seuil (mercredi)',
  baisse_n1: 'Baisse face à la même semaine de l’année précédente',
  devis_non_signe: 'Devis non signé',
  jours_sans_vente: 'Jours sans vente',
  premier_appel_tardif: 'Premier appel tardif',
  activite_en_baisse: 'Activité du jour en baisse',
  objectif_mi_mois: 'Objectif du mois à mi-mois',
};

export type StatutEnvoi = 'a_envoyer' | 'envoi_en_cours' | 'envoye' | 'echec' | 'expiree' | 'non_configure';
/** `le` : envoi réussi, inscrit en base ; `prepareLe` : passage du moteur qui a préparé le message. */
export type Envoi = { statut: StatutEnvoi; le: string | null; prepareLe: string };

export type AlerteMontree = {
  cle: string;
  /** Règle du moteur, ou « devis_franchis » : les devis d'un même brief ne font qu'une alerte (C19). */
  regle: string;
  commercialRecordId: string | null;
  nom: string | null;
  /** Commerciaux des devis regroupés. */
  noms: string[];
  /** Jour de Paris de l'évaluation. */
  jour: string;
  valeurs: Record<string, unknown>;
  envoi: Envoi;
};
export type BriefMontre = { jour: string; envoi: Envoi; valeurs: Record<string, unknown>; nbAlertes: number; alertes: AlerteMontree[] };
export type DetailEvaluation = { id: number; titre: string; statut: string; texte: string };
export type JournalRegroupe = { aujourdhui: AlerteMontree[]; briefs: BriefMontre[]; passees: AlerteMontree[]; details: DetailEvaluation[]; stockDevis: number };

const nomDe = (l: LigneJournal) => (typeof l.valeurs.nom === 'string' ? l.valeurs.nom : null);
const jourEvalue = (l: LigneJournal) => jourParis(new Date(l.evalueeLe));
const envoiDe = (l: LigneJournal): Envoi => ({ statut: l.statutEffectif as StatutEnvoi, le: l.statutEffectif === 'envoye' ? l.envoyeLe : null, prepareLe: l.evalueeLe });
const instant = (a: AlerteMontree) => new Date(a.envoi.le ?? a.envoi.prepareLe).getTime();

export function regrouperJournal(lignes: LigneJournal[], jour: string, annee: string = anneeCourante()): JournalRegroupe {
  const lignesBriefs = lignes.filter((l) => l.regle === 'brief_matin');
  const parBrief = new Map<number, AlerteMontree[]>(lignesBriefs.map((l) => [l.id, []]));
  const alertes: AlerteMontree[] = [];
  const details: DetailEvaluation[] = [];
  let stockDevis = 0;

  const ajouter = (a: AlerteMontree, briefId: number | null) => {
    alertes.push(a);
    if (briefId !== null) parBrief.get(briefId)?.push(a);
  };

  for (const l of [...lignes].sort((a, b) => a.id - b.id)) {
    if (l.regle === 'brief_matin') continue;
    if (l.statutEnvoi === 'etat_initial') stockDevis += 1;
    else if (l.declenchee && !(l.regle === 'devis_non_signe' && l.briefId !== null && parBrief.has(l.briefId))) {
      ajouter({ cle: String(l.id), regle: l.regle, commercialRecordId: l.commercialRecordId, nom: nomDe(l), noms: [], jour: jourEvalue(l), valeurs: l.valeurs, envoi: envoiDe(l) }, l.briefId);
    } else if (!l.declenchee) {
      const qui = nomDe(l) === null ? '' : `${nomDe(l)} : `;
      details.push({
        id: l.id,
        titre: `${REGLES[l.regle] ?? 'Autre alerte'}, ${formaterJour(jourEvalue(l), annee)}`,
        statut: 'pas d’alerte',
        texte: typeof l.valeurs.motif === 'string' ? `${qui}${motifLisible(l.valeurs.motif, annee)}.` : `${qui}seuil non franchi.`,
      });
    }
  }

  // Devis d'un brief : une seule alerte, avec le nombre et le montant inscrits dans le brief.
  for (const b of lignesBriefs) {
    const devis = lignes.filter((l) => l.briefId === b.id && l.regle === 'devis_non_signe');
    if (devis.length === 0) continue;
    const noms = [...new Set(devis.map(nomDe).filter((n) => n !== null))].sort((x, y) => x.localeCompare(y, 'fr'));
    ajouter(
      { cle: `devis-${b.id}`, regle: 'devis_franchis', commercialRecordId: null, nom: null, noms, jour: jourEvalue(b), valeurs: (b.valeurs.devis_franchis ?? {}) as Record<string, unknown>, envoi: envoiDe(b) },
      b.id,
    );
  }

  const briefs = lignesBriefs
    .map((l): BriefMontre => ({ jour: l.cle, envoi: envoiDe(l), valeurs: l.valeurs, nbAlertes: parBrief.get(l.id)!.length, alertes: parBrief.get(l.id)! }))
    .sort((a, b) => b.jour.localeCompare(a.jour));
  return {
    aujourdhui: alertes.filter((a) => a.jour === jour).sort((a, b) => instant(a) - instant(b)),
    briefs,
    passees: alertes.filter((a) => a.jour < jour).sort((a, b) => instant(b) - instant(a)),
    details: details.reverse(),
    stockDevis,
  };
}

export type JourDeBrief = { jour: string; brief: BriefMontre | null };

/**
 * Derniers jours ouvrés avec leur brief, du plus récent au plus ancien : un jour ouvré sans brief se
 * voit. Rien avant le premier brief ; aujourd'hui sans brief seulement une fois la fenêtre passée.
 * `ouvres` à null : calendrier non lu, donc aucun manque annoncé.
 */
export function listerJours(briefs: BriefMontre[], ouvres: string[] | null, aujourdhui: string, fenetrePassee: boolean): JourDeBrief[] {
  const parJour = new Map(briefs.map((b) => [b.jour, b]));
  const premier = [...parJour.keys()].sort()[0];
  if (premier === undefined) return [];
  const attendus = (ouvres ?? []).filter((j) => j >= premier && (j < aujourdhui || (j === aujourdhui && fenetrePassee)));
  return [...new Set([...parJour.keys(), ...attendus])].sort((a, b) => b.localeCompare(a)).map((jour) => ({ jour, brief: parJour.get(jour) ?? null }));
}
