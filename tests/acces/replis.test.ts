import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emailFactice } from '../aide/factices';

/* Lot 9.7b : le contenu d'un bloc replié est demandé par une action serveur, un point d'entrée public. Accès vérifié avant toute lecture. */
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
const lectures: string[] = [];
const espion = (nom: string) => () => {
  lectures.push(nom);
  return new Proxy({}, { get: () => async () => { throw new Error('panne factice'); } });
};
vi.mock('@/lib/ca/lecteur-supabase', () => ({ creerLecteurSupabase: espion('ca') }));
vi.mock('@/lib/alertes/lecteur-pilotage-supabase', () => ({ creerLecteurPilotageSupabase: espion('pilotage') }));

const actions = await import('@/app/_replis/actions');
const TOUTES = Object.entries(actions) as unknown as [string, (x: never) => Promise<unknown>][];

beforeEach(() => {
  lectures.length = 0;
  claims = null;
  vi.stubEnv('SUPABASE_URL', 'https://projet-factice.supabase.co');
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_factice');
  vi.stubEnv('DASHBOARD_EMAILS', A);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

it('six blocs repliés', () => expect(TOUTES).toHaveLength(6));

describe.each(TOUTES)('%s', (_nom, action) => {
  it.each([
    ['sans session', null, '/connexion'],
    ['email hors liste', { email: emailFactice('personne-hors-liste') }, '/connexion?motif=refuse'],
  ])('%s : refusée, rien n’est lu', async (_cas, session, chemin) => {
    claims = session;
    await expect(action('2026-12-22' as never)).rejects.toThrow(chemin);
    expect(lectures).toEqual([]);
  });

  it('personne autorisée : le contenu est lu ; une panne se dit, sans casser la page', async () => {
    claims = { email: A };
    await expect(action('2026-12-22' as never)).resolves.toBeTruthy();
    expect(lectures.length).toBeGreaterThan(0);
  });
});
