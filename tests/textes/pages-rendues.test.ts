import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { executerControleBrief } from '@/lib/alertes/controle-brief';
import { executerAlertes } from '@/lib/alertes/executer-alertes';

import { creerBaseMigree } from '../aide/base-test';
import { creerDepotControleBriefPglite } from '../aide/depot-controle-brief-pglite';
import { creerDepotAlertesPglite } from '../aide/depot-alertes-pglite';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { devis, insererDevis, reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction } from '../aide/donnees-kpi';
import { figerDate } from '../aide/horloge';
import { rendreComplet } from '../aide/rendu';
import { rpcPglite } from '../aide/rpc-pglite';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Lot 8 ter : les pages telles que la directrice commerciale les reçoit, rendues depuis la vraie base (PGlite,
 * migrations du dépôt) après de vrais passages du moteur d'alertes. Slack factice, données
 * inventées, « maintenant » figé au mardi 22/12/2026 à 11 h 00 (Paris).
 */
figerDate();

let base: PGlite;
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({ transportRecette: () => (f: string, a: Record<string, unknown>) => rpcPglite(base, f, a) }));

const A = 'recCOMMERCIALA01';
const messages: string[] = [];

async function heure(instant: string, slack = true): Promise<void> {
  for (const source of ['airtable', 'aircall', 'flunter']) {
    await base.query(
      `insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
       values ($1, $2::timestamptz - interval '6 minutes', $2::timestamptz - interval '5 minutes', 'succes', 1, 'incrementale')`,
      [source, instant],
    );
  }
  await executerAlertes({ depot: creerDepotAlertesPglite(base), slack: slack ? async (t) => void messages.push(t) : { absentes: ['SLACK_BOT_TOKEN'] }, maintenant: () => new Date(instant) });
}

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
  await appelAircall(base, { utilisateur: '501', debut: '2026-06-20T09:00:00Z', conversation: 60, numero: 'h-0' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-19T09:00:00Z', duree: 60, numero: 'h-0' });
  for (const jour of ['2026-11-02', '2026-11-30', '2026-12-10', '2026-12-21', '2026-12-22']) {
    await appelFlunter(base, { utilisateur: 'fl-a', debut: `${jour}T10:00:00Z`, duree: 60, numero: `h-${jour}` });
  }
  await client(base, { id: 'recCLIENTPR0001', telephone: 'h-2026-11-30', type: 'Nouveau', montantN1: '100.00', proprietaire: 'Commercial A' });
  await inscription(base, 'recINSPR000001', 'recCLIENTPR0001', '2026-12-01');
  await transaction(base, { date_ca: '2026-12-01', montant: '500.00', deal_closer: 'Commercial A', inscription: 'recINSPR000001', format: 'e_learning', specialite: 'Spécialité X' });
  await transaction(base, { date_ca: '2026-02-01', montant: '10.00', deal_closer: 'Commercial A' });
  await transaction(base, { date_ca: '2026-03-12', montant: '1000.00', deal_closer: 'Commercial A' });
  await transaction(base, { date_ca: '2026-03-12', montant: '-250.00', deal_closer: 'Commercial A', type: 'desinscription' });
  await transaction(base, { date_ca: '2026-12-22', montant: '12345.60', deal_closer: 'Commercial A' });
  await transaction(base, { date_ca: '2026-12-22', montant: '-1284.56', deal_closer: 'Commercial A', type: 'desinscription' });
  await insererDevis(base, [devis('envoye', '2026-12-14T09:00:00Z', '300.00', A)]);
  await insererDevis(base, [devis('envoye', '2026-06-01T09:00:00Z', '1234.50', A)]); // archivé (plus de 90 jours)
  await base.exec(`insert into journees_speciales (jour, libelle) values ('2026-12-17', 'Rencontres factices')`);
  await heure('2026-12-16T19:05:00Z'); // mercredi soir : alerte envoyée seule
  await heure('2026-12-17T08:10:00Z');
  await heure('2026-12-22T08:10:00Z'); // mardi : brief et ses alertes
  await heure('2026-12-22T09:10:00Z');
  // Lot 9.5 : trois contrôles du brief (raté sans destinataire, week-end, parti).
  for (const jour of ['2026-12-18', '2026-12-19', '2026-12-22']) {
    await executerControleBrief({ depot: creerDepotControleBriefPglite(base, `${jour}T09:30:00Z`), slack: { absentes: ['SLACK_SUPERVISION_ID'] } });
  }
});
afterAll(async () => {
  await base.close();
});

