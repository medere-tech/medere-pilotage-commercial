import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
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
 * Lot 9.3.1b : écran Vue détaillée et ses états (maquette Analyse, T_Analyse), rendu depuis la vraie base
 * migrée. Données inventées. « Maintenant » : mardi 22/12/2026, 16 h 00 à Paris.
 */
figerDate('2026-12-22T15:00:00Z');
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';

let base: PGlite;
let pannes: string[] = [];
/** Une lecture retenue : elle ne répond qu'une fois la porte ouverte. */
let retenue: { fonction: string; ouverte: Promise<void> } | null = null;
const appels: string[] = [];
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({
  transportRecette: () => async (f: string, a: Record<string, unknown>) => {
    appels.push(f);
    if (pannes.includes(f) || pannes.includes('*')) throw new Error('panne simulée');
    if (retenue?.fonction === f) await retenue.ouverte;
    return rpcPglite(base, f, a);
  },
}));

const collectes = async (fin: string) => {
  await base.exec('delete from collect_runs');
  for (const s of ['airtable', 'aircall', 'flunter']) {
    await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '1 minute', $2, 'succes', 1, 'incrementale')`, [s, fin]);
  }
};

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await utilisateurFlunter(base, 'fl-b', 'commercial.b.adresse-factice');
  await utilisateurFlunter(base, 'fl-f', 'freelance.f.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
  await appelAircall(base, { utilisateur: '501', debut: '2026-06-01T09:00:00Z', conversation: 60, numero: 'h-debut' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-01T14:00:00Z', duree: 60, numero: 'h-debut-2' });
  let n = 0;
  // Novembre : A convertit 8 contacts sur 40, B 2 sur 40 (équipe : 10 sur 80, soit 12,5 %).
  for (const [qui, achats] of [['a', 8], ['b', 2]] as const) {
    for (let i = 0; i < 40; i++) {
      const cle = String(++n).padStart(6, '0');
      await appelFlunter(base, { utilisateur: `fl-${qui}`, debut: '2026-11-10T10:00:00Z', duree: 40, numero: `h-${cle}` });
      if (i >= achats) continue;
      await client(base, { id: `recCV${cle}`, telephone: `h-${cle}`, type: i % 2 === 0 ? 'Nouveau' : 'Existant' });
      await inscription(base, `recIV${cle}`, `recCV${cle}`, '2026-11-10');
      await transaction(base, { date_ca: '2026-11-10', montant: '100', deal_closer: `Commercial ${qui.toUpperCase()}`, inscription: `recIV${cle}`, format: i % 2 === 0 ? 'e_learning' : 'presentiel', specialite: `Spécialité ${1 + (i % 7)}` });
    }
  }
  await transaction(base, { date_ca: '2026-02-01', montant: '10.00', deal_closer: 'Commercial A' });
  await transaction(base, { date_ca: '2026-11-12', montant: '50.00', deal_closer: 'Freelance F', format: 'e_learning', specialite: 'Spécialité 1' });
  // Devis de l'équipe créés en novembre : A en signe 8 sur 10, B 2 sur 10 (équipe : 50 %).
  const cohorte = (qui: string, signes: number) => insererDevis(base, Array.from({ length: 10 }, (_, i) => devis(i < signes ? 'signe' : 'envoye', '2026-11-10T10:00:00Z', '100', qui, i < signes ? '2026-11-12' : null)));
  await cohorte(A, 8);
  await cohorte(B, 2);
  await insererDevis(base, [
    devis('envoye', '2026-12-10T10:00:00Z', '40.00', A), // 12 jours : à relancer
    devis('envoye', '2026-12-20T10:00:00Z', '30.00', A), // 2 jours : pas encore
    devis('envoye', '2026-12-16T10:00:00Z', '777.00', 'recCOMMERCIALF01'),
    devis('envoye', '2026-06-01T10:00:00Z', '999.00', A), // archivé
  ]);
  for (let i = 1; i <= 23; i++) await client(base, { id: `recCP${String(i).padStart(12, '0')}`, montantN1: `${1000 - i}.00`, proprietaire: i % 2 ? 'Commercial A' : 'Commercial B', telephone: i === 2 ? null : `h-cp-${i}` });
  await base.exec(`update airtable_clients set specialite = 'Spécialité client' where record_id = 'recCP000000000001'`);
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-12T10:00:00Z', duree: 40, numero: 'h-cp-1' });
}, 120_000);
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  pannes = [];
  retenue = null;
  appels.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await collectes('2026-12-22T14:30:00Z');
});
afterEach(() => {
  vi.restoreAllMocks();
});

const NOVEMBRE = { periode: 'mois_precedent' };
const element = async (parametres: Record<string, string>) => {
  const { default: Page } = await import('@/app/kpi/page');
  return (Page as unknown as (p: object) => Promise<ReactElement>)({ searchParams: Promise.resolve(parametres) });
};
async function rendre(parametres: Record<string, string> = NOVEMBRE): Promise<string> {
  const html = await rendreComplet(await element(parametres));
  expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);
  expect(html.match(/<h1/g)).toHaveLength(1);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  // Chaque région ou tableau nommé par un autre élément : cet élément existe.
  for (const [, id] of html.matchAll(/aria-labelledby="([^"]+)"/g)) expect(ids).toContain(id);
  return html;
}
const mot = (html: string) => texteVisible(html).replace(/\s+/g, ' ');
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return m[0];
};
/** Cartes repliables du téléphone, dans l'ordre de la page. */
const volets = (html: string) => [...html.matchAll(/<details class="carte volet[^"]*"( open="")?>.*?<\/details>/gs)].map((m) => ({ ouvert: m[1] !== undefined, texte: mot(m[0]) }));
const rangee = (html: string, nom: string) => {
  const m = new RegExp(`<tr[^>]*><th scope="row">${nom}.*?</tr>`, 's').exec(section(html, 't-decroche'));
  if (!m) throw new Error(`pas de ligne pour ${nom}`);
  return m[0];
};

describe('Où ça décroche', () => {
  it('une ligne par personne puis l’équipe ; repère avec un mot, jamais la couleur seule', async () => {
    const html = await rendre();
    const a = mot(rangee(html, 'Commercial A'));
    const b = mot(rangee(html, 'Commercial B'));
    expect(a).toContain('20,0 % meilleur que l’équipe');
    expect(a).toContain('80 % meilleur que l’équipe');
    expect(b).toContain('5,0 % moins bon que l’équipe');
    expect(b).toContain('20 % moins bon que l’équipe');
    const equipe = mot(rangee(html, 'Équipe'));
    expect(equipe).toContain('12,5 %');
    expect(equipe).toContain('50 %');
    expect(equipe).not.toContain('que l’équipe');
    const noms = [...section(html, 't-decroche').matchAll(/<th scope="row">([^<]+)/g)].map((m) => m[1]);
    expect(noms).toEqual(['Commercial A', 'Commercial B', 'Commercial C', 'Équipe', 'Freelance F']);
  });

  it('colonnes de la maquette, dans son ordre ; montants sans centimes ; CA par heure pas encore disponible, une seule fois par groupe', async () => {
    const html = await rendre();
    const table = section(html, 't-decroche').split('<table')[1]!;
    expect([...table.matchAll(/<th scope="col">(.*?)<\/th>/g)].map((m) => mot(m[1]!).trim())).toEqual([
      'Commercial', 'Appels vers ventes', 'Signature des devis', 'Délai de signature', 'Devis en attente', 'CA par heure au téléphone',
      'Clients 2025 non réinscrits', 'Non appelés depuis 60 j', 'Désinscriptions', 'Jours sans vente', 'Variable estimé, novembre',
    ]);
    const a = mot(rangee(html, 'Commercial A'));
    expect(a).toContain('2,0 j');
    expect(a).toContain('4 dont 3 en retard'); // 2 de novembre, 40 € et 30 €
    expect(a).toContain('12 11 856 €');
    expect(a).toContain('0,0 % 0,0 % en nb');
    expect(mot(rangee(html, 'Commercial C'))).toContain('Sans objet');
    expect(mot(rangee(html, 'Freelance F'))).toContain('1 777 €'); // aucun retard : le montant
    expect(mot(rangee(html, 'Freelance F'))).not.toContain('que l’équipe');
    expect(table.match(/rowSpan="3"[^>]*>.*?Pas encore disponible/gs)).toHaveLength(1);
    expect(a.match(/Pas encore disponible/g)).toHaveLength(1);
    expect(mot(rangee(html, 'Commercial B'))).not.toContain('Pas encore disponible');
  });

  it('téléphone : seuls les écarts nets, et les autres personnes nommées ensemble', async () => {
    const bloc = section(await rendre(), 't-decroche');
    const telephone = mot(bloc.slice(bloc.indexOf('cartes-telephone')));
    expect(telephone).toContain('Conversion 20,0 % meilleur que l’équipe');
    expect(telephone).toContain('Signature 20 % moins bon que l’équipe');
    expect(telephone).toContain('Commercial C : dans la moyenne de l’équipe');
    expect(telephone).not.toContain('Freelance F'); // sans comparaison (C43)
    expect(mot(bloc)).toContain('Seuls les écarts nets avec l’équipe s’affichent');
  });

  it('se fait attendre sans retenir le reste : la page s’affiche, l’attente est dite, puis le tableau arrive', async () => {
    let ouvrir!: () => void;
    retenue = { fonction: 'ou_ca_decroche', ouverte: new Promise((r) => (ouvrir = r)) };
    const flux = await renderToReadableStream(await element(NOVEMBRE), { progressiveChunkSize: Infinity });
    const lecteur = flux.getReader();
    const decodeur = new TextDecoder();
    let html = '';
    while (!html.includes('id="t-ca"') || !html.includes('Spécialité 1')) {
      const r = await lecteur.read();
      if (r.done) throw new Error('page finie sans la carte du CA');
      html += decodeur.decode(r.value, { stream: true });
    }
    expect(html).toContain('Comparaison de chaque personne avec l’équipe : quelques secondes.');
    expect(html).not.toContain('meilleur que l’équipe');
    ouvrir();
    for (let r = await lecteur.read(); !r.done; r = await lecteur.read()) html += decodeur.decode(r.value, { stream: true });
    expect(html).toContain('meilleur que l’équipe');
  });
});

describe('les quatre questions', () => {
  it('appels : la part qui achète, face à la période précédente, et l’entonnoir de la maquette', async () => {
    const html = await rendre();
    const carte = mot(section(html, 't-appels'));
    // 10 convertis sur 80. En octobre, aucun contact : rien n'est inventé pour la période précédente.
    expect(carte).toContain('12,5 % des contacts joints achètent Appels décrochés 80 Contacts joints 80 Convertis en vente sous 1 jour 10');
    expect(carte).toContain('CA par heure au téléphone Pas encore disponible');
    expect(carte).toContain('Numéro absent d’Airtable : 87,5 % des contacts joints'); // C26
    expect(section(html, 't-appels')).not.toContain('<table');
    expect(mot(section(await rendre({ periode: 'personnalisee', du: '2026-11-11', au: '2026-11-13' }), 't-appels'))).not.toContain('période précédente');
  });

  it('appels : le taux de la période précédente quand il existe', async () => {
    const html = await rendre({ periode: 'personnalisee', du: '2026-12-01', au: '2026-12-18' }); // avant : du 13/11 au 30/11
    expect(mot(section(html, 't-appels'))).not.toContain('sur la période précédente');
    const avant = await rendre({ periode: 'personnalisee', du: '2026-11-13', au: '2026-12-12' }); // avant : du 14/10 au 12/11
    expect(mot(section(avant, 't-appels'))).toContain('0,0 % des contacts joints achètent, 12,5 % sur la période précédente');
  });

  it('devis : signature en pourcentage entier, attente par ancienneté, lien vers les devis à relancer', async () => {
    const carte = mot(section(await rendre(), 't-signature'));
    expect(carte).toContain('50 % des devis sont signés, en 2,0 jours en moyenne');
    expect(carte).toContain('12 devis en attente, 1 070,00 €, par ancienneté');
    expect(carte).toContain('7 jours ou moins 1 devis, 30 €');
    expect(carte).toContain('De 8 à 30 jours 1 devis, 40 €');
    expect(carte).toContain('Plus de 30 jours 10 devis, 1 000 €');
    expect(carte).toContain('1 devis archivé à part, 999 €');
    expect(carte).toContain('Voir les 11 devis à relancer');
  });

  it('clients : nombre et montant, parts du CA en pourcentage dans une barre, clients non appelés avec le délai du réglage', async () => {
    const html = section(await rendre(), 't-clients');
    const carte = mot(html);
    expect(carte).toContain('23 clients de 2025 pas encore réinscrits, 22 724,00 € l’an dernier');
    expect(carte).toContain('Part du CA Récurrents 50 % Nouveaux 50 %');
    expect(html).toMatch(/class="part-recurrents" style="flex-grow:50"/);
    expect(carte).toMatch(/Clients non appelés depuis plus de 60 jours \d+/);
  });

  it('part du CA : une vente sans client retrouvé est dite sous la barre, jamais effacée', async () => {
    await transaction(base, { date_ca: '2026-11-20', montant: '100.00', deal_closer: 'Commercial A', inscription: 'recINTROUVABLE001' });
    const html = await rendre();
    await base.exec(`delete from airtable_transactions where date_ca = '2026-11-20'`);
    expect(mot(section(html, 't-clients'))).toMatch(/Client non retrouvé \d+ %/);
  });

  it('CA : montant, Direct DPC pas encore disponible, spécialités de couleurs différentes et formats, en pourcentage entier', async () => {
    const html = section(await rendre(), 't-ca');
    const carte = mot(html);
    expect(carte).toContain('1 000 € le mois précédent. Part du Direct DPC : pas encore disponible.');
    expect(carte).toMatch(/Par spécialité Spécialité 1 30 % Spécialité 2 20 % (?:Spécialité \d 10 % ){3}Autres 20 %/);
    expect(carte).toMatch(/Par format E-learning 50 % Présentiel 50 %/i);
    const specialites = html.slice(html.indexOf('Par spécialité'), html.indexOf('Par format'));
    expect([...specialites.matchAll(/class="(teinte-\d)"/g)].map((m) => m[1])).toEqual(['teinte-1', 'teinte-2', 'teinte-3', 'teinte-4', 'teinte-5', 'teinte-7']);
    expect(html.slice(html.indexOf('Par format'))).not.toContain('teinte-');
  });

  it('téléphone : quatre cartes repliables, la troisième fermée, le chiffre dans le titre', async () => {
    const v = volets(await rendre());
    expect(v.map((x) => x.ouvert)).toEqual([true, true, false, true]);
    expect(v[0]!.texte).toMatch(/^ Les appels deviennent-ils des ventes ? \?/);
    expect(v[0]!.texte).toContain('12,5 % Appels décrochés 80 Contacts joints 80 Convertis 10');
    expect(v[1]!.texte).toContain('50 % Délai moyen 2,0 jours En attente 12, pour 1 070 €');
    expect(v[1]!.texte).toContain('Plus de 30 jours 1 000 €');
    expect(v[2]!.texte).toContain('Clients de 2025 à réinscrire 23, pour 22 724 €');
    expect(v[2]!.texte).toContain('Nouveaux clients 50 % du CA');
    expect(v[2]!.texte).toContain('Désinscriptions, montant 0,0 % Désinscriptions, nombre 0,0 %');
    expect(v[2]!.texte).toContain('Désinscriptions provisoires');
    expect(v[3]!.texte).toContain('1 000 €');
    expect(v[3]!.texte).toContain('Venant du Direct DPC Pas encore disponible');
  });

  it('taux de désinscription toujours visible, avec « Provisoire » et sa raison', async () => {
    const clients = mot(section(await rendre(), 't-clients'));
    expect(clients).toContain('Provisoire');
    expect(clients).toContain('0,0 % du montant, 0,0 % en nombre');
    expect(clients).toContain('Le taux de désinscription reste provisoire pendant 120 jours, le temps que les désinscriptions arrivent.');
  });

  it('type de client hors de l’année connue d’Airtable : pas encore disponible, avec la raison', async () => {
    await regleLiensClients(base, 'en_attente', 'le champ « Type » est à relire');
    try {
      const clients = mot(section(await rendre(), 't-clients'));
      expect(clients).toContain('CA par type de client : pas encore disponible');
    } finally {
      await regleLiensClients(base, 'ok');
    }
  });
});

describe('devis à relancer et clients à réinscrire', () => {
  it('devis de l’équipe à relancer seulement, du plus ancien au plus récent, avec leur fiche', async () => {
    const html = section(await rendre(), 't-relances');
    expect(mot(html)).toContain('Sans signature depuis plus de 7 jours. Les noms des clients ne sont pas affichés ici.');
    expect(html.match(/<tr><th scope="row">/g)).toHaveLength(11);
    expect(html).not.toMatch(/777,00|999,00|\b30,00/);
    expect(mot(html)).toContain('Total 11 devis 1 040,00 €');
    expect(mot(html)).toMatch(/jeudi 10\/12 12 jours 40,00 €/);
    expect(html.match(/etiquette-erreur/g)).toHaveLength(10); // plus de 30 jours
    expect(html).toContain('href="/devis-clients"');
  });

  it('20 clients puis la suite, spécialité, dernier appel et fiche, sans nom de client', async () => {
    const html = section(await rendre(), 't-reinscrire');
    expect(html.match(/<tr><th scope="row">/g)).toHaveLength(20);
    const texte = mot(html);
    expect(texte).toContain('20 clients affichés sur 23');
    expect(texte).toContain('Voir les 3 suivants');
    expect(texte).toMatch(/Commercial A Spécialité client 999,00 € samedi 12\/12/);
    expect(texte).toContain('Sans numéro lisible');
    expect(texte).toContain('Jamais appelé');
    expect(html).toMatch(/href="https:\/\/airtable\.com\/[^"]+\/recCP000000000001"/);
    expect(texte).not.toContain('recCP');
  });
});

describe('états', () => {
  it('constat sous le titre, et dates de la période', async () => {
    const html = await rendre();
    expect(mot(html)).toContain('du dimanche 01/11 au lundi 30/11');
    expect(html).toContain('class="constat-titre"');
  });

  it('période : les six choix de la maquette ; le calendrier seulement avec « Dates libres », sur la période affichée', async () => {
    const html = await rendre();
    const choix = [...html.slice(html.indexOf('aria-label="Période"')).split('</nav>')[0]!.matchAll(/<a href="([^"]+)"( aria-current="page")?>(.*?)<\/a>/g)].map((m) => [m[3], m[1], m[2] !== undefined]);
    expect(choix).toEqual([
      ['Cette semaine', '/kpi?periode=semaine', false], ['Ce mois', '/kpi?periode=mois', false], ['90 jours', '/kpi?periode=90_jours', false],
      ['Semaine précédente', '/kpi?periode=semaine_precedente', false], ['Mois précédent', '/kpi?periode=mois_precedent', true],
      ['Dates libres', '/kpi?periode=personnalisee&amp;du=2026-11-01&amp;au=2026-11-30', false],
    ]);
    expect(html).not.toContain('type="date"');
    expect(await rendre({ periode: 'semaine' })).toContain('periode=personnalisee&amp;du=2026-12-21&amp;au=2026-12-22'); // jamais au-delà d'aujourd'hui
    const libre = await rendre({ periode: 'personnalisee', du: '2026-11-02', au: '2026-11-12' });
    expect(libre).toMatch(/<input(?=[^>]*name="du")(?=[^>]*value="2026-11-02")/);
    expect(libre).toMatch(/<input(?=[^>]*name="au")(?=[^>]*value="2026-11-12")/);
  });

  it('jour férié sans rien : une seule carte, la raison, et le retour aux 90 jours', async () => {
    const html = await rendre({ periode: 'personnalisee', du: '2026-11-11', au: '2026-11-11' });
    const texte = mot(html);
    expect(texte).toContain('Aucune donnée sur cette période.');
    expect(texte).toContain('Mercredi 11/11 était férié : ni appel, ni vente, ni devis. Choisissez une période qui contient au moins un jour ouvré.');
    expect(html).toMatch(/href="\/kpi\?periode=90_jours"[^>]*>Revenir à 90 jours/);
    expect(html).toContain('aria-label="Période"');
    expect(html).not.toMatch(/t-decroche|t-reinscrire|constat-titre/);
    expect(mot(await rendre({ periode: 'personnalisee', du: '2026-11-14', au: '2026-11-15' }))).toContain('Aucun jour ouvré sur cette période : ni appel, ni vente, ni devis.');
  });

  it('une vente un jour férié suffit à montrer la page', async () => {
    await transaction(base, { date_ca: '2026-11-11', montant: '5.00', deal_closer: 'Freelance F' });
    try {
      expect(await rendre({ periode: 'personnalisee', du: '2026-11-11', au: '2026-11-11' })).toContain('t-decroche');
    } finally {
      await base.exec(`delete from airtable_transactions where date_ca = '2026-11-11'`);
    }
  });

  it('données en retard : pas de conclusion, un bouton qui garde la période', async () => {
    await collectes('2026-12-22T08:00:00Z');
    const html = await rendre({ periode: '90_jours' });
    expect(mot(html)).toContain('Les ventes, les devis et les appels ne sont plus à jour.');
    expect(html).not.toContain('constat-titre');
    expect(html).toMatch(/<form[^>]*action="\/kpi"[^>]*><input type="hidden" name="periode" value="90_jours"/);
  });

  it('base en panne : une seule carte, rien d’autre', async () => {
    pannes = ['*'];
    const html = await rendre({ periode: 'personnalisee', du: '2026-11-01', au: '2026-11-30' });
    expect(mot(html)).toContain('Les données ne s’affichent pas.');
    expect(html).toMatch(/name="du" value="2026-11-01"/);
    expect(html).not.toContain('t-decroche');
  });

  it.each([
    ['ou_ca_decroche', 't-decroche'], ['conversion_appels', 't-appels'], ['signature_devis', 't-signature'], ['taux_desinscription', 't-clients'],
    ['clients_a_reinscrire', 't-clients'], ['parts_par_dimension', 't-ca'], ['clients_a_reinscrire_page', 't-reinscrire'], ['devis_en_attente_liste', 't-relances'], ['ca_par_ligne', 't-ca'],
  ])('%s en panne : dit dans sa carte, les autres restent', async (fonction, id) => {
    pannes = [fonction];
    const html = await rendre();
    expect(section(html, id)).toContain('role="alert"');
    const touchees = fonction === 'ou_ca_decroche' ? ['t-decroche', 't-relances', 't-clients', 't-signature'] : [id];
    for (const autre of ['t-decroche', 't-appels', 't-signature', 't-clients', 't-ca', 't-reinscrire', 't-relances'].filter((x) => !touchees.includes(x))) {
      expect(section(html, autre), autre).not.toContain('role="alert"');
    }
  });

  it('période refusée : message, aucune lecture de période, la liste des clients reste', async () => {
    const html = await rendre({ periode: 'personnalisee', du: '2025-01-01', au: '2026-03-31' });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('t-decroche');
    expect(section(html, 't-reinscrire')).toContain('Commercial A');
    for (const f of ['ou_ca_decroche', 'constat_vue_detaillee', 'conversion_appels', 'parts_par_dimension', 'taux_desinscription']) expect(appels).not.toContain(f);
  });

  it('période sans rien : des mots, jamais un taux inventé', async () => {
    const html = await rendre({ periode: 'personnalisee', du: '2026-10-05', au: '2026-10-06' });
    expect(mot(section(html, 't-appels'))).toContain('Aucun contact joint');
    expect(mot(section(html, 't-signature'))).toContain('Aucun devis créé');
    expect(mot(section(html, 't-ca'))).toContain('Aucune vente');
  });

  it('appels incomplets : pas encore disponible, avec la raison, jamais 0 %', async () => {
    const html = await rendre({ periode: 'personnalisee', du: '2026-03-01', au: '2026-03-31' });
    const carte = mot(section(html, 't-appels'));
    expect(carte).toMatch(/Non disponible : .*complets que depuis le/);
    expect(carte).not.toContain('0,0 %');
  });
});
