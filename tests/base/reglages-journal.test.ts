import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, sousRole } from '../aide/base-test';

/*
 * Lot 7 (Q27) : réglages modifiables à l'écran par les personnes autorisées, chaque
 * modification journalisée (qui, quand, réglage, ancienne et nouvelle valeur), journal
 * immuable. Une seule voie d'écriture pour le serveur : modifier_reglages(), qui applique
 * toutes les valeurs dans une transaction (les contraintes de la table, dont la fenêtre du
 * brief vérifiée en fin de transaction, refusent l'ensemble ou rien). Auteur inventé.
 */
const AUTEUR = 'auteur-factice';
let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec(`alter table reglages_journal disable trigger user`);
  await base.exec(`delete from reglages_journal`);
  await base.exec(`alter table reglages_journal enable trigger user`);
  await base.exec(`update reglages set valeur = case cle when 'objectif_equipe_hebdo' then 13000 when 'heure_brief_matin' then 900
    when 'heure_fin_brief_matin' then 1200 when 'seuil_alerte_mercredi_pct' then 50 else valeur end`);
  await base.exec(`alter table reglages_journal disable trigger user`);
  await base.exec(`delete from reglages_journal`);
  await base.exec(`alter table reglages_journal enable trigger user`);
});

async function modifier(valeurs: Record<string, number>, auteur = AUTEUR) {
  return sousRole(base, 'service_role', () =>
    base.query<{ cle: string; ancienne_valeur: string; nouvelle_valeur: string }>(`select * from modifier_reglages($1, $2::jsonb)`, [auteur, JSON.stringify(valeurs)]),
  );
}

async function valeur(cle: string): Promise<string> {
  const { rows } = await base.query<{ valeur: string }>(`select valeur::text from reglages where cle = $1`, [cle]);
  return rows[0]!.valeur;
}

async function journal() {
  const { rows } = await base.query<{ cle: string; ancienne_valeur: string; nouvelle_valeur: string; auteur: string; modifie_le: Date }>(
    `select cle, ancienne_valeur::text, nouvelle_valeur::text, auteur, modifie_le from reglages_journal order by id`,
  );
  return rows;
}

describe('modifier_reglages', () => {
  it('modifie la valeur et journalise qui, quand, réglage, ancienne et nouvelle valeur', async () => {
    const avant = Date.now();
    const { rows } = await modifier({ objectif_equipe_hebdo: 14000.5 });
    expect(rows).toEqual([{ cle: 'objectif_equipe_hebdo', ancienne_valeur: '13000.00', nouvelle_valeur: '14000.50' }]);
    expect(await valeur('objectif_equipe_hebdo')).toBe('14000.50');
    const lignes = await journal();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ cle: 'objectif_equipe_hebdo', ancienne_valeur: '13000.00', nouvelle_valeur: '14000.50', auteur: AUTEUR });
    expect(lignes[0]!.modifie_le.getTime()).toBeGreaterThanOrEqual(avant - 5_000);
  });

  it('une valeur inchangée n’écrit rien au journal', async () => {
    expect((await modifier({ objectif_equipe_hebdo: 13000 })).rows).toEqual([]);
    expect(await journal()).toEqual([]);
  });

  it('valeur hors bornes : refusée, rien n’est modifié ni journalisé', async () => {
    await expect(modifier({ objectif_equipe_hebdo: 14000, seuil_alerte_mercredi_pct: 101 })).rejects.toThrow('reglages_pct_check');
    expect(await valeur('objectif_equipe_hebdo')).toBe('13000.00');
    expect(await journal()).toEqual([]);
  });

  it('fenêtre du brief : fin avant le début refusée, rien n’est modifié ni journalisé', async () => {
    await expect(modifier({ heure_fin_brief_matin: 830 })).rejects.toThrow('reglages_fenetre_brief_check');
    expect(await valeur('heure_fin_brief_matin')).toBe('1200.00');
    expect(await journal()).toEqual([]);
  });

  it('fenêtre déplacée d’un bloc (début et fin ensemble) : acceptée, deux lignes au journal', async () => {
    await modifier({ heure_brief_matin: 1300, heure_fin_brief_matin: 1500 });
    expect((await journal()).map((l) => l.cle).sort()).toEqual(['heure_brief_matin', 'heure_fin_brief_matin']);
  });

  it('réglage inconnu, valeur non numérique ou auteur vide : refusés', async () => {
    await expect(modifier({ reglage_inconnu: 1 })).rejects.toThrow('réglage « reglage_inconnu » absent');
    await expect(sousRole(base, 'service_role', () => base.query(`select * from modifier_reglages($1, '{"objectif_equipe_hebdo": "abc"}'::jsonb)`, [AUTEUR]))).rejects.toThrow();
    await expect(modifier({ objectif_equipe_hebdo: 14000 }, '  ')).rejects.toThrow('auteur');
    expect(await journal()).toEqual([]);
  });

  it('une modification faite à la main en SQL est journalisée aussi, avec le rôle comme auteur', async () => {
    await base.exec(`update reglages set valeur = 15000 where cle = 'objectif_equipe_hebdo'`);
    expect(await journal()).toMatchObject([{ cle: 'objectif_equipe_hebdo', ancienne_valeur: '13000.00', nouvelle_valeur: '15000.00', auteur: 'SQL : postgres' }]);
  });
});

