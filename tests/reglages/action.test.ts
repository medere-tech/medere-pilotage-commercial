import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Action serveur du formulaire des réglages : un point d'entrée public (guide
 * « Authentication » de Next.js, « Treat Server Actions with the same security
 * considerations as public-facing API endpoints »). Le contrôle d'accès s'y refait.
 */
const A = emailFactice('personne-a');
let claims: Record<string, unknown> | null = null;
vi.mock('@/lib/acces/client-auth', () => ({
  creerClientAuthLecture: async () => ({ auth: { getClaims: async () => ({ data: claims ? { claims } : null, error: null }) } }),
}));
class Redirection extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (chemin: string) => {
    throw new Redirection(chemin);
  },
}));
const modifier = vi.fn<(auteur: string, valeurs: Record<string, number>) => Promise<unknown[]>>(async () => [{ cle: 'objectif_equipe_hebdo', ancienneValeur: '13000.00', nouvelleValeur: '14000.00' }]);
const creerDepot = vi.fn(() => ({
  lire: async () => [{ cle: 'objectif_equipe_hebdo', valeur: '13000.00', unite: 'euros', libelle: 'Objectif', modifieLe: '2026-12-16T09:00:00Z' }],
  journal: async () => [],
  modifier,
}));
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/reglages/depot-reglages-supabase', () => ({ creerDepotReglagesSupabase: creerDepot }));

function formulaire(valeur: string): FormData {
  const f = new FormData();
  f.set('reglage:objectif_equipe_hebdo', valeur);
  return f;
}

describe('action « enregistrer les réglages »', () => {
  beforeEach(() => {
    claims = null;
    modifier.mockClear();
    creerDepot.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it.each([
    ['sans session', null, '/connexion'],
    ['session d’un email hors liste', { email: emailFactice('personne-hors-liste') }, '/connexion?motif=refuse'],
    ['session d’un email de la liste d’un autre domaine', { email: emailFactice('personne-a', 'autre-domaine.example') }, '/connexion?motif=refuse'],
  ])('%s : refusée, aucune lecture ni écriture', async (_cas, session, chemin) => {
    claims = session;
    const { enregistrerReglagesAction } = await import('@/app/reglages/actions');
    await expect(enregistrerReglagesAction({ statut: 'initial', message: null, erreurs: {}, saisies: {} }, formulaire('14000'))).rejects.toThrow(chemin);
    expect(creerDepot).not.toHaveBeenCalled();
    expect(modifier).not.toHaveBeenCalled();
  });

  it('personne autorisée : enregistre avec son email comme auteur', async () => {
    claims = { email: A };
    const { enregistrerReglagesAction } = await import('@/app/reglages/actions');
    const etat = await enregistrerReglagesAction({ statut: 'initial', message: null, erreurs: {}, saisies: {} }, formulaire('14000'));
    expect(etat.statut).toBe('enregistre');
    expect(modifier).toHaveBeenCalledWith(A, { objectif_equipe_hebdo: 14000 });
    expect(revalidatePath).toHaveBeenCalledWith('/reglages');
  });
});
