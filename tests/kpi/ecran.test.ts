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
    devis('envoye', '2026-12-01T10:00:00Z', '777.00', 'recCOMMERCIALF01'),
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
  const replis = [...html.matchAll(/<section[^>]*aria-labelledby="(?:t-appels|t-signature|t-clients|t-ca)".*?<\/section>/gs)].map((m) => [...m[0].matchAll(/<summary>(.*?)<\/summary>/g)].map((x) => x[1]));
  for (const r of replis) expect(new Set(r).size).toBe(r.length); // jamais deux détails au même nom dans une carte
  for (const [, id] of html.matchAll(/aria-labelledby="([^"]+)"/g)) expect(ids).toContain(id);
  return html;
}
const mot = (html: string) => texteVisible(html).replace(/\s+/g, ' ');
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return m[0];
};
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
    expect(a).toContain('80,0 % meilleur que l’équipe');
    expect(b).toContain('5,0 % moins bon que l’équipe');
    expect(b).toContain('20,0 % moins bon que l’équipe');
    const equipe = mot(rangee(html, 'Équipe'));
    expect(equipe).toContain('12,5 %');
    expect(equipe).toContain('50,0 %');
    expect(equipe).not.toContain('que l’équipe');
    const noms = [...section(html, 't-decroche').matchAll(/<th scope="row">([^<]+)/g)].map((m) => m[1]);
    expect(noms).toEqual(['Commercial A', 'Commercial B', 'Commercial C', 'Équipe', 'Freelance F']);
  });

  it('volume et part affichés ensemble ; sans objet et variable', async () => {
    const html = await rendre();
    const a = mot(rangee(html, 'Commercial A'));
    expect(a).toContain('4 270,00 € dont 3 à relancer'); // 2 de novembre, 40 € et 30 €
    expect(a).toContain('12 100,0 % de ses clients');
    expect(mot(rangee(html, 'Commercial C'))).toContain('Sans objet');
    expect(section(html, 't-decroche')).toContain('Variable estimé, novembre');
    expect(mot(rangee(html, 'Freelance F'))).not.toContain('que l’équipe');
    expect(mot(section(html, 't-decroche'))).toContain('CA par heure au téléphone : pas encore disponible');
  });

  it('téléphone : seuls les écarts nets, et les autres personnes nommées ensemble', async () => {
    const bloc = section(await rendre(), 't-decroche');
    const telephone = mot(bloc.slice(bloc.indexOf('cartes-telephone')));
    expect(telephone).toContain('Appels vers ventes 20,0 % meilleur que l’équipe');
    expect(telephone).toContain('Signature 20,0 % moins bon que l’équipe');
    expect(telephone).toContain('Aucun écart net avec l’équipe : Commercial C');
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
  it('appels, devis, clients et CA de l’équipe, tels que la base les donne', async () => {
    const html = await rendre();
    const appelsVentes = mot(section(html, 't-appels'));
    expect(appelsVentes).toContain('12,5 % des contacts joints achètent');
    expect(appelsVentes).toMatch(/Contacts joints 80 Convertis en vente 10/);
    const devisSignes = mot(section(html, 't-signature'));
    expect(devisSignes).toContain('50,0 % des devis créés sont signés, en 2,0 jours en moyenne');
    expect(devisSignes).toContain('12 devis en attente, pour 1 070,00 €');
    expect(devisSignes).toContain('7 jours ou moins 1 devis, 30,00 €');
    expect(devisSignes).toContain('De 8 à 30 jours 1 devis, 40,00 €');
    expect(devisSignes).toContain('Plus de 30 jours 10 devis, 1 000,00 €');
    expect(devisSignes).toContain('1 devis archivé à part, pour 999,00 €');
    const clients = mot(section(html, 't-clients'));
    expect(clients).toContain('23 clients de 2025 pas encore réinscrits');
    expect(clients).toContain('Nouveau');
    const ca = mot(section(html, 't-ca'));
    expect(ca).toContain('1 000,00 €');
    expect(ca).toContain('Part du Direct DPC : pas encore disponible');
    expect(ca).toMatch(/E-learning 50,0 %/i);
    // 5 spécialités, puis « Autres » : la sixième et la septième n'ont pas de ligne à elles.
    expect(ca).toContain('Autres (2)');
  });

  it('taux de désinscription toujours visible, avec « Provisoire » et sa raison', async () => {
    const clients = mot(section(await rendre(), 't-clients'));
    expect(clients).toContain('Provisoire');
    expect(clients).toContain('0,0 % du montant, 0,0 % en nombre');
    expect(clients).toContain('ont moins de 120 jours');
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
    expect(mot(html)).toContain('11 devis de l’équipe');
    expect(html.match(/<tr><th scope="row">/g)).toHaveLength(11);
    expect(html).not.toMatch(/777,00|999,00|\b30,00/);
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
    // Le calendrier montre la période affichée ; jamais au-delà d'aujourd'hui.
    expect(html).toMatch(/<input(?=[^>]*name="du")(?=[^>]*value="2026-11-01")/);
    expect(html).toMatch(/<input(?=[^>]*name="au")(?=[^>]*value="2026-11-30")/);
    expect(await rendre({ periode: 'semaine' })).toMatch(/<input(?=[^>]*name="au")(?=[^>]*value="2026-12-22")/);
  });

  it('données en retard : pas de conclusion, un bouton qui garde la période', async () => {
    await collectes('2026-12-22T08:00:00Z');
    const html = await rendre({ periode: '90_jours' });
    expect(mot(html)).toContain('ne sont pas à jour.');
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
    const touchees = fonction === 'ou_ca_decroche' ? ['t-decroche', 't-relances', 't-clients'] : [id];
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
