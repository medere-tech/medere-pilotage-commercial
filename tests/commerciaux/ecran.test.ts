import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { devis, insererDevis, reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction } from '../aide/donnees-kpi';
import { figerDate } from '../aide/horloge';
import { rendreComplet } from '../aide/rendu';
import { rpcPglite } from '../aide/rpc-pglite';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Lot 9.3.2b : écran « Commerciaux », la fiche d'une personne et ses états (maquettes Fiche et T_Fiche), rendu
 * depuis la vraie base migrée. Données inventées. « Maintenant » : mardi 22/12/2026, 16 h 00 à Paris.
 */
figerDate('2026-12-22T15:00:00Z');
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';

let base: PGlite;
let pannes: string[] = [];
let appels: { f: string; args: Record<string, unknown> }[] = [];
/** Lectures qui dépassent un vingtième de seconde en production (mesuré le 29/12/2026) : une seule à la fois. */
const LOURDES = ['fiche_commercial', 'fiche_detail', 'historique_hebdo', 'clients_a_reinscrire_page', 'clients_a_reinscrire'];
const estLourde = (f: string, args: Record<string, unknown>) => LOURDES.includes(f) || (f === 'avancement_par_personne' && args.p_periode === 'mois');
let enCours: string[] = [];
let ensemble: string[][] = [];
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({
  transportRecette: () => async (f: string, args: Record<string, unknown>) => {
    appels.push({ f, args });
    if (pannes.includes(f) || pannes.includes('*')) throw new Error('panne simulée');
    if (!estLourde(f, args)) return rpcPglite(base, f, args);
    enCours.push(f);
    ensemble.push([...enCours]);
    try {
      await new Promise((r) => setTimeout(r, 5)); // le temps que les autres lectures soient lancées
      return await rpcPglite(base, f, args);
    } finally {
      enCours.splice(enCours.indexOf(f), 1);
    }
  },
}));

