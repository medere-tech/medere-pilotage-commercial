import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter, viderAppels } from '../aide/donnees-appels';

/*
 * Lot 8 bis : alertes « premier appel après l'heure limite » et « activité du jour en
 * baisse » (C18 amendée), absences des commerciaux (C27). Évaluées par la base, au brief du
 * matin, sur le dernier jour ouvré (C21) ; jamais de message séparé. Horloge simulée.
 * Décembre 2026 : Paris = UTC + 1 ; 30/03/2026 : Paris = UTC + 2 (heure d'été depuis le
 * 29/03). Le 14/12/2026 est un lundi ; le 11/11/2026 un mercredi férié. Données inventées.
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

const A = 'recCOMMERCIALA01'; // Équipe, utilisateur Aircall 501
const B = 'recCOMMERCIALB01'; // Équipe, utilisateur Aircall 502
const C = 'recCOMMERCIALC01'; // Équipe - CA seulement (C7), utilisateur Aircall 503
const F = 'recCOMMERCIALF01'; // Freelance (C8), utilisateur Aircall 504
const UTILISATEUR: Record<string, string> = { [A]: '501', [B]: '502', [C]: '503', [F]: '504' };

beforeEach(async () => {
  await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs; delete from absences;');
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await base.query(
    `update reglages set valeur = case cle when 'heure_brief_matin' then 900 when 'heure_fin_brief_matin' then 1200
       when 'heure_limite_premier_appel' then 1100 when 'seuil_baisse_activite_pct' then 30 when 'jours_min_moyenne_activite' then 5
       when 'retard_collecte_heures' then 2 else valeur end`,
  );
});

/** Collectes réussies des sources nommées, terminées `minutesAvant` minutes avant `maintenant`. */
async function collectes(maintenant: string, sources = ['airtable', 'aircall', 'flunter'], minutesAvant = 10): Promise<void> {
  const fin = new Date(Date.parse(maintenant) - minutesAvant * 60_000).toISOString();
  const debut = new Date(Date.parse(fin) - 60_000).toISOString();
  for (const s of sources) {
    await base.query(
      `insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2, $3, 'succes', 1, 'incrementale')`,
      [s, debut, fin],
    );
  }
}

type Evaluation = { bloquee: boolean; nb_creees: number; motifs: string[] };

async function executer(maintenant: string, sources?: string[]): Promise<Evaluation> {
  await collectes(maintenant, sources);
  const { rows: o } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, true) as id', [maintenant]);
  const { rows } = await base.query<Evaluation>('select bloquee, nb_creees, motifs from evaluer_alertes($1, $2::timestamptz)', [o[0]!.id, maintenant]);
  await base.query(`select terminer_alertes($1, 'succes', null, 0, $2::timestamptz)`, [o[0]!.id, maintenant]);
  return rows[0]!;
}

type Alerte = { id: number; regle: string; cle: string; commercial_record_id: string | null; declenchee: boolean; valeurs: Record<string, unknown>; statut_envoi: string; brief_id: number | null; periode_debut: string };

async function alertes(regle: string, commercial?: string): Promise<Alerte[]> {
  const { rows } = await base.query<Alerte>(
    `select id, regle, cle, commercial_record_id, declenchee, valeurs, statut_envoi, brief_id, periode_debut::text
       from alertes where regle = $1 and ($2::text is null or commercial_record_id = $2) order by commercial_record_id, id`,
    [regle, commercial ?? null],
  );
  return rows;
}

async function brief(): Promise<Record<string, unknown>> {
  const { rows } = await base.query<{ valeurs: Record<string, unknown> }>(`select valeurs from alertes where regle = 'brief_matin'`);
  expect(rows).toHaveLength(1);
  return rows[0]!.valeurs;
}

