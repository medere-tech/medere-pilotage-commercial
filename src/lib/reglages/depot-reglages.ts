import { montant, type AppelRpc } from '@/lib/ca/lecteur';

import type { Reglage } from './validation';

/**
 * Accès aux réglages par les fonctions SQL du lot 7 (migration …_reglages_journal.sql).
 * Aucune fonction n'écrit dans le journal : il est rempli par la base seule.
 */
export type AbsenceJournal = { commercial_record_id: string; du: string; au: string };
export type LigneJournalReglage = {
  id: number;
  /** Lot 8 bis : le journal porte aussi les absences (C27). */
  objet: 'reglage' | 'absence';
  action: 'ajout' | 'modification' | 'suppression' | null;
  cle: string;
  libelle: string;
  unite: string;
  /** null pour une absence. */
  ancienneValeur: string | null;
  nouvelleValeur: string | null;
  absenceAvant: AbsenceJournal | null;
  absenceApres: AbsenceJournal | null;
  auteur: string;
  modifieLe: string;
};
export type Modification = { cle: string; ancienneValeur: string; nouvelleValeur: string };

export type DepotReglages = {
  lire(): Promise<Reglage[]>;
  journal(limite: number): Promise<LigneJournalReglage[]>;
  modifier(auteur: string, valeurs: Record<string, number>): Promise<Modification[]>;
};

type Ligne = Record<string, unknown>;

function texte(v: unknown, contexte: string): string {
  if (typeof v !== 'string') throw new Error(`${contexte} : texte attendu`);
  return v;
}

export function creerDepotReglages(appeler: AppelRpc): DepotReglages {
  return {
    async lire() {
      return ((await appeler('liste_reglages', {})) as Ligne[]).map((l) => ({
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
        if (!absence && l.objet !== 'reglage') throw new Error(`${contexte} : objet « ${String(l.objet)} » inconnu`);
        return {
          id: Number(l.id),
          objet: absence ? 'absence' : 'reglage',
          action: absence ? (texte(l.action, contexte) as LigneJournalReglage['action']) : null,
          cle: texte(l.cle, 'journal_reglages'),
          libelle: texte(l.libelle, 'journal_reglages'),
          unite: texte(l.unite, 'journal_reglages'),
          ancienneValeur: absence ? null : montant(l.ancienne_valeur, contexte),
          nouvelleValeur: absence ? null : montant(l.nouvelle_valeur, contexte),
          absenceAvant: absence ? ((l.absence_avant as AbsenceJournal | null) ?? null) : null,
          absenceApres: absence ? ((l.absence_apres as AbsenceJournal | null) ?? null) : null,
          auteur: texte(l.auteur, 'journal_reglages'),
          modifieLe: texte(l.modifie_le, 'journal_reglages'),
        };
      });
    },
    async modifier(auteur, valeurs) {
      return ((await appeler('modifier_reglages', { p_auteur: auteur, p_valeurs: valeurs })) as Ligne[]).map((l) => ({
        cle: texte(l.cle, 'modifier_reglages'),
        ancienneValeur: montant(l.ancienne_valeur, 'modifier_reglages'),
        nouvelleValeur: montant(l.nouvelle_valeur, 'modifier_reglages'),
      }));
    },
  };
}
