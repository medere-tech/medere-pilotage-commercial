import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ajouterPage } from '@/lib/kpi/suite-clients';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * « Voir les 20 suivants » : une action serveur est un point d'entrée public. L'accès s'y contrôle avant toute lecture, comme sur les pages.
 */
const A = emailFactice('personne-a');
let claims: Record<string, unknown> | null = null;
vi.mock('@/lib/acces/client-auth', () => ({ creerClientAuthLecture: async () => ({ auth: { getClaims: async () => ({ data: claims ? { claims } : null, error: null }) } }) }));
class Redirection extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (chemin: string) => {
    throw new Redirection(chemin);
  },
}));
const page = vi.fn(async (decalage: number) => ({
  total: 45,
  lignes: [{ clientRecordId: `recCLIENT${decalage}`, commercialRecordId: null, nom: null, bloc: 'non_rattache', specialite: null, montantReference: '10.00', dernierAppel: null, etatAppel: 'jamais' as const }],
}));
const creer = vi.fn(() => ({ clientsAReinscrirePage: page }));
vi.mock('@/lib/kpi/lecteur-kpi-supabase', () => ({ creerLecteurKpiSupabase: creer }));

describe('action « Voir les suivants » des clients à réinscrire', () => {
  beforeEach(() => {
    claims = { email: A };
    page.mockClear();
    creer.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it.each([
    ['sans session', null, '/connexion'],
    ['email hors liste', { email: emailFactice('personne-hors-liste') }, '/connexion?motif=refuse'],
  ])('%s : redirigée, aucune lecture', async (_cas, session, chemin) => {
    claims = session;
    const { suiteClientsAction } = await import('@/app/kpi/actions');
    await expect(suiteClientsAction(20)).rejects.toThrow(chemin);
    expect(creer).not.toHaveBeenCalled();
  });

  it('session autorisée : la page demandée, prête à afficher, sans identifiant hors du lien', async () => {
    const { suiteClientsAction } = await import('@/app/kpi/actions');
    const r = await suiteClientsAction(20);
    expect(page).toHaveBeenCalledWith(20);
    expect(r).toMatchObject({ ok: true, total: 45, lignes: [{ commercial: 'Sans commercial', specialite: 'Non renseignée', dernierAppel: 'Jamais appelé' }] });
  });

  it.each([-1, 2.5, Number.NaN, '20; drop', null])('décalage invalide (%s) : refusé sans lecture', async (decalage) => {
    const journal = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { suiteClientsAction } = await import('@/app/kpi/actions');
    expect(await suiteClientsAction(decalage as number)).toEqual({ ok: false });
    expect(page).not.toHaveBeenCalled();
    journal.mockRestore();
  });

  it('base en panne : échec dit à l’écran, cause journalisée', async () => {
    const journal = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    page.mockRejectedValueOnce(new Error('clients_a_reinscrire_page : panne'));
    const { suiteClientsAction } = await import('@/app/kpi/actions');
    expect(await suiteClientsAction(20)).toEqual({ ok: false });
    expect(journal.mock.calls.flat().join(' ')).toContain('clients_a_reinscrire_page : panne');
    journal.mockRestore();
  });
});

describe('liste affichée', () => {
  const l = (n: number) => ({ lien: `fiche-${n}`, commercial: 'Commercial A', specialite: 'X', montant: '1,00 €', dernierAppel: 'Jamais appelé' });
  const liens = (r: { lignes: { lien: string }[] }) => r.lignes.map((x) => x.lien);

  it('la page suivante s’ajoute dans l’ordre ; un client déjà affiché ne l’est pas deux fois', () => {
    const r = ajouterPage({ lignes: [l(1), l(2)], total: 4 }, { lignes: [l(2), l(3)], total: 5 });
    expect(liens(r)).toEqual(['fiche-1', 'fiche-2', 'fiche-3']);
    expect(r.total).toBe(5);
  });

  it('page vide, ou rien de nouveau : fin de la liste, plus de bouton', () => {
    expect(ajouterPage({ lignes: [l(1), l(2)], total: 4 }, { lignes: [], total: 0 }).total).toBe(2);
    expect(ajouterPage({ lignes: [l(1)], total: 4 }, { lignes: [l(1)], total: 4 }).total).toBe(1);
  });
});