let numero = 0;
/** `n` appels Aircall sortants de `commercial`, à partir de `debutUtc`, un par minute, numéros distincts (pas de fusion C3). */
async function appels(commercial: string, debutUtc: string, n: number, conversation = 40): Promise<void> {
  for (let i = 0; i < n; i++) {
    const debut = new Date(Date.parse(debutUtc) + i * 60_000).toISOString();
    await appelAircall(base, { utilisateur: UTILISATEUR[commercial]!, debut, conversation, numero: `h-act-${++numero}` });
  }
}

/** Historique : `n` appels à 10:00 Paris (09:00 UTC en hiver) sur chacun des jours donnés. */
async function historique(commercial: string, jours: string[], n: number): Promise<void> {
  for (const j of jours) await appels(commercial, `${j}T09:00:00Z`, n);
}

async function absence(commercial: string, du: string, au: string): Promise<void> {
  await base.query(`select ajouter_absence('auteur-factice', $1, $2::date, $3::date)`, [commercial, du, au]);
}

// Lundi 14/12/2026 évalué au brief du mardi 15/12 à 9:10 (Paris).
const BRIEF_MARDI = '2026-12-15T08:10:00Z';
// Jours ouvrés des 28 jours calendaires avant le 14/12 (16/11 → 13/12) : 20 jours.
const CINQ_JOURS = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];