const collectes = async (fin: string) => {
  await base.exec('delete from collect_runs');
  for (const s of ['airtable', 'aircall', 'flunter']) {
    await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '1 minute', $2, 'succes', 1, 'incrementale')`, [s, fin]);
  }
};
const cle = (n: number) => String(n).padStart(12, '0');

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  for (const [uuid, qui] of [['fl-a', 'commercial.a'], ['fl-b', 'commercial.b'], ['fl-f', 'freelance.f']] as const) await utilisateurFlunter(base, uuid, `${qui}.adresse-factice`);
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
  await appelAircall(base, { utilisateur: '501', debut: '2026-05-01T09:00:00Z', conversation: 60, numero: 'h-debut' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-05-01T14:00:00Z', duree: 60, numero: 'h-debut-2' });
  await transaction(base, { date_ca: '2026-02-01', montant: '10.00', deal_closer: 'Commercial B' });
  // Novembre : A convertit 4 contacts sur 40, B 20 sur 40. Octobre : A en convertissait 20 sur 40.
  let n = 0;
  for (const [qui, jour, achats] of [['a', '2026-11-10', 4], ['b', '2026-11-10', 20], ['a', '2026-10-13', 20], ['b', '2026-10-13', 20]] as const) {
    for (let i = 0; i < 40; i++) {
      const k = cle(++n);
      await appelFlunter(base, { utilisateur: `fl-${qui}`, debut: `${jour}T10:00:00Z`, duree: 40, numero: `h-${k}` });
      if (i >= achats) continue;
      await client(base, { id: `recCV${k}`, telephone: `h-${k}` });
      await inscription(base, `recIV${k}`, `recCV${k}`, jour);
      await transaction(base, { date_ca: jour, montant: '100', deal_closer: `Commercial ${qui.toUpperCase()}`, inscription: `recIV${k}` });
    }
  }
  await transaction(base, { date_ca: '2026-12-15', montant: '250.00', deal_closer: 'Commercial C' });
  // Devis à relancer : 23 pour A, du 02/11 au 24/11 ; un pour B, un pour la freelance ; un trop récent, un archivé.
  await insererDevis(base, [
    ...Array.from({ length: 23 }, (_, i) => devis('envoye', `2026-11-${String(i + 2).padStart(2, '0')}T10:00:00Z`, `${100 + i}.00`, A)),
    devis('envoye', '2026-12-10T10:00:00Z', '40.00', B),
    devis('envoye', '2026-12-01T10:00:00Z', '777.00', F),
    devis('envoye', '2026-12-20T10:00:00Z', '31.00', A),
    devis('envoye', '2026-06-01T10:00:00Z', '999.00', A),
  ]);
  // Clients de 2025 : 43 pour A, de 1 043 € à 1 001 € ; 2 pour B ; 1 pour C.
  for (let i = 1; i <= 43; i++) await client(base, { id: `recCA${cle(i)}`, montantN1: `${1044 - i}.00`, proprietaire: 'Commercial A', telephone: i === 2 ? null : `h-ca-${i}` });
  for (let i = 1; i <= 2; i++) await client(base, { id: `recCB${cle(i)}`, montantN1: `${5000 + i}.00`, proprietaire: 'Commercial B', telephone: `h-cb-${i}` });
  await client(base, { id: `recCC${cle(1)}`, montantN1: '300.00', proprietaire: 'Commercial C', telephone: 'h-cc-1' });
  await base.exec(`update airtable_clients set specialite = 'Spécialité client' where record_id = 'recCA${cle(1)}'`);
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-12T10:00:00Z', duree: 40, numero: 'h-ca-1' });
}, 120_000);
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  pannes = [];
  appels = [];
  enCours = [];
  ensemble = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await collectes('2026-12-22T14:30:00Z');
});
afterEach(() => {
  vi.restoreAllMocks();
});

const mot = (html: string) => texteVisible(html).replace(/\s+/g, ' ');
async function rendre(parametres: Record<string, string> = {}): Promise<string> {
  const { default: Page } = await import('@/app/commerciaux/page');
  const html = await rendreComplet(await (Page as unknown as (p: object) => Promise<ReactElement>)({ searchParams: Promise.resolve(parametres) }));
  expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);
  expect(html.match(/<h1/g)).toHaveLength(1);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  for (const [, id] of html.matchAll(/aria-labelledby="([^"]+)"/g)) expect(ids).toContain(id);
  for (const [, id] of html.matchAll(/<label for="([^"]+)"/g)) expect(ids).toContain(id);
  return html;
}
const NOVEMBRE = { commercial: A, periode: 'mois_precedent' };
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return m[0];
};
const rangees = (html: string, id: string) => [...section(html, id).matchAll(/<tr><th scope="row">.*?<\/tr>/gs)].map((m) => mot(m[0]).trim());
const titreH1 = (html: string) => mot(/<h1[^>]*>.*?<\/h1>/s.exec(html)![0]).trim();
const CARTES = ['t-etapes', 't-entretien', 't-du-mois', 't-semaines', 't-detail', 't-relances', 't-reinscrire'];

describe('choix de la personne et de la période', () => {
  it('sans rien dans l’adresse : la première personne, sur 90 jours', async () => {
    const html = await rendre();
    expect(titreH1(html)).toBe('Commercial A');
    expect(mot(html)).toContain('du jeudi 24/09 au mardi 22/12');
    expect(html).toMatch(/<option value="90_jours" selected="">90 jours/);
  });

  it('un bouton par personne, CA seulement en dernier, freelances à part ; la personne affichée est dite ; la période est gardée', async () => {
    const html = await rendre({ commercial: B, periode: 'mois' });
    const nav = /<nav aria-label="Choisir un commercial".*?<\/nav>/s.exec(html)![0];
    expect([...nav.matchAll(/<a href="([^"]+)"( aria-current="true")?>(.*?)<\/a>/g)].map((m) => [m[3], m[1], m[2] !== undefined])).toEqual([
      ['Commercial A', `/commerciaux?commercial=${A}&amp;periode=mois`, false],
      ['Commercial B', `/commerciaux?commercial=${B}&amp;periode=mois`, true],
      ['Commercial C', `/commerciaux?commercial=${C}&amp;periode=mois`, false],
      ['Freelance', `/commerciaux?commercial=${F}&amp;periode=mois`, false],
    ]);
    expect(html).toMatch(new RegExp(`<option value="${B}" selected="">`));
    expect(html).toMatch(/<form[^>]*action="\/commerciaux"[^>]*method="get"/);
  });

  it('dates libres : les deux dates, et la personne gardée', async () => {
    const html = await rendre({ commercial: B, periode: 'personnalisee', du: '2026-11-02', au: '2026-11-12' });
    const formulaire = /<form[^>]*aria-label="Dates libres".*?<\/form>/s.exec(html)![0];
    expect(formulaire).toContain(`name="commercial" value="${B}"`);
    expect(formulaire).toMatch(/<input(?=[^>]*name="du")(?=[^>]*value="2026-11-02")/);
    expect(await rendre()).not.toContain('type="date"');
  });

  it('personne inconnue ou partie : un message, aucun chiffre, aucune lecture de fiche', async () => {
    const html = await rendre({ commercial: 'recINCONNU000001' });
    expect(mot(html)).toContain('Cette personne n’est pas suivie dans le tableau de bord.');
    for (const id of CARTES) expect(html).not.toContain(`id="${id}"`);
    expect(appels.map((a) => a.f)).not.toContain('fiche_commercial');
  });
});

describe('chiffres de la fiche', () => {
  it('constat, cinq étapes face à la période précédente et à l’équipe, une seule « Plus forte baisse »', async () => {
    const html = await rendre(NOVEMBRE);
    expect(mot(html)).toMatch(/Chez Commercial A, .*moins de contacts qui achètent/);
    const etapes = section(html, 't-etapes');
    expect([...etapes.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1])).toEqual(['Appels par jour', 'Taux de décroché', 'Contacts qui achètent', 'Devis signés', 'Panier moyen']);
    const achats = mot([...etapes.matchAll(/<li class="etape[^"]*">.*?<\/li>/gs)][2]![0]);
    expect(achats).toMatch(/10,0 % .*80,0 % avant 50,0 %, équipe 30,0 % Plus forte baisse/);
    expect(etapes.match(/Plus forte baisse<\/span>/g)).toHaveLength(1);
  });

  it('à aborder en entretien : trois sujets au plus, numérotés', async () => {
    const bloc = section(await rendre(NOVEMBRE), 't-entretien');
    const sujets = [...bloc.matchAll(/<li><b>(.*?)<\/b>/g)].map((m) => m[1]);
    expect(sujets.length).toBeGreaterThan(0);
    expect(sujets.length).toBeLessThanOrEqual(3);
    expect(sujets).toContain('La suite donnée aux appels');
  });

  it('carte du mois : semaine en cours et jours sans vente seulement si le mois contient aujourd’hui ; objectif absent, jamais zéro', async () => {
    const passe = mot(section(await rendre(NOVEMBRE), 't-du-mois'));
    expect(passe).toContain('Novembre 400,00 € Objectif pas encore disponible');
    expect(passe).toContain('Atteint Pas encore disponible');
    expect(passe).toContain('Variable estimé 22,00 €');
    expect(passe).toContain('Variable : 5,5 % du CA net du mois');
    expect(passe).not.toMatch(/Semaine en cours|sans vente/);
    const enCours = mot(section(await rendre({ commercial: C, periode: 'mois' }), 't-du-mois'));
    expect(enCours).toContain('Décembre 250,00 €');
    expect(enCours).toContain('Semaine en cours 0,00 €');
    expect(enCours).toMatch(/Jours ouvrés sans vente \d+/);
  });

  it('le détail : les chiffres de la personne, ce qui manque « Pas encore disponible »', async () => {
    const detail = mot(section(await rendre(NOVEMBRE), 't-detail'));
    expect(detail).toContain('CA du mois précédent 400,00 €');
    expect(detail).toContain('Contacts joints 40');
    expect(detail).toMatch(/Convertis en vente 4 /);
    expect(detail).toContain('Ventes sans client connu Aucune');
    expect(detail).toContain('CA par heure au téléphone Pas encore disponible');
    expect(detail).toContain('Part du Direct DPC Pas encore disponible');
    expect(detail).toContain('Devis en attente 24, pour 2 584,00 €');
    expect(detail).toContain('Délai moyen de signature Aucun devis signé');
  });

  it('CA seulement : appels « Non suivi », et ses lignes d’appels absentes du détail', async () => {
    const html = await rendre({ commercial: C });
    expect(mot(section(html, 't-etapes')).match(/Non suivi/g)).toHaveLength(3);
    expect(mot(html)).toContain('Suivi sur le CA seulement : aucun indicateur d’appels.');
    expect(mot(section(html, 't-detail'))).not.toMatch(/Contacts joints|Convertis|par heure|non appelés depuis/);
    expect(rangees(html, 't-reinscrire')[0]).toContain('Non suivi');
  });

  it('freelance : pas d’objectif à saisir, pas de repère d’équipe', async () => {
    const html = await rendre({ commercial: F, periode: 'mois_precedent' });
    const mois = mot(section(html, 't-du-mois'));
    expect(mois).toContain('freelance, sans objectif');
    expect(mois).not.toMatch(/Saisir|Atteint/);
    expect(mot(section(html, 't-etapes'))).not.toMatch(/équipe \d/);
  });

  it('CA par semaine : la courbe de la personne seulement', async () => {
    const html = section(await rendre(NOVEMBRE), 't-semaines');
    expect(mot(html)).toMatch(/Semaine du lundi 09\/11 au dimanche 15\/11 400,00 €/);
    expect(html).toContain('viewBox="0 0 1092 230"');
    expect(html).not.toContain('Un an plus tôt'); // aucune valeur de l'an dernier : ni ligne ni légende
  });
});

describe('listes de la personne', () => {
  it('devis : les siens seulement, du plus ancien au plus récent, 10, 10 puis 3, total entier', async () => {
    const html = await rendre(NOVEMBRE);
    const p1 = rangees(html, 't-relances');
    expect(p1).toHaveLength(10);
    expect(p1[0]).toMatch(/lundi 02\/11 Devis n° 1 100,00 € 50 jours/);
    expect(mot(section(html, 't-relances'))).toContain('23 devis, 2 553,00 €. Sans signature depuis plus de 7 jours.');
    const p2 = rangees(await rendre({ ...NOVEMBRE, page_devis: '2' }), 't-relances');
    const p3 = rangees(await rendre({ ...NOVEMBRE, page_devis: '3' }), 't-relances');
    expect([p2.length, p3.length]).toEqual([10, 3]);
    expect(p3[0]).toContain('Devis n° 21');
    expect(new Set([...p1, ...p2, ...p3]).size).toBe(23);
    expect([...p1, ...p2, ...p3].join(' ')).not.toMatch(/777,00|999,00|\b40,00|\b31,00/);
    expect(rangees(await rendre({ commercial: B }), 't-relances')).toHaveLength(1);
  });

  it('clients : les siens seulement, du plus gros au plus petit, cinq pages sans doublon', async () => {
    const pages = [];
    for (const page of ['1', '2', '3', '4', '5']) pages.push(rangees(await rendre({ ...NOVEMBRE, page }), 't-reinscrire'));
    expect(pages.map((p) => p.length)).toEqual([10, 10, 10, 10, 3]);
    const montants = pages.flat().map((r) => Number(/ ([\d ]+),00 €/.exec(r.replace(/n° \d+/, ''))![1]!.replace(/ /g, '')));
    expect(montants).toEqual(Array.from({ length: 43 }, (_, i) => 1043 - i));
    expect(pages[0]![0]).toMatch(/Spécialité client Client n° 1 1 043,00 € Il y a 10 jours/);
    expect(pages[0]![1]).toContain('Sans numéro lisible');
    expect(pages[2]![0]).toMatch(/Spécialité non renseignée Client n° 21 .*Jamais appelé/);
  });

  it('seule la page affichée est demandée à la base', async () => {
    await rendre({ ...NOVEMBRE, page: '3', page_devis: '2' });
    const demandes = (f: string) => appels.filter((a) => a.f === f).map((a) => a.args);
    expect(demandes('clients_a_reinscrire_page')).toEqual([{ p_commercial: A, p_limite: 10, p_decalage: 20 }]);
    expect(demandes('devis_a_relancer_page')).toEqual([{ p_commercial: A, p_limite: 10, p_decalage: 10 }]);
    for (const f of ['clients_a_reinscrire_liste', 'devis_en_attente_liste']) expect(demandes(f)).toEqual([]);
  });

  it('pages numérotées : adresse complète, ancre de la liste, l’autre liste reste où elle est', async () => {
    const html = await rendre({ ...NOVEMBRE, page: '2', page_devis: '2' });
    const nav = /<nav class="pagination" aria-label="Pages : clients à réinscrire">.*?<\/nav>/s.exec(html)![0];
    const debut = `/commerciaux?commercial=${A}&amp;periode=mois_precedent&amp;page_devis=2`;
    expect([...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([`${debut}#clients`, `${debut}#clients`, `${debut}&amp;page=2#clients`, `${debut}&amp;page=3#clients`, `${debut}&amp;page=4#clients`, `${debut}&amp;page=5#clients`, `${debut}&amp;page=3#clients`]);
    expect(html).toContain('id="clients"');
    expect(html).toContain('id="devis"');
    expect(mot(html)).not.toMatch(/Tout afficher|Afficher plus|suivants/);
  });

  it('page au-delà de la fin ou illisible : jamais une liste vide sans explication', async () => {
    const html = await rendre({ ...NOVEMBRE, page: '99' });
    expect(mot(section(html, 't-reinscrire'))).toContain('Cette page n’existe pas ou n’existe plus. Revenir à la première page');
    expect(rangees(await rendre({ ...NOVEMBRE, page: '0' }), 't-reinscrire')).toHaveLength(10);
  });

  it('« Ouvrir » mène à la fiche Airtable ; aucun nom, numéro ni identifiant à l’écran', async () => {
    const html = await rendre(NOVEMBRE);
    expect(section(html, 't-reinscrire')).toMatch(new RegExp(`href="https://airtable\\.com/[^"]+/recCA${cle(1)}" target="_blank" rel="noreferrer"`));
    expect(section(html, 't-relances')).toMatch(/href="https:\/\/airtable\.com\/[^"]+\/recDV/);
    expect(mot(html)).not.toMatch(/recC|recD|h-ca/);
  });

  it('rien à montrer : des mots', async () => {
    expect(mot(section(await rendre({ commercial: C }), 't-relances'))).toContain('Aucun devis à relancer.');
    expect(mot(section(await rendre({ commercial: F }), 't-reinscrire'))).toContain('Aucun client à réinscrire.');
  });
});

