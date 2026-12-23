import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Lot 9.2b : actions serveur des objectifs mensuels, points d'entrée publics comme celle des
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
const enregistrer = vi.fn(async () => {});
const creerDepot = vi.fn(() => ({
  lister: async () => [{ commercialRecordId: 'recCOMMERCIALA01', nom: 'Commercial A', montant: null }],
  total: vi.fn(),
  enregistrer,
  supprimer: vi.fn(),
}));
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/objectifs/depot-objectifs-supabase', () => ({ creerDepotObjectifsSupabase: creerDepot }));

const INITIAL = { statut: 'initial' as const, message: null, erreurs: {}, saisies: {} };
function formulaire(): FormData {
  const f = new FormData();
  f.set('mois', '2026-12');
  f.set('montant:recCOMMERCIALA01', '8000');
  f.set('intrus', 'x');
  return f;
}

describe('actions des objectifs mensuels', () => {
  beforeEach(() => {
    claims = null;
    enregistrer.mockClear();
    creerDepot.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it.each([
    ['enregistrement', 'enregistrerObjectifsAction'],
    ['suppression', 'supprimerObjectifAction'],
  ] as const)('%s sans session : refusée, aucune lecture ni écriture', async (_cas, action) => {
    const actions = await import('@/app/reglages/actions-objectifs');
    await expect(actions[action](INITIAL, formulaire())).rejects.toThrow('/connexion');
    expect(creerDepot).not.toHaveBeenCalled();
  });

  it('enregistrement par un email hors liste : refusé, aucune écriture', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    const { enregistrerObjectifsAction } = await import('@/app/reglages/actions-objectifs');
    await expect(enregistrerObjectifsAction(INITIAL, formulaire())).rejects.toThrow('/connexion?motif=refuse');
    expect(enregistrer).not.toHaveBeenCalled();
  });

  it('personne autorisée : enregistrement avec son email comme auteur', async () => {
    claims = { email: A };
    const { enregistrerObjectifsAction } = await import('@/app/reglages/actions-objectifs');
    expect((await enregistrerObjectifsAction(INITIAL, formulaire())).statut).toBe('enregistre');
    expect(enregistrer).toHaveBeenCalledWith(A, 'recCOMMERCIALA01', '2026-12-01', 8000);
    expect(revalidatePath).toHaveBeenCalledWith('/reglages');
  });
});
