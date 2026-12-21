import { describe, expect, it } from 'vitest';

import { AIRTABLE } from '@/lib/airtable/ids';
import type { SchemaTable } from '@/lib/airtable/schema';
import { lireRegleReinscription } from '@/lib/collecte/airtable/regle-reinscription';

import { schemaDepuisConfig, schemaModifie } from '../aide/schema-airtable';

/*
 * Lot 5, règle C17, amendée au lot 8 : la date d'une inscription est le champ du FILTRE
 * du rollup « Total inscriptions » de Clients, et le montant est son champ AGRÉGÉ ; les
 * deux sont lus dans le schéma à l'exécution, jamais recopiés. L'année ne vient plus des
 * bornes du filtre mais de la date du jour à Paris (SQL) : le filtre doit seulement
 * avoir la forme d'une année civile. Le lien inscription ↔ désinscription doit être un
 * lien Airtable vérifié. Sinon la règle est « en attente », avec un motif.
 */

const CL = AIRTABLE.tables.clients.champs;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;

describe('lireRegleReinscription', () => {
  it('schéma conforme : champ de date du filtre et champ agrégé, sans année', () => {
    expect(lireRegleReinscription(schemaDepuisConfig())).toEqual({ etat: 'ok', champDateId: I.champs.dateEmail.id, champMontantId: I.champs.frais.id });
  });

  it('lot 8 : l’année des bornes du filtre n’est pas reprise (un filtre sur une autre année civile reste conforme)', () => {
    const schema = schemaModifie(CL.totalInscriptions2025.id, (o) => {
      const f = o.filters as { operands: { operands: { exactDate: string }[] }[] };
      f.operands[0]!.operands[1]!.exactDate = '2031-01-01T00:00:00.000Z';
      f.operands[1]!.operands[1]!.exactDate = '2031-12-31T00:00:00.000Z';
      return o;
    });
    expect(lireRegleReinscription(schema)).toEqual({ etat: 'ok', champDateId: I.champs.dateEmail.id, champMontantId: I.champs.frais.id });
  });

  it('lot 8 : rollup qui n’agrège pas « Frais », ou une condition de plus dans le filtre : en attente (définition changée)', () => {
    const autreChamp = schemaModifie(CL.totalInscriptions2025.id, (o) => ({ ...o, fieldIdInLinkedTable: I.champs.dateEmail.id }));
    expect(lireRegleReinscription(autreChamp)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/Frais/) });
    const conditionMontant = schemaModifie(CL.totalInscriptions2025.id, (o) => {
      (o.filters as { operands: unknown[] }).operands.push({ operator: '>', operands: [I.champs.frais.id, 0] });
      return o;
    });
    expect(lireRegleReinscription(conditionMontant)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/forme inattendue/) });
  });

  it('lot 8 : aucun motif n’écrit d’année en dur, le rollup est nommé par le module d’IDs', () => {
    const r = lireRegleReinscription(schemaModifie(CL.totalInscriptions2025.id, (o) => ({ ...o, filters: undefined })));
    expect(r).toMatchObject({ etat: 'en_attente', motif: expect.stringContaining(`« ${CL.totalInscriptions2025.nom} »`) });
  });

  it('suit le champ du filtre s’il change dans Airtable (jamais recopié)', () => {
    const schema = schemaModifie(CL.totalInscriptions2025.id, (o) => {
      const f = o.filters as { operands: { operands: unknown[] }[] };
      for (const c of f.operands) c.operands[0] = I.champs.frais.id;
      return o;
    });
    // « Frais » n'est pas une date : refusé, pas suivi aveuglément.
    expect(lireRegleReinscription(schema)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/n’est pas un champ date/) });
  });

  it('lien inscription ↔ désinscription absent : en attente, on ne devine pas', () => {
    const schema = schemaDepuisConfig().map((t) => (t.id === I.id ? { ...t, fields: t.fields.filter((f) => f.id !== I.champs.desinscriptions.id) } : t)) as SchemaTable[];
    expect(lireRegleReinscription(schema)).toEqual({ etat: 'en_attente', motif: 'lien inscription ↔ désinscription absent du schéma (Inscriptions › Désinscriptions)' });
  });

  it('lien vers une autre table, ou sans inverse : en attente', () => {
    const autreTable = schemaModifie(I.champs.desinscriptions.id, (o) => ({ ...o, linkedTableId: AIRTABLE.tables.devis.id }));
    expect(lireRegleReinscription(autreTable)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/ne lie pas Désinscriptions/) });
    const sansInverse = schemaModifie(DS.champs.lienInscriptions.id, (o) => ({ ...o, inverseLinkFieldId: undefined }));
    expect(lireRegleReinscription(sansInverse)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/inverse/) });
  });

  it('rollup sans filtre, filtre sur deux champs, ou bornes qui ne font pas une année civile : en attente', () => {
    expect(lireRegleReinscription(schemaModifie(CL.totalInscriptions2025.id, (o) => ({ ...o, filters: undefined })))).toMatchObject({
      etat: 'en_attente',
      motif: expect.stringMatching(/filtre/),
    });
    const deuxChamps = schemaModifie(CL.totalInscriptions2025.id, (o) => {
      (o.filters as { operands: { operands: unknown[] }[] }).operands[1]!.operands[0] = 'fldAUTRECHAMP0001';
      return o;
    });
    expect(lireRegleReinscription(deuxChamps)).toMatchObject({ etat: 'en_attente' });
    const borne = schemaModifie(CL.totalInscriptions2025.id, (o) => {
      ((o.filters as { operands: { operands: { exactDate: string }[] }[] }).operands[1]!.operands[1] as { exactDate: string }).exactDate = '2025-06-30T00:00:00.000Z';
      return o;
    });
    expect(lireRegleReinscription(borne)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/année civile/) });
  });

  it('rollup sur un autre lien que Clients › Inscriptions : en attente', () => {
    const schema = schemaModifie(CL.totalInscriptions2025.id, (o) => ({ ...o, recordLinkFieldId: 'fldAUTRELIEN00001' }));
    expect(lireRegleReinscription(schema)).toMatchObject({ etat: 'en_attente', motif: expect.stringMatching(/Clients › Inscriptions/) });
  });
});
