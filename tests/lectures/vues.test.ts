import { readFileSync } from 'node:fs';

import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ECRANS, rangDePreparation } from '@/app/_composants/menu';

import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciauxAppels } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { devis, insererDevis } from '../aide/donnees-devis-clients';
import { figerDate } from '../aide/horloge';
import { rpcPglite } from '../aide/rpc-pglite';
import { texteVisible } from '../aide/textes';

/* Lot 9.7b : chaque vue s'affiche sans attendre ses lectures longues, et ne lit rien pour ce qui est replié. */
figerDate('2026-12-22T15:02:00Z');
let base: PGlite;
const appels: string[] = [];
let retenues: string[] = [];
let liberer: () => void = () => undefined;
let porte = Promise.resolve();
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({
  transportRecette: () => async (f: string, a: Record<string, unknown>) => {
    appels.push(f);
    if (retenues.includes(f)) await porte;
    return rpcPglite(base, f, a);
  },
}));

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await insererTransactions(base, [tx('2026-12-22', '1234.50', 'Commercial A')]);
  await insererDevis(base, [devis('envoye', '2026-12-14T09:00:00Z', '300.00', 'recCOMMERCIALA01'), devis('envoye', '2026-06-01T09:00:00Z', '200.00', 'recCOMMERCIALA01')]);
});
afterAll(async () => {
  await base.close();
});
afterEach(() => liberer());
beforeEach(() => {
  appels.length = 0;
  retenues = [];
  porte = new Promise((ok) => (liberer = ok));
});

type Page = (p: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement>;
const VUES = {
  jour: () => import('@/app/page'),
  semaine: () => import('@/app/semaine/page'),
  mois: () => import('@/app/mois/page'),
  historique: () => import('@/app/historique/page'),
  devis: () => import('@/app/devis-clients/page'),
  alertes: () => import('@/app/alertes/page'),
  detail: () => import('@/app/kpi/page'),
  fiche: () => import('@/app/commerciaux/page'),
};

describe('affichage immédiat, puis chaque carte à son tour', () => {
  it.each<[keyof typeof VUES, string[], string, string]>([
    ['jour', ['a_traiter', 'avancement_equipe', 'comparaison_ca_avec_total'], 'CA du jour', 'CA de la semaine'],
    ['semaine', ['comparaison_ca_avec_total', 'constat_periode'], 'Semaine en cours', 'Face à la semaine précédente'],
    ['mois', ['comparaison_ca_avec_total', 'constat_periode'], 'Mois en cours', 'Comparaisons à date équivalente'],
    ['historique', ['historique_hebdo'], 'Historique', 'L’objectif tracé est celui'],
    ['devis', ['clients_a_reinscrire'], 'Taux de signature et délai moyen', 'Liste en attente'],
  ])('%s : la page part sans attendre %s', async (vue, lentes, toutDeSuite, ensuite) => {
    retenues = lentes;
    const { default: P } = (await VUES[vue]()) as unknown as { default: Page };
    const flux = (await renderToReadableStream(await P({ searchParams: Promise.resolve({}) }), { progressiveChunkSize: Infinity })) as ReadableStream<Uint8Array> & { allReady: Promise<void> };
    const lecteur = flux.getReader();
    const decodeur = new TextDecoder();
    // Tout ce qui part tant que les lectures longues n'ont pas répondu : fini quand plus rien n'arrive.
    let debut = '';
    let suivant = lecteur.read();
    for (;;) {
      const morceau = await Promise.race([suivant, new Promise<null>((ok) => setTimeout(() => ok(null), 400))]);
      if (morceau === null) break;
      debut += decodeur.decode(morceau.value, { stream: true });
      suivant = lecteur.read();
    }
    expect(texteVisible(debut)).toContain(toutDeSuite);
    expect(debut).toContain('class="squelette');
    expect(texteVisible(debut)).not.toContain(ensuite);
    liberer();
    let suite = '';
    for (let m = await suivant; !m.done; m = await lecteur.read()) suite += decodeur.decode(m.value, { stream: true });
    expect(texteVisible(suite)).toContain(ensuite);
  });
});

describe('rien n’est lu pour un bloc replié', () => {
  const REPLIEES = ['etat_collectes', 'moyennes_activite_semaine', 'devis_en_attente_liste', 'devis_archives_liste', 'clients_a_reinscrire_liste', 'executions_alertes', 'controles_brief_recents'];
  it.each(Object.keys(VUES) as (keyof typeof VUES)[])('%s', async (vue) => {
    const { rendreComplet } = await import('../aide/rendu');
    const { default: P } = (await VUES[vue]()) as unknown as { default: Page };
    const html = await rendreComplet(await P({ searchParams: Promise.resolve({}) }));
    expect(html).not.toContain('class="squelette');
    expect(appels.length).toBeGreaterThan(3);
    expect(appels.filter((f) => REPLIEES.includes(f))).toEqual([]);
  });

  it('les noms de ces lectures sont bien ceux que l’ouverture lance', async () => {
    const actions = await import('@/app/_replis/actions');
    await actions.lireMisesAJour();
    await actions.lireAppelsHorsJoursOuvres('2026-12-22');
    await actions.lireDevisEnAttente();
    await actions.lireDevisArchives();
    await actions.lireClientsAReinscrire(2025);
    await actions.lireEvaluations();
    expect(REPLIEES.filter((f) => !appels.includes(f))).toEqual([]);
  });

  it('le compte écrit dans le titre est celui de la liste', async () => {
    const { creerLecteurPilotageSupabase } = await import('@/lib/alertes/lecteur-pilotage-supabase');
    const l = creerLecteurPilotageSupabase();
    const general = (await l.devisEnAttente()).find((x) => x.bloc === 'total' && x.ligne === 'total')!;
    expect([general.nbDevis, (await l.devisArchives()).nb]).toEqual([1, 1]);
    expect([(await l.listeDevisEnAttente()).length, (await l.listeDevisArchives()).length]).toEqual([1, 1]);
  });
});

describe('préparation des autres vues depuis le menu', () => {
  it('l’une après l’autre, jamais la vue affichée ni Réglages', () => {
    const rangs = (actif: Parameters<typeof rangDePreparation>[1]) => ECRANS.map((e) => rangDePreparation(e.cle, actif));
    expect(rangs('jour')).toEqual([null, 0, 1, 2, 3, 4, 5, 6, null]);
    expect(rangs('mois')).toEqual([0, 1, null, 2, 3, 4, 5, 6, null]);
    expect(rangs('plus')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, null]);
  });
});

describe('rien n’est gardé hors du serveur', () => {
  it('chaque page reste rendue à la demande : aucun cache de page, partagé ou public', () => {
    for (const f of ['', 'semaine/', 'mois/', 'historique/', 'kpi/', 'commerciaux/', 'devis-clients/', 'alertes/', 'reglages/', 'plus/']) {
      const source = readFileSync(`src/app/${f}page.tsx`, 'utf8');
      expect(source, f).toContain("export const dynamic = 'force-dynamic';");
      expect(source, f).not.toMatch(/export const revalidate|use cache/);
    }
  });
});
