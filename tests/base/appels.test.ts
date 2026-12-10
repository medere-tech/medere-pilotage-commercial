import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import {
  appelAircall,
  appelFlunter,
  appelHubspotAircall,
  devisFactice,
  insererCommerciauxAppels,
  insererUtilisateursAircall,
  utilisateurAircall,
  utilisateurFlunter,
  viderAppels,
} from '../aide/donnees-appels';

/*
 * Indicateurs d'appels (lot 3), définis UNE fois côté base. Règles (docs/cadrage.md) :
 *  C3  dédoublonnage : même commercial, même numéro haché, même minute (début de
 *      l'appel tronqué à la minute, heure de Paris) ; une paire Aircall + Flunter
 *      garde la ligne Aircall ;
 *  C4  décroché : temps de conversation > seuil (réglage, 30 s au départ) ;
 *  C5  heure de Paris ; C6 jour réel ; C7 « Équipe - CA seulement » exclu ;
 *  C8  freelances dans leur bloc ; C10 appels sortants seulement.
 * Décembre 2026 : Paris = UTC+1. Le 08/12/2026 est un mardi.
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fu-A', 'Commercial.A.Adresse-Factice ');
  await utilisateurFlunter(base, 'fu-B', 'commercial.b.adresse-factice');
  await utilisateurFlunter(base, 'fu-C', 'commercial.c.adresse-factice');
  await utilisateurFlunter(base, 'fu-F', 'freelance.f.adresse-factice');
  await utilisateurFlunter(base, 'fu-H', 'hors.h.adresse-factice');
  await utilisateurFlunter(base, 'fu-Z', 'ancien.z.adresse-factice');
  await utilisateurFlunter(base, 'fu-X', 'inconnu.x.adresse-factice');
});

type Sortant = { source: string; id_source: string; commercial_record_id: string | null; cle_rattachement: string | null; numero_hache: string | null; duree_conversation: string; doublon_de: string | null };

async function sortants(debut = '2026-12-07T23:00:00Z', fin = '2026-12-08T23:00:00Z'): Promise<Sortant[]> {
  const { rows } = await base.query<Sortant>(
    `select source, id_source, commercial_record_id, cle_rattachement, numero_hache, duree_conversation::text as duree_conversation, doublon_de
       from appels_sortants($1::timestamptz, $2::timestamptz) order by debut, source`,
    [debut, fin],
  );
  return rows;
}

type Activite = {
  jour: string;
  bloc: string;
  ligne: string;
  commercial_record_id: string | null;
  heure_premier_appel: string | null;
  heure_dernier_appel: string | null;
  nb_appels: number;
  duree_totale_secondes: number;
  nb_decroches: number;
  taux_decroche_pct: string | null;
  contacts_uniques: number;
  plus_long_trou_secondes: number | null;
  seuil_decroche_secondes: string;
};

async function activite(jour = '2026-12-08'): Promise<Activite[]> {
  const { rows } = await base.query<Activite>(
    `select jour::text, bloc, ligne, commercial_record_id, heure_premier_appel, heure_dernier_appel, nb_appels,
            duree_totale_secondes, nb_decroches, taux_decroche_pct::text, contacts_uniques, plus_long_trou_secondes,
            seuil_decroche_secondes::text
       from activite_jour($1::date)`,
    [jour],
  );
  return rows;
}

function ligne(lignes: Activite[], bloc: string, recordId: string | null = null): Activite | undefined {
  return lignes.find((l) => l.bloc === bloc && (recordId === null ? l.ligne === 'total' : l.commercial_record_id === recordId));
}

describe('réglage du seuil « décroché » (C4)', () => {
  it('vaut 30 secondes au départ, en base (table reglages)', async () => {
    const { rows } = await base.query<{ valeur: string; unite: string }>(
      `select valeur::text, unite from reglages where cle = 'seuil_decroche_secondes'`,
    );
    expect(rows).toEqual([{ valeur: '30.00', unite: 'secondes' }]);
  });
});

describe('appels_sortants : sources, rapprochement et appels sortants seulement', () => {
  it('rattache un appel Flunter par l’email de l’utilisateur, sans tenir compte de la casse ni des espaces', async () => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:00Z', duree: 40 });
    expect((await sortants()).map((s) => [s.source, s.commercial_record_id])).toEqual([['flunter', 'recCOMMERCIALA01']]);
  });

  it('ne rattache jamais au hasard : utilisateur inconnu, ancien commercial ou email partagé par deux actifs → sans commercial', async () => {
    await base.query(`update airtable_commerciaux set email = 'commercial.a.adresse-factice' where record_id = 'recCOMMERCIALB01'`);
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-08T09:00:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-Z', debut: '2026-12-08T09:01:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:02:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-inconnu-de-la-table', debut: '2026-12-08T09:03:00Z', duree: 40 });
    expect((await sortants()).map((s) => s.commercial_record_id)).toEqual([null, null, null, null]);
  });

  it('exclut les appels entrants (C10), Flunter comme Aircall', async () => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:00Z', duree: 40, entrant: true });
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:05:00Z', conversation: 40, direction: 'inbound' });
    await appelHubspotAircall(base, { proprietaire: '9000001', debut: '2026-12-08T09:10:00Z', dureeMs: 40000, direction: 'INBOUND' });
    expect(await sortants()).toEqual([]);
  });

  it('Aircall : rattaché par l’email de user (Q16 close), sans tenir compte de la casse ni des espaces', async () => {
    await utilisateurAircall(base, '601', '  COMMERCIAL.B.Adresse-Factice ');
    await appelAircall(base, { utilisateur: '601', debut: '2026-12-08T09:00:00Z', sonnerie: 5, conversation: 45 });
    const [s] = await sortants();
    expect([s!.commercial_record_id, s!.cle_rattachement]).toEqual(['recCOMMERCIALB01', '601']);
  });

  it('Aircall : ne rattache jamais au hasard — utilisateur sans email, inconnu, ancien commercial, absent de la table des utilisateurs, ou email partagé par deux actifs', async () => {
    await utilisateurAircall(base, '602', null);
    await utilisateurAircall(base, '603', 'inconnu.adresse-factice');
    await appelAircall(base, { utilisateur: '602', debut: '2026-12-08T09:00:00Z', numero: 'h-1' });
    await appelAircall(base, { utilisateur: '603', debut: '2026-12-08T09:01:00Z', numero: 'h-2' });
    await appelAircall(base, { utilisateur: '509', debut: '2026-12-08T09:02:00Z', numero: 'h-3' }); // ancien commercial
    await appelAircall(base, { utilisateur: '777', debut: '2026-12-08T09:03:00Z', numero: 'h-4' }); // jamais vu
    await appelAircall(base, { utilisateur: null, debut: '2026-12-08T09:04:00Z', numero: 'h-5' });
    expect((await sortants()).map((s) => s.commercial_record_id)).toEqual([null, null, null, null, null]);
    await base.query("update airtable_commerciaux set email = 'commercial.a.adresse-factice' where record_id = 'recCOMMERCIALB01'");
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:05:00Z', numero: 'h-6' });
    expect((await sortants()).at(-1)!.commercial_record_id).toBeNull();
  });

  it('Aircall : un changement d’email dans la table Commerciaux s’applique sans recollecte', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:00Z' });
    expect((await sortants())[0]!.commercial_record_id).toBe('recCOMMERCIALA01');
    await base.query("update airtable_commerciaux set email = 'autre.adresse-factice' where record_id = 'recCOMMERCIALA01'");
    expect((await sortants())[0]!.commercial_record_id).toBeNull();
  });

  it('Aircall : durée de conversation = fin − décroché, 0 sans décroché', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:00Z', sonnerie: 12, conversation: 45 });
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:10:00Z', sonnerie: null });
    await appelAircall(base, { utilisateur: '999', debut: '2026-12-08T09:20:00Z', sonnerie: 3, conversation: 10 });
    expect((await sortants()).map((s) => [s.commercial_record_id, s.duree_conversation])).toEqual([
      ['recCOMMERCIALA01', '45.000'],
      ['recCOMMERCIALA01', '0.000'],
      [null, '10.000'],
    ]);
  });

  it('Aircall en cours (pas encore de fin) : compté, durée 0 jusqu’à la relecture suivante', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:00Z', sonnerie: 12, enCours: true });
    expect((await sortants()).map((s) => s.duree_conversation)).toEqual(['0.000']);
  });

  it('historique HubSpot : rattaché par hubspot_id, durée en millisecondes convertie en secondes', async () => {
    await appelHubspotAircall(base, { proprietaire: '9000002', debut: '2026-12-08T09:00:00Z', dureeMs: 30500 });
    expect((await sortants()).map((s) => [s.source, s.commercial_record_id, s.duree_conversation])).toEqual([
      ['aircall_hubspot', 'recCOMMERCIALB01', '30.500'],
    ]);
  });

  it('historique HubSpot : seulement AVANT le premier appel collecté par l’API Aircall (pas de double source)', async () => {
    await appelHubspotAircall(base, { proprietaire: '9000002', debut: '2026-12-08T08:00:00Z', dureeMs: 1000, numero: 'h-1' });
    await appelHubspotAircall(base, { proprietaire: '9000002', debut: '2026-12-08T10:00:00Z', dureeMs: 1000, numero: 'h-2' });
    expect((await sortants()).map((s) => s.source)).toEqual(['aircall_hubspot', 'aircall_hubspot']);
    await appelAircall(base, { utilisateur: '502', debut: '2026-12-08T09:00:00Z', conversation: 10, numero: 'h-3' });
    expect((await sortants()).map((s) => s.source)).toEqual(['aircall_hubspot', 'aircall']);
  });
});

describe('dédoublonnage C3 : même commercial, même numéro haché, même minute (Paris)', () => {
  it('une paire Aircall + Flunter garde la ligne Aircall', async () => {
    const aircall = await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:10Z', conversation: 50, numero: 'h-1' });
    const flunter = await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:50Z', duree: 70, numero: 'h-1' });
    const lignes = await sortants();
    expect(lignes.find((s) => s.id_source === aircall)?.doublon_de).toBeNull();
    expect(lignes.find((s) => s.id_source === flunter)?.doublon_de).toBe(aircall);
  });

  it('garde la ligne Aircall même quand l’appel Flunter commence avant dans la minute', async () => {
    const flunter = await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:01Z', duree: 70, numero: 'h-1' });
    const aircall = await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:59Z', conversation: 50, numero: 'h-1' });
    const lignes = await sortants();
    expect(lignes.find((s) => s.id_source === flunter)?.doublon_de).toBe(aircall);
  });

  it('deux minutes différentes ne fusionnent pas, même à une seconde d’écart', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:59Z', conversation: 50, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:01:00Z', duree: 70, numero: 'h-1' });
    expect((await sortants()).map((s) => s.doublon_de)).toEqual([null, null]);
  });

  it('ne fusionne pas deux commerciaux, ni deux numéros, ni un numéro illisible', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:10Z', conversation: 50, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-B', debut: '2026-12-08T09:00:20Z', duree: 70, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:30Z', duree: 70, numero: 'h-2' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:40Z', duree: 70, numero: null });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:50Z', duree: 70, numero: null });
    expect((await sortants()).map((s) => s.doublon_de)).toEqual([null, null, null, null, null]);
  });

  it('deux appels de la même source, même numéro, même minute : un seul compté (le premier)', async () => {
    const premier = await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:05Z', duree: 0, numero: 'h-1' });
    const second = await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:35Z', duree: 0, numero: 'h-1' });
    const lignes = await sortants();
    expect(lignes.find((s) => s.id_source === second)?.doublon_de).toBe(premier);
  });

  it('ne fusionne pas deux appels sans commercial', async () => {
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-08T09:00:05Z', duree: 0, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-08T09:00:35Z', duree: 0, numero: 'h-1' });
    expect((await sortants()).map((s) => s.doublon_de)).toEqual([null, null]);
  });

  it('compte les paires fusionnées par commercial (rapport du lot 3)', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T09:00:10Z', conversation: 50, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:00:50Z', duree: 70, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T10:00:05Z', duree: 0, numero: 'h-2' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T10:00:35Z', duree: 0, numero: 'h-2' });
    const { rows } = await base.query<{ commercial_record_id: string; paires_aircall_flunter: number; fusions_meme_source: number }>(
      `select commercial_record_id, paires_aircall_flunter, fusions_meme_source
         from paires_fusionnees('2026-12-07T23:00:00Z', '2026-12-08T23:00:00Z') order by commercial_record_id`,
    );
    expect(rows).toEqual([{ commercial_record_id: 'recCOMMERCIALA01', paires_aircall_flunter: 1, fusions_meme_source: 1 }]);
  });
});

describe('activite_jour : indicateurs de l’écran quotidien', () => {
  async function journeeDeA() {
    // 09:00:00 Paris, 40 s de conversation, numéro h-1
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T08:00:00Z', sonnerie: 5, conversation: 40, numero: 'h-1' });
    // 09:30:00 Paris, Flunter, 30 s tout juste : PAS décroché (> 30 s exigé)
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T08:30:00Z', duree: 30, numero: 'h-2' });
    // 11:00:00 Paris, Flunter, 31 s : décroché, même numéro que le premier (contact déjà joint)
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T10:00:00Z', duree: 31, numero: 'h-1' });
    // 11:20:00 Paris, Aircall, sans décroché
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T10:20:00Z', sonnerie: null, numero: 'h-3' });
    // 17:45:30 Paris, Flunter, 120 s, numéro h-4 : dernier appel
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T16:45:30Z', duree: 120, numero: 'h-4' });
  }

  it('calcule premier et dernier appel (heure de Paris), nombre, durée, décrochés, taux, contacts uniques', async () => {
    await journeeDeA();
    const a = ligne(await activite(), 'equipe', 'recCOMMERCIALA01');
    expect(a).toMatchObject({
      heure_premier_appel: '09:00',
      heure_dernier_appel: '17:45',
      nb_appels: 5,
      duree_totale_secondes: 40 + 30 + 31 + 0 + 120,
      nb_decroches: 3,
      taux_decroche_pct: '60.0',
      contacts_uniques: 2,
    });
  });

  it('plus long trou : plus grande plage sans appel entre la fin d’un appel et le début du suivant', async () => {
    await journeeDeA();
    // Fin de l'appel de 11:20 (non décroché) = 11:20:20 ; appel suivant 17:45:30 → 6 h 25 min 10 s.
    expect(ligne(await activite(), 'equipe', 'recCOMMERCIALA01')?.plus_long_trou_secondes).toBe(6 * 3600 + 25 * 60 + 10);
  });

  it('un appel qui en chevauche un autre ne crée pas de trou négatif', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T08:00:00Z', sonnerie: 0, conversation: 600, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T08:05:00Z', duree: 10, numero: 'h-2' });
    expect(ligne(await activite(), 'equipe', 'recCOMMERCIALA01')?.plus_long_trou_secondes).toBe(0);
  });

  it('un seul appel : pas de trou (null)', async () => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T08:05:00Z', duree: 10 });
    expect(ligne(await activite(), 'equipe', 'recCOMMERCIALA01')?.plus_long_trou_secondes).toBeNull();
  });

  it('le seuil se lit dans reglages : le changer change les décrochés', async () => {
    await journeeDeA();
    await base.exec(`update reglages set valeur = 35 where cle = 'seuil_decroche_secondes'`);
    const a = ligne(await activite(), 'equipe', 'recCOMMERCIALA01');
    expect(a?.nb_decroches).toBe(2);
    expect(a?.seuil_decroche_secondes).toBe('35.00');
  });

  it('les doublons C3 ne comptent qu’une fois, avec la durée de la ligne Aircall gardée', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-08T08:00:10Z', sonnerie: 0, conversation: 50, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T08:00:50Z', duree: 70, numero: 'h-1' });
    expect(ligne(await activite(), 'equipe', 'recCOMMERCIALA01')).toMatchObject({ nb_appels: 1, duree_totale_secondes: 50 });
  });

  it('une ligne par commercial affiché, même sans appel ; taux absent sans appel', async () => {
    const lignes = await activite();
    expect(ligne(lignes, 'equipe', 'recCOMMERCIALB01')).toMatchObject({ nb_appels: 0, taux_decroche_pct: null, heure_premier_appel: null });
  });

  it('« Équipe - CA seulement » est exclu de l’activité (C7) : ni ligne, ni total', async () => {
    await appelFlunter(base, { utilisateur: 'fu-C', debut: '2026-12-08T09:00:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:10:00Z', duree: 40 });
    const lignes = await activite();
    expect(lignes.some((l) => l.commercial_record_id === 'recCOMMERCIALC01')).toBe(false);
    expect(ligne(lignes, 'equipe')?.nb_appels).toBe(1);
    expect(ligne(lignes, 'non_rattache')?.nb_appels).toBe(0);
  });

  it('freelances dans leur bloc (C8), hors total de l’équipe', async () => {
    await appelFlunter(base, { utilisateur: 'fu-F', debut: '2026-12-08T09:00:00Z', duree: 40 });
    const lignes = await activite();
    expect(ligne(lignes, 'freelances', 'recCOMMERCIALF01')?.nb_appels).toBe(1);
    expect(ligne(lignes, 'freelances')?.nb_appels).toBe(1);
    expect(ligne(lignes, 'equipe')?.nb_appels).toBe(0);
  });

  it('non rattachés (utilisateur inconnu, hors dashboard, périmètre vide) : comptés à part, jamais dans l’équipe', async () => {
    await base.exec(`update airtable_commerciaux set perimetre = null where record_id = 'recCOMMERCIALB01'`);
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-08T09:00:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-H', debut: '2026-12-08T09:01:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-B', debut: '2026-12-08T09:02:00Z', duree: 40 });
    const lignes = await activite();
    expect(ligne(lignes, 'non_rattache')?.nb_appels).toBe(3);
    expect(ligne(lignes, 'equipe')?.nb_appels).toBe(0);
    expect(lignes.some((l) => l.commercial_record_id === 'recCOMMERCIALB01')).toBe(false);
  });

  it('total équipe : sommes, contacts uniques distincts sur l’équipe, premier et dernier appel de l’équipe, pas de trou', async () => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T08:00:00Z', duree: 40, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-B', debut: '2026-12-08T09:00:00Z', duree: 40, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-B', debut: '2026-12-08T15:00:00Z', duree: 0, numero: 'h-2' });
    expect(ligne(await activite(), 'equipe')).toMatchObject({
      nb_appels: 3,
      nb_decroches: 2,
      taux_decroche_pct: '66.7',
      contacts_uniques: 1,
      heure_premier_appel: '09:00',
      heure_dernier_appel: '16:00',
      plus_long_trou_secondes: null,
    });
  });

  it('rattache un appel à son jour de Paris : 00:30 à Paris compte le jour même, 23:30 à Paris aussi', async () => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-07T23:30:00Z', duree: 40, numero: 'h-1' }); // 08/12 00:30 Paris
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T22:30:00Z', duree: 40, numero: 'h-2' }); // 08/12 23:30 Paris
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T23:30:00Z', duree: 40, numero: 'h-3' }); // 09/12 00:30 Paris
    const a = ligne(await activite('2026-12-08'), 'equipe', 'recCOMMERCIALA01');
    expect(a).toMatchObject({ nb_appels: 2, heure_premier_appel: '00:30', heure_dernier_appel: '23:30' });
  });

  it.each([
    ['passage à l’heure d’été (29/03/2026, UTC+2 dès 03:00)', '2026-03-29', '2026-03-29T00:59:00Z', '01:59', '2026-03-29T01:00:00Z', '03:00'],
    ['passage à l’heure d’hiver (25/10/2026, UTC+1 dès 03:00 d’été)', '2026-10-25', '2026-10-25T00:30:00Z', '02:30', '2026-10-25T01:30:00Z', '02:30'],
  ])('%s', async (_libelle, jour, avant, heureAvant, apres, heureApres) => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: avant, duree: 10, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: apres, duree: 10, numero: 'h-2' });
    const a = ligne(await activite(jour), 'equipe', 'recCOMMERCIALA01');
    expect(a).toMatchObject({ nb_appels: 2, heure_premier_appel: heureAvant, heure_dernier_appel: heureApres });
  });

  it.each([
    ['un samedi', '2026-12-05'],
    ['un jour férié (Noël)', '2026-12-25'],
    ['le premier jour du mois', '2026-12-01'],
    ['le dernier jour du mois', '2026-11-30'],
  ])('compte les appels %s, rattachés à leur jour réel (C6)', async (_libelle, jour) => {
    await appelFlunter(base, { utilisateur: 'fu-A', debut: `${jour}T10:00:00Z`, duree: 40 });
    expect(ligne(await activite(jour), 'equipe', 'recCOMMERCIALA01')?.nb_appels).toBe(1);
  });

  it('sans jour fourni, prend aujourd’hui à l’heure de Paris (même instant que la requête)', async () => {
    const { rows } = await base.query<{ jour: string; attendu: string }>(
      `select (select distinct jour::text from activite_jour()) as jour, (public.jour_paris(now()))::text as attendu`,
    );
    expect(rows[0]?.jour).toBe(rows[0]?.attendu);
  });
});

describe('devis_jour : devis envoyés et signés du jour', () => {
  type LigneDevis = { bloc: string; ligne: string; commercial_record_id: string | null; devis_envoyes: number; montant_envoyes: string; devis_signes: number; montant_signes: string };

  async function devisDuJour(jour = '2026-12-08'): Promise<LigneDevis[]> {
    const { rows } = await base.query<LigneDevis>(
      `select bloc, ligne, commercial_record_id, devis_envoyes, montant_envoyes::text, devis_signes, montant_signes::text from devis_jour($1::date)`,
      [jour],
    );
    return rows;
  }

  it('envoyés : créés ce jour-là à Paris ; signés : statut Signé et signature ce jour-là', async () => {
    await devisFactice(base, { commercial: 'recCOMMERCIALA01', creeLe: '2026-12-07T23:30:00Z', montant: '400.00' }); // 08/12 00:30 Paris
    await devisFactice(base, { commercial: 'recCOMMERCIALA01', creeLe: '2026-12-08T22:59:59Z', montant: '100.50' }); // 08/12 23:59 Paris
    await devisFactice(base, { commercial: 'recCOMMERCIALA01', creeLe: '2026-12-08T23:00:00Z', montant: '999.00' }); // 09/12
    await devisFactice(base, { commercial: 'recCOMMERCIALA01', creeLe: '2026-12-01T09:00:00Z', montant: '250.00', statut: 'signe', signeLe: '2026-12-08' });
    await devisFactice(base, { commercial: 'recCOMMERCIALA01', creeLe: '2026-12-01T09:00:00Z', montant: '77.00', statut: 'envoye', signeLe: '2026-12-08' });
    const a = (await devisDuJour()).find((l) => l.commercial_record_id === 'recCOMMERCIALA01');
    expect(a).toMatchObject({ devis_envoyes: 2, montant_envoyes: '500.50', devis_signes: 1, montant_signes: '250.00' });
  });

  it('blocs du CA : « Équipe - CA seulement » compte dans l’équipe, freelances à part, sans commercial → non attribué', async () => {
    await devisFactice(base, { commercial: 'recCOMMERCIALC01', creeLe: '2026-12-08T09:00:00Z', montant: '10.00' });
    await devisFactice(base, { commercial: 'recCOMMERCIALF01', creeLe: '2026-12-08T09:00:00Z', montant: '20.00' });
    await devisFactice(base, { commercial: null, creeLe: '2026-12-08T09:00:00Z', montant: '30.00' });
    await devisFactice(base, { commercial: 'recANCIEN0000001', creeLe: '2026-12-08T09:00:00Z', montant: '40.00' });
    const lignes = await devisDuJour();
    const total = (bloc: string) => lignes.find((l) => l.bloc === bloc && l.ligne === 'total')?.montant_envoyes;
    expect(total('equipe')).toBe('10.00');
    expect(total('freelances')).toBe('20.00');
    expect(total('non_attribue')).toBe('70.00');
  });
});

describe('anomalies_appels : appels sans commercial, comptés et signalés', () => {
  it('liste chaque clé de rattachement inconnue avec son nombre d’appels sur 30 jours', async () => {
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-08T09:00:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-08T09:10:00Z', duree: 40 });
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-10-01T09:10:00Z', duree: 40 }); // hors 30 jours
    await appelAircall(base, { utilisateur: '999', debut: '2026-12-08T09:20:00Z', conversation: 10 });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-12-08T09:30:00Z', duree: 40 });
    const { rows } = await base.query<{ source: string; cle_rattachement: string; nb_appels: number }>(
      `select source, cle_rattachement, nb_appels from anomalies_appels('2026-12-10T12:00:00Z') order by source`,
    );
    expect(rows).toEqual([
      { source: 'aircall', cle_rattachement: '999', nb_appels: 1 },
      { source: 'flunter', cle_rattachement: 'fu-X', nb_appels: 2 },
    ]);
  });
});

describe('controle_volume_appels : une source qui rend brutalement moins de lignes est signalée (ADR-001)', () => {
  async function controle(rendus: number): Promise<string | null> {
    const { rows } = await base.query<{ m: string | null }>(
      `select controle_volume_appels('flunter', '2026-12-08T00:00:00Z', '2026-12-09T00:00:00Z', $1) as m`,
      [rendus],
    );
    return rows[0]!.m;
  }

  it('signale une lecture qui rend moins de la moitié des appels déjà connus sur la même fenêtre', async () => {
    for (let i = 0; i < 40; i++) await appelFlunter(base, { utilisateur: 'fu-A', debut: `2026-12-08T09:${String(i).padStart(2, '0')}:00Z`, duree: 1 });
    expect(await controle(19)).toBe('flunter : la source rend 19 appels sur la fenêtre relue, la base en connaît déjà 40 (baisse brutale de volume)');
    expect(await controle(20)).toBeNull();
    expect(await controle(40)).toBeNull();
  });

  it('ne signale rien sous 20 appels connus (fenêtre trop maigre pour juger)', async () => {
    for (let i = 0; i < 19; i++) await appelFlunter(base, { utilisateur: 'fu-A', debut: `2026-12-08T09:${String(i).padStart(2, '0')}:00Z`, duree: 1 });
    expect(await controle(0)).toBeNull();
  });

  it('compte Aircall sur sa propre table', async () => {
    for (let i = 0; i < 20; i++) await appelAircall(base, { utilisateur: '501', debut: `2026-12-08T09:${String(i).padStart(2, '0')}:00Z`, conversation: 1 });
    const { rows } = await base.query<{ m: string | null }>(
      `select controle_volume_appels('aircall', '2026-12-08T00:00:00Z', '2026-12-09T00:00:00Z', 0) as m`,
    );
    expect(rows[0]!.m).toMatch(/^aircall : la source rend 0 appels/);
  });
});
