import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, devisFactice, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction } from '../aide/donnees-kpi';

/*
 * Lot 9.3.2b : la fiche d'un commercial (C52 à C55). Données inventées, écrites à la main :
 * semaine du 14 au 20/12/2026 face à celle du 7 au 13, vues le mardi 22/12 à 16 h (Paris).
 */
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';
const MAINTENANT = '2026-12-22T15:00:00Z';
const AVANT = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
const SEMAINE = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];

let base: PGlite;

type Etape = { etape: string; ordre: number; valeur: string | null; avant: string | null; equipe: string | null; ecart_pct: string | null; base: number; nb: number | null; motif: string | null; detail_motif: string | null; ecart_net: string | null; plus_forte_baisse: boolean };
type Fiche = { etapes: { etape: string; valeur: number | null }[]; constat: { code: string; valeurs: Record<string, unknown> }; sujets: { code: string; valeurs: Record<string, unknown> }[] };

async function etapes(qui: string, periode = 'semaine', jour = '2026-12-16', du: string | null = null): Promise<Record<string, Etape>> {
  const { rows } = await base.query<Etape>(
    'select etape, ordre, valeur::text, avant::text, equipe::text, ecart_pct::text, base, nb, motif, detail_motif, ecart_net, plus_forte_baisse from fiche_etapes($1, $2, $3, $4, $5)',
    [qui, periode, jour, MAINTENANT, du],
  );
  return Object.fromEntries(rows.map((r) => [r.etape, r]));
}
async function fiche(qui: string, periode = 'semaine', jour = '2026-12-16', du: string | null = null): Promise<Fiche | undefined> {
  return (await base.query<Fiche>('select * from fiche_commercial($1, $2, $3, $4, $5)', [qui, periode, jour, MAINTENANT, du])).rows[0];
}
const nombre = (v: string | null) => (v === null ? null : Number(v));
/** Un essai qui change la base, puis l'annule. */
async function essai<T>(sql: string, f: () => Promise<T>): Promise<T> {
  await base.exec('begin');
  try {
    await base.exec(sql);
    return await f();
  } finally {
    await base.exec('rollback');
  }
}

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
  // Début des données : appels complets depuis le 02/09, ventes depuis le 01/02, devis depuis le 01/08.
  await appelAircall(base, { utilisateur: '501', debut: '2026-09-01T09:00:00Z', conversation: 60, numero: 'h-0' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-09-01T09:30:00Z', duree: 60, numero: 'h-00' });
  await transaction(base, { date_ca: '2026-02-01', montant: '10', deal_closer: 'Commercial B' });
  await devisFactice(base, { commercial: B, creeLe: '2026-08-01T10:00:00Z', montant: '999' });

  let n = 0;
  const appels = async (utilisateur: string, jour: string, heure: string, nb: number, decroches: number) => {
    for (let k = 0; k < nb; k++) {
      const debut = new Date(Date.parse(`${jour}T${heure}Z`) + k * 60_000).toISOString();
      await appelAircall(base, { utilisateur, debut, conversation: k < decroches ? 60 : 30, numero: `h-${++n}` });
    }
  };
  for (const j of AVANT) {
    await appels('501', j, '08:00:00', 10, 5);
    await appels('502', j, '08:15:00', 8, 4);
  }
  for (const j of SEMAINE) await appels('501', j, '10:30:00', 6, 3);
  for (const j of SEMAINE.slice(0, 4)) await appels('502', j, '08:15:00', 8, 4);
  // B est absente le vendredi (deux appels quand même) ; A appelle une fois le samedi.
  await base.exec(`insert into absences (commercial_record_id, du, au) values ('${B}', '2026-12-18', '2026-12-18')`);
  await appels('502', '2026-12-18', '07:00:00', 2, 2);
  await appels('501', '2026-12-19', '09:00:00', 1, 1);
  await appels('504', '2026-12-15', '09:00:00', 3, 3);

  const devis = async (qui: string, jour: string, signes: number) => {
    for (let k = 0; k < 5; k++) await devisFactice(base, { commercial: qui, creeLe: `${jour}T10:00:0${k}Z`, montant: '300.10', statut: k < signes ? 'signe' : 'envoye', signeLe: k < signes ? jour : null });
  };
  await devis(A, '2026-12-08', 4);
  await devis(A, '2026-12-16', 2);
  await devis(B, '2026-12-08', 3);
  await devis(B, '2026-12-16', 3);

  const ventes = async (qui: string, jour: string, nb: number, montant: string) => {
    for (let k = 0; k < nb; k++) await transaction(base, { date_ca: jour, montant, deal_closer: qui });
  };
  await ventes('Commercial A', '2026-12-08', 5, '100');
  await ventes('Commercial A', '2026-12-18', 4, '90');
  // Le premier contact de A, le lundi 14, achète le jour même : 1 contact sur 16.
  await client(base, { id: 'recCLIENTACHETE01', telephone: 'h-91' });
  await inscription(base, 'recINACHETE000001', 'recCLIENTACHETE01', '2026-12-14');
  await transaction(base, { date_ca: '2026-12-14', montant: '90', deal_closer: 'Commercial A', inscription: 'recINACHETE000001' });
  await ventes('Commercial B', '2026-12-08', 1, '100');
  await ventes('Commercial B', '2026-12-14', 1, '100');
  await ventes('Commercial C', '2026-12-08', 5, '200');
  await ventes('Commercial C', '2026-12-18', 5, '300');
  await client(base, { id: 'recCLIENT00000001', montantN1: '250.50', proprietaire: 'Commercial C', telephone: 'h-c1' });
  await client(base, { id: 'recCLIENT00000002', montantN1: '100', proprietaire: 'Commercial C', telephone: 'h-c2' });

  // 45 devis à relancer pour un freelance, dont deux créés au même instant, un trop récent et un archivé.
  for (let k = 0; k < 45; k++) await devisFactice(base, { commercial: F, creeLe: new Date(Date.parse('2026-10-05T10:00:00Z') + Math.floor(k / 2) * 86_400_000).toISOString(), montant: '10.01' });
  await devisFactice(base, { commercial: F, creeLe: '2026-12-15T15:00:00Z', montant: '5000' });
  await devisFactice(base, { commercial: F, creeLe: '2026-09-01T10:00:00Z', montant: '7000' });
  await base.exec(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
    select s, '2026-12-22T14:00:00Z', '2026-12-22T14:01:00Z', 'succes', 1, 'incrementale' from unnest(array['airtable', 'aircall', 'flunter']) s`);
}, 120_000);
afterAll(async () => {
  await base.close();
});

describe('de l’appel à la vente (C52)', () => {
  it('appels par jour : jours ouvrés terminés, week-end et absences retirés, équipe en moyenne simple', async () => {
    const a = (await etapes(A)).appels_par_jour!;
    expect([nombre(a.valeur), nombre(a.avant), nombre(a.equipe), nombre(a.ecart_pct), a.base]).toEqual([6, 10, 7, -40, 5]);
    const b = (await etapes(B)).appels_par_jour!;
    expect([nombre(b.valeur), nombre(b.avant), b.base]).toEqual([8, 8, 4]); // vendredi absent : ni le jour, ni ses deux appels
  });

  it('un appel vu par Aircall et par Flunter compte une fois', async () => {
    const avant = await etapes(A);
    const apres = await essai('select 1', async () => {
      const { rows } = await base.query<{ n: string; d: string }>(`select numero_hache as n, started_at::text as d from aircall_calls where aircall_user_id = '501' and started_at >= '2026-12-14T10:00:00Z' and started_at < '2026-12-14T18:00:00Z'`);
      expect(rows).toHaveLength(6);
      for (const r of rows) await appelFlunter(base, { utilisateur: 'fl-a', debut: r.d, duree: 60, numero: r.n });
      return etapes(A);
    });
    expect([apres.appels_par_jour!.valeur, apres.taux_decroche!.base]).toEqual([avant.appels_par_jour!.valeur, avant.taux_decroche!.base]);
  });

  it('une journée spéciale sort du calcul, et la journée en cours aussi', async () => {
    const r = await essai(`insert into journees_speciales (jour, libelle) values ('2026-12-14', 'Séminaire')`, () => etapes(A));
    expect([nombre(r.appels_par_jour!.valeur), r.appels_par_jour!.base]).toEqual([6, 4]);
    const enCours = (await etapes(A, 'semaine', '2026-12-22')).appels_par_jour!;
    expect([nombre(enCours.valeur), enCours.base]).toEqual([0, 1]); // lundi seulement, sans appel
  });

  it('taux de décroché : strictement au-dessus du seuil, toute la période, samedi compris', async () => {
    const t = (await etapes(A)).taux_decroche!;
    expect([nombre(t.valeur), nombre(t.avant), t.base, t.nb]).toEqual([51.6, 50, 31, 16]);
    expect(nombre(t.equipe)).toBe(Math.floor(((16 + 18) * 1000) / (31 + 34) + 0.5) / 10);
  });

  it('achats, devis signés et panier moyen : les chiffres des fonctions déjà recettées', async () => {
    const e = await etapes(A);
    const { rows: conv } = await base.query<{ t: string }>(`select taux_pct::text t from conversion_appels('semaine', '2026-12-16', '${MAINTENANT}') where commercial_record_id = '${A}'`);
    expect([e.conversion!.valeur, e.conversion!.base, e.conversion!.nb]).toEqual([conv[0]!.t, 16, 1]);
    expect([nombre(e.conversion!.valeur), nombre(e.conversion!.avant)]).toEqual([6.3, 0]);
    expect([nombre(e.signature!.valeur), nombre(e.signature!.avant), nombre(e.signature!.equipe), nombre(e.signature!.ecart_pct)]).toEqual([40, 80, 50, -50]);
    expect([nombre(e.panier_moyen!.valeur), nombre(e.panier_moyen!.avant), nombre(e.panier_moyen!.equipe)]).toEqual([90, 100, 186.36]);
  });

  it('écart net : 20 % et assez de données des deux côtés ; une seule plus forte baisse', async () => {
    const e = await etapes(A);
    expect(Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v.ecart_net]))).toEqual({
      appels_par_jour: 'baisse', taux_decroche: null, conversion: null, signature: 'baisse', panier_moyen: null, premier_appel: null,
    });
    expect(Object.values(e).filter((x) => x.plus_forte_baisse).map((x) => x.etape)).toEqual(['signature']);
    // B : 4 jours retenus, sous le minimum de 5 ; C : 5 ventes de chaque côté, au minimum.
    expect((await etapes(C)).panier_moyen!.ecart_net).toBe('hausse');
    const strict = await essai(`update reglages set valeur = 6 where cle = 'min_devis_ecart_net'`, () => etapes(A));
    expect([strict.signature!.ecart_net, strict.appels_par_jour!.plus_forte_baisse]).toEqual([null, true]);
  });

  it('premier appel moyen : les jours retenus, jamais comparé à la période d’avant', async () => {
    const p = (await etapes(A)).premier_appel!;
    expect([nombre(p.valeur), p.avant, p.ecart_net]).toEqual([11.5 * 3600, null, null]);
    expect(nombre(p.equipe)).toBe((11.5 * 3600 + 9.25 * 3600) / 2);
  });

  it('suivie sur le CA seulement : appels non suivis, sans chiffre ni équipe ; freelance : pas de comparaison avec l’équipe', async () => {
    const c = await etapes(C);
    for (const k of ['appels_par_jour', 'taux_decroche', 'conversion', 'premier_appel']) expect([c[k]!.motif, c[k]!.valeur, c[k]!.equipe]).toEqual(['non_suivi', null, null]);
    expect([nombre(c.panier_moyen!.valeur), c.signature!.motif]).toEqual([300, 'sans_donnee']);
    const f = await etapes(F);
    expect([nombre(f.taux_decroche!.valeur), f.taux_decroche!.equipe]).toEqual([100, null]);
  });

  it('période non couverte : appels indisponibles ; période d’avant non couverte : pas d’« avant »', async () => {
    const tot = await etapes(A, 'personnalisee', '2026-12-20', '2026-08-20');
    expect([tot.appels_par_jour!.motif, tot.appels_par_jour!.valeur, tot.conversion!.motif, tot.conversion!.detail_motif !== null]).toEqual(['indisponible', null, 'indisponible', true]);
    const sept = await etapes(A, 'personnalisee', '2026-12-20', '2026-10-15');
    expect([sept.appels_par_jour!.valeur !== null, sept.appels_par_jour!.avant]).toEqual([true, null]);
    const devis = await etapes(B, 'personnalisee', '2026-12-20', '2026-09-20');
    expect(devis.signature!.avant).toBeNull(); // la période d'avant commence avant le premier devis connu
  });

  it('personne inconnue, partie ou hors dashboard : aucune ligne', async () => {
    for (const qui of ['recINCONNU000001', 'recANCIEN0000001', 'recCOMMERCIALH01']) {
      expect(await etapes(qui)).toEqual({});
      expect(await fiche(qui)).toBeUndefined();
    }
  });
});

describe('constat et sujets d’entretien (C53, C54)', () => {
  it('deux baisses nettes : la plus forte d’abord ; trois sujets au plus, dans l’ordre écrit', async () => {
    const f = (await fiche(A))!;
    expect(f.etapes).toHaveLength(6);
    expect(f.constat).toMatchObject({ code: 'baisse', valeurs: { premiere: 'signature', seconde: 'appels_par_jour', debut: '2026-12-14', fin: '2026-12-20', debut_avant: '2026-12-07' } });
    expect(f.sujets.map((s) => s.code)).toEqual(['premier_appel_tardif', 'baisse', 'devis_a_relancer']);
    expect(f.sujets[0]!.valeurs).toEqual({ secondes: 41400, equipe: 37350 });
    expect(f.sujets[1]!.valeurs).toEqual({ nom: 'signature', maintenant: 40, avant: 80, equipe: 50 });
    expect(f.sujets[2]!.valeurs).toEqual({ nb: 1, montant: 300.1, seuil_jours: 7, anciennete_max_jours: 14 });
  });

  it('série sans vente : jours ouvrés travaillés seulement, éteinte par une vente du jour', async () => {
    const s = (await fiche(B))!.sujets[0]!;
    expect([s.code, s.valeurs]).toEqual(['serie_sans_vente', { nb_jours: 4, derniere_vente: '2026-12-14' }]); // 15, 16, 17 et 21
    const apres = await essai(`insert into airtable_transactions (record_id, date_ca, montant_final, type, deal_closer, cree_le) values ('recKPIDUJOUR', '2026-12-22', 50, 'inscription', 'Commercial B', '${MAINTENANT}')`, () => fiche(B));
    expect(apres!.sujets.map((x) => x.code)).not.toContain('serie_sans_vente');
  });

  it('sans écart net : stable', async () => {
    expect((await fiche(B))!.constat.code).toBe('stable');
  });

  it('en congé aujourd’hui : dit d’abord, avec le retour ; une semaine passée n’en parle pas', async () => {
    const sql = `insert into absences (commercial_record_id, du, au) values ('${A}', '2026-12-21', '2026-12-24')`;
    const f = (await essai(sql, () => fiche(A, 'semaine', '2026-12-22')))!;
    expect(f.constat).toMatchObject({ code: 'en_conge', valeurs: { conge_jusquau: '2026-12-24', retour: '2026-12-28' } });
    expect(f.sujets[0]).toEqual({ code: 'conge', valeurs: { au: '2026-12-24', retour: '2026-12-28' } });
    expect((await essai(sql, () => fiche(A)))!.constat.code).toBe('baisse');
  });

  it('CA seulement : son constat vient de l’objectif ; mois en retard, clients, puis ce qui progresse', async () => {
    const f = (await fiche(C))!;
    expect(f.constat).toMatchObject({ code: 'ca_seulement', valeurs: { statut_mois: null } });
    expect(f.sujets).toEqual([
      { code: 'clients_a_reinscrire', valeurs: { nb: 2, montant: 350.5, annee: 2025 } },
      { code: 'hausse', valeurs: { nom: 'panier_moyen', maintenant: 300, avant: 200, equipe: 186.36 } },
    ]);
    const g = (await essai(`insert into objectifs_mensuels (commercial_record_id, mois, montant) values ('${C}', '2026-12-01', 10000)`, () => fiche(C)))!;
    expect(g.constat.valeurs.statut_mois).toBe('decroche');
    expect(g.sujets.map((s) => s.code)).toEqual(['mois_en_retard', 'clients_a_reinscrire', 'hausse']);
    expect(g.sujets[0]!.valeurs.reste).toBe(7500);
  });

  it('appels en retard : pas de constat, sujets d’appels tus ; retard sans effet sur une période déjà complète', async () => {
    const f = (await essai(`delete from collect_runs where source = 'aircall'`, () => fiche(A)))!;
    expect(f.constat).toMatchObject({ code: 'donnees_en_retard', valeurs: { sources_en_retard: ['appels'] } });
    expect(f.sujets.map((s) => s.code)).toEqual(['devis_a_relancer']);
    const complete = await essai(`update collect_runs set started_at = '2026-12-21T06:00:00Z', finished_at = '2026-12-21T06:01:00Z' where source = 'aircall'`, () => fiche(A));
    expect(complete!.constat.code).toBe('baisse');
    // La personne suivie sur le CA seulement ne dépend pas des appels.
    expect((await essai(`delete from collect_runs where source = 'aircall'`, () => fiche(C)))!.constat.code).toBe('ca_seulement');
    const ventes = (await essai(`delete from collect_runs where source = 'airtable'`, () => fiche(B)))!;
    expect(ventes.sujets).toEqual([]);
  });

  it('aucune comparaison possible : dit sans conclure', async () => {
    expect((await fiche(F, 'personnalisee', '2026-01-10', '2026-01-05'))!.constat.code).toBe('sans_comparaison');
  });
});

describe('devis à relancer, page par page (C55)', () => {
  type L = { rang: number; nb_total: number; montant_total: string; id: string; tres_ancien: boolean };
  const page = async (decalage: number, limite = 20) =>
    (await base.query<L>(`select rang, nb_total, montant_total::text, devis_record_id id, tres_ancien from devis_a_relancer_page($1, $2, $3, $4)`, [F, MAINTENANT, limite, decalage])).rows;

  it('mêmes devis et même ordre que la liste existante, sans répétition ni trou', async () => {
    const pages = [await page(0), await page(20), await page(40)];
    expect(pages.map((p) => p.length)).toEqual([20, 20, 5]);
    const { rows } = await base.query<{ id: string }>(`select record_id id from devis_envoyes('${MAINTENANT}') where commercial_record_id = '${F}' and not archive and '${MAINTENANT}'::timestamptz - cree_le > interval '7 days' order by cree_le, record_id`);
    expect(pages.flat().map((l) => l.id)).toEqual(rows.map((r) => r.id));
    expect(pages.flat().map((l) => l.rang)).toEqual(Array.from({ length: 45 }, (_, i) => i + 1));
    expect(pages[2]![0]).toMatchObject({ nb_total: 45, montant_total: '450.45' });
    expect([pages[0]![0]!.tres_ancien, pages[2]![4]!.tres_ancien]).toEqual([true, true]);
  });

  it('page au-delà de la fin : vide ; page invalide : refusée', async () => {
    expect(await page(60)).toEqual([]);
    for (const [d, l] of [[-1, 20], [0, 0], [0, 201]] as const) await expect(page(d, l)).rejects.toThrow('page invalide');
  });

  it('chaque personne ne voit que ses devis', async () => {
    const { rows } = await base.query<{ n: number; t: boolean }>(`select nb_total n, tres_ancien t from devis_a_relancer_page('${B}', '${MAINTENANT}')`);
    expect(rows).toEqual([{ n: 2, t: false }, { n: 2, t: false }]);
  });
});
