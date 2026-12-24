'use server';

import { exigerAcces } from '@/lib/acces/garde';
import { afficherClient, type ClientAffiche } from '@/lib/kpi/clients-affiches';
import { creerLecteurKpiSupabase } from '@/lib/kpi/lecteur-kpi-supabase';

export type SuiteClients = { ok: true; total: number; lignes: ClientAffiche[] } | { ok: false };

/** Suite de la liste des clients à réinscrire. Point d'entrée public : le contrôle d'accès est refait ici, avant toute lecture. */
export async function suiteClientsAction(decalage: number): Promise<SuiteClients> {
  await exigerAcces();
  if (!Number.isSafeInteger(decalage) || decalage < 0) {
    console.error('vue détaillée, suite des clients : décalage invalide');
    return { ok: false };
  }
  try {
    const { total, lignes } = await creerLecteurKpiSupabase().clientsAReinscrirePage(decalage);
    return { ok: true, total, lignes: lignes.map(afficherClient) };
  } catch (erreur) {
    console.error(`vue détaillée, suite des clients (décalage ${decalage}) : ${(erreur as Error).message}`);
    return { ok: false };
  }
}