describe('B : premier appel après l’heure limite (C18 amendée)', () => {
  it('11:00:00 pile à Paris : non ; 11:00:01 : oui, avec l’heure réelle ; dans le brief, jamais à part', async () => {
    await appels(A, '2026-12-14T10:00:00Z', 3); // 11:00:00 Paris
    await appels(B, '2026-12-14T10:00:01Z', 3); // 11:00:01 Paris
    await executer(BRIEF_MARDI);

    const lignes = await alertes('premier_appel_tardif');
    expect(lignes.map((l) => [l.commercial_record_id, l.declenchee, l.statut_envoi])).toEqual([
      [A, false, 'sans_objet'],
      [B, true, 'dans_le_brief'],
    ]);
    const b = lignes[1]!;
    expect(b.cle).toBe(`${B}:2026-12-14`);
    expect(b.periode_debut).toBe('2026-12-14');
    expect(b.valeurs).toMatchObject({ jour: '2026-12-14', heure_premier_appel: '11:00:01', heure_limite: '11:00', nom: 'Commercial B' });
    const { rows: br } = await base.query<{ id: number }>(`select id from alertes where regle = 'brief_matin'`);
    expect(b.brief_id).toBe(br[0]!.id);
    // Jamais de message séparé : la prise en charge ne rend que le brief.
    const { rows: envois } = await base.query<{ regle: string }>(`select regle from alertes_a_envoyer($1::timestamptz)`, [BRIEF_MARDI]);
    expect(envois.map((e) => e.regle)).toEqual(['brief_matin']);
    const v = await brief();
    expect((v.alertes as { regle: string }[]).map((a) => a.regle)).toContain('premier_appel_tardif');
  });

  it('heure d’été (lundi 30/03/2026, Paris = UTC + 2) : 10:59:59 non, 11:00:30 oui', async () => {
    await appels(A, '2026-03-30T08:59:59Z', 2);
    await appels(B, '2026-03-30T09:00:30Z', 2);
    await executer('2026-03-31T07:10:00Z');
    const lignes = await alertes('premier_appel_tardif');
    expect(lignes.map((l) => [l.commercial_record_id, l.declenchee, l.valeurs.heure_premier_appel])).toEqual([
      [A, false, '10:59:59'],
      [B, true, '11:00:30'],
    ]);
  });

  it('appel à 00:30 à Paris (23:30 UTC la veille) : compté le jour évalué, premier appel à 00:30', async () => {
    await appels(A, '2026-12-13T23:30:00Z', 1);
    await appels(A, '2026-12-14T11:30:00Z', 4);
    await executer(BRIEF_MARDI);
    const [a] = await alertes('premier_appel_tardif', A);
    expect(a).toMatchObject({ declenchee: false });
    expect(a!.valeurs).toMatchObject({ heure_premier_appel: '00:30:00', nb_appels: 5 });
  });

  it('l’heure limite est un réglage en base (journalisé à l’écran) ; 12:00 : plus d’alerte à 11:30', async () => {
    await appels(A, '2026-12-14T10:30:00Z', 2); // 11:30 Paris
    await base.query(`update reglages set valeur = 1200 where cle = 'heure_limite_premier_appel'`);
    await executer(BRIEF_MARDI);
    expect((await alertes('premier_appel_tardif', A)).map((l) => [l.declenchee, l.valeurs.heure_limite])).toEqual([[false, '12:00']]);
  });

  it('jour évalué = dernier jour ouvré : jeudi 12/11/2026 → mardi 10/11 (mercredi 11/11 férié)', async () => {
    await appels(A, '2026-11-10T10:30:00Z', 2); // mardi 11:30
    await appels(A, '2026-11-11T07:00:00Z', 2); // férié 08:00 : pas évalué
    await executer('2026-11-12T08:10:00Z');
    expect((await alertes('premier_appel_tardif', A)).map((l) => [l.cle, l.declenchee])).toEqual([[`${A}:2026-11-10`, true]]);
  });

  it('lundi 14/12 évalue le vendredi 11/12 : les appels du week-end ne sont pas le jour évalué', async () => {
    await appels(A, '2026-12-11T10:30:00Z', 2); // vendredi 11:30
    await appels(A, '2026-12-12T08:00:00Z', 2); // samedi 9:00
    await executer('2026-12-14T08:10:00Z');
    expect((await alertes('premier_appel_tardif', A)).map((l) => [l.cle, l.declenchee, l.valeurs.heure_premier_appel])).toEqual([
      [`${A}:2026-12-11`, true, '11:30:00'],
    ]);
  });

  it('périmètre : bloc Équipe seulement, ni « CA seulement » (C7) ni freelances (C8)', async () => {
    await appels(C, '2026-12-14T10:30:00Z', 2);
    await appels(F, '2026-12-14T10:30:00Z', 2);
    await appels(A, '2026-12-14T10:30:00Z', 2);
    await executer(BRIEF_MARDI);
    // B, présent sans appel, a sa ligne non déclenchée (une ligne par commercial du bloc Équipe).
    expect((await alertes('premier_appel_tardif')).map((l) => [l.commercial_record_id, l.declenchee])).toEqual([
      [A, true],
      [B, false],
    ]);
  });

  it('Flunter compte comme Aircall (même fonction que l’écran quotidien)', async () => {
    await utilisateurFlunter(base, 'fl-user-b', 'commercial.b.adresse-factice');
    await appelFlunter(base, { utilisateur: 'fl-user-b', debut: '2026-12-14T09:45:00Z', duree: 10, numero: 'h-fl-1' }); // 10:45
    await appels(B, '2026-12-14T10:30:00Z', 2);
    await executer(BRIEF_MARDI);
    const [b] = (await alertes('premier_appel_tardif')).filter((l) => l.commercial_record_id === B);
    expect(b).toMatchObject({ declenchee: false });
    expect(b!.valeurs).toMatchObject({ heure_premier_appel: '10:45:00', nb_appels: 3 });
  });
});

