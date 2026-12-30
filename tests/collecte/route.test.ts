import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

import { DepotMemoire } from '../aide/depot-memoire';

/*
 * La route est un fil entre la requête HTTP, l'environnement et les dépôts
 * Supabase. On remplace les seuls dépôts et la collecte Airtable (aucune base ni
 * source réelle), et on garde la vraie validation d'environnement, alimentée par
 * des valeurs factices.
 */
const depot = new DepotMemoire();
vi.mock('@/lib/collecte/depot-supabase', () => ({ creerDepotSupabase: () => depot }));
const depotAirtable = { factice: 'depot-airtable' };
vi.mock('@/lib/collecte/airtable/depot-airtable-supabase', () => ({ creerDepotAirtableSupabase: () => depotAirtable }));
const collecteAirtable = vi.fn();
// Lot 6 : le hacheur des numéros des clients est construit depuis l'environnement par la route.
const hacheurFactice = () => 'hache-factice';
const hacheurDepuisEnv = vi.fn(() => hacheurFactice);
vi.mock('@/lib/collecte/airtable/collecte-airtable', () => ({ executerCollecteAirtable: collecteAirtable, hacheurClientsDepuisEnv: hacheurDepuisEnv }));
const creerDepotAppels = vi.fn(() => ({ factice: 'depot-appels' }));
vi.mock('@/lib/collecte/appels/depot-appels-supabase', () => ({ creerDepotAppelsSupabase: creerDepotAppels }));

const revalidateTag = vi.fn();
vi.mock('next/cache', () => ({ revalidateTag, unstable_cache: (f: unknown) => f }));

const SECRET = CRON_SECRET_FACTICE;

function requete(entetes: Record<string, string> = {}) {
  return new Request('http://localhost/api/collecte/airtable', { method: 'POST', headers: entetes });
}

function contexte(source: string) {
  return { params: Promise.resolve({ source }) };
}

describe('POST /api/collecte/[source]', () => {
  beforeEach(() => {
    depot.ouvertures.length = 0;
    depot.terminaisons.length = 0;
    collecteAirtable.mockReset();
    revalidateTag.mockReset();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('AIRTABLE_TOKEN', 'jeton-airtable-factice');
    vi.stubEnv('AIRCALL_API_ID', '');
    vi.stubEnv('AIRCALL_API_TOKEN', '');
    vi.stubEnv('FLUNTER_API_KEY', '');
    vi.stubEnv('PHONE_HASH_SECRET', 'h'.repeat(48));
    creerDepotAppels.mockClear();
  });

  it('refuse un appel sans CRON_SECRET (401) et ne lance aucune collecte', async () => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete(), contexte('airtable'));
    expect(reponse.status).toBe(401);
    expect(depot.ouvertures).toEqual([]);
    expect(collecteAirtable).not.toHaveBeenCalled();
  });

  it.each([
    ['aircall', 'collecte aircall : non configurée, variables d’environnement AIRCALL_API_ID et AIRCALL_API_TOKEN absentes'],
    ['flunter', 'collecte flunter : non configurée, variable d’environnement FLUNTER_API_KEY absente'],
  ])('%s sans clé : une exécution « non configurée » (200), jamais « succès, 0 ligne », aucune lecture ni écriture d’appels', async (source, message) => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte(source));
    expect(reponse.status).toBe(200);
    const corps = (await reponse.json()) as { executionId: number };
    expect(corps).toEqual({ source, executionId: corps.executionId, statut: 'non_configuree', message });
    expect(depot.ouvertures).toEqual([source]);
    expect(depot.terminaisons).toEqual([{ id: corps.executionId, issue: { statut: 'non_configuree', message } }]);
    expect(creerDepotAppels).not.toHaveBeenCalled();
  });

  it('ne recopie jamais une clé dans la réponse', async () => {
    vi.stubEnv('FLUNTER_API_KEY', 'q'.repeat(48));
    vi.stubEnv('PHONE_HASH_SECRET', 'court');
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('flunter'));
    const texte = JSON.stringify(await reponse.json());
    expect(texte).not.toContain('q'.repeat(48));
    expect(texte).not.toContain('"court"');
  });

  it('lance la collecte Airtable avec le journal, le dépôt Airtable et le jeton lu à la demande', async () => {
    collecteAirtable.mockResolvedValue({ statut: 'succes', executionId: 5, mode: 'complete', lignes: 8400, avertissement: null });
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('airtable'));
    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({ source: 'airtable', executionId: 5, statut: 'succes', mode: 'complete', lignes: 8400, avertissement: null });
    const arguments_ = collecteAirtable.mock.calls[0]![0] as { depotCollectes: unknown; creerDepot: () => unknown; lireJeton: () => string; hacherNumero: unknown };
    expect(arguments_.depotCollectes).toBe(depot);
    expect(arguments_.creerDepot()).toBe(depotAirtable);
    expect(arguments_.lireJeton()).toBe('jeton-airtable-factice');
    expect(hacheurDepuisEnv).toHaveBeenCalledWith(process.env);
    expect(arguments_.hacherNumero).toBe(hacheurFactice);
  });

  it('collecte réussie : les lectures gardées pour les écrans sont effacées aussitôt', async () => {
    collecteAirtable.mockResolvedValue({ statut: 'succes', executionId: 5, mode: 'complete', lignes: 1, avertissement: null });
    const { POST } = await import('@/app/api/collecte/[source]/route');
    await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('airtable'));
    expect(revalidateTag.mock.calls).toEqual([['lectures-ecrans', { expire: 0 }]]);
  });

  it('effacement en panne : la collecte réussie le reste', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    revalidateTag.mockImplementation(() => { throw new Error('panne'); });
    collecteAirtable.mockResolvedValue({ statut: 'succes', executionId: 5, mode: 'complete', lignes: 1, avertissement: null });
    const { POST } = await import('@/app/api/collecte/[source]/route');
    expect((await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('airtable'))).status).toBe(200);
  });

  it.each(['non configurée', 'refusée'])('collecte %s : rien n’est effacé', async (cas) => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    await POST(requete(cas === 'refusée' ? {} : { authorization: `Bearer ${SECRET}` }), contexte('aircall'));
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it('déclare une durée maximale de 300 s, plafond de Vercel Hobby', async () => {
    const route = await import('@/app/api/collecte/[source]/route');
    expect(route.maxDuration).toBe(300);
  });

  it('refuse (500, sans détail de valeur) si l’environnement serveur est invalide, sans rien écrire', async () => {
    vi.stubEnv('CRON_SECRET', 'trop-court');
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: 'Bearer trop-court' }), contexte('airtable'));
    expect(reponse.status).toBe(500);
    expect(JSON.stringify(await reponse.json())).not.toContain('trop-court');
    expect(depot.ouvertures).toEqual([]);
  });
});