type Page = (p: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement>;
async function rendre(charger: () => Promise<{ default: unknown }>, parametres: Record<string, string> = {}): Promise<string> {
  const { default: page } = await charger();
  return rendreComplet(await (page as Page)({ searchParams: Promise.resolve(parametres) }));
}
const kpi = (parametres: Record<string, string>) => rendre(() => import('@/app/kpi/page'), parametres);
/** Contenu d'un bloc replié, tel que reçu à son ouverture. */
const replis = async (action: 'lireEvaluations' | 'lireDevisArchives' | 'lireDevisEnAttente' | 'lireMisesAJour') => rendreComplet((await (await import('@/app/_replis/actions'))[action]()) as ReactElement);
const alertes = () => rendre(() => import('@/app/alertes/page'));

describe('aucun texte interdit dans ce que la directrice commerciale reçoit', () => {
  const PAGES: [string, () => Promise<{ default: unknown }>, Record<string, string>][] = [
    ['jour', () => import('@/app/page'), {}],
    ['jour passé', () => import('@/app/page'), { jour: '2026-12-21' }],
    ['plus', () => import('@/app/plus/page'), {}],
    ['semaine', () => import('@/app/semaine/page'), {}],
    ['mois', () => import('@/app/mois/page'), {}],
    ['historique', () => import('@/app/historique/page'), {}],
    ['devis et clients', () => import('@/app/devis-clients/page'), {}],
    ['alertes', () => import('@/app/alertes/page'), {}],
    ['réglages', () => import('@/app/reglages/page'), {}],
    ['connexion', () => import('@/app/connexion/page'), { motif: 'refuse' }],
    ['vue détaillée, mois précédent', () => import('@/app/kpi/page'), { periode: 'mois_precedent' }],
    ['vue détaillée, 90 jours', () => import('@/app/kpi/page'), { periode: '90_jours' }],
    ['vue détaillée, printemps', () => import('@/app/kpi/page'), { periode: 'personnalisee', du: '2026-03-01', au: '2026-03-31' }],
    ['vue détaillée, période refusée', () => import('@/app/kpi/page'), { periode: 'personnalisee', du: '2025-01-01', au: '2026-03-31' }],
    ['fiche, 90 jours', () => import('@/app/commerciaux/page'), {}],
    ['fiche, mois précédent', () => import('@/app/commerciaux/page'), { periode: 'mois_precedent' }],
    ['fiche, CA seulement', () => import('@/app/commerciaux/page'), { commercial: 'recCOMMERCIALC01', periode: 'mois' }],
    ['fiche, freelance', () => import('@/app/commerciaux/page'), { commercial: 'recCOMMERCIALF01', periode: 'semaine' }],
    ['fiche, personne inconnue', () => import('@/app/commerciaux/page'), { commercial: 'inconnue' }],
  ];
  it.each(PAGES)('page %s', async (_nom, charger, parametres) => {
    const texte = texteVisible(await rendre(charger, parametres));
    expect(texte.length).toBeGreaterThan(100);
    expect(texte).not.toMatch(/(indisponibles?|non lue?s?|illisibles?) : la base/i); // la page a vraiment lu ses données
    expect(texte.split('\n').flatMap((l) => defauts(l))).toEqual([]);
  });

  it('messages Slack', () => {
    expect(messages.length).toBeGreaterThanOrEqual(3);
    // L'adresse d'un lien (devis dans Airtable) n'est pas du texte rédigé.
    expect(messages.flatMap((m) => m.split('\n')).flatMap((l) => defauts(l.replace(/https:\/\/\S+/g, 'lien')))).toEqual([]);
  });
});

describe('partie A : page Alertes', () => {
  it('le brief du jour ouvert, avec son heure d’envoi ; les autres dans la liste', async () => {
    const texte = texteVisible(await alertes()).replaceAll('\u00a0', ' ');
    expect(messages).toHaveLength(3);
    expect(texte).toContain('Brief du mardi 22/12');
    expect(texte).toContain('Envoyé sur Slack à 9 h 10');
    expect(texte).toContain('Mercredi 16/12 à 20 h 05'); // alerte partie seule, le soir
  });

  it('« Détail des évaluations » : fermé à l’ouverture ; aucune évaluation sans alerte au-dessus', async () => {
    const html = await alertes();
    expect(html).toContain('<details><summary>Détail des évaluations</summary>');
    expect(texteVisible(html.slice(0, html.indexOf('<details><summary>Détail')))).not.toMatch(/sans alerte|non déclenchée|pas d’alerte/);
  });
});

describe('lot 9.5 : contrôle du brief, dans le détail replié', () => {
  it('chaque contrôle est lisible, et l’état « non configuré » s’affiche tant que le destinataire manque', async () => {
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-factice');
    vi.stubEnv('SLACK_SUPERVISION_ID', '');
    const replie = texteVisible(await replis('lireEvaluations'));
    expect(replie.split('\n').flatMap((l) => defauts(l))).toEqual([]);
    expect(replie).toContain('État : non configuré');
    expect(replie).toContain('Contrôle du vendredi 18/12 : brief non parti, la tâche du matin n’a pas tourné ; message non configuré');
    expect(replie).toContain('Contrôle du samedi 19/12 : pas de contrôle, week-end');
    expect(replie).toContain('Contrôle du mardi 22/12 : brief parti');
    vi.stubEnv('SLACK_SUPERVISION_ID', 'UFACTICE02');
    expect(texteVisible(await replis('lireEvaluations'))).toContain('État : configuré');
    vi.unstubAllEnvs();
  });
});

describe('partie C : vue détaillée', () => {
  /** Parties qui dépendent de la période : du constat aux devis à relancer. */
  const sansInsecables = (texte: string) => texte.replaceAll('\u00a0', ' ');
  const blocs = (html: string) => sansInsecables(texteVisible(html.slice(html.indexOf('id="t-decroche"'), html.indexOf('</main>'))));
  const carte = (html: string, id: string) => sansInsecables(texteVisible(new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html)![0]));

  it('cinq périodes et un calendrier du/au, borné, dans l’adresse', async () => {
    const html = await kpi({});
    for (const cle of ['semaine', 'semaine_precedente', 'mois', 'mois_precedent', '90_jours']) expect(html).toContain(`href="/kpi?periode=${cle}"`);
    // Maquette : les deux dates n'apparaissent qu'avec « Dates libres ».
    expect(html).not.toContain('type="date"');
    const libres = await kpi({ periode: 'personnalisee', du: '2026-11-01', au: '2026-11-30' });
    expect(libres).toMatch(/<form(?=[^>]*action="\/kpi")(?=[^>]*method="get")/);
    expect(libres).toMatch(/<input[^>]*type="date"[^>]*min="2026-02-01"[^>]*max="2026-12-22"[^>]*name="du"|<input[^>]*name="du"[^>]*type="date"[^>]*min="2026-02-01"[^>]*max="2026-12-22"/);
    expect(texteVisible(libres)).toContain('366 jours au plus');
  });

  it('novembre par « Mois précédent » et par dates : mêmes blocs à l’écran', async () => {
    const parMois = blocs(await kpi({ periode: 'mois_precedent' }));
    expect(parMois).toMatch(/50,0 %/); // 2 contacts, 1 converti
    expect(blocs(await kpi({ periode: 'personnalisee', du: '2026-11-01', au: '2026-11-30' }))).toBe(parMois);
  });

  it('désinscription : taux visible sur toute période, avec la mention « Provisoire » si des ventes ont moins de 120 jours', async () => {
    const bloc = async (parametres: Record<string, string>) => {
      return carte(await kpi(parametres), 't-clients');
    };
    const mars = await bloc({ periode: 'personnalisee', du: '2026-03-01', au: '2026-03-31' });
    expect(mars).toMatch(/25,0 %/);
    expect(mars).not.toMatch(/provisoire/i);
    const aout = await bloc({ periode: 'personnalisee', du: '2026-08-01', au: '2026-08-31' });
    expect(aout).toMatch(/Provisoire/);
    expect(aout).toContain('Le taux de désinscription reste provisoire pendant 120 jours, le temps que les désinscriptions arrivent.');
    // Un seul jour de moins de 120 jours suffit ; aucun, et la mention disparaît.
    expect(await bloc({ periode: 'personnalisee', du: '2026-08-01', au: '2026-08-25' })).toMatch(/Provisoire/);
    expect(await bloc({ periode: 'personnalisee', du: '2026-08-01', au: '2026-08-24' })).not.toMatch(/provisoire/i);
    // Décembre : 500,00 € et 12 345,60 € inscrits, 1 284,56 € désinscrits.
    const decembre = await bloc({ periode: 'mois' });
    expect(decembre).toContain('Le taux de désinscription reste provisoire pendant 120 jours, le temps que les désinscriptions arrivent.');
    expect(decembre).toMatch(/10,0 % du montant,\s+[^%]+%\s+en nombre/);
    for (const periode of ['semaine', 'semaine_precedente', 'mois_precedent', '90_jours']) {
      const texte = await bloc({ periode });
      expect(texte).toMatch(/Provisoire/);
      expect(texte).toMatch(/%\s+du montant,\s+[^%]+%\s+en nombre|Aucun inscrit/);
    }
  });

  it('appels incomplets sur la période : message clair, jamais « 0 % »', async () => {
    const mars = carte(await kpi({ periode: 'personnalisee', du: '2026-03-01', au: '2026-03-31' }), 't-appels');
    expect(mars).toMatch(/Non disponible : .*complets que depuis le/);
    expect(mars).not.toMatch(/Contacts joints\n/);
  });

  it('variable : toujours celui d’un mois, dont le nom est écrit', async () => {
    expect(blocs(await kpi({ periode: '90_jours' }))).toContain('Variable estimé, décembre');
    expect(blocs(await kpi({ periode: 'mois_precedent' }))).toContain('Variable estimé, novembre');
  });

  it.each([
    ['début avant l’historique', { du: '2025-01-01', au: '2026-03-31' }],
    ['fin après aujourd’hui', { du: '2026-12-01', au: '2026-12-23' }],
    ['début après la fin', { du: '2026-12-10', au: '2026-12-01' }],
    ['date illisible', { du: '2026-02-30', au: '2026-03-01' }],
  ])('période refusée (%s) : message, aucun bloc de période', async (_cas, dates) => {
    const html = await kpi({ periode: 'personnalisee', ...dates });
    expect(html).toContain('role="alert"');
    for (const id of ['t-decroche', 't-appels', 't-signature', 't-clients', 't-ca']) expect(html).not.toContain(`id="${id}"`);
  });
});

