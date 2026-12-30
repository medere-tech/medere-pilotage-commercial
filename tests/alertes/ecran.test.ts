import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { executerAlertes } from '@/lib/alertes/executer-alertes';

import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAlertesPglite } from '../aide/depot-alertes-pglite';
import { appelFlunter, insererCommerciauxAppels, utilisateurFlunter } from '../aide/donnees-appels';
import { devis, insererDevis } from '../aide/donnees-devis-clients';
import { transaction } from '../aide/donnees-kpi';
import { rendreComplet } from '../aide/rendu';
import { rpcPglite } from '../aide/rpc-pglite';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Page Alertes (lot 9.4b, maquettes Alertes, T_Alertes et Etats_composants), rendue depuis les vraies
 * migrations après de vrais passages du moteur. Slack factice, données inventées.
 */
let base: PGlite;
const pannes = new Set<string>();
const appels: string[] = [];
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({
  transportRecette: () => (f: string, a: Record<string, unknown>) => {
    appels.push(f);
    if (pannes.has(f)) throw new Error('panne factice');
    return rpcPglite(base, f, a);
  },
}));

const A = 'recCOMMERCIALA01';

async function heure(instant: string, slack: 'ok' | 'panne' | 'absent' = 'ok'): Promise<void> {
  for (const source of ['airtable', 'aircall', 'flunter']) {
    await base.query(
      `insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
       values ($1, $2::timestamptz - interval '6 minutes', $2::timestamptz - interval '5 minutes', 'succes', 1, 'incrementale')`,
      [source, instant],
    );
  }
  const envoi = async () => {
    if (slack === 'panne') throw new Error('Slack, chat.postMessage : réponse HTTP 503');
  };
  await executerAlertes({ depot: creerDepotAlertesPglite(base), slack: slack === 'absent' ? { absentes: ['SLACK_BOT_TOKEN'] } : envoi, maintenant: () => new Date(instant) });
}

async function page(instant: string, parametres: Record<string, string> = {}): Promise<string> {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
  try {
    const { default: Page } = await import('@/app/alertes/page');
    return await rendreComplet(await (Page as (p: object) => Promise<ReactElement>)({ searchParams: Promise.resolve(parametres) }));
  } finally {
    vi.useRealTimers();
  }
}
const net = (html: string) => texteVisible(html).replaceAll('\u00a0', ' ').replace(/\s+/g, ' ').trim();
const section = (html: string, id: string) => new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html)?.[0] ?? '';
const constat = (html: string) => net(/<div class="constat.*?<\/div>/s.exec(html)?.[0] ?? '');

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-21T10:30:00Z', duree: 60, numero: 'h-1' }); // 11 h 30 : tardif
  await transaction(base, { date_ca: '2026-12-14', montant: '1000.00', deal_closer: 'Commercial A' });
  await transaction(base, { date_ca: '2026-12-21', montant: '3610.10', deal_closer: 'Commercial A' });
  await base.exec(`update airtable_transactions set cree_le = '2026-02-01T10:00:00Z'`);
  await insererDevis(base, [devis('envoye', '2026-12-14T09:00:00Z', '300.00', A)]);
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  pannes.clear();
  appels.length = 0;
  vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-factice');
  vi.stubEnv('SLACK_DESTINATAIRE_ID', 'UFACTICE01');
  await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs;');
});

/** Vendredi 18 et mardi 22/12 : deux briefs ; aucun le lundi 21. */
async function deuxBriefs(slack: 'ok' | 'panne' | 'absent' = 'ok') {
  await heure('2026-12-18T08:10:00Z');
  await heure('2026-12-22T08:10:00Z', slack);
}

