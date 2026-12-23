'use server';

import { revalidatePath } from 'next/cache';

import { exigerAcces } from '@/lib/acces/garde';
import { creerDepotJourneesSupabase } from '@/lib/journees/depot-journees-supabase';
import { ajouterJournee, modifierJournee, supprimerJournee, type EtatJournee } from '@/lib/journees/enregistrer';

/**
 * Actions des journées spéciales (lot 9.1b, C34). Points d'entrée publics (guide « Authentication »
 * de Next.js) : le contrôle d'accès est refait ici, avant toute lecture ou écriture.
 */
function saisies(formulaire: FormData): Record<string, string> {
  const s: Record<string, string> = {};
  for (const nom of ['id', 'jour', 'libelle']) {
    const v = formulaire.get(nom);
    if (typeof v === 'string') s[nom] = v;
  }
  return s;
}

async function executer(formulaire: FormData, faire: typeof ajouterJournee): Promise<EtatJournee> {
  const auteur = await exigerAcces();
  const etat = await faire({ auteur, saisies: saisies(formulaire), depot: creerDepotJourneesSupabase() });
  // Journées et journal relus par la page après un enregistrement.
  if (etat.statut === 'enregistre') revalidatePath('/reglages');
  return etat;
}

export async function ajouterJourneeAction(_precedent: EtatJournee, formulaire: FormData): Promise<EtatJournee> {
  return executer(formulaire, ajouterJournee);
}

export async function modifierJourneeAction(_precedent: EtatJournee, formulaire: FormData): Promise<EtatJournee> {
  return executer(formulaire, modifierJournee);
}

export async function supprimerJourneeAction(_precedent: EtatJournee, formulaire: FormData): Promise<EtatJournee> {
  return executer(formulaire, supprimerJournee);
}
