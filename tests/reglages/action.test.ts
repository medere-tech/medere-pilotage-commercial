import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Action serveur de l'écran Réglages : un point d'entrée public (guide « Authentication » de Next.js,
 * « Treat Server Actions with the same security considerations as public-facing API endpoints »).
 * Le contrôle d'accès s'y refait, avant toute lecture. Seule voie d'écriture de l'écran.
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
const enregistrer = vi.fn(async () => undefined);
const creerDepot = vi.fn(() => ({
  lire: async () => [{ cle: 'objectif_equipe_hebdo', valeur: '13000.00', unite: 'euros', libelle: 'Objectif', modifieLe: '2026-12-16T09:00:00Z' }],
  journal: async () => [],
  enregistrer,
}));
const revalidatePath = vi.fn();
const updateTag = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath, updateTag, unstable_cache: (f: unknown) => f }));
vi.mock('@/lib/reglages/depot-reglages-supabase', () => ({ creerDepotReglagesSupabase: creerDepot }));
vi.mock('@/lib/objectifs/depot-objectifs-supabase', () => ({ creerDepotObjectifsSupabase: () => ({}) }));
vi.mock('@/lib/absences/depot-absences-supabase', () => ({ creerDepotAbsencesSupabase: () => ({}) }));
vi.mock('@/lib/journees/depot-journees-supabase', () => ({ creerDepotJourneesSupabase: () => ({}) }));

const OPERATIONS = { a: { type: 'reglage', cle: 'objectif_equipe_hebdo', valeur: '14000' } } as const;

describe('action « enregistrer »', () => {
  beforeEach(() => {
    claims = null;
    enregistrer.mockClear();
    creerDepot.mockClear();
    revalidatePath.mockClear();
    updateTag.mockClear();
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
    const { enregistrerAction } = await import('@/app/reglages/actions');
    await expect(enregistrerAction(OPERATIONS)).rejects.toThrow(chemin);
    expect(creerDepot).not.toHaveBeenCalled();
    expect(enregistrer).not.toHaveBeenCalled();
  });

  it('personne autorisée : enregistre avec son email comme auteur, puis la page est relue', async () => {
    claims = { email: A };
    const { enregistrerAction } = await import('@/app/reglages/actions');
    expect((await enregistrerAction(OPERATIONS)).statut).toBe('enregistre');
    expect(enregistrer).toHaveBeenCalledWith(A, { reglages: { objectif_equipe_hebdo: 14000 }, objectifs: [], objectifs_totaux: [], absences: [], journees: [] });
    expect(revalidatePath).toHaveBeenCalledWith('/reglages');
    // Les chiffres gardés dépendent des objectifs, des seuils et des absences.
    expect(updateTag).toHaveBeenCalledWith('lectures-ecrans');
  });

  it('saisie refusée : rien n’est effacé', async () => {
    claims = { email: A };
    const { enregistrerAction } = await import('@/app/reglages/actions');
    expect((await enregistrerAction({ a: { type: 'reglage', cle: 'objectif_equipe_hebdo', valeur: 'abc' } })).statut).toBe('refuse');
    expect(updateTag).not.toHaveBeenCalled();
  });
});
