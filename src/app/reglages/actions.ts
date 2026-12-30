'use server';

import { revalidatePath, updateTag } from 'next/cache';

import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { exigerAcces } from '@/lib/acces/garde';
import { ETIQUETTE_LECTURES } from '@/lib/lectures-gardees';
import { creerDepotJourneesSupabase } from '@/lib/journees/depot-journees-supabase';
import { creerDepotObjectifsSupabase } from '@/lib/objectifs/depot-objectifs-supabase';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { enregistrerModifications, type EtatEnregistrement, type Operation } from '@/lib/reglages/modifications';

/**
 * Bouton « Enregistrer » de l'écran Réglages, seule voie d'écriture. Point d'entrée public (guide
 * « Authentication » de Next.js) : le contrôle d'accès est refait ici, avant toute lecture ou écriture.
 */
export async function enregistrerAction(operations: Record<string, Operation>): Promise<EtatEnregistrement> {
  const auteur = await exigerAcces();
  const depots = { reglages: creerDepotReglagesSupabase(), objectifs: creerDepotObjectifsSupabase(), absences: creerDepotAbsencesSupabase(), journees: creerDepotJourneesSupabase() };
  const etat = await enregistrerModifications({ auteur, operations, depots });
  // Valeurs et historique relus par la page ; les chiffres gardés dépendent des réglages : effacés aussi.
  if (etat.statut === 'enregistre') {
    updateTag(ETIQUETTE_LECTURES);
    revalidatePath('/reglages');
  }
  return etat;
}