describe('lot 9.1b : devis archivés et journées spéciales', () => {
  it('Devis : liste repliée des devis archivés, nombre, montant, délai du réglage et lien ; hors des devis en attente', async () => {
    const html = await rendre(() => import('@/app/devis-clients/page'));
    const debut = html.indexOf('<details><summary>Devis archivés');
    expect(debut).toBeGreaterThan(0);
    const bloc = texteVisible(html.slice(debut, html.indexOf('</details>', debut)));
    expect(bloc).toContain('Devis archivés (1)');
    expect(bloc).toContain('plus de 90 jours');
    expect(bloc).toMatch(/1\s234,50\s€/);
    // La liste n'est lue qu'à l'ouverture.
    expect(html).not.toMatch(/https:\/\/airtable\.com\/[^"]*rec(DV|CLIENT)/);
    const liste = await replis('lireDevisArchives');
    expect(texteVisible(liste)).toContain('créé le lundi 01/06');
    expect(liste.match(/https:\/\/airtable\.com\/[^"]*recDV/g)).toHaveLength(1);
    expect(texteVisible(html.slice(0, debut))).not.toMatch(/1\s234,50/);
  });

  it('Réglages : tous les réglages de la base sont modifiables, journées spéciales comprises', async () => {
    const html = await rendre(() => import('@/app/reglages/page'));
    const { rows } = await base.query<{ cle: string }>('select cle from reglages');
    expect(rows).toHaveLength(28);
    for (const { cle } of rows) expect(html.match(new RegExp(`<input[^>]*name="reglage:${cle}"`, 'g')), cle).toHaveLength(1);
    expect(html).toContain('>Journées spéciales</h2>');
    expect(html).toMatch(/<input(?=[^>]*id="journee-jour")(?=[^>]*type="date")/);
    expect(html).toMatch(/<input(?=[^>]*id="journee-libelle")/);
    expect(html).toContain('Supprimer la journée spéciale du jeudi 17/12');
    expect(texteVisible(html)).toContain('Rencontres factices');
  });
});

describe('noms des onglets et titres de page : ceux du brief, mot pour mot (décision du 23/12/2026)', () => {
  const titre = (html: string) => texteVisible(/<h1[^>]*>.*?<\/h1>/s.exec(html)![0]).trim();
  const ONGLETS: [string, string, () => Promise<{ default: unknown }>][] = [
    ['/', 'KPI du jour', () => import('@/app/page')],
    ['/semaine', 'Semaine en cours', () => import('@/app/semaine/page')],
    ['/mois', 'Mois en cours', () => import('@/app/mois/page')],
    ['/historique', 'Historique', () => import('@/app/historique/page')],
    ['/kpi', 'Vue détaillée', () => import('@/app/kpi/page')],
    ['/devis-clients', 'Devis', () => import('@/app/devis-clients/page')],
    ['/alertes', 'Alertes', () => import('@/app/alertes/page')],
    ['/reglages', 'Réglages', () => import('@/app/reglages/page')],
    ['/plus', 'Plus', () => import('@/app/plus/page')],
  ];

  it('menu : dix entrées, noms complets, adresses inchangées', async () => {
    const html = await rendre(() => import('@/app/plus/page'));
    const menu = /<nav aria-label="Navigation principale">.*?<\/nav>/s.exec(html)![0];
    const liens = [...menu.matchAll(/<a[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map((m) => [m[1], texteVisible(m[2]!).trim().replace(/\d+, \d+ alertes? aujourd’hui$/, '')]); // sans la pastille des alertes
    expect(liens).toEqual([...ONGLETS.slice(0, 5), ['/commerciaux', 'Commerciaux'], ...ONGLETS.slice(5)].map(([adresse, nom]) => [adresse, nom]));
  });

  it.each(ONGLETS)('%s : titre « %s »', async (_adresse, nom, charger) => {
    expect(titre(await rendre(charger))).toBe(nom);
  });

  it('période passée : jamais « en cours » ; le jour choisi est écrit à côté du titre', async () => {
    expect(titre(await rendre(() => import('@/app/semaine/page'), { jour: '2026-12-15' }))).toBe('Semaine du lundi 14/12 au dimanche 20/12');
    expect(titre(await rendre(() => import('@/app/mois/page'), { jour: '2026-11-15' }))).toBe('CA de novembre 2026');
    const jour = await rendre(() => import('@/app/page'), { jour: '2026-12-21' });
    expect(titre(jour)).toBe('KPI du jour');
    expect(jour).toMatch(/<h1>KPI du jour<\/h1><p>lundi 21\/12<\/p>/);
  });
});

describe('lot 9.4c : un nom ouvre la fiche de la personne, partout', () => {
  const ECRANS_AVEC_NOMS: [string, () => Promise<{ default: unknown }>, Record<string, string>][] = [
    ['KPI du jour', () => import('@/app/page'), {}],
    ['KPI d’un jour passé', () => import('@/app/page'), { jour: '2026-12-21' }],
    ['Semaine en cours', () => import('@/app/semaine/page'), {}],
    ['Mois en cours', () => import('@/app/mois/page'), {}],
    ['Historique', () => import('@/app/historique/page'), {}],
    ['Vue détaillée', () => import('@/app/kpi/page'), {}],
    ['Alertes', () => import('@/app/alertes/page'), {}],
    ['Devis', () => import('@/app/devis-clients/page'), {}],
  ];
  const LIEN = /<a [^>]*href="\/commerciaux\?commercial=([^"&]+)[^"]*"[^>]*>(.*?)<\/a>/gs;

  it.each(ECRANS_AVEC_NOMS)('%s', async (_nom, charger, parametres) => {
    const html = await rendre(charger, parametres);
    const liens = [...html.matchAll(LIEN)].map((m) => ({ id: m[1]!, lettre: /Commercial ([A-Z])/.exec(m[2]!)?.[1] })).filter((l) => l.lettre !== undefined);
    expect(liens.length).toBeGreaterThan(0);
    for (const l of liens) expect(l.id).toBe(`recCOMMERCIAL${l.lettre}01`);
    // Hors liens : restent le message Slack (copie du texte envoyé), les dessins et les précisions des lecteurs d'écran.
    const reste = html.replace(/<(a|pre|svg)\b.*?<\/\1>/gs, '').replace(/<!-- -->| aria-label="[^"]*"/g, '').replace(/<span class="lecture">[^<]*<\/span>/g, '');
    expect(texteVisible(reste).match(/Commercial [A-Z]\b.*/g)).toBeNull();
  });
});

describe('lot 9.4c : états des écrans Devis, Réglages et Plus', () => {
  it('Devis : heures de mise à jour en tête', async () => {
    expect(texteVisible(await rendre(() => import('@/app/devis-clients/page')))).toMatch(/À jour|en retard/);
  });

  it('Plus : adresse connectée, liens dans l’ordre de la maquette, mise à jour, déconnexion', async () => {
    const html = await rendre(() => import('@/app/plus/page'));
    const contenu = html.slice(html.indexOf('<main'));
    expect([...contenu.matchAll(/<li><a href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/alertes', '/commerciaux', '/historique', '/devis-clients', '/reglages']);
    const texte = texteVisible(contenu).replaceAll('\u00a0', ' ');
    expect(texte).toContain('Connexion : personne');
    for (const t of ['Mise à jour des données', 'Appels', 'Ventes', 'Devis', 'Prochaine mise à jour', 'Se déconnecter']) expect(texte).toContain(t);
  });
});