describe('lectures lancées (lot 9.7a)', () => {
  const noms = () => appels.map((a) => a.f);

  it.each([
    ['90 jours', { commercial: A }],
    ['mois passé', NOVEMBRE],
    ['mois en cours, freelance', { commercial: F, periode: 'mois' }],
    ['période refusée', { commercial: A, periode: 'personnalisee', du: '2025-01-01', au: '2026-03-31' }],
  ])('%s : jamais deux lectures lourdes à la fois', async (_cas, parametres) => {
    await rendre(parametres);
    expect(ensemble.length).toBeGreaterThan(1);
    expect(ensemble.filter((e) => e.length > 1)).toEqual([]);
  });

  it('plus aucun calcul pour toute l’équipe, et chaque fonction lue une seule fois', async () => {
    await rendre({ commercial: A });
    for (const f of ['ou_ca_decroche', 'parts_type_client', 'taux_desinscription', 'clients_a_reinscrire', 'clients_non_appeles', 'jours_sans_vente']) expect(noms(), f).not.toContain(f);
    // La pastille du menu et la fraîcheur ne sont lues qu'une fois par page grâce à `cache` de React, sans effet dans ce rendu de test.
    const lus = appels.filter((a) => !['nb_alertes_du_jour', 'fraicheur_ecran'].includes(a.f)).map((a) => `${a.f} ${JSON.stringify(a.args)}`);
    expect(lus.filter((l, i) => lus.indexOf(l) !== i)).toEqual([]);
    expect(appels.filter((a) => a.f === 'historique_hebdo').map((a) => a.args)).toEqual([{ p_commercial: A }]);
    // Le mois en cours vient de la fiche, qui le calcule déjà ; seule la semaine est lue à part.
    expect(appels.filter((a) => a.f === 'avancement_par_personne').map((a) => a.args.p_periode)).toEqual(['semaine']);
  });

  it('mois passé : lu à part, pour le bon mois, sans la semaine en cours qui n’est pas montrée', async () => {
    await rendre(NOVEMBRE);
    expect(appels.filter((a) => a.f === 'avancement_par_personne').map((a) => a.args)).toEqual([{ p_periode: 'mois', p_jour: '2026-11-30' }]);
  });

  it('période refusée : ni la fiche ni son détail', async () => {
    await rendre({ commercial: A, periode: 'personnalisee', du: '2025-01-01', au: '2026-03-31' });
    for (const f of ['fiche_commercial', 'fiche_detail', 'historique_hebdo']) expect(noms(), f).not.toContain(f);
  });
});

