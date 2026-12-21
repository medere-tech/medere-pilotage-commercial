'use server';

import { revalidatePath } from 'next/cache';

import { creerDepotAbsencesSupabase } from '@/lib/absences/depot-absences-supabase';
import { ajouterAbsence, modifierAbsence, supprimerAbsence, type EtatAbsence } from '@/lib/absences/enregistrer';
import { exigerAcces } from '@/lib/acces/garde';

/**
 * Actions des absences (lot 8 bis, C27). Points d'entrée publics (guide « Authentication »
 * de Next.js) : le contrôle d'accès est refait ici, avant toute lecture ou écriture.
 */
function saisies(formulaire: FormData): Record<string, string> {
  const s: Record<string, string> = {};
  for (const nom of ['id', 'commercial', 'du', 'au']) {
    const v = formulaire.get(nom);
    if (typeof v === 'string') s[nom] = v;
  }
  return s;
}

async function executer(formulaire: FormData, faire: typeof ajouterAbsence): Promise<EtatAbsence> {
  const auteur = await exigerAcces();
  const etat = await faire({ auteur, saisies: saisies(formulaire), depot: creerDepotAbsencesSupabase() });
  // Absences et journal relus par la page après un enregistrement.
  if (etat.statut === 'enregistre') revalidatePath('/reglages');
  return etat;
}

export async function ajouterAbsenceAction(_precedent: EtatAbsence, formulaire: FormData): Promise<EtatAbsence> {
  return executer(formulaire, ajouterAbsence);
}

export async function modifierAbsenceAction(_precedent: EtatAbsence, formulaire: FormData): Promise<EtatAbsence> {
  return executer(formulaire, modifierAbsence);
}

export async function supprimerAbsenceAction(_precedent: EtatAbsence, formulaire: FormData): Promise<EtatAbsence> {
  return executer(formulaire, supprimerAbsence);
}
