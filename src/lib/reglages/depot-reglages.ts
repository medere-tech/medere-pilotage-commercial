import { montant, type AppelRpc } from '@/lib/ca/lecteur';

import type { Reglage } from './validation';

/**
 * Accès aux réglages par les fonctions SQL des lots 7 et 9.4a (migrations …_reglages_journal.sql et
 * …_reglages_ecran.sql). Seule voie d'écriture de l'écran Réglages. Aucune fonction n'écrit dans le journal : il est rempli par la base seule.
 */
export type AbsenceJournal = { commercial_record_id: string; du: string; au: string };
export type JourneeJournal = { jour: string; libelle: string };
export type ObjectifJournal = { /** Absent pour l'objectif mensuel total. */
  commercial_record_id?: string; mois: string; montant: number };
export type LigneJournalReglage = {
  id: number;
  /** Le journal porte aussi les absences (C27), les journées spéciales (C34) les objectifs mensuels (C35) et l'objectif mensuel total (C62). */
  objet: 'reglage' | 'absence' | 'journee' | 'objectif' | 'objectif_total';
  action: 'ajout' | 'modification' | 'suppression' | null;
  cle: string;
  libelle: string;
  unite: string;
  /** null pour une absence, une journée spéciale ou un objectif mensuel. */
  ancienneValeur: string | null;
  nouvelleValeur: string | null;
  absenceAvant: AbsenceJournal | null;
  absenceApres: AbsenceJournal | null;
  journeeAvant: JourneeJournal | null;
  journeeApres: JourneeJournal | null;
  objectifAvant: ObjectifJournal | null;
  objectifApres: ObjectifJournal | null;
  auteur: string;
  modifieLe: string;
};
/** Toutes les modifications d'un clic sur « Enregistrer », déjà validées (src/lib/reglages/modifications.ts). */
export type Modifications = {
  reglages: Record<string, number>;
  /** montant null : objectif retiré. */
  objectifs: { commercial: string; mois: string; montant: number | null }[];
  objectifs_totaux: { mois: string; montant: number | null }[];
  /** id null : ajout. */
  absences: { id: number | null; commercial: string; du: string; au: string; supprimer: boolean }[];
  journees: { id: number | null; jour: string; libelle: string; supprimer: boolean }[];
};

export type DepotReglages = {
  lire(): Promise<Reglage[]>;
  journal(limite: number): Promise<LigneJournalReglage[]>;
  /** Une seule transaction : tout est enregistré et journalisé, ou rien. */
  enregistrer(auteur: string, modifications: Modifications): Promise<void>;
};

type Ligne = Record<string, unknown>;

function texte(v: unknown, contexte: string): string {
  if (typeof v !== 'string') throw new Error(`${contexte} : texte attendu`);
  return v;
}

export function creerDepotReglages(appeler: AppelRpc): DepotReglages {
  return {
    async lire() {
      // p_tous : les réglages du lot 9.1 ne sont rendus que sur demande (contrainte respectée par validation.ts).
      return ((await appeler('liste_reglages', { p_tous: true })) as Ligne[]).map((l) => ({
        cle: texte(l.cle, 'liste_reglages'),
        valeur: montant(l.valeur, `liste_reglages (${String(l.cle)})`),
        unite: texte(l.unite, 'liste_reglages'),
        libelle: texte(l.libelle, 'liste_reglages'),
        modifieLe: texte(l.modifie_le, 'liste_reglages'),
      }));
    },
    async journal(limite) {
      return ((await appeler('journal_reglages', { p_limite: limite })) as Ligne[]).map((l): LigneJournalReglage => {
        const contexte = `journal_reglages (${String(l.id)})`;
        const absence = l.objet === 'absence';
        const journee = l.objet === 'journee';
        const objectif = l.objet === 'objectif' || l.objet === 'objectif_total';
        const reglage = l.objet === 'reglage';
        if (!absence && !journee && !objectif && !reglage) throw new Error(`${contexte} : objet « ${String(l.objet)} » inconnu`);
        return {
          id: Number(l.id),
          objet: l.objet as LigneJournalReglage['objet'],
          action: reglage ? null : (texte(l.action, contexte) as LigneJournalReglage['action']),
          cle: texte(l.cle, 'journal_reglages'),
          libelle: texte(l.libelle, 'journal_reglages'),
          unite: texte(l.unite, 'journal_reglages'),
          ancienneValeur: reglage ? montant(l.ancienne_valeur, contexte) : null,
          nouvelleValeur: reglage ? montant(l.nouvelle_valeur, contexte) : null,
          absenceAvant: absence ? ((l.absence_avant as AbsenceJournal | null) ?? null) : null,
          absenceApres: absence ? ((l.absence_apres as AbsenceJournal | null) ?? null) : null,
          journeeAvant: journee ? ((l.journee_avant as JourneeJournal | null) ?? null) : null,
          journeeApres: journee ? ((l.journee_apres as JourneeJournal | null) ?? null) : null,
          objectifAvant: objectif ? ((l.objectif_avant as ObjectifJournal | null) ?? null) : null,
          objectifApres: objectif ? ((l.objectif_apres as ObjectifJournal | null) ?? null) : null,
          auteur: texte(l.auteur, 'journal_reglages'),
          modifieLe: texte(l.modifie_le, 'journal_reglages'),
        };
      });
    },
    async enregistrer(auteur, modifications) {
      await appeler('enregistrer_reglages_ecran', { p_auteur: auteur, p_modifications: modifications });
    },
  };
}
