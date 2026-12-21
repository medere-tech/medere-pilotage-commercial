import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, appelHubspotAircall } from '../aide/donnees-appels';
import { insererCommerciaux } from '../aide/donnees-ca';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, desinscription, inscription, regleLiensClients, transaction, viderKpi } from '../aide/donnees-kpi';

/*
 * Lot 6 : KPI de priorité 2 et 3, définis en SQL (une seule implémentation, l'écran
 * n'affiche que). Horloge simulée : « aujourd'hui » et « maintenant » sont passés en
 * argument. Données inventées : commerciaux « Commercial A »…, hachés « h-… ».
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';

beforeEach(async () => {
  await viderKpi(base);
  await insererCommerciaux(base);
  await base.query(
    `update reglages set valeur = case cle when 'delai_maturite_desinscriptions_jours' then 120 when 'seuil_clients_non_appeles_jours' then 60
       when 'taux_variable_pct' then 5.5 else valeur end`,
  );
});

type Ligne = Record<string, unknown>;

function ligneDe(lignes: Ligne[], cle: string): Ligne | undefined {
  return lignes.find((l) => (l.ligne === 'commercial' ? `commercial:${l.commercial_record_id}` : String(l.bloc)) === cle);
}

// ---------------------------------------------------------------------------
// C22 : taux de désinscription
// ---------------------------------------------------------------------------

async function taux(periode: string, jour: string, aujourdhui: string): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select periode, debut::text, fin::text, mure, mure_le::text, bloc, ligne, commercial_record_id, montant_inscrit::text, montant_desinscrit::text,
            taux_montant_pct::text, nb_inscriptions, nb_desinscriptions, taux_nombre_pct::text
       from taux_desinscription($1, $2::date, $3::date)`,
    [periode, jour, aujourdhui],
  );
  return rows;
}

describe('C22 : taux de désinscription par période de vente', () => {
  it('deux taux côte à côte (en montant, en nombre), par commercial, bloc et total ; devis hors du dénominateur ; aucun inscrit : pas de taux', async () => {
    await transaction(base, { date_ca: '2026-10-05', montant: '1000.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-10-06', montant: '500.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-10-07', montant: '-500.00', deal_closer: 'Commercial A', type: 'desinscription' });
    await transaction(base, { date_ca: '2026-10-08', montant: '700.00', deal_closer: 'Commercial A', type: 'devis' });
    await transaction(base, { date_ca: '2026-10-09', montant: '300.00', deal_closer: 'Commercial B' });
    await transaction(base, { date_ca: '2026-10-09', montant: '-200.00', deal_closer: 'Commercial C', type: 'desinscription' });
    await transaction(base, { date_ca: '2026-10-12', montant: '400.00', deal_closer: 'Freelance F' });
    await transaction(base, { date_ca: '2026-11-02', montant: '999.00', deal_closer: 'Commercial A' }); // hors période

    const lignes = await taux('mois', '2026-10-15', '2027-03-01');
    expect(lignes[0]).toMatchObject({ periode: 'mois', debut: '2026-10-01', fin: '2026-10-31' });
    expect(ligneDe(lignes, `commercial:${A}`)).toMatchObject({
      montant_inscrit: '1500.00', montant_desinscrit: '500.00', taux_montant_pct: '33.3',
      nb_inscriptions: 2, nb_desinscriptions: 1, taux_nombre_pct: '50.0',
    });
    expect(ligneDe(lignes, `commercial:${B}`)).toMatchObject({ montant_inscrit: '300.00', taux_montant_pct: '0.0', taux_nombre_pct: '0.0' });
    expect(ligneDe(lignes, `commercial:${C}`)).toMatchObject({ montant_inscrit: '0.00', montant_desinscrit: '200.00', taux_montant_pct: null, taux_nombre_pct: null });
    expect(ligneDe(lignes, 'equipe')).toMatchObject({
      montant_inscrit: '1800.00', montant_desinscrit: '700.00', taux_montant_pct: '38.9', nb_inscriptions: 3, nb_desinscriptions: 2, taux_nombre_pct: '66.7',
    });
    expect(ligneDe(lignes, 'freelances')).toMatchObject({ montant_inscrit: '400.00', taux_montant_pct: '0.0' });
    expect(ligneDe(lignes, `commercial:${F}`)).toMatchObject({ bloc: 'freelances' });
    expect(ligneDe(lignes, 'total')).toMatchObject({ montant_inscrit: '2200.00', montant_desinscrit: '700.00', nb_inscriptions: 4 });
  });

  it('désinscription datée après coup : le taux de la période de vente change, pas celui de la période de saisie', async () => {
    await transaction(base, { date_ca: '2026-10-05', montant: '1000.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-11-05', montant: '800.00', deal_closer: 'Commercial A' });
    const avantOctobre = ligneDe(await taux('mois', '2026-10-15', '2026-11-20'), `commercial:${A}`);
    const avantNovembre = ligneDe(await taux('mois', '2026-11-15', '2026-11-20'), `commercial:${A}`);
    expect(avantOctobre).toMatchObject({ taux_montant_pct: '0.0' });

    // Créée le 20/11, elle porte la date CA de la vente annulée (05/10).
    await transaction(base, { date_ca: '2026-10-05', montant: '-1000.00', deal_closer: 'Commercial A', type: 'desinscription', cree_le: '2026-11-20T14:00:00Z' });
    expect(ligneDe(await taux('mois', '2026-10-15', '2026-11-20'), `commercial:${A}`)).toMatchObject({ taux_montant_pct: '100.0', taux_nombre_pct: '100.0' });
    expect(ligneDe(await taux('mois', '2026-11-15', '2026-11-20'), `commercial:${A}`)).toEqual(avantNovembre);
  });

  it('maturité à la borne du réglage : provisoire jusqu’à fin + N - 1, mûre à fin + N ; le délai est un réglage', async () => {
    await transaction(base, { date_ca: '2026-10-05', montant: '1000.00', deal_closer: 'Commercial A' });
    // 31/10/2026 + 120 jours = 28/02/2027.
    expect((await taux('mois', '2026-10-15', '2027-02-27'))[0]).toMatchObject({ mure: false, mure_le: '2027-02-28' });
    expect((await taux('mois', '2026-10-15', '2027-02-28'))[0]).toMatchObject({ mure: true, mure_le: '2027-02-28' });
    await base.query(`update reglages set valeur = 30 where cle = 'delai_maturite_desinscriptions_jours'`);
    expect((await taux('mois', '2026-10-15', '2026-11-29'))[0]).toMatchObject({ mure: false, mure_le: '2026-11-30' });
    expect((await taux('mois', '2026-10-15', '2026-11-30'))[0]).toMatchObject({ mure: true });
  });

  it('semaine et 90 jours : mêmes bornes que les autres KPI ; période inconnue refusée', async () => {
    expect((await taux('semaine', '2026-12-16', '2026-12-16'))[0]).toMatchObject({ debut: '2026-12-14', fin: '2026-12-20' });
    expect((await taux('90_jours', '2026-12-16', '2026-12-16'))[0]).toMatchObject({ debut: '2026-09-18', fin: '2026-12-16' });
    await expect(taux('annee', '2026-12-16', '2026-12-16')).rejects.toThrow(/période inconnue/);
  });
});

// ---------------------------------------------------------------------------
// CA par format et par spécialité
// ---------------------------------------------------------------------------

async function dimension(dim: string, periode: string, jour: string, aujourdhui: string): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select bloc, ligne, commercial_record_id, valeur, ca::text, nb_transactions from ca_par_dimension($1, $2, $3::date, $4::date)`,
    [dim, periode, jour, aujourdhui],
  );
  return rows;
}

function valeurDe(lignes: Ligne[], cle: string, valeur: string | null): Ligne | undefined {
  return lignes.filter((l) => (l.ligne === 'commercial' ? `commercial:${l.commercial_record_id}` : String(l.bloc)) === cle).find((l) => l.valeur === valeur);
}

describe('CA net par format et par spécialité', () => {
  beforeEach(async () => {
    await transaction(base, { date_ca: '2026-11-03', montant: '1000.00', deal_closer: 'Commercial A', format: 'e_learning', specialite: 'Spécialité X' });
    await transaction(base, { date_ca: '2026-11-04', montant: '-100.00', deal_closer: 'Commercial A', type: 'desinscription', format: 'e_learning', specialite: 'Spécialité X' });
    await transaction(base, { date_ca: '2026-11-05', montant: '500.00', deal_closer: 'Commercial A', format: 'classe_virtuelle', specialite: '   ' });
    await transaction(base, { date_ca: '2026-11-06', montant: '200.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-11-07', montant: '300.00', deal_closer: 'Commercial B', format: 'e_learning', specialite: 'Spécialité Y' });
    await transaction(base, { date_ca: '2026-11-08', montant: '50.00', deal_closer: 'Personne Inconnue', format: 'presentiel' });
  });

  it('format lu par code d’option ; valeur vide = « non renseigné » (valeur nulle), comptée', async () => {
    const lignes = await dimension('format', 'mois', '2026-11-15', '2026-12-15');
    expect(valeurDe(lignes, `commercial:${A}`, 'e_learning')).toMatchObject({ ca: '900.00', nb_transactions: 2 });
    expect(valeurDe(lignes, `commercial:${A}`, 'classe_virtuelle')).toMatchObject({ ca: '500.00', nb_transactions: 1 });
    expect(valeurDe(lignes, `commercial:${A}`, null)).toMatchObject({ ca: '200.00', nb_transactions: 1 });
    expect(valeurDe(lignes, 'equipe', 'e_learning')).toMatchObject({ ca: '1200.00' });
    expect(valeurDe(lignes, 'non_attribue', 'presentiel')).toMatchObject({ ca: '50.00' });
    expect(valeurDe(lignes, 'total', null)).toMatchObject({ ca: '200.00' });
  });

  it('spécialité : texte tel quel ; vide ou blanc = « non renseigné » ; rien n’est perdu (somme = CA de la période)', async () => {
    const lignes = await dimension('specialite', 'mois', '2026-11-15', '2026-12-15');
    expect(valeurDe(lignes, `commercial:${A}`, 'Spécialité X')).toMatchObject({ ca: '900.00' });
    expect(valeurDe(lignes, `commercial:${A}`, null)).toMatchObject({ ca: '700.00', nb_transactions: 2 });
    const totaux = lignes.filter((l) => l.bloc === 'total').reduce((s, l) => s + Number(l.ca), 0);
    const { rows } = await base.query<{ ca: string }>(`select ca::text from ca_par_ligne('2026-11-01', '2026-11-30', '2026-12-15') where bloc = 'total'`);
    expect(totaux.toFixed(2)).toBe(rows[0]!.ca);
  });

  it('dimension inconnue refusée', async () => {
    await expect(dimension('ville', 'mois', '2026-11-15', '2026-12-15')).rejects.toThrow(/dimension inconnue/);
  });
});

// ---------------------------------------------------------------------------
// Nouveaux clients et clients existants (« Type de client en 2026 »)
// ---------------------------------------------------------------------------

async function parType(jour: string, aujourdhui: string): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select disponible, motif, bloc, ligne, commercial_record_id, client_rattache, type_client, ca::text, nb_clients, nb_transactions
       from clients_par_type('mois', $1::date, $2::date)`,
    [jour, aujourdhui],
  );
  return rows;
}

describe('nouveaux et existants (« Type de client en 2026 »), par les liens Airtable', () => {
  beforeEach(async () => {
    await reglerRegleReinscription(base, 'ok');
    await regleLiensClients(base, 'ok');
    await client(base, { id: 'recCLIENTNOUV01', type: 'Nouveau' });
    await client(base, { id: 'recCLIENTNOUV02', type: 'Nouveau' });
    await client(base, { id: 'recCLIENTEXIS01', type: 'Existant' });
    await client(base, { id: 'recCLIENTSANST1', type: null });
    await inscription(base, 'recINSKPI0000001', 'recCLIENTNOUV01');
    await inscription(base, 'recINSKPI0000002', 'recCLIENTNOUV02');
    await inscription(base, 'recINSKPI0000003', 'recCLIENTEXIS01');
    await inscription(base, 'recINSKPI0000004', 'recCLIENTSANST1');
    await inscription(base, 'recINSKPI0000005', null); // inscription liée à zéro ou plusieurs clients
    await desinscription(base, 'recDESKPI0000001', 'recINSKPI0000001');
  });

  it('CA net et nombre de clients par type ; désinscription rattachée par son inscription ; devis et liens manquants : client non rattaché', async () => {
    await transaction(base, { date_ca: '2026-11-03', montant: '1000.00', deal_closer: 'Commercial A', inscription: 'recINSKPI0000001' });
    await transaction(base, { date_ca: '2026-11-04', montant: '-400.00', deal_closer: 'Commercial A', type: 'desinscription', desinscription: 'recDESKPI0000001' });
    await transaction(base, { date_ca: '2026-11-05', montant: '600.00', deal_closer: 'Commercial A', inscription: 'recINSKPI0000002' });
    await transaction(base, { date_ca: '2026-11-06', montant: '300.00', deal_closer: 'Commercial A', inscription: 'recINSKPI0000003' });
    await transaction(base, { date_ca: '2026-11-07', montant: '250.00', deal_closer: 'Commercial A', inscription: 'recINSKPI0000004' });
    await transaction(base, { date_ca: '2026-11-08', montant: '700.00', deal_closer: 'Commercial A', type: 'devis' });
    await transaction(base, { date_ca: '2026-11-09', montant: '80.00', deal_closer: 'Commercial A', inscription: 'recINSKPI0000005' });
    await transaction(base, { date_ca: '2026-11-10', montant: '90.00', deal_closer: 'Commercial A', inscription: 'recINCONNUE00001' });
    await transaction(base, { date_ca: '2026-11-10', montant: '-10.00', deal_closer: 'Commercial A', type: 'desinscription' });

    const lignes = await parType('2026-11-15', '2026-12-15');
    expect(lignes.every((l) => l.disponible === true)).toBe(true);
    const de = (rattache: boolean, type: string | null) =>
      lignes.find((l) => l.ligne === 'commercial' && l.commercial_record_id === A && l.client_rattache === rattache && l.type_client === type);
    expect(de(true, 'Nouveau')).toMatchObject({ ca: '1200.00', nb_clients: 2, nb_transactions: 3 });
    expect(de(true, 'Existant')).toMatchObject({ ca: '300.00', nb_clients: 1 });
    expect(de(true, null)).toMatchObject({ ca: '250.00', nb_clients: 1 });
    expect(de(false, null)).toMatchObject({ ca: '860.00', nb_clients: 0, nb_transactions: 4 });
    const total = lignes.filter((l) => l.bloc === 'total').reduce((s, l) => s + Number(l.ca), 0);
    expect(total.toFixed(2)).toBe('2610.00');
  });

  it('liens non vérifiés dans le schéma : KPI en attente avec le motif, jamais calculé sur des liens devinés', async () => {
    await regleLiensClients(base, 'en_attente', 'lien « Transactions › Inscriptions » absent du schéma');
    const lignes = await parType('2026-11-15', '2026-12-15');
    expect(lignes).toEqual([expect.objectContaining({ disponible: false, motif: 'lien « Transactions › Inscriptions » absent du schéma' })]);
  });

  it('règle C17 en attente (clients et inscriptions non collectés) : KPI en attente aussi', async () => {
    await reglerRegleReinscription(base, 'en_attente', 'filtre du rollup illisible');
    const lignes = await parType('2026-11-15', '2026-12-15');
    expect(lignes).toEqual([expect.objectContaining({ disponible: false, motif: expect.stringContaining('filtre du rollup illisible') })]);
  });
});

// ---------------------------------------------------------------------------
// Jours sans vente consécutifs (même fonction que l'alerte C18 d)
// ---------------------------------------------------------------------------

async function joursSansVente(jour: string): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select bloc, commercial_record_id, derniere_vente::text, debut_serie::text, nb_jours, aucune_vente_fenetre from jours_sans_vente($1::date)`,
    [jour],
  );
  return rows;
}

describe('jours ouvrés terminés sans vente, par commercial', () => {
  it('depuis la dernière vente d’un jour ouvré ; vente du week-end et vente à 0 € sans effet ; aujourd’hui non compté', async () => {
    await transaction(base, { date_ca: '2026-12-09', montant: '100.00', deal_closer: 'Commercial A' }); // mercredi
    await transaction(base, { date_ca: '2026-12-12', montant: '100.00', deal_closer: 'Commercial A' }); // samedi
    await transaction(base, { date_ca: '2026-12-14', montant: '0.00', deal_closer: 'Commercial A' }); // lundi, 0 €
    await transaction(base, { date_ca: '2026-12-15', montant: '100.00', deal_closer: 'Commercial B' }); // aujourd'hui
    await transaction(base, { date_ca: '2026-12-11', montant: '100.00', deal_closer: 'Freelance F' });
    const lignes = await joursSansVente('2026-12-15');
    // Jeudi 10, vendredi 11, lundi 14 : 3 jours ouvrés terminés.
    expect(lignes.find((l) => l.commercial_record_id === A)).toMatchObject({ bloc: 'equipe', derniere_vente: '2026-12-09', debut_serie: '2026-12-10', nb_jours: 3, aucune_vente_fenetre: false });
    expect(lignes.find((l) => l.commercial_record_id === F)).toMatchObject({ bloc: 'freelances', derniere_vente: '2026-12-11', nb_jours: 1 });
    const b = lignes.find((l) => l.commercial_record_id === B)!;
    expect(b).toMatchObject({ derniere_vente: null, aucune_vente_fenetre: true });
    expect(Number(b.nb_jours)).toBeGreaterThan(250);
  });

  it('férié non compté (mercredi 11/11/2026)', async () => {
    await transaction(base, { date_ca: '2026-11-09', montant: '100.00', deal_closer: 'Commercial A' });
    expect((await joursSansVente('2026-11-13')).find((l) => l.commercial_record_id === A)).toMatchObject({ nb_jours: 2, debut_serie: '2026-11-10' });
  });

  it('hors dashboard et périmètre vide : absents', async () => {
    const ids = (await joursSansVente('2026-12-15')).map((l) => l.commercial_record_id);
    expect(ids).not.toContain('recCOMMERCIALH01');
    expect(ids).not.toContain('recCOMMERCIALV01');
  });
});

// ---------------------------------------------------------------------------
// C24 : variable estimé
// ---------------------------------------------------------------------------

async function variable(jour: string, aujourdhui: string): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select debut::text, fin::text, taux_pct::text, ligne, commercial_record_id, ca_net::text, variable::text from variable_estime($1::date, $2::date)`,
    [jour, aujourdhui],
  );
  return rows;
}

describe('C24 : variable estimé, 5,5 % du CA net du mois à date', () => {
  it('par commercial de l’équipe des 8, « CA seulement » compris, freelances exclus ; arrondi au centime, demi vers le haut ; aujourd’hui compris', async () => {
    await transaction(base, { date_ca: '2026-12-01', montant: '1000.10', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-12-15', montant: '100.00', deal_closer: 'Commercial C' });
    await transaction(base, { date_ca: '2026-12-16', montant: '999.00', deal_closer: 'Commercial C' }); // demain
    await transaction(base, { date_ca: '2026-12-02', montant: '5000.00', deal_closer: 'Freelance F' });
    const lignes = await variable('2026-12-15', '2026-12-15');
    expect(lignes[0]).toMatchObject({ debut: '2026-12-01', fin: '2026-12-15', taux_pct: '5.50' });
    expect(lignes.find((l) => l.commercial_record_id === A)).toMatchObject({ ca_net: '1000.10', variable: '55.01' });
    expect(lignes.find((l) => l.commercial_record_id === C)).toMatchObject({ ca_net: '100.00', variable: '5.50' });
    expect(lignes.find((l) => l.commercial_record_id === F)).toBeUndefined();
    expect(lignes.find((l) => l.ligne === 'total')).toMatchObject({ ca_net: '1100.10', variable: '60.51' });
  });

  it('mois sans vente : 0,00 € ; mois passé : le mois entier ; le taux est un réglage', async () => {
    const vide = await variable('2026-12-15', '2026-12-15');
    expect(vide.find((l) => l.commercial_record_id === B)).toMatchObject({ ca_net: '0.00', variable: '0.00' });
    await transaction(base, { date_ca: '2026-11-30', montant: '200.00', deal_closer: 'Commercial B' });
    await base.query(`update reglages set valeur = 10 where cle = 'taux_variable_pct'`);
    const novembre = await variable('2026-11-10', '2026-12-15');
    expect(novembre[0]).toMatchObject({ debut: '2026-11-01', fin: '2026-11-30', taux_pct: '10.00' });
    expect(novembre.find((l) => l.commercial_record_id === B)).toMatchObject({ variable: '20.00' });
  });
});

// ---------------------------------------------------------------------------
// C23 : clients 2025 non appelés depuis plus de N jours
// ---------------------------------------------------------------------------

const MAINTENANT = '2026-12-15T10:00:00Z';
const ilYa = (jours: number, heure = '09:00:00') => {
  const d = new Date(Date.parse(`2026-12-15T${heure}Z`) - jours * 86_400_000);
  return d.toISOString();
};

async function nonAppeles(maintenant = MAINTENANT): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select disponible, motif, annee_reference, seuil_jours, depuis::text, aircall_depuis::text, flunter_depuis::text, couverture_complete,
            couverture_depuis::text, source_limitante,
            bloc, ligne, commercial_record_id, nb_clients, nb_appeles, nb_non_appeles, nb_jamais_appeles, nb_numero_inexploitable
       from clients_non_appeles($1::timestamptz)`,
    [maintenant],
  );
  return rows;
}

describe('C23 : clients de N-1 non appelés depuis plus de N jours', () => {
  beforeEach(async () => {
    await reglerRegleReinscription(base, 'ok');
    // C25 : seuls les appels d'un utilisateur rattaché à un commercial actif comptent.
    // Utilisateurs factices de « Commercial A » (email et hubspot_id inventés).
    await base.exec(`
      update airtable_commerciaux set email = 'commercial.a.adresse-factice', hubspot_id = '9000001' where record_id = 'recCOMMERCIALA01';
      insert into aircall_utilisateurs (aircall_user_id, email) values ('ac-a', 'commercial.a.adresse-factice');
      insert into flunter_utilisateurs (uuid, email) values ('fl-u', 'commercial.a.adresse-factice');`);
    // Couverture de départ : Aircall et Flunter en base depuis 200 jours.
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(200), numero: 'h-autre-1' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: ilYa(200), duree: 10, numero: 'h-autre-2' });
  });

  it('Flunter seulement, Aircall seulement, champ Airtable seul, jamais appelé, entrant Flunter ignoré, numéro inexploitable', async () => {
    await client(base, { id: 'recCLIENTKPI0001', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-1' });
    await client(base, { id: 'recCLIENTKPI0002', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-2' });
    await client(base, { id: 'recCLIENTKPI0003', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-3' });
    await client(base, { id: 'recCLIENTKPI0004', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-4' });
    await client(base, { id: 'recCLIENTKPI0005', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-5', aircallAirtable: ilYa(5) });
    await client(base, { id: 'recCLIENTKPI0006', montantN1: '100.00', proprietaire: 'Commercial A', telephone: null });
    await client(base, { id: 'recCLIENTKPI0007', montantN1: '100.00', proprietaire: 'Commercial B', telephone: 'h-7' });
    await client(base, { id: 'recCLIENTKPI0008', montantN1: '0.00', proprietaire: 'Commercial B', telephone: 'h-8' }); // pas client 2025
    await client(base, { id: 'recCLIENTKPI0009', montantN1: '100.00', proprietaire: 'Inconnu Total', telephone: 'h-9' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: ilYa(10), duree: 40, numero: 'h-1' });
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(70), numero: 'h-2' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: ilYa(3), duree: 40, numero: 'h-4', entrant: true });
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(2), numero: 'h-7', direction: 'inbound' });
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(1), numero: 'h-8' });

    const lignes = await nonAppeles();
    expect(lignes[0]).toMatchObject({ disponible: true, annee_reference: 2025, seuil_jours: 60, depuis: '2026-10-16', couverture_complete: true });
    expect(ligneDe(lignes, `commercial:${A}`)).toMatchObject({
      nb_clients: 6, nb_appeles: 2, nb_non_appeles: 1, nb_jamais_appeles: 2, nb_numero_inexploitable: 1,
    });
    expect(ligneDe(lignes, `commercial:${B}`)).toMatchObject({ nb_clients: 1, nb_jamais_appeles: 1 });
    expect(ligneDe(lignes, 'non_rattache')).toMatchObject({ nb_clients: 1, nb_jamais_appeles: 1 });
    expect(ligneDe(lignes, 'total')).toMatchObject({ nb_clients: 8 });
  });

  it('borne : appelé il y a 60 jours (jour de Paris, appel après minuit, heure d’été) = appelé ; 61 jours = non appelé ; le seuil est un réglage', async () => {
    await client(base, { id: 'recCLIENTKPI0010', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-10' });
    await client(base, { id: 'recCLIENTKPI0011', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-11' });
    // 15/10 22:30 UTC = 16/10 00:30 à Paris (UTC + 2 avant le 25/10) : 60 jours avant le 15/12.
    await appelFlunter(base, { utilisateur: 'fl-u', debut: ilYa(61, '22:30:00'), duree: 40, numero: 'h-10' });
    // 14/10 22:30 UTC = 15/10 00:30 à Paris : 61 jours.
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(62, '22:30:00'), numero: 'h-11' });
    expect(ligneDe(await nonAppeles(), `commercial:${A}`)).toMatchObject({ nb_appeles: 1, nb_non_appeles: 1 });
    await base.query(`update reglages set valeur = 61 where cle = 'seuil_clients_non_appeles_jours'`);
    expect(ligneDe(await nonAppeles(), `commercial:${A}`)).toMatchObject({ nb_appeles: 2, nb_non_appeles: 0 });
  });

  it('historique Aircall repris de HubSpot : compté avant le premier appel de l’API Aircall, ignoré après (une seule lecture par appel)', async () => {
    await base.exec('delete from aircall_calls;');
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(30), numero: 'h-autre-1' });
    await client(base, { id: 'recCLIENTKPI0012', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-12' });
    await client(base, { id: 'recCLIENTKPI0013', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-13' });
    await appelHubspotAircall(base, { proprietaire: '9000001', debut: ilYa(40), dureeMs: 40_000, numero: 'h-12' });
    await appelHubspotAircall(base, { proprietaire: '9000001', debut: ilYa(20), dureeMs: 40_000, numero: 'h-13' });
    const lignes = await nonAppeles();
    expect(ligneDe(lignes, `commercial:${A}`)).toMatchObject({ nb_appeles: 1, nb_jamais_appeles: 1 });
    expect(lignes[0]).toMatchObject({ aircall_depuis: '2026-11-05' });
  });

  it('couverture incomplète : la période de N jours commence avant le plus ancien appel d’une source ; « jamais appelés » non fiables', async () => {
    await base.exec('delete from aircall_calls; delete from flunter_calls;');
    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(20), numero: 'h-x' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: ilYa(200), duree: 10, numero: 'h-y' });
    const incomplete = await nonAppeles();
    expect(incomplete[0]).toMatchObject({
      couverture_complete: false, aircall_depuis: '2026-11-25', flunter_depuis: '2026-05-29', couverture_depuis: '2026-11-25', source_limitante: 'aircall',
    });

    await appelAircall(base, { utilisateur: 'ac-a', debut: ilYa(100), numero: 'h-x' });
    expect((await nonAppeles())[0]).toMatchObject({ couverture_complete: true, aircall_depuis: '2026-09-06', couverture_depuis: '2026-09-06', source_limitante: 'aircall' });
  });

  it('une source sans aucun appel en base : couverture incomplète', async () => {
    await base.exec('delete from flunter_calls;');
    expect((await nonAppeles())[0]).toMatchObject({ couverture_complete: false, flunter_depuis: null, couverture_depuis: null, source_limitante: 'flunter' });
  });

  it('lot 8 : le libellé du réglage C23 ne porte plus d’année (l’écran affiche « Clients <N-1> »)', async () => {
    const { rows } = await base.query<{ libelle: string }>(`select libelle from reglages where cle = 'seuil_clients_non_appeles_jours'`);
    expect(rows[0]!.libelle).not.toMatch(/\b20[2-3]\d\b/);
    expect(rows[0]!.libelle).toMatch(/année écoulée/);
  });

  it('lot 8 : passage à 0 h, heure de Paris, le 01/01/2027 : clients 2025 jusqu’à 23:59:59, clients 2026 ensuite', async () => {
    await client(base, { id: 'recCLIENTKPI0020', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-20' }); // client 2025
    await client(base, { id: 'recCLIENTKPI0021', montantN1: '100.00', dateN1: '2026-12-31', proprietaire: 'Commercial A', telephone: 'h-21' }); // client 2026
    // 31/12/2026 22:59:59 UTC = 23:59:59 à Paris (UTC + 1 en hiver) ; 23:00:00 UTC = 01/01/2027 0 h.
    const avant = await nonAppeles('2026-12-31T22:59:59Z');
    expect(avant[0]).toMatchObject({ annee_reference: 2025 });
    expect(ligneDe(avant, `commercial:${A}`)).toMatchObject({ nb_clients: 1, nb_jamais_appeles: 1 });
    const apres = await nonAppeles('2026-12-31T23:00:00Z');
    expect(apres[0]).toMatchObject({ annee_reference: 2026 });
    expect(ligneDe(apres, `commercial:${A}`)).toMatchObject({ nb_clients: 1, nb_jamais_appeles: 1 });
    expect((await base.query<{ n: number }>(`select count(*)::int as n from clients_reference('2027-01-01') where client_record_id = 'recCLIENTKPI0021'`)).rows[0]!.n).toBe(1);
  });

  it('règle C17 en attente : KPI en attente avec le motif', async () => {
    await reglerRegleReinscription(base, 'en_attente', 'lien inscription ↔ désinscription absent');
    expect(await nonAppeles()).toEqual([expect.objectContaining({ disponible: false, motif: expect.stringContaining('lien inscription') })]);
  });
});

describe('réglages du lot 6', () => {
  it('en base, avec unité et libellé ; affichables', async () => {
    const { rows } = await base.query<{ cle: string; valeur: string; unite: string }>('select cle, valeur::text, unite from reglages_kpi() order by cle');
    expect(rows).toEqual([
      { cle: 'delai_maturite_desinscriptions_jours', valeur: '120.00', unite: 'jours' },
      { cle: 'seuil_clients_non_appeles_jours', valeur: '60.00', unite: 'jours' },
      { cle: 'taux_variable_pct', valeur: '5.50', unite: '%' },
    ]);
  });
});