describe('journal des réglages', () => {
  it('est immuable : ni modification, ni suppression, ni vidage, même par le propriétaire', async () => {
    await modifier({ objectif_equipe_hebdo: 14000 });
    await expect(base.exec(`update reglages_journal set nouvelle_valeur = 1`)).rejects.toThrow('journal des réglages');
    await expect(base.exec(`delete from reglages_journal`)).rejects.toThrow('journal des réglages');
    await expect(base.exec(`truncate reglages_journal`)).rejects.toThrow('journal des réglages');
    expect(await journal()).toHaveLength(1);
  });

  it('se lit par journal_reglages(), du plus récent au plus ancien, avec le libellé et l’unité', async () => {
    await modifier({ objectif_equipe_hebdo: 14000 });
    await modifier({ objectif_equipe_hebdo: 14500 });
    const { rows } = await sousRole(base, 'service_role', () => base.query<{ cle: string; nouvelle_valeur: string; unite: string; libelle: string }>(`select * from journal_reglages(1)`));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cle: 'objectif_equipe_hebdo', nouvelle_valeur: '14500.00', unite: 'euros' });
    expect(rows[0]!.libelle).toContain('Objectif');
  });
});

describe('réglage supprimé', () => {
  it('reste supprimable une fois journalisé (le calcul fail-closed d’un réglage absent est testé ailleurs), et son historique reste lisible', async () => {
    await modifier({ seuil_devis_jours: 8 });
    await base.exec(`delete from reglages where cle = 'seuil_devis_jours'`);
    try {
      const { rows } = await sousRole(base, 'service_role', () =>
        base.query<{ cle: string; libelle: string; unite: string }>(`select cle, libelle, unite from journal_reglages(50) where cle = 'seuil_devis_jours'`),
      );
      expect(rows).toEqual([{ cle: 'seuil_devis_jours', libelle: 'seuil_devis_jours (réglage supprimé)', unite: '' }]);
    } finally {
      await base.exec(`insert into reglages (cle, valeur, unite, libelle) values ('seuil_devis_jours', 7, 'jours', 'Alerte : devis non signé (rétabli par le test)')`);
    }
  });
});

describe('droits', () => {
  it('le serveur (service_role) ne modifie ni la table des réglages ni le journal en direct : seule voie, modifier_reglages()', async () => {
    await expect(sousRole(base, 'service_role', () => base.query(`update reglages set valeur = 1 where cle = 'objectif_equipe_hebdo'`))).rejects.toThrow('permission denied');
    await expect(sousRole(base, 'service_role', () => base.query(`insert into reglages_journal (cle, ancienne_valeur, nouvelle_valeur, auteur) values ('objectif_equipe_hebdo', 1, 2, 'x')`))).rejects.toThrow('permission denied');
    await expect(sousRole(base, 'service_role', () => base.query(`delete from reglages_journal`))).rejects.toThrow('permission denied');
  });

  it('liste_reglages(true) rend tous les réglages, dans un ordre stable', async () => {
    const { rows } = await sousRole(base, 'service_role', () => base.query<{ cle: string }>(`select cle from liste_reglages(true)`));
    const { rows: tous } = await base.query<{ n: number }>(`select count(*)::int as n from reglages`);
    expect(rows).toHaveLength(tous[0]!.n);
    expect(rows[0]!.cle).toBe('objectif_equipe_hebdo');
  });
});
