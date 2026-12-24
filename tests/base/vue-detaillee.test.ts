import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { phraseVueDetaillee } from '@/lib/constats/phrases-vue-detaillee';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { devis, insererDevis, reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction, viderKpi } from '../aide/donnees-kpi';

/*
 * Lot 9.3.1a, règles C43 à C48 et C16 amendée : ce que lira la Vue détaillée. Données inventées.
 * Les 90 jours finissant le mardi 22/12/2026 : du 24/09 au 22/12 ; les 90 d'avant : du 26/06 au 23/09.
 */
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01'; // suivie sur le CA seulement
const F = 'recCOMMERCIALF01'; // freelance
const MARDI = '2026-12-22';
const MARDI_16H = '2026-12-22T15:00:00Z';

let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await viderKpi(base);
  await base.exec(`delete from airtable_devis; delete from absences; delete from journees_speciales; delete from collect_runs;
    update reglages set valeur = case cle when 'seuil_decroche_secondes' then 30 when 'seuil_ecart_net_pct' then 20 when 'min_contacts_ecart_net' then 30 when 'min_devis_ecart_net' then 5
      when 'seuil_devis_jours' then 7 when 'seuil_devis_archive_jours' then 90 when 'debut_couverture_n1' then 20260201 when 'retard_collecte_heures' then 2 else valeur end`);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await utilisateurFlunter(base, 'fl-b', 'commercial.b.adresse-factice');
  await utilisateurFlunter(base, 'fl-f', 'freelance.f.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
});

type Ligne = Record<string, unknown>;
async function lire(appel: string, ...args: unknown[]): Promise<Ligne[]> {
  const { rows } = await base.query<{ r: Ligne[] }>(`select coalesce(json_agg(t), '[]'::json) as r from ${appel} t`, args);
  return rows[0]!.r;
}
const collectesFraiches = (a = '2026-12-22T14:30:00Z') =>
  base.query(
    `insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
     select s, $1::timestamptz - interval '1 minute', $1::timestamptz, 'succes', 1, 'incrementale' from unnest(array['airtable', 'aircall', 'flunter']) s`,
    [a],
  );
