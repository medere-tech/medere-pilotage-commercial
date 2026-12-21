import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Lot 8 bis : actions serveur des absences, points d'entrée publics comme celle des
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
  commerciaux: async () => [{ recordId: 'recCOMMERCIALA01', nom: 'Commercial A' }],
  lister: async () => [],
  ajouter,
  modifier: vi.fn(),
  supprimer: vi.fn(),
}));
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/absences/depot-absences-supabase', () => ({ creerDepotAbsencesSupabase: creerDepot }));

const INITIAL = { statut: 'initial' as const, message: null, erreurs: {}, saisies: {} };
function formulaire(): FormData {
  const f = new FormData();
  f.set('commercial', 'recCOMMERCIALA01');
  f.set('du', '2026-12-21');
  f.set('au', '2026-12-24');
  return f;
}

describe('actions des absences', () => {
  beforeEach(() => {
    claims = null;
    ajouter.mockClear();
    creerDepot.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it.each([
    ['ajout', 'ajouterAbsenceAction'],
    ['modification', 'modifierAbsenceAction'],
    ['suppression', 'supprimerAbsenceAction'],
  ] as const)('%s sans session : refusée, aucune lecture ni écriture', async (_cas, action) => {
    const actions = await import('@/app/reglages/actions-absences');
    await expect(actions[action](INITIAL, formulaire())).rejects.toThrow('/connexion');
    expect(creerDepot).not.toHaveBeenCalled();
  });

  it('ajout par un email hors liste : refusé, aucune écriture', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    const { ajouterAbsenceAction } = await import('@/app/reglages/actions-absences');
    await expect(ajouterAbsenceAction(INITIAL, formulaire())).rejects.toThrow('/connexion?motif=refuse');
    expect(ajouter).not.toHaveBeenCalled();
  });

  it('personne autorisée : ajout avec son email comme auteur', async () => {
    claims = { email: A };
    const { ajouterAbsenceAction } = await import('@/app/reglages/actions-absences');
    expect((await ajouterAbsenceAction(INITIAL, formulaire())).statut).toBe('enregistre');
    expect(ajouter).toHaveBeenCalledWith(A, 'recCOMMERCIALA01', '2026-12-21', '2026-12-24');
    expect(revalidatePath).toHaveBeenCalledWith('/reglages');
  });
});
