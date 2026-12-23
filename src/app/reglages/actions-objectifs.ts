'use server';

import { revalidatePath } from 'next/cache';

import { exigerAcces } from '@/lib/acces/garde';
import { creerDepotObjectifsSupabase } from '@/lib/objectifs/depot-objectifs-supabase';
import { enregistrerObjectifs, supprimerObjectif, type EtatObjectifs } from '@/lib/objectifs/enregistrer';

/**
 * Actions des objectifs mensuels (lot 9.2b, C35). Points d'entrée publics (guide « Authentication »
 * de Next.js) : le contrôle d'accès est refait ici, avant toute lecture ou écriture.
 */
function saisies(formulaire: FormData): Record<string, string> {
  const s: Record<string, string> = {};
  for (const [nom, v] of formulaire.entries()) {
    if (typeof v === 'string' && (nom === 'mois' || nom === 'commercial' || nom.startsWith('montant:'))) s[nom] = v;
  }
  return s;
}

async function executer(formulaire: FormData, faire: typeof enregistrerObjectifs): Promise<EtatObjectifs> {
  const auteur = await exigerAcces();
  const etat = await faire({ auteur, saisies: saisies(formulaire), depot: creerDepotObjectifsSupabase() });
  // Même après un refus en cours de route, une partie a pu être enregistrée : la page est relue.
  revalidatePath('/reglages');
  return etat;
}

export async function enregistrerObjectifsAction(_precedent: EtatObjectifs, formulaire: FormData): Promise<EtatObjectifs> {
  return executer(formulaire, enregistrerObjectifs);
}

export async function supprimerObjectifAction(_precedent: EtatObjectifs, formulaire: FormData): Promise<EtatObjectifs> {
  return executer(formulaire, supprimerObjectif);
}
