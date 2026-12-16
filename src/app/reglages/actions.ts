'use server';

import { revalidatePath } from 'next/cache';

import { exigerAcces } from '@/lib/acces/garde';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { enregistrerReglages, type EtatFormulaire } from '@/lib/reglages/enregistrer';

const PREFIXE = 'reglage:';

/**
 * Action du formulaire des réglages. Point d'entrée public (guide « Authentication » de
 * Next.js) : le contrôle d'accès est refait ici, avant toute lecture ou écriture.
 */
export async function enregistrerReglagesAction(_precedent: EtatFormulaire, formulaire: FormData): Promise<EtatFormulaire> {
  const auteur = await exigerAcces();
  const saisies: Record<string, string> = {};
  for (const [nom, valeur] of formulaire.entries()) {
    if (nom.startsWith(PREFIXE) && typeof valeur === 'string') saisies[nom.slice(PREFIXE.length)] = valeur;
  }
  const etat = await enregistrerReglages({ auteur, saisies, depot: creerDepotReglagesSupabase() });
  // Valeurs et journal relus par la page après un enregistrement.
  if (etat.statut === 'enregistre') revalidatePath('/reglages');
  return etat;
}
