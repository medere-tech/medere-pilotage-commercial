import { montant, type AppelRpc } from '@/lib/ca/lecteur';

import type { Reglage } from './validation';

/**
 * Accès aux réglages par les fonctions SQL du lot 7 (migration …_reglages_journal.sql).
 * Aucune fonction n'écrit dans le journal : il est rempli par la base seule.
 */
export type AbsenceJournal = { commercial_record_id: string; du: string; au: string };
export type JourneeJournal = { jour: string; libelle: string };
export type LigneJournalReglage = {
  id: number;
  /** Le journal porte aussi les absences (C27) et les journées spéciales (C34). */
  objet: 'reglage' | 'absence' | 'journee';
  action: 'ajout' | 'modification' | 'suppression' | null;
  cle: string;
  libelle: string;
  unite: string;
  /** null pour une absence ou une journée spéciale. */
  ancienneValeur: string | null;
  nouvelleValeur: string | null;
  absenceAvant: AbsenceJournal | null;
  absenceApres: AbsenceJournal | null;
  journeeAvant: JourneeJournal | null;
  journeeApres: JourneeJournal | null;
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
        const reglage = l.objet === 'reglage';
        if (!absence && !journee && !reglage) throw new Error(`${contexte} : objet « ${String(l.objet)} » inconnu`);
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
