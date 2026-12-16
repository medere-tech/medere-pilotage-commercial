import { montant, type AppelRpc } from '@/lib/ca/lecteur';

import type { Reglage } from './validation';

/**
 * Accès aux réglages par les fonctions SQL du lot 7 (migration …_reglages_journal.sql).
 * Aucune fonction n'écrit dans le journal : il est rempli par la base seule.
 */
export type LigneJournalReglage = {
  id: number;
  cle: string;
  libelle: string;
  unite: string;
  ancienneValeur: string;
  nouvelleValeur: string;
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
      return ((await appeler('journal_reglages', { p_limite: limite })) as Ligne[]).map((l) => ({
        id: Number(l.id),
        cle: texte(l.cle, 'journal_reglages'),
        libelle: texte(l.libelle, 'journal_reglages'),
        unite: texte(l.unite, 'journal_reglages'),
        ancienneValeur: montant(l.ancienne_valeur, `journal_reglages (${String(l.id)})`),
        nouvelleValeur: montant(l.nouvelle_valeur, `journal_reglages (${String(l.id)})`),
        auteur: texte(l.auteur, 'journal_reglages'),
        modifieLe: texte(l.modifie_le, 'journal_reglages'),
      }));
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