describe('aujourd’hui', () => {
  it('constat en tête, puis chaque alerte avec son niveau, son heure d’envoi et son action', async () => {
    await deuxBriefs();
    const html = await page('2026-12-22T10:00:00Z');
    expect(constat(html)).toMatch(/^\d+ alertes aujourd’hui, dont \d+ pour .*Vous avez reçu ces alertes sur Slack à l’heure indiquée\.$/);
    expect(html.indexOf('class="constat')).toBeLessThan(html.indexOf('t-du-jour'));
    const jour = section(html, 't-du-jour');
    const { rows } = await base.query<{ nb: number }>(`select nb from nb_alertes_du_jour('2026-12-22T10:00:00Z')`);
    expect(jour.match(/<li/g)).toHaveLength(rows[0]!.nb);
    expect(net(jour)).toContain('Commercial A : premier appel à 11 h 30');
    expect(net(jour)).toContain('Lundi 21/12, seuil fixé à 11 h 00');
    expect(net(jour)).toContain('1 devis non signé depuis plus de 7 jours');
    expect(net(jour)).toContain('Urgent');
    expect(net(jour)).toContain('À relancer');
    expect(net(jour)).toContain('9 h 10');
    expect(jour).toMatch(new RegExp(`href="/commerciaux\\?commercial=${A}"[^>]*>Préparer un point`));
    expect(jour).toMatch(/href="\/devis-clients"[^>]*>Voir les devis/);
    // Sur téléphone aussi (demande de Déthié, 28/12/2026) : ni le lien ni son en-tête ne sont masqués.
    expect(jour).toMatch(/<div class="carte-tete"><h2 id="t-du-jour">[^<]*<\/h2><a href="\/reglages#alertes">Modifier les seuils<\/a>/);
  });

  it('avant le brief : ni « aucune alerte », ni alerte de la veille', async () => {
    await heure('2026-12-21T08:10:00Z');
    const html = await page('2026-12-22T07:30:00Z');
    expect(constat(html)).toBe('Le brief du jour n’est pas encore parti. Les alertes du matin partent avec lui, à partir de 9 h 00.');
    expect(net(section(html, 't-du-jour'))).toContain('Les alertes du matin partent avec lui');
    expect(section(html, 't-du-jour')).not.toContain('<li');
  });

  it('week-end : le brief part les jours ouvrés', async () => {
    await heure('2026-12-18T08:10:00Z');
    expect(constat(await page('2026-12-19T10:00:00Z'))).toContain('partent les jours ouvrés');
  });
});

