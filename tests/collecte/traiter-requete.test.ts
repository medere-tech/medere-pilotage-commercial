import { describe, expect, it, vi } from 'vitest';

import { AUTRE_CRON_SECRET_FACTICE, CRON_SECRET_FACTICE } from '../aide/factices';

import { traiterRequeteCollecte } from '@/lib/collecte/traiter-requete';

import { DepotMemoire } from '../aide/depot-memoire';

const SECRET = CRON_SECRET_FACTICE;
const AUTORISE = `Bearer ${SECRET}`;

describe('traiterRequeteCollecte', () => {
  it('refuse sans en-tête (401) et n’écrit rien', async () => {
    const depot = new DepotMemoire();
    const reponse = await traiterRequeteCollecte({ authorization: null, source: 'airtable', cronSecret: SECRET, creerDepot: () => depot });
    expect(reponse.status).toBe(401);
    expect(depot.ouvertures).toEqual([]);
    expect(depot.terminaisons).toEqual([]);
  });

  it('refuse un mauvais secret (401) et n’écrit rien', async () => {
    const depot = new DepotMemoire();
    const reponse = await traiterRequeteCollecte({
      authorization: `Bearer ${AUTRE_CRON_SECRET_FACTICE}`,
      source: 'airtable',
      cronSecret: SECRET,
      creerDepot: () => depot,
    });
    expect(reponse.status).toBe(401);
    expect(depot.ouvertures).toEqual([]);
  });

  it('vérifie le secret avant la source : une source inconnue sans secret donne 401, pas 404', async () => {
    const depot = new DepotMemoire();
    const reponse = await traiterRequeteCollecte({ authorization: null, source: 'inconnue', cronSecret: SECRET, creerDepot: () => depot });
    expect(reponse.status).toBe(401);
  });

  it('refuse une source inconnue (404) et n’écrit rien', async () => {
    const depot = new DepotMemoire();
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source: 'notion', cronSecret: SECRET, creerDepot: () => depot });
    expect(reponse.status).toBe(404);
    expect(depot.ouvertures).toEqual([]);
  });

  it.each(['airtable', 'aircall', 'hubspot'])('collecte à vide la source %s : une exécution ouverte puis terminée en succès, 0 ligne', async (source) => {
    const depot = new DepotMemoire();
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source, cronSecret: SECRET, creerDepot: () => depot });
    expect(reponse.status).toBe(200);
    expect(reponse.body).toEqual({ source, executionId: 1, statut: 'succes', lignes: 0 });
    expect(depot.ouvertures).toEqual([source]);
    expect(depot.terminaisons).toEqual([{ id: 1, issue: { statut: 'succes', lignes: 0 } }]);
  });

  it('rend 500 avec le contexte (source, étape) si la base refuse l’ouverture', async () => {
    const depot = new DepotMemoire();
    depot.echecOuverture = new Error('connexion refusée');
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source: 'aircall', cronSecret: SECRET, creerDepot: () => depot });
    expect(reponse.status).toBe(500);
    expect(reponse.body).toEqual({
      erreur: 'collecte aircall : ouverture de l’exécution impossible : connexion refusée',
    });
  });

  it('rend 500 avec l’identifiant de l’exécution si la base refuse la clôture', async () => {
    const depot = new DepotMemoire();
    depot.echecTerminaison = new Error('délai dépassé');
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source: 'hubspot', cronSecret: SECRET, creerDepot: () => depot });
    expect(reponse.status).toBe(500);
    expect(reponse.body).toEqual({
      erreur: 'collecte hubspot : clôture de l’exécution 1 impossible : délai dépassé',
    });
  });

  it('ne recopie jamais le secret dans la réponse', async () => {
    const depot = new DepotMemoire();
    depot.echecOuverture = new Error('échec');
    const reponses = await Promise.all([
      traiterRequeteCollecte({ authorization: 'Bearer faux', source: 'airtable', cronSecret: SECRET, creerDepot: () => depot }),
      traiterRequeteCollecte({ authorization: AUTORISE, source: 'airtable', cronSecret: SECRET, creerDepot: () => depot }),
    ]);
    for (const reponse of reponses) expect(JSON.stringify(reponse.body)).not.toContain(SECRET);
  });

  it('n’ouvre aucune connexion à la base pour un appel refusé ou une source inconnue', async () => {
    const creerDepot = vi.fn(() => new DepotMemoire());
    await traiterRequeteCollecte({ authorization: 'Bearer faux', source: 'airtable', cronSecret: SECRET, creerDepot });
    await traiterRequeteCollecte({ authorization: AUTORISE, source: 'notion', cronSecret: SECRET, creerDepot });
    expect(creerDepot).not.toHaveBeenCalled();
  });
});

describe('traiterRequeteCollecte : exécuteur par source (lot 2)', () => {
  it('confie la source à son exécuteur et rend son résultat (mode, lignes, avertissement)', async () => {
    const depot = new DepotMemoire();
    const airtable = vi.fn(async () => ({ executionId: 7, mode: 'incrementale' as const, lignes: 42, avertissement: null }));
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source: 'airtable', cronSecret: SECRET, creerDepot: () => depot, executeurs: { airtable } });
    expect(reponse).toEqual({ status: 200, body: { source: 'airtable', executionId: 7, statut: 'succes', mode: 'incrementale', lignes: 42, avertissement: null } });
    expect(airtable).toHaveBeenCalledWith(depot);
  });

  it('garde la collecte vide pour une source sans exécuteur', async () => {
    const depot = new DepotMemoire();
    const airtable = vi.fn();
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source: 'aircall', cronSecret: SECRET, creerDepot: () => depot, executeurs: { airtable } });
    expect(reponse.body).toEqual({ source: 'aircall', executionId: 1, statut: 'succes', lignes: 0 });
    expect(airtable).not.toHaveBeenCalled();
  });

  it('n’appelle aucun exécuteur pour un appel refusé', async () => {
    const airtable = vi.fn();
    const reponse = await traiterRequeteCollecte({ authorization: 'Bearer faux', source: 'airtable', cronSecret: SECRET, creerDepot: () => new DepotMemoire(), executeurs: { airtable } });
    expect(reponse.status).toBe(401);
    expect(airtable).not.toHaveBeenCalled();
  });

  it('rend 500 avec le message contextualisé de l’exécuteur en échec', async () => {
    const airtable = vi.fn(async () => {
      throw new Error('collecte airtable (complete), exécution 3, rapprochement des transactions : 500 suppressions sur 600 lignes refusées');
    });
    const reponse = await traiterRequeteCollecte({ authorization: AUTORISE, source: 'airtable', cronSecret: SECRET, creerDepot: () => new DepotMemoire(), executeurs: { airtable } });
    expect(reponse).toEqual({ status: 500, body: { erreur: 'collecte airtable (complete), exécution 3, rapprochement des transactions : 500 suppressions sur 600 lignes refusées' } });
  });
});
