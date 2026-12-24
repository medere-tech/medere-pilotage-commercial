import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction, viderKpi } from '../aide/donnees-kpi';

/*
 * Conformité à la maquette : deux chiffres que la Vue détaillée affiche et que la base ne donnait pas
 * encore sous cette forme, la part de chaque type de client et les appels décrochés d'une période.
 */
const MARDI = '2026-12-22';
let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await viderKpi(base);
  await base.exec(`update reglages set valeur = 30 where cle = 'seuil_decroche_secondes'`);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await utilisateurFlunter(base, 'fl-f', 'freelance.f.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
});
const lignes = async <T extends Record<string, unknown>>(sql: string) => (await base.query<T>(sql)).rows;

describe('part du CA par type de client', () => {
  const vente = async (id: string, type: string | null, montant: string, qui = 'Commercial A') => {
    await client(base, { id: `recCLIENTPART${id}`, type });
    await inscription(base, `recINSPART0000${id}`, `recCLIENTPART${id}`);
    await transaction(base, { date_ca: '2026-12-10', montant, deal_closer: qui, inscription: `recINSPART0000${id}` });
  };
  const parts = () => lignes(`select bloc, ligne, type_client, ca::text, part_pct::text from parts_type_client('mois', '${MARDI}', '${MARDI}') order by ordre, nom, ca desc`);

  it('part du CA du même périmètre ; même CA et mêmes lignes que clients_par_type', async () => {
    await vente('01', 'Existant', '660');
    await vente('02', 'Nouveau', '340');
    await vente('03', 'Nouveau', '500', 'Freelance F');
    expect((await parts()).filter((l) => l.bloc === 'equipe' && l.ligne === 'total')).toEqual([
      { bloc: 'equipe', ligne: 'total', type_client: 'Existant', ca: '660.00', part_pct: '66.0' },
      { bloc: 'equipe', ligne: 'total', type_client: 'Nouveau', ca: '340.00', part_pct: '34.0' },
    ]);
    expect((await parts()).find((l) => l.bloc === 'freelances' && l.ligne === 'total')).toMatchObject({ part_pct: '100.0' });
    const memes = (f: string) => lignes(`select disponible, motif, debut, fin, bloc, ligne, commercial_record_id, nom, client_rattache, type_client, ca, nb_clients, nb_transactions, ordre from ${f}('mois', '${MARDI}', '${MARDI}') order by ordre, nom, ca desc`);
    expect(await memes('parts_type_client')).toEqual(await memes('clients_par_type'));
  });

  it('CA total nul ou négatif : pas de part ; règle non vérifiée : la raison, sans part', async () => {
    await vente('01', 'Existant', '-100');
    expect((await parts()).find((l) => l.bloc === 'equipe' && l.ligne === 'total')).toMatchObject({ ca: '-100.00', part_pct: null });
    await regleLiensClients(base, 'en_attente', 'à relire');
    expect(await lignes(`select disponible, part_pct from parts_type_client('mois', '${MARDI}', '${MARDI}')`)).toEqual([{ disponible: false, part_pct: null }]);
  });
});

describe('appels décrochés d’une période', () => {
  it('même compte que la somme des jours de l’écran du jour : au-delà du seuil, doublons retirés, jours de Paris, équipe et freelances à part', async () => {
    const sortant = (jour: string, heure: string, duree: number, numero: string, qui = 'fl-a') => appelFlunter(base, { utilisateur: qui, debut: `${jour}T${heure}Z`, duree, numero });
    await sortant('2026-12-14', '09:00:00', 31, 'h-1');
    await sortant('2026-12-14', '10:00:00', 30, 'h-2'); // seuil pile : pas décroché
    await sortant('2026-12-14', '11:00:00', 45, 'h-1'); // même numéro : un appel de plus
    await sortant('2026-12-15', '22:59:00', 60, 'h-3'); // 23 h 59 à Paris
    await sortant('2026-12-15', '23:01:00', 60, 'h-4'); // déjà le 16 à Paris
    await sortant('2026-12-15', '09:00:00', 60, 'h-5', 'fl-f');
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-15T12:00:00Z', conversation: 60, numero: 'h-6' });
    // Un doublon (même personne, même numéro, même minute) et une personne partie : hors compte.
    await sortant('2026-12-15', '12:00:20', 60, 'h-6');
    await base.exec(`insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre, email) values ('recPARTIE00000001', 'Commercial P', 'plus_actif', 'equipe', 'commercial.p.adresse-factice')`);
    await utilisateurFlunter(base, 'fl-p', 'commercial.p.adresse-factice');
    await sortant('2026-12-15', '13:00:00', 60, 'h-7', 'fl-p');
    const periode = await lignes<{ bloc: string; nb_appels: number; nb_decroches: number }>(`select bloc, nb_appels, nb_decroches from appels_periode('2026-12-14', '2026-12-15') order by bloc`);
    expect(periode).toEqual([{ bloc: 'equipe', nb_appels: 5, nb_decroches: 4 }, { bloc: 'freelances', nb_appels: 1, nb_decroches: 1 }]);
    const parJour = await lignes(`select bloc, sum(nb_appels)::int as nb_appels, sum(nb_decroches)::int as nb_decroches
      from unnest(array['2026-12-14', '2026-12-15']::date[]) j cross join lateral activite_jour(j) where ligne = 'total' group by bloc order by bloc`);
    expect(parJour).toEqual(periode);
    expect(await lignes(`select bloc, nb_appels, nb_decroches from appels_periode('2026-11-02', '2026-11-03') order by bloc`)).toEqual([
      { bloc: 'equipe', nb_appels: 0, nb_decroches: 0 }, { bloc: 'freelances', nb_appels: 0, nb_decroches: 0 },
    ]);
  });
});