describe('briefs du matin', () => {
  it('derniers jours ouvrés, le plus récent ouvert ; un jour sans brief est dit', async () => {
    await deuxBriefs();
    const html = await page('2026-12-22T10:00:00Z');
    const liste = section(html, 't-briefs');
    expect([...liste.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/alertes?brief=2026-12-22#brief', '/alertes?brief=2026-12-18#brief']);
    expect(liste.match(/aria-current="true"/g)).toHaveLength(1);
    expect(net(liste)).toMatch(/Mardi 22\/12 \d alertes? 3 610,10 € dernier jour ouvré Lundi 21\/12 Pas de brief ce jour-là Vendredi 18\/12/);
    expect(net(section(html, 'brief'))).toContain('Brief du mardi 22/12');
  });

  it('le brief choisi dans l’adresse ; une adresse illisible ouvre le plus récent', async () => {
    await deuxBriefs();
    expect(net(section(await page('2026-12-22T10:00:00Z', { brief: '2026-12-18' }), 'brief'))).toContain('Brief du vendredi 18/12');
    for (const brief of ['2026-12-21', 'x', '2020-01-01']) expect(net(section(await page('2026-12-22T10:00:00Z', { brief }), 'brief'))).toContain('Brief du mardi 22/12');
  });

  it('chiffres du journal, sans recalcul : une vente corrigée après coup ne les change pas', async () => {
    await deuxBriefs();
    const avant = section(await page('2026-12-22T10:00:00Z'), 'brief');
    expect(net(avant)).toMatch(/Lundi 21\/12 : 3 610,10 € de CA\./);
    expect(net(avant)).toContain('CA 3 610,10 € sur 13 000 €');
    expect(net(avant)).toContain('Reste à faire 9 389,90 €');
    expect(net(avant)).toContain('Envoyé sur Slack à 9 h 10');
    await base.exec('begin');
    try {
      await base.exec(`update airtable_transactions set montant_final = 1; delete from airtable_devis;`);
      appels.length = 0;
      expect(section(await page('2026-12-22T10:00:00Z'), 'brief')).toBe(avant);
    } finally {
      await base.exec('rollback');
    }
    expect([...new Set(appels)].sort()).toEqual(['fraicheur_ecran', 'journal_alertes', 'jours_ouvres', 'nb_alertes_du_jour', 'reglages_alertes']);
  });

  it('chaque chiffre du message Slack est dans le brief affiché', async () => {
    await deuxBriefs();
    const brief = section(await page('2026-12-22T10:00:00Z'), 'brief');
    const [resume, message] = brief.split('<details');
    const montants = [...net(`<p ${message}`).matchAll(/\d[\d ]*,\d{2} €/g)].map((m) => m[0]);
    expect(montants.length).toBeGreaterThan(5);
    const affiche = net(resume!);
    for (const m of montants) expect(affiche.includes(m) || affiche.includes(m.replace(',00 €', ' €')), m).toBe(true);
  });

  it('envoi en échec : « Brief non reçu sur Slack », et le brief reste lisible', async () => {
    await deuxBriefs('panne');
    const html = await page('2026-12-22T08:20:00Z');
    const brief = net(section(html, 'brief'));
    expect(brief).toContain('Brief non reçu sur Slack');
    expect(brief).toContain('Slack n’a pas répondu à 9 h 10. Le brief est lisible ici.');
    expect(brief).toContain('3 610,10 €');
    expect(brief).not.toContain('Envoyé sur Slack');
    expect(brief).not.toMatch(/HTTP|503|postMessage/);
    expect(net(section(html, 't-briefs'))).toContain('Non reçu sur Slack');
    expect(constat(html)).toContain('Elles ne sont pas toutes parties sur Slack');
  });

  it('ancien brief (avant le CA du dernier jour ouvré et l’activité) : lisible, sans chiffre inventé', async () => {
    await base.query(
      `insert into alertes (regle, cle, periode_debut, periode_fin, declenchee, valeurs, evaluee_le, statut_envoi)
       values ('brief_matin', '2026-12-15', '2026-12-15', '2026-12-15', true, $1, '2026-12-15T08:10:00Z', 'non_configure')`,
      [JSON.stringify({ jour: '2026-12-15', ca_veille: 120.5, semaine: { ca_equipe: 120.5, objectif: 13000, reste_a_faire: 12879.5, projection: null }, comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' }, devis_en_attente: { nb_devis: 1, montant: 10 }, devis_franchis: { nb: 0, montant: 0, seuil_jours: 7 }, alertes: [] })],
    );
    const brief = net(section(await page('2026-12-22T10:00:00Z', { brief: '2026-12-15' }), 'brief'));
    expect(brief).toContain('Veille : 120,50 € de CA.');
    expect(brief).toContain('Brief non envoyé sur Slack');
    expect(brief).toContain('Aucune alerte');
    expect(brief).not.toContain('Absents');
  });
});

describe('alertes passées', () => {
  it('chaque alerte une seule fois, avec sa date d’envoi ; celles du jour n’y sont pas', async () => {
    await heure('2026-12-21T08:10:00Z');
    await deuxBriefs();
    const demain = await page('2026-12-23T07:00:00Z');
    const passees = section(demain, 't-passees');
    const tableau = passees.slice(0, passees.indexOf('</table>'));
    expect(net(tableau).split('Commercial A : premier appel à 11 h 30')).toHaveLength(2);
    expect(net(tableau)).toContain('Mardi 22/12 à 9 h 10');
    expect(net(tableau)).toContain('Commercial A, 300,00 €');
    const ouvrir = [...tableau.matchAll(/<a ([^>]*)>Ouvrir/g)].map((m) => m[1]!);
    expect(ouvrir.length).toBeGreaterThan(0);
    for (const a of ouvrir) expect(a).toContain('class="lien-ouvrir"'); // C60 : sans trait
    expect(net(section(await page('2026-12-22T10:00:00Z'), 't-passees'))).not.toContain('Mardi 22/12');
  });

  it('au-delà de 10 alertes : pages numérotées, brief choisi gardé dans l’adresse', async () => {
    for (let i = 0; i < 25; i++) {
      await base.query(
        `insert into alertes (regle, cle, commercial_record_id, declenchee, valeurs, evaluee_le, envoye_le, statut_envoi)
         values ('equipe_mercredi', $1, null, true, $2, $3, $3, 'envoye')`,
        [`t${i}`, JSON.stringify({ seuil_pct: 50, ca_equipe: 1000 + i, objectif: 13000, heure: '20:10' }), `2026-12-0${1 + (i % 9)}T19:10:00Z`],
      );
    }
    const page2 = section(await page('2026-12-22T10:00:00Z', { page: '2' }), 't-passees');
    expect(page2.match(/<tr/g)).toHaveLength(11); // en-tête et 10 lignes
    expect(page2).toContain('href="/alertes?page=1#t-passees"');
    expect(section(await page('2026-12-22T10:00:00Z', { page: '99' }), 't-passees').match(/<tr/g)).toHaveLength(6);
  });
});

describe('états', () => {
  it('journal en panne : une erreur claire, jamais « aucune alerte »', async () => {
    await deuxBriefs();
    pannes.add('journal_alertes');
    const html = await page('2026-12-22T10:00:00Z');
    expect(html).toContain('role="alert"');
    expect(net(html)).toContain('Les données ne s’affichent pas');
    expect(net(html)).not.toMatch(/Aucune alerte/i);
  });

  it.each(['jours_ouvres', 'reglages_alertes', 'executions_alertes', 'controles_brief_recents', 'fraicheur_ecran'])('%s en panne : alertes et briefs restent lisibles', async (f) => {
    await deuxBriefs();
    pannes.add(f);
    const html = await page('2026-12-22T10:00:00Z');
    expect(net(section(html, 'brief'))).toContain('Brief du mardi 22/12');
    expect(section(html, 't-du-jour')).toContain('<li');
  });

  it('données en retard : bandeau au-dessus du constat, avec un bouton ; les alertes restent lisibles', async () => {
    await deuxBriefs();
    const html = await page('2026-12-22T15:00:00Z');
    expect(html).toContain('class="bandeau-retard"');
    expect(html.indexOf('class="bandeau-retard"')).toBeLessThan(html.indexOf('class="constat'));
    expect(html).toMatch(/<form(?=[^>]*action="\/alertes")/);
    expect(section(html, 't-du-jour')).toContain('<li');
    expect(await page('2026-12-22T08:30:00Z')).not.toContain('class="bandeau-retard"');
  });

  it('aucun journal encore : textes d’attente, sans bloc cassé', async () => {
    const html = await page('2026-12-22T10:00:00Z');
    expect(net(section(html, 't-briefs'))).toContain('Aucun brief sur les 30 derniers jours');
    expect(net(section(html, 't-passees'))).toContain('Aucune alerte sur les 30 derniers jours');
  });

  it.each<['ok' | 'panne' | 'absent']>([['ok'], ['panne'], ['absent']])('textes de la page (Slack %s) : aucun texte interdit', async (slack) => {
    await deuxBriefs(slack);
    const texte = texteVisible(await page('2026-12-22T10:00:00Z'));
    expect(texte.split('\n').flatMap((l) => defauts(l))).toEqual([]);
  });

  it('détail replié : fermé, rien n’est lu pour lui ; à l’ouverture, le contrôle de 10 h 30', async () => {
    await deuxBriefs();
    appels.length = 0;
    const html = await page('2026-12-22T10:00:00Z');
    expect(appels.filter((f) => ['executions_alertes', 'controles_brief_recents'].includes(f))).toEqual([]);
    expect(html).toMatch(/<details[^>]*><summary>Détail des évaluations<\/summary>/);
    expect(html).not.toMatch(/<details[^>]* open/);
    const { lireEvaluations } = await import('@/app/_replis/actions');
    expect(net(await rendreComplet((await lireEvaluations()) as ReactElement))).toContain('Contrôle du brief à 10 h 30');
  });
});
