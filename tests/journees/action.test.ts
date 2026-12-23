import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Lot 9.1b : actions serveur des journées spéciales, points d'entrée publics comme celle des
 * réglages (lot 7) : le contrôle d'accès s'y refait avant toute lecture ou écriture.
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
const ajouter = vi.fn(async () => 1);
const creerDepot = vi.fn(() => ({
  lister: async () => [],
  ajouter,
  modifier: vi.fn(),
  supprimer: vi.fn(),
}));
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/journees/depot-journees-supabase', () => ({ creerDepotJourneesSupabase: creerDepot }));

const INITIAL = { statut: 'initial' as const, message: null, erreurs: {}, saisies: {} };
function formulaire(): FormData {
  const f = new FormData();
  f.set('jour', '2026-12-17');
  f.set('libelle', 'Séminaire');
  return f;
}

describe('actions des journées spéciales', () => {
  beforeEach(() => {
    claims = null;
    ajouter.mockClear();
    creerDepot.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it.each([
    ['ajout', 'ajouterJourneeAction'],
    ['modification', 'modifierJourneeAction'],
    ['suppression', 'supprimerJourneeAction'],
  ] as const)('%s sans session : refusée, aucune lecture ni écriture', async (_cas, action) => {
    const actions = await import('@/app/reglages/actions-journees');
    await expect(actions[action](INITIAL, formulaire())).rejects.toThrow('/connexion');
    expect(creerDepot).not.toHaveBeenCalled();
  });

  it('ajout par un email hors liste : refusé, aucune écriture', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    const { ajouterJourneeAction } = await import('@/app/reglages/actions-journees');
    await expect(ajouterJourneeAction(INITIAL, formulaire())).rejects.toThrow('/connexion?motif=refuse');
    expect(ajouter).not.toHaveBeenCalled();
  });

  it('personne autorisée : ajout avec son email comme auteur', async () => {
    claims = { email: A };
    const { ajouterJourneeAction } = await import('@/app/reglages/actions-journees');
    expect((await ajouterJourneeAction(INITIAL, formulaire())).statut).toBe('enregistre');
    expect(ajouter).toHaveBeenCalledWith(A, '2026-12-17', 'Séminaire');
    expect(revalidatePath).toHaveBeenCalledWith('/reglages');
  });
});