describe('états', () => {
  it('base en panne : une seule carte, et réessayer garde la personne', async () => {
    pannes = ['*'];
    const html = await rendre(NOVEMBRE);
    expect(titreH1(html)).toBe('Commerciaux');
    expect(mot(html)).toContain('Les données ne s’affichent pas.');
    expect(html).toContain(`name="commercial" value="${A}"`);
    for (const id of CARTES) expect(html).not.toContain(`id="${id}"`);
  });

  it.each([
    ['fiche_commercial', ['t-etapes', 't-entretien', 't-detail']], ['historique_hebdo', ['t-semaines']], ['avancement_par_personne', ['t-du-mois']], ['ca_par_ligne', ['t-detail']],
    ['fiche_detail', ['t-detail']], ['devis_a_relancer_page', ['t-relances']], ['clients_a_reinscrire_page', ['t-reinscrire']],
  ])('%s en panne : dit dans sa carte, les autres restent', async (fonction, touchees) => {
    pannes = [fonction];
    const html = await rendre(NOVEMBRE);
    for (const id of CARTES) expect(section(html, id).includes('role="alert"'), id).toBe(touchees.includes(id));
  });

  it('données en retard : pas de conclusion, un bouton qui garde la personne et la période', async () => {
    await collectes('2026-12-22T08:00:00Z');
    expect(await rendre(NOVEMBRE)).toContain('constat-titre'); // novembre était complet avant le retard
    const html = await rendre({ commercial: A, periode: '90_jours' });
    expect(html).not.toContain('constat-titre');
    expect(html).toMatch(new RegExp(`<form[^>]*action="/commerciaux"[^>]*><input type="hidden" name="commercial" value="${A}"`));
  });

  it('règle de réinscription non vérifiée : la liste le dit', async () => {
    await reglerRegleReinscription(base, 'en_attente', 'motif factice');
    try {
      expect(mot(section(await rendre(NOVEMBRE), 't-reinscrire'))).toContain('la règle n’a pas pu être vérifiée dans Airtable');
    } finally {
      await reglerRegleReinscription(base, 'ok');
    }
  });

  it('période sans jour ouvré ni rien pour cette personne : une seule carte ; une vente suffit à montrer la fiche', async () => {
    const ferie = { commercial: A, periode: 'personnalisee', du: '2026-11-28', au: '2026-11-29' };
    const html = await rendre(ferie);
    expect(mot(html)).toContain('Aucune donnée sur cette période.');
    expect(html).toContain(`href="/commerciaux?commercial=${A}&amp;periode=90_jours"`);
    for (const id of CARTES) expect(html).not.toContain(`id="${id}"`);
    await transaction(base, { date_ca: '2026-11-28', montant: '5.00', deal_closer: 'Commercial A' });
    try {
      expect(await rendre(ferie)).toContain('id="t-etapes"');
      expect(await rendre({ ...ferie, commercial: B })).toContain('id="t-vide"');
    } finally {
      await base.exec(`delete from airtable_transactions where date_ca = '2026-11-28'`);
    }
  });

  it('période refusée : le message, et les deux listes, qui décrivent aujourd’hui', async () => {
    const html = await rendre({ commercial: A, periode: 'personnalisee', du: '2025-01-01', au: '2026-03-31' });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('id="t-etapes"');
    expect(rangees(html, 't-reinscrire')).toHaveLength(10);
    expect(appels.map((a) => a.f)).not.toContain('fiche_commercial');
  });
});
