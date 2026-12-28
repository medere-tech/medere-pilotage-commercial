import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Lot 7 : chaque page exige une session autorisée AVANT toute lecture de données. Les
 * lecteurs de données sont remplacés par des espions : sans session autorisée, la page
 * redirige et aucun lecteur n'est même créé (aucune donnée ne peut être rendue).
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

class LectureInterdite extends Error {}
const lectures: string[] = [];
function espion(nom: string) {
  return () => {
    lectures.push(nom);
    // Une session autorisée atteint les données : l'espion arrête la page ici.
    throw new LectureInterdite(nom);
  };
}
vi.mock('@/lib/ca/lecteur-supabase', () => ({ creerLecteurSupabase: espion('ca') }));
vi.mock('@/lib/alertes/lecteur-pilotage-supabase', () => ({ creerLecteurPilotageSupabase: espion('pilotage') }));
vi.mock('@/lib/kpi/lecteur-kpi-supabase', () => ({ creerLecteurKpiSupabase: espion('kpi') }));
vi.mock('@/lib/reglages/depot-reglages-supabase', () => ({ creerDepotReglagesSupabase: espion('reglages') }));

const PAGES = [
  ['jour', () => import('@/app/page')],
  ['semaine', () => import('@/app/semaine/page')],
  ['mois', () => import('@/app/mois/page')],
  ['historique', () => import('@/app/historique/page')],
  ['devis et clients', () => import('@/app/devis-clients/page')],
  ['alertes', () => import('@/app/alertes/page')],
  ['vue détaillée', () => import('@/app/kpi/page')],
  ['fiches commerciaux', () => import('@/app/commerciaux/page')],
  ['réglages', () => import('@/app/reglages/page')],
] as const;

const props = { searchParams: Promise.resolve({ jour: '2026-12-16' }) };

async function rendre(charger: () => Promise<{ default: (p: typeof props) => unknown }>): Promise<{ redirection: string | null; lecture: string | null }> {
  const { default: Page } = await charger();
  try {
    await Page(props);
    return { redirection: null, lecture: null };
  } catch (erreur) {
    if (erreur instanceof Redirection) return { redirection: erreur.message, lecture: null };
    if (erreur instanceof LectureInterdite) return { redirection: null, lecture: erreur.message };
    throw erreur;
  }
}

describe.each(PAGES)('page %s', (_nom, charger) => {
  beforeEach(() => {
    claims = null;
    lectures.length = 0;
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it('sans session : redirige vers la connexion, aucune donnée lue', async () => {
    expect(await rendre(charger)).toEqual({ redirection: '/connexion', lecture: null });
    expect(lectures).toEqual([]);
  });

  it('session d’un email non autorisé : refusée, aucune donnée lue', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    expect(await rendre(charger)).toEqual({ redirection: '/connexion?motif=refuse', lecture: null });
    expect(lectures).toEqual([]);
  });

  it('email retiré de la liste, session encore valide : refusé, aucune donnée lue', async () => {
    claims = { email: A };
    vi.stubEnv('DASHBOARD_EMAILS', emailFactice('personne-b'));
    expect(await rendre(charger)).toEqual({ redirection: '/connexion?motif=refuse', lecture: null });
    expect(lectures).toEqual([]);
  });

  it('session autorisée : la page atteint ses données', async () => {
    claims = { email: A };
    const { redirection, lecture } = await rendre(charger);
    expect(redirection).toBeNull();
    expect(lecture).not.toBeNull();
  });
});