describe('C : activité du jour en baisse (C18 amendée)', () => {
  it('baisse d’exactement 30 % : déclenche ; 8 appels sur une moyenne de 10 : non', async () => {
    await historique(A, CINQ_JOURS, 10);
    await historique(B, CINQ_JOURS, 10);
    await appels(A, '2026-12-14T09:00:00Z', 7);
    await appels(B, '2026-12-14T09:00:00Z', 8);
    await executer(BRIEF_MARDI);
    const lignes = await alertes('activite_en_baisse');
    expect(lignes.map((l) => [l.commercial_record_id, l.declenchee, l.statut_envoi])).toEqual([
      [A, true, 'dans_le_brief'],
      [B, false, 'sans_objet'],
    ]);
    expect(lignes[0]!.valeurs).toMatchObject({ jour: '2026-12-14', nb_appels: 7, moyenne_appels: 10, jours_retenus: 5, seuil_pct: 30, nom: 'Commercial A' });
  });

  it('moyenne non entière (11,4) : 7 déclenche (≤ 7,98), 8 non', async () => {
    await historique(A, CINQ_JOURS.slice(0, 3), 11);
    await historique(A, CINQ_JOURS.slice(3), 12);
    await historique(B, CINQ_JOURS.slice(0, 3), 11);
    await historique(B, CINQ_JOURS.slice(3), 12);
    await appels(A, '2026-12-14T09:00:00Z', 7);
    await appels(B, '2026-12-14T09:00:00Z', 8);
    await executer(BRIEF_MARDI);
    expect((await alertes('activite_en_baisse')).map((l) => [l.declenchee, l.valeurs.moyenne_appels])).toEqual([
      [true, 11.4],
      [false, 11.4],
    ]);
  });

  it('moyenne sans les jours sans appel ni le week-end ; fenêtre de 28 jours calendaires (J-28 inclus, J-29 exclu)', async () => {
    // Jour évalué : mardi 15/12 (brief du mercredi 16/12). J-28 = mardi 17/11 ; J-29 = lundi 16/11.
    await historique(A, ['2026-11-16'], 100); // hors fenêtre
    await historique(A, ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23'], 10);
    await historique(A, ['2026-12-12', '2026-12-13'], 100); // week-end : hors moyenne
    await appels(A, '2026-12-15T09:00:00Z', 7);
    await executer('2026-12-16T08:10:00Z');
    const [a] = await alertes('activite_en_baisse', A);
    expect(a).toMatchObject({ declenchee: true, cle: `${A}:2026-12-15` });
    expect(a!.valeurs).toMatchObject({ moyenne_appels: 10, jours_retenus: 5 });
  });

  it('moins de 5 jours retenus : non évaluée, motif au journal ; le minimum est un réglage', async () => {
    await historique(A, CINQ_JOURS.slice(0, 4), 10);
    await appels(A, '2026-12-14T09:00:00Z', 1);
    await executer(BRIEF_MARDI);
    const [a] = await alertes('activite_en_baisse', A);
    expect(a).toMatchObject({ declenchee: false, statut_envoi: 'sans_objet' });
    expect(a!.valeurs).toMatchObject({ evaluee: false, jours_retenus: 4, jours_min: 5 });
    expect(String(a!.valeurs.motif)).toMatch(/4 jours retenus sur 28 jours, minimum 5/);

    await base.exec('delete from alertes; delete from alertes_executions;');
    await base.query(`update reglages set valeur = 4 where cle = 'jours_min_moyenne_activite'`);
    await executer(BRIEF_MARDI);
    expect((await alertes('activite_en_baisse', A)).map((l) => l.declenchee)).toEqual([true]);
  });

  it('le seuil est un réglage en base : à 20 %, 8 appels sur 10 déclenchent', async () => {
    await historique(A, CINQ_JOURS, 10);
    await appels(A, '2026-12-14T09:00:00Z', 8);
    await base.query(`update reglages set valeur = 20 where cle = 'seuil_baisse_activite_pct'`);
    await executer(BRIEF_MARDI);
    expect((await alertes('activite_en_baisse', A)).map((l) => [l.declenchee, l.valeurs.seuil_pct])).toEqual([[true, 20]]);
  });

  // Correctif du 24/12/2026 : lus en une fois dans appels_sortants, la source commune, et non plus
  // jour par jour par activite_jour. La règle reste : les mêmes chiffres que l'écran quotidien.
  it('les appels passés sont ceux de l’écran quotidien (activite_jour), jour et historique, lus dans la même source', async () => {
    const { rows } = await base.query<{ def: string }>(`select pg_get_functiondef('public.alertes_activite(date)'::regprocedure) as def`);
    expect(rows[0]!.def).toMatch(/public\.appels_sortants\(/);
    expect(rows[0]!.def).not.toMatch(/aircall_calls|flunter_calls/);

    await historique(A, CINQ_JOURS, 10);
    await appels(A, '2026-12-14T09:00:00Z', 6);
    // Un doublon (même numéro, même minute) : compté une fois des deux côtés.
    for (const s of ['05', '40']) await appelAircall(base, { utilisateur: UTILISATEUR[A]!, debut: `2026-11-18T14:00:${s}Z`, conversation: 40, numero: 'h-act-doublon' });
    const { rows: r } = await base.query<{ nb_appels: number; total: number }>(`select nb_appels, total_appels_retenus as total from alertes_activite('2026-12-14') where commercial_record_id = $1`, [A]);
    const { rows: e } = await base.query<{ nb_appels: number; total: number }>(
      `select (select nb_appels from activite_jour('2026-12-14') where commercial_record_id = $1) as nb_appels,
              (select sum(a.nb_appels)::int from unnest($2::date[]) d(jour) cross join lateral activite_jour(d.jour) a where a.commercial_record_id = $1) as total`,
      [A, CINQ_JOURS],
    );
    expect(e[0]).toEqual({ nb_appels: 6, total: 51 });
    expect(r[0]).toEqual(e[0]);
  });
});

describe('commun : sans appel, absences, données en retard, journal', () => {
  it('présent sans aucun appel : ni B ni C (une ligne non déclenchée chacune), listé « sans appel » dans le brief', async () => {
    await historique(B, CINQ_JOURS, 10);
    await appels(A, '2026-12-14T09:00:00Z', 9);
    await historique(A, CINQ_JOURS, 10);
    await executer(BRIEF_MARDI);
    for (const regle of ['premier_appel_tardif', 'activite_en_baisse']) {
      const [b] = (await alertes(regle)).filter((l) => l.commercial_record_id === B);
      expect(b).toMatchObject({ declenchee: false, statut_envoi: 'sans_objet' });
      expect(b!.valeurs).toMatchObject({ etat: 'sans_appel' });
    }
    const v = await brief();
    expect(v.activite).toMatchObject({ evaluee: true, jour: '2026-12-14', sans_appel: [{ commercial_record_id: B, nom: 'Commercial B' }], en_conge: [] });
  });

  it('absent ce jour-là : aucune alerte d’appels, pas de ligne « sans appel », « En congé » avec le retour au jour ouvré suivant la fin', async () => {
    await historique(A, CINQ_JOURS, 10);
    await appels(A, '2026-12-14T11:00:00Z', 1); // 12:00 Paris, 1 appel : B et C déclencheraient
    await absence(A, '2026-12-14', '2026-12-18'); // fin un vendredi → retour lundi 21/12
    await executer(BRIEF_MARDI);
    for (const regle of ['premier_appel_tardif', 'activite_en_baisse']) {
      const [a] = (await alertes(regle)).filter((l) => l.commercial_record_id === A);
      expect(a).toMatchObject({ declenchee: false, statut_envoi: 'sans_objet' });
      expect(a!.valeurs).toMatchObject({ etat: 'absent' });
    }
    const v = await brief();
    expect(v.activite).toMatchObject({
      sans_appel: [{ commercial_record_id: B }],
      en_conge: [{ commercial_record_id: A, nom: 'Commercial A', retour: '2026-12-21' }],
    });
  });

  it('retour après une absence qui finit la veille d’un férié : jour ouvré suivant (mardi 10/11 → jeudi 12/11)', async () => {
    await absence(A, '2026-11-09', '2026-11-10');
    await executer('2026-11-12T08:10:00Z');
    expect((await brief()).activite).toMatchObject({ en_conge: [{ commercial_record_id: A, retour: '2026-11-12' }] });
  });

  it('jours d’absence exclus de la moyenne : 2 appels un jour d’absence ne font pas baisser la moyenne', async () => {
    await historique(A, CINQ_JOURS, 10);
    await historique(A, ['2026-11-23'], 2);
    await appels(A, '2026-12-14T09:00:00Z', 7);
    // Sans absence : moyenne 52 / 6 = 8,7 ; 7 > 6,07 : pas d'alerte.
    await executer(BRIEF_MARDI);
    expect((await alertes('activite_en_baisse', A)).map((l) => [l.declenchee, l.valeurs.moyenne_appels, l.valeurs.jours_retenus])).toEqual([[false, 8.7, 6]]);
    // Avec le 23/11 en absence : moyenne 10 sur 5 jours ; 7 ≤ 7 : alerte.
    await base.exec('delete from alertes; delete from alertes_executions;');
    await absence(A, '2026-11-23', '2026-11-23');
    await executer(BRIEF_MARDI);
    expect((await alertes('activite_en_baisse', A)).map((l) => [l.declenchee, l.valeurs.moyenne_appels, l.valeurs.jours_retenus])).toEqual([[true, 10, 5]]);
  });

  it.each([['aircall'], ['flunter']])('collecte %s en retard : aucune alerte d’appels (fail-closed), motif au journal ; le brief du CA part quand même', async (enRetard) => {
    await appels(A, '2026-12-14T10:30:00Z', 2);
    const fraiches = ['airtable', 'aircall', 'flunter'].filter((s) => s !== enRetard);
    // La source en retard a réussi il y a 3 h (seuil : 2 h).
    await collectes(BRIEF_MARDI, [enRetard], 180);
    const e = await executer(BRIEF_MARDI, fraiches);
    expect(e.bloquee).toBe(false);
    expect(await alertes('premier_appel_tardif')).toHaveLength(0);
    expect(await alertes('activite_en_baisse')).toHaveLength(0);
    const nom = enRetard === 'aircall' ? 'Aircall' : 'Flunter';
    expect(e.motifs.join(' | ')).toMatch(new RegExp(`alertes d’appels non évaluées : collecte ${nom} en retard`));
    expect((await brief()).activite).toMatchObject({ evaluee: false });
  });

  it('une ligne par règle, jour et commercial, sans doublon : relancer n’ajoute rien ; la base l’interdit', async () => {
    await appels(A, '2026-12-14T10:30:00Z', 2);
    await executer(BRIEF_MARDI);
    await executer('2026-12-15T09:10:00Z');
    expect((await alertes('premier_appel_tardif')).map((l) => l.cle)).toEqual([`${A}:2026-12-14`, `${B}:2026-12-14`]);
    await expect(
      base.query(
        `insert into alertes (regle, cle, declenchee, valeurs, evaluee_le, statut_envoi) values ('premier_appel_tardif', $1, false, '{}', now(), 'sans_objet')`,
        [`${A}:2026-12-14`],
      ),
    ).rejects.toThrow(/alertes_regle_cle_key/);
  });

  it('à la mise en service, seul le dernier jour ouvré est évalué : aucun rattrapage du passé', async () => {
    await appels(A, '2026-12-10T10:30:00Z', 2);
    await appels(A, '2026-12-11T10:30:00Z', 2);
    await appels(A, '2026-12-14T10:30:00Z', 2);
    await executer(BRIEF_MARDI);
    const { rows } = await base.query<{ jour: string }>(
      `select distinct periode_debut::text as jour from alertes where regle in ('premier_appel_tardif', 'activite_en_baisse')`,
    );
    expect(rows).toEqual([{ jour: '2026-12-14' }]);
  });
});