/** Les deux outils d'appels complets depuis le 01/06/2026. */
const appelsComplets = async () => {
  await appelAircall(base, { utilisateur: '501', debut: '2026-06-01T09:00:00Z', conversation: 60, numero: 'h-debut' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-01T14:00:00Z', duree: 60, numero: 'h-debut-2' });
};
let serie = 0;
/** `n` contacts joints le jour donné, dont `achats` achètent le jour même. */
async function contacts(qui: 'a' | 'b' | 'f', jour: string, n: number, achats: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    const cle = String(++serie).padStart(6, '0');
    await appelFlunter(base, { utilisateur: `fl-${qui}`, debut: `${jour}T10:00:00Z`, duree: 40, numero: `h-${cle}` });
    if (i < achats) {
      await client(base, { id: `recCV${cle}`, telephone: `h-${cle}` });
      await inscription(base, `recIV${cle}`, `recCV${cle}`, jour);
      await transaction(base, { date_ca: jour, montant: '100', deal_closer: qui === 'f' ? 'Freelance F' : `Commercial ${qui.toUpperCase()}`, inscription: `recIV${cle}` });
    }
  }
}
/** `n` devis créés le jour donné, dont `signes` signés `delai` jours plus tard. */
async function cohorte(qui: string, jour: string, n: number, signes: number, delai = 0): Promise<void> {
  const signature = new Date(Date.parse(`${jour}T00:00:00Z`) + delai * 86_400_000).toISOString().slice(0, 10);
  await insererDevis(base, Array.from({ length: n }, (_, i) => devis(i < signes ? 'signe' : 'envoye', `${jour}T10:00:00Z`, '100', qui, i < signes ? signature : null)));
}

describe('C16 amendée : signature des devis et délai sur toute période', () => {
  it('dates libres comprises ; les autres périodes gardent leurs bornes', async () => {
    await cohorte(A, '2026-10-05', 4, 1, 3);
    await cohorte(A, '2026-10-06', 2, 1, 6);
    await cohorte(A, '2026-10-07', 5, 5);
    const libre = (await lire(`signature_devis('personnalisee', '2026-10-06', '${MARDI}', '2026-10-05')`)).find((l) => l.commercial_record_id === A);
    expect(libre).toMatchObject({ periode: 'personnalisee', debut: '2026-10-05', fin: '2026-10-06', nb_crees: 6, nb_signes: 2, taux_pct: 33.3, delai_moyen_jours: 4.5 });
    const sans = (l: Ligne[]) => l.map((x) => ({ ...x, periode: null }));
    expect(sans(await lire(`signature_devis('90_jours', '${MARDI}', '${MARDI}')`))).toEqual(sans(await lire(`signature_devis('personnalisee', '${MARDI}', '${MARDI}', '2026-09-24')`)));
    expect((await lire(`signature_devis('semaine', '2026-10-06', '${MARDI}')`))[0]).toMatchObject({ debut: '2026-10-05', fin: '2026-10-11' });
    await expect(lire(`signature_devis('personnalisee', '2026-10-06', '${MARDI}')`)).rejects.toThrow(/date de début absente/);
  });
});

describe('C44 : devis en attente par ancienneté', () => {
  it('bornes à la seconde, archivés à part, et les trois tranches font le total en attente', async () => {
    await insererDevis(base, [
      devis('envoye', '2026-12-15T15:00:00Z', '10', A), // 7 jours pile
      devis('envoye', '2026-12-15T14:59:59Z', '20', A), // 7 jours et 1 seconde
      devis('envoye', '2026-11-22T15:00:00Z', '30', B), // 30 jours pile
      devis('envoye', '2026-11-22T14:59:59Z', '40', B),
      devis('envoye', '2026-09-23T15:00:00Z', '50', F), // 90 jours pile
      devis('envoye', '2026-09-23T14:59:59Z', '60', F),
      devis('envoye', '2026-12-22T10:00:00Z', '70', null),
      devis('signe', '2026-12-01T10:00:00Z', '999', A, '2026-12-02'),
    ]);
    const lignes = await lire('devis_par_anciennete($1::timestamptz)', MARDI_16H);
    const de = (bloc: string, qui: string | null = null) => lignes.filter((l) => l.bloc === bloc && l.commercial_record_id === qui).map((l) => [l.tranche, l.nb_devis, l.montant]);
    expect(de('equipe', A)).toEqual([['jusqu_a_7', 1, 10], ['de_8_a_30', 1, 20], ['de_31_a_90', 0, 0], ['archives', 0, 0]]);
    expect(de('equipe')).toEqual([['jusqu_a_7', 1, 10], ['de_8_a_30', 2, 50], ['de_31_a_90', 1, 40], ['archives', 0, 0]]);
    expect(de('freelances')).toEqual([['jusqu_a_7', 0, 0], ['de_8_a_30', 0, 0], ['de_31_a_90', 1, 50], ['archives', 1, 60]]);
    expect(de('non_attribue')[0]).toEqual(['jusqu_a_7', 1, 70]);
    const [attente] = (await lire('devis_en_attente($1::timestamptz)', MARDI_16H)).filter((l) => l.bloc === 'total');
    const total = lignes.filter((l) => l.bloc === 'total' && l.tranche !== 'archives');
    expect([total.reduce((s, l) => s + Number(l.nb_devis), 0), total.reduce((s, l) => s + Number(l.montant), 0)]).toEqual([attente!.nb_devis, attente!.montant]);
    expect([attente!.nb_devis, attente!.montant]).toEqual([6, 220]);
  });
});

describe('C45 : parts par spécialité et par format', () => {
  it('les 5 premières, puis « Autres », et le non renseigné à part ; rien ne se perd', async () => {
    const vente = (specialite: string | null, montant: string, qui = 'Commercial A') => transaction(base, { date_ca: '2026-12-10', montant, deal_closer: qui, specialite, format: 'e_learning' });
    for (const [s, m] of [['S1', '300'], ['S2', '200'], ['S3', '150'], ['S4', '100'], ['S5', '90'], ['S6', '60'], ['S7', '50'], [null, '50']] as const) await vente(s, m);
    await vente('S6', '500', 'Freelance F');
    const parts = await lire(`parts_par_dimension('specialite', '90_jours', '${MARDI}', '${MARDI}')`);
    const equipe = parts.filter((p) => p.bloc === 'equipe' && p.ligne === 'total');
    expect(equipe.map((p) => [p.type, p.valeur, p.nb_valeurs, p.ca, p.nb_transactions, p.part_pct])).toEqual([
      ['valeur', 'S1', 1, 300, 1, 30], ['valeur', 'S2', 1, 200, 1, 20], ['valeur', 'S3', 1, 150, 1, 15], ['valeur', 'S4', 1, 100, 1, 10], ['valeur', 'S5', 1, 90, 1, 9],
      ['autres', null, 2, 110, 2, 11], ['non_renseigne', null, 0, 50, 1, 5],
    ]);
    // Chaque périmètre a ses propres 5 premières.
    expect(parts.filter((p) => p.commercial_record_id === F).map((p) => [p.type, p.valeur, p.part_pct])).toEqual([['valeur', 'S6', 100]]);
    expect(await lire(`parts_par_dimension('format', 'personnalisee', '2026-12-10', '${MARDI}', '2026-12-09')`)).toEqual(
      expect.arrayContaining([expect.objectContaining({ bloc: 'equipe', ligne: 'total', type: 'valeur', valeur: 'e_learning', ca: 1000, part_pct: 100 })]),
    );
  });

  it('CA total négatif ou nul : pas de part, jamais un pourcentage absurde', async () => {
    await transaction(base, { date_ca: '2026-12-10', montant: '-100', deal_closer: 'Commercial A', specialite: 'S1', type: 'desinscription' });
    const [p] = await lire(`parts_par_dimension('specialite', '90_jours', '${MARDI}', '${MARDI}')`);
    expect(p).toMatchObject({ ca: -100, part_pct: null });
  });
});

describe('C46 : clients à réinscrire, spécialité et dernier appel', () => {
  const page = (...args: unknown[]) => lire(`clients_a_reinscrire_page($1::timestamptz${args.map((_, i) => `, $${i + 2}`).join('')})`, MARDI_16H, ...args);

  it('du plus gros montant au plus petit ; dernier appel au sens de C23 ; aucune donnée personnelle', async () => {
    await client(base, { id: 'recCL1', montantN1: '100', proprietaire: 'Commercial A', telephone: 'h-1', aircallAirtable: '2026-12-01T10:00:00Z' });
    await client(base, { id: 'recCL2', montantN1: '300', proprietaire: 'Commercial B', telephone: 'h-2' });
    await client(base, { id: 'recCL3', montantN1: '200', proprietaire: 'Commercial A' });
    await client(base, { id: 'recCL4', montantN1: '200', proprietaire: null, telephone: 'h-4', aircallAirtable: '2026-12-20T10:00:00Z' });
    await client(base, { id: 'recCL5', montantN1: '900', proprietaire: 'Commercial A', telephone: 'h-5' });
    await inscription(base, 'recRE5', 'recCL5', '2026-03-01'); // réinscrit : absent de la liste
    await base.exec(`update airtable_clients set specialite = 'Spécialité X' where record_id = 'recCL1'; update airtable_clients set specialite = '  ' where record_id = 'recCL2'`);
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-12T22:30:00Z', duree: 0, numero: 'h-1' }); // sans réponse : c'est un appel passé
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-10-01T10:00:00Z', duree: 40, numero: 'h-4' });
    const l = await page();
    expect(Object.keys(l[0]!).sort()).toEqual(['bloc', 'client_record_id', 'commercial_record_id', 'dernier_appel', 'etat_appel', 'jours_depuis_appel', 'montant_reference', 'nb_total', 'nom', 'rang', 'specialite']);
    expect(l.map((x) => [x.rang, x.nb_total, x.client_record_id, x.nom, x.specialite, x.montant_reference, x.jours_depuis_appel, x.etat_appel])).toEqual([
      [1, 4, 'recCL2', 'Commercial B', null, 300, null, 'jamais'],
      [2, 4, 'recCL3', 'Commercial A', null, 200, null, 'sans_numero'],
      [3, 4, 'recCL4', null, null, 200, 2, 'appele'],
      [4, 4, 'recCL1', 'Commercial A', 'Spécialité X', 100, 10, 'appele'],
    ]);
    expect((await page(A)).map((x) => [x.rang, x.nb_total, x.client_record_id])).toEqual([[1, 2, 'recCL3'], [2, 2, 'recCL1']]);
    const [total] = (await lire(`clients_a_reinscrire('${MARDI}')`)).filter((x) => x.bloc === 'total');
    expect(l[0]!.nb_total).toBe(total!.nb_a_reinscrire);
  });

  it('20 lignes, puis la suite, sans trou ni doublon ; page invalide refusée', async () => {
    for (let i = 1; i <= 23; i++) await client(base, { id: `recCP${String(i).padStart(2, '0')}`, montantN1: '100', proprietaire: 'Commercial A' });
    const premiere = await page();
    const suite = await page(null, 20, 20);
    expect([premiere.length, suite.length, premiere[0]!.nb_total]).toEqual([20, 3, 23]);
    expect(new Set([...premiere, ...suite].map((x) => x.client_record_id)).size).toBe(23);
    await expect(page(null, 0)).rejects.toThrow(/page invalide/);
    await expect(page(null, 201)).rejects.toThrow(/page invalide/);
    await expect(page(null, 20, -1)).rejects.toThrow(/page invalide/);
  });
});

describe('C43 : où ça décroche', () => {
  const tableau = (periode = '90_jours', jour = MARDI, du: string | null = null) => lire(`ou_ca_decroche($1, $2::date, $3::timestamptz, $4::date)`, periode, jour, MARDI_16H, du);
  const cellule = (l: Ligne[], qui: string | null, indicateur: string) => l.find((x) => x.commercial_record_id === qui && x.indicateur === indicateur)!;

  it('signature et délai : 20 % moins bien ou mieux que l’équipe, seulement avec assez de devis', async () => {
    await cohorte(A, '2026-12-01', 20, 8, 5);
    await cohorte(B, '2026-12-01', 20, 12, 0);
    await cohorte(F, '2026-12-01', 20, 1, 9);
    let l = await tableau();
    expect(cellule(l, null, 'signature')).toMatchObject({ bloc: 'equipe', ligne: 'total', valeur: 50, base: 40, nb: 20, repere: null });
    expect(cellule(l, A, 'signature')).toMatchObject({ valeur: 40, valeur_equipe: 50, repere: 'moins_bon', motif: null }); // 20 % pile
    expect(cellule(l, B, 'signature')).toMatchObject({ valeur: 60, repere: 'meilleur' });
    expect(cellule(l, A, 'delai_signature')).toMatchObject({ valeur: 5, valeur_equipe: 2, base: 8, repere: 'moins_bon' }); // plus long : moins bien
    expect(cellule(l, B, 'delai_signature')).toMatchObject({ valeur: 0, repere: 'meilleur' });
    expect(cellule(l, C, 'signature')).toMatchObject({ valeur: null, repere: null, motif: 'sans_donnee' });
    expect(cellule(l, F, 'signature')).toMatchObject({ valeur: 5, repere: null, motif: null }); // freelance : à part
    await base.exec(`update reglages set valeur = 21 where cle = 'seuil_ecart_net_pct'`);
    expect(cellule(await tableau(), A, 'signature').repere).toBeNull();
    await base.exec(`update reglages set valeur = case cle when 'min_devis_ecart_net' then 21 else 20 end where cle in ('seuil_ecart_net_pct', 'min_devis_ecart_net')`);
    l = await tableau();
    expect(cellule(l, A, 'signature')).toMatchObject({ valeur: 40, repere: null, motif: 'trop_peu' });
  });

  it('appels vers ventes : 30 contacts au moins ; « sans objet » pour le CA seulement ; CA par heure pas encore disponible', async () => {
    await appelsComplets();
    await contacts('a', '2026-12-14', 30, 0);
    await contacts('b', '2026-12-14', 29, 3);
    await contacts('f', '2026-12-14', 5, 0);
    const l = await tableau();
    expect(cellule(l, null, 'conversion')).toMatchObject({ valeur: 5.1, base: 59, nb: 3 });
    expect(cellule(l, A, 'conversion')).toMatchObject({ valeur: 0, repere: 'moins_bon' });
    expect(cellule(l, B, 'conversion')).toMatchObject({ valeur: 10.3, repere: null, motif: 'trop_peu' });
    expect(cellule(l, C, 'conversion')).toMatchObject({ valeur: null, motif: 'sans_objet' });
    expect(cellule(l, F, 'conversion')).toMatchObject({ base: 5, repere: null, motif: null }); // jamais comparé : rien à expliquer
    expect(cellule(l, A, 'ca_par_heure')).toMatchObject({ valeur: null, repere: null, motif: 'pas_encore_disponible' });
    // Période sans tous les appels : pas de chiffre, et la raison.
    expect(cellule(await tableau('personnalisee', MARDI, '2026-05-01'), A, 'conversion')).toMatchObject({ valeur: null, repere: null, motif: 'indisponible', detail_motif: expect.stringContaining('ne sont complets que depuis') });
  });

  it('clients à réinscrire et non appelés : la part du portefeuille est comparée, pas le nombre', async () => {
    await appelsComplets();
    let n = 0;
    const portefeuille = async (qui: string, total: number, reinscrits: number, appeles: number) => {
      for (let i = 0; i < total; i++) {
        const id = `recPF${String(++n).padStart(4, '0')}`;
        await client(base, { id, montantN1: '100', proprietaire: qui, telephone: `h-pf${n}`, aircallAirtable: i < appeles ? '2026-12-01T10:00:00Z' : i % 2 ? '2026-01-10T10:00:00Z' : null });
        if (i < reinscrits) await inscription(base, `recPI${n}`, id, '2026-02-02');
      }
    };
    await portefeuille('Commercial A', 30, 0, 0);
    await portefeuille('Commercial B', 100, 60, 60);
    await client(base, { id: 'recSANSNUM', montantN1: '100', proprietaire: 'Commercial A' });
    const l = await tableau();
    expect(cellule(l, A, 'clients_a_reinscrire')).toMatchObject({ valeur: 100, valeur_equipe: 54.2, nb: 31, montant: 3100, repere: 'moins_bon' });
    expect(cellule(l, B, 'clients_a_reinscrire')).toMatchObject({ valeur: 40, nb: 40, repere: 'meilleur' }); // plus de clients, mais une plus petite part
    // Jamais appelé = non appelé ; sans numéro exploitable : hors de la part.
    expect(cellule(l, A, 'clients_non_appeles')).toMatchObject({ valeur: 100, base: 30, nb: 30, nb_detail: 15, repere: 'moins_bon' });
    expect(cellule(l, B, 'clients_non_appeles')).toMatchObject({ valeur: 40, base: 100, nb: 40, nb_detail: 20, repere: 'meilleur' });
    // Appels incomplets sur 60 jours : aucun repère, et la raison.
    await base.exec('delete from flunter_calls');
    expect(cellule(await tableau(), A, 'clients_non_appeles')).toMatchObject({ repere: null, motif: 'indisponible', detail_motif: expect.stringMatching(/ne couvrent pas/) });
    await reglerRegleReinscription(base, 'en_attente', 'motif factice');
    expect(cellule(await tableau(), A, 'clients_a_reinscrire')).toMatchObject({ valeur: null, motif: 'indisponible', detail_motif: 'motif factice' });
  });

  it('devis en attente : part à relancer, sans les archivés', async () => {
    await cohorte(A, '2026-12-01', 4, 0);
    await cohorte(A, '2026-12-21', 1, 0);
    await cohorte(A, '2026-08-01', 7, 0); // archivés
    await cohorte(B, '2026-12-21', 5, 0);
    const l = await tableau();
    expect(cellule(l, A, 'devis_en_attente')).toMatchObject({ valeur: 80, valeur_equipe: 40, base: 5, nb: 5, montant: 500, nb_detail: 4, repere: 'moins_bon' });
    expect(cellule(l, B, 'devis_en_attente')).toMatchObject({ valeur: 0, nb_detail: 0, repere: 'meilleur' });
  });

  it('désinscriptions : taux provisoire affiché, mais jamais de repère ; repère une fois la période mûre', async () => {
    const ventes = async (jour: string) => {
      for (const [qui, annulees] of [['Commercial A', 9], ['Commercial B', 0]] as const) {
        for (let i = 0; i < 30; i++) await transaction(base, { date_ca: jour, montant: '100', deal_closer: qui });
        for (let i = 0; i < annulees; i++) await transaction(base, { date_ca: jour, montant: '-100', deal_closer: qui, type: 'desinscription' });
      }
    };
    await ventes('2026-12-10');
    await ventes('2026-03-10');
    for (const i of ['desinscriptions_montant', 'desinscriptions_nombre']) {
      expect(cellule(await tableau(), A, i)).toMatchObject({ valeur: 30, valeur_equipe: 15, repere: null, motif: 'provisoire' });
      expect(cellule(await tableau('mois', '2026-03-31'), A, i)).toMatchObject({ valeur: 30, repere: 'moins_bon', motif: null });
      expect(cellule(await tableau('mois', '2026-03-31'), B, i)).toMatchObject({ valeur: 0, repere: 'meilleur' });
    }
  });

  it('une ligne par personne, dans l’ordre des prénoms, puis l’équipe ; absence et journée spéciale retirées des jours sans vente', async () => {
    await transaction(base, { date_ca: '2026-12-15', montant: '1000', deal_closer: 'Commercial A' });
    const l = await tableau();
    expect(l).toHaveLength(5 * 11);
    expect([...new Set(l.map((x) => x.nom))]).toEqual(['Commercial A', 'Commercial B', 'Commercial C', 'Freelance F', null]);
    expect(cellule(l, A, 'jours_sans_vente')).toMatchObject({ nb: 4, repere: null, motif: null }); // 16, 17, 18 et 21/12
    await base.query(`select ajouter_absence('auteur-factice', $1, '2026-12-16', '2026-12-16')`, [A]);
    await base.query(`select ajouter_journee_speciale('auteur-factice', '2026-12-17', 'Rencontre factice')`);
    expect(cellule(await tableau(), A, 'jours_sans_vente')).toMatchObject({ nb: 2 });
    const { rows } = await base.query<{ v: number }>(`select variable::float8 as v from variable_estime('${MARDI}', '${MARDI}') where commercial_record_id = '${A}'`);
    expect(rows[0]!.v).toBeGreaterThan(0);
    expect(cellule(l, A, 'variable_estime').montant).toBe(rows[0]!.v);
    expect(cellule(l, null, 'variable_estime').montant).toBe(rows[0]!.v);
  });
});

describe('C47 : période précédente', () => {
  it.each([
    ['semaine', MARDI, null, '2026-12-14', '2026-12-20'],
    ['mois', '2026-03-15', null, '2026-02-01', '2026-02-28'],
    ['90_jours', MARDI, null, '2026-06-26', '2026-09-23'],
    ['personnalisee', '2026-12-10', '2026-12-01', '2026-11-21', '2026-11-30'],
  ])('%s', async (periode, jour, du, debut, fin) => {
    expect(await lire('bornes_periode_precedente($1, $2::date, $3::date)', periode, jour, du)).toEqual([{ debut, fin }]);
  });
});

describe('C48 : constat de la Vue détaillée', () => {
  const constat = async () => (await lire(`constat_vue_detaillee('90_jours', $1::date, $2::timestamptz)`, MARDI, MARDI_16H))[0] as { code: string; valeurs: Record<string, unknown> };
  /** Phrase lue, espaces insécables ramenées à des espaces ; chacune tient le « % » à son chiffre. */
  const lue = (p: ReturnType<typeof phraseVueDetaillee>) => {
    expect(`${p.titre}${p.suite ?? ''}`).not.toMatch(/\d %/);
    return JSON.parse(JSON.stringify(p).replaceAll('\u00a0', ' ')) as typeof p;
  };
  const phrase = async () => lue(phraseVueDetaillee(await constat(), '2026'));

  it('l’étape la plus éloignée de la période précédente, d’après les taux affichés', async () => {
    await collectesFraiches();
    await cohorte(A, '2026-06-20', 1, 0); // les devis existent avant la période précédente
    await cohorte(A, '2026-08-03', 20, 10, 4);
    await cohorte(A, '2026-12-01', 20, 5, 5);
    const c = await constat();
    expect(c.code).toBe('etape_moins_bonne');
    expect(c.valeurs).toMatchObject({ debut: '2026-09-24', debut_avant: '2026-06-26', fin_avant: '2026-09-23', etape: { nom: 'signature', maintenant: 25, avant: 50 }, moins_bonne: null });
    // Chaque chiffre de la phrase est celui de l'indicateur affiché.
    const affiche = (await lire(`signature_devis('90_jours', '${MARDI}', '${MARDI}')`)).find((l) => l.bloc === 'equipe' && l.ligne === 'total');
    expect(affiche!.taux_pct).toBe(25);
    const p = await phrase();
    expect(p.titre).toBe('Moins de devis sont signés : 25,0 %, contre 50,0 % sur la période précédente.');
    expect(p.titre).toContain(p.accent!);
    expect(p.suite).toContain('du vendredi 26/06 au mercredi 23/09');
  });

  it('l’étape qui a le plus changé s’améliore : la phrase signale aussi la plus forte baisse', async () => {
    await collectesFraiches();
    await cohorte(A, '2026-06-20', 1, 0);
    await cohorte(A, '2026-08-03', 20, 5, 4);
    await cohorte(A, '2026-12-01', 20, 15, 6);
    expect(await constat()).toMatchObject({ code: 'etape_meilleure', valeurs: { etape: { nom: 'signature', maintenant: 75, avant: 25 }, moins_bonne: { nom: 'delai_signature', maintenant: 6, avant: 4 } } });
    const p = await phrase();
    expect(p.titre).toMatch(/^Plus de devis sont signés : 75,0 %, contre 25,0 %/);
    expect(p.suite).toContain('Les devis mettent plus de temps à être signés : 6,0 jours, contre 4,0 jours.');
  });

  it('changement sous le seuil : « pas de changement net » ; trop peu de devis : pas de comparaison', async () => {
    await collectesFraiches();
    await cohorte(A, '2026-06-20', 1, 0);
    await cohorte(A, '2026-08-03', 20, 10, 5);
    await cohorte(A, '2026-12-01', 20, 9, 5);
    expect((await constat()).code).toBe('stable');
    expect((await phrase()).titre).toMatch(/Pas de changement net/);
    await base.exec(`update reglages set valeur = 21 where cle = 'min_devis_ecart_net'`);
    expect((await constat()).code).toBe('sans_comparaison');
    expect((await phrase()).titre).toMatch(/pas encore disponible/);
  });

  it('la période précédente commence avant le premier devis connu : pas de comparaison', async () => {
    await collectesFraiches();
    await cohorte(A, '2026-08-03', 20, 10, 5);
    await cohorte(A, '2026-12-01', 20, 1, 5);
    expect((await constat()).code).toBe('sans_comparaison');
  });

  it('appels vers ventes : comparés dès que les deux périodes ont tous leurs appels', async () => {
    await collectesFraiches();
    await appelsComplets();
    await contacts('a', '2026-08-03', 40, 4);
    await contacts('a', '2026-12-14', 40, 2);
    expect(await constat()).toMatchObject({ code: 'etape_moins_bonne', valeurs: { etape: { nom: 'conversion', maintenant: 5, avant: 10 } } });
    expect((await phrase()).titre).toMatch(/^Moins de contacts achètent : 5,0 %, contre 10,0 %/);
    await base.exec(`delete from flunter_calls where debut < '2026-07-01'`);
    expect((await constat()).code).toBe('sans_comparaison');
  });

  it('désinscriptions : jamais comparées tant qu’un jour est provisoire', async () => {
    await collectesFraiches();
    await base.exec(`update reglages set valeur = 20250101 where cle = 'debut_couverture_n1'`);
    await transaction(base, { date_ca: '2025-01-15', montant: '1', deal_closer: null, cree_le: '2024-12-01T10:00:00Z' });
    const ventes = async (jour: string, annulees: number) => {
      for (let i = 0; i < 30; i++) await transaction(base, { date_ca: jour, montant: '100', deal_closer: 'Commercial A' });
      for (let i = 0; i < annulees; i++) await transaction(base, { date_ca: jour, montant: '-100', deal_closer: 'Commercial A', type: 'desinscription' });
    };
    await ventes('2026-08-03', 3);
    await ventes('2026-12-01', 9);
    expect((await constat()).code).toBe('sans_comparaison');
    await ventes('2026-03-10', 3);
    await ventes('2026-04-10', 9);
    const mur = async () => (await lire(`constat_vue_detaillee('mois', '2026-04-30', $1::timestamptz)`, MARDI_16H))[0];
    expect(await mur()).toMatchObject({ code: 'etape_moins_bonne', valeurs: { etape: { nom: 'desinscriptions', maintenant: 30, avant: 10 } } });
    expect(lue(phraseVueDetaillee((await mur()) as never, '2026')).titre).toMatch(/^Les désinscriptions pèsent plus lourd : 30,0 % du montant vendu, contre 10,0 %/);
  });

  it('données en retard : aucun constat, on dit quoi ; période finie avant la dernière mise à jour : constat gardé', async () => {
    await collectesFraiches('2026-12-22T09:00:00Z');
    await cohorte(A, '2026-06-20', 1, 0);
    await cohorte(A, '2026-08-03', 20, 10, 4);
    await cohorte(A, '2026-12-01', 20, 5, 5);
    expect((await constat()).code).toBe('donnees_en_retard');
    expect((await phrase()).titre).toBe('Les appels et les ventes ne sont pas à jour.');
    const passee = (await lire(`constat_vue_detaillee('personnalisee', '2026-12-20', $1::timestamptz, '2026-09-24')`, MARDI_16H))[0];
    expect(passee!.code).toBe('etape_moins_bonne');
  });
});

describe('réglages et accès réservé au serveur', () => {
  it('les deux minimums sont dans la page Réglages, entiers et d’au moins 1', async () => {
    const { creerDepotReglages } = await import('@/lib/reglages/depot-reglages');
    const { rpcPglite } = await import('../aide/rpc-pglite');
    const cles = (await creerDepotReglages((f, a) => rpcPglite(base, f, a)).lire()).map((r) => r.cle);
    const tous = (await lire('liste_reglages(true)')).map((r) => r.cle);
    for (const cle of ['min_contacts_ecart_net', 'min_devis_ecart_net']) {
      expect(tous).toContain(cle);
      expect(cles).toContain(cle);
      await expect(base.query('update reglages set valeur = 0 where cle = $1', [cle])).rejects.toThrow(/reglages_nombre_check/);
      await expect(base.query('update reglages set valeur = 2.5 where cle = $1', [cle])).rejects.toThrow(/reglages_nombre_check/);
    }
  });

  it('chaque nouvelle fonction est réservée au serveur', async () => {
    const { rows } = await base.query<{ nom: string; serveur: boolean; anon: boolean; connecte: boolean }>(
      `select p.proname as nom, has_function_privilege('service_role', p.oid, 'execute') as serveur, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as connecte
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`,
      [['signature_devis', 'devis_par_anciennete', 'parts_par_dimension', 'derniers_appels', 'clients_a_reinscrire_page', 'ou_ca_decroche', 'bornes_periode_precedente', 'constat_vue_detaillee', 'clients_non_appeles']],
    );
    expect(rows).toHaveLength(9);
    expect(rows.filter((r) => !r.serveur || r.anon || r.connecte)).toEqual([]);
  });
});
