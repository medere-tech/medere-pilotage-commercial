import { describe, expect, it } from 'vitest';

import type { ConfigAirtable } from '@/lib/airtable/types';
import type { SchemaTable } from '@/lib/airtable/schema';
import { conclureVerification, verifierIds } from '@/lib/airtable/verification-ids';

// Identifiants inventés, de la forme Airtable. Aucun n'existe.
const CONFIG: ConfigAirtable = {
  base: { id: 'appFACTICE000001', nom: 'Base factice' },
  tables: {
    ventes: {
      id: 'tblFACTICE000001',
      nom: 'Ventes',
      champs: {
        montant: { id: 'fldFACTICE000001', nom: 'Montant', type: 'currency' },
        type: {
          id: 'fldFACTICE000002',
          nom: 'Type',
          type: 'singleSelect',
          options: {
            achat: { id: 'selFACTICE000001', nom: 'Achat' },
            retour: { id: 'selFACTICE000002', nom: 'Retour' },
          },
        },
      },
    },
  },
};

function schemaConforme(): SchemaTable[] {
  return [
    {
      id: 'tblFACTICE000001',
      name: 'Ventes',
      fields: [
        { id: 'fldFACTICE000001', name: 'Montant', type: 'currency' },
        {
          id: 'fldFACTICE000002',
          name: 'Type',
          type: 'singleSelect',
          options: {
            choices: [
              { id: 'selFACTICE000001', name: 'Achat' },
              { id: 'selFACTICE000002', name: 'Retour' },
            ],
          },
        },
        { id: 'fldFACTICE000009', name: 'Champ non référencé', type: 'singleLineText' },
      ],
    },
    { id: 'tblFACTICE000009', name: 'Table non référencée', fields: [] },
  ];
}

const RIEN = { erreurs: [], avertissements: [] };

describe('verifierIds', () => {
  it('ne signale rien quand chaque ID existe sous son nom et son type (les ajouts non référencés sont tolérés)', () => {
    expect(verifierIds(CONFIG, schemaConforme())).toEqual(RIEN);
  });

  describe('ID disparu : échec', () => {
    it('table absente', () => {
      const schema = schemaConforme().filter((t) => t.id !== 'tblFACTICE000001');
      expect(verifierIds(CONFIG, schema)).toEqual({ erreurs: ['table « Ventes » absente du schéma'], avertissements: [] });
    });

    it('champ absent', () => {
      const schema = schemaConforme();
      schema[0]!.fields = schema[0]!.fields.filter((f) => f.id !== 'fldFACTICE000001');
      expect(verifierIds(CONFIG, schema)).toEqual({ erreurs: ['champ « Ventes › Montant » absent du schéma'], avertissements: [] });
    });

    it('option de select absente', () => {
      const schema = schemaConforme();
      schema[0]!.fields[1]!.options!.choices = [{ id: 'selFACTICE000001', name: 'Achat' }];
      expect(verifierIds(CONFIG, schema)).toEqual({
        erreurs: ['option « Ventes › Type › Retour » absente du schéma'],
        avertissements: [],
      });
    });

    it('type de champ changé : la lecture n’aurait plus le même sens', () => {
      const schema = schemaConforme();
      schema[0]!.fields[0]!.type = 'singleLineText';
      expect(verifierIds(CONFIG, schema)).toEqual({
        erreurs: ['champ « Ventes › Montant » : type « currency » attendu, « singleLineText » trouvé'],
        avertissements: [],
      });
    });
  });

  describe('même ID, nouveau nom : avertissement', () => {
    it('table renommée', () => {
      const schema = schemaConforme();
      schema[0]!.name = 'Ventes 2027';
      expect(verifierIds(CONFIG, schema)).toEqual({ erreurs: [], avertissements: ['table « Ventes » renommée en « Ventes 2027 »'] });
    });

    it('champ renommé', () => {
      const schema = schemaConforme();
      schema[0]!.fields[0]!.name = 'Montant TTC';
      expect(verifierIds(CONFIG, schema)).toEqual({
        erreurs: [],
        avertissements: ['champ « Ventes › Montant » renommé en « Montant TTC »'],
      });
    });

    it('option renommée', () => {
      const schema = schemaConforme();
      schema[0]!.fields[1]!.options!.choices![1]!.name = 'Remboursement';
      expect(verifierIds(CONFIG, schema)).toEqual({
        erreurs: [],
        avertissements: ['option « Ventes › Type › Retour » renommée en « Remboursement »'],
      });
    });

    it('option nouvelle, inconnue du code : comptée à part à la collecte, signalée ici', () => {
      const schema = schemaConforme();
      schema[0]!.fields[1]!.options!.choices!.push({ id: 'selFACTICE000003', name: 'Échange' });
      expect(verifierIds(CONFIG, schema)).toEqual({
        erreurs: [],
        avertissements: ['option nouvelle « Ventes › Type › Échange » non référencée'],
      });
    });
  });

  it('cumule les anomalies au lieu de s’arrêter à la première', () => {
    const schema = schemaConforme();
    schema[0]!.fields[0]!.name = 'Montant TTC';
    schema[0]!.fields[1]!.type = 'multipleSelects';
    const resultat = verifierIds(CONFIG, schema);
    expect(resultat.erreurs).toHaveLength(1);
    expect(resultat.avertissements).toHaveLength(1);
  });
});

describe('conclureVerification (code de sortie de ids:verify)', () => {
  it('sort en 0 quand tout est conforme', () => {
    expect(conclureVerification(RIEN).code).toBe(0);
  });

  it('sort en 0 sur un simple renommage, en l’affichant comme avertissement', () => {
    const conclusion = conclureVerification({ erreurs: [], avertissements: ['champ « Ventes › Montant » renommé en « Montant TTC »'] });
    expect(conclusion.code).toBe(0);
    expect(conclusion.lignes).toContain('AVERTISSEMENT champ « Ventes › Montant » renommé en « Montant TTC »');
  });

  it('sort en 1 dès qu’un ID a disparu', () => {
    const schema = schemaConforme();
    schema[0]!.fields = schema[0]!.fields.filter((f) => f.id !== 'fldFACTICE000001');
    const conclusion = conclureVerification(verifierIds(CONFIG, schema));
    expect(conclusion.code).toBe(1);
    expect(conclusion.lignes).toContain('ÉCHEC champ « Ventes › Montant » absent du schéma');
  });
});
