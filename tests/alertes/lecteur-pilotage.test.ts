import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerLecteurPilotage } from '@/lib/alertes/lecteur-pilotage';

import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciaux } from '../aide/donnees-ca';
import { devis, insererClients, insererDevis, insererInscriptions, reglerRegleReinscription, viderDevisClients } from '../aide/donnees-devis-clients';
import { rpcPglite } from '../aide/rpc-pglite';

/*
 * Le lecteur des écrans du lot 5 ne fait que mettre en forme ce que rendent les
 * fonctions SQL, sérialisées comme par PostgREST (json_agg). Données inventées.
 */

let base: PGlite;
const A = 'recCOMMERCIALA01';

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciaux(base);
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderDevisClients(base);
});

const lecteur = () => creerLecteurPilotage((f, a) => rpcPglite(base, f, a));

describe('lecteur des écrans du lot 5', () => {
  it('devis en attente : montants en texte à deux décimales, ancienneté à une décimale', async () => {
    await insererDevis(base, [devis('envoye', '2026-12-01T09:30:00Z', '300.30', A), devis('envoye', '2026-12-04T09:30:00Z', '0.10', A), devis(null, '2026-12-01T09:30:00Z', '5.00', A)]);
    const lignes = await lecteur().devisEnAttente(new Date('2026-12-11T09:30:00Z'));
    expect(lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ nbDevis: 2, montant: '300.40', ancienneteMoyenneJours: '8.5', ancienneteMaxJours: 10 });
    expect(lignes.find((l) => l.bloc === 'total')).toMatchObject({ nbDevis: 2, montant: '300.40' });
    expect(await lecteur().anomaliesDevis()).toContainEqual({ motif: 'sans_statut', nb: 1 });
    expect((await lecteur().listeDevisEnAttente(new Date('2026-12-11T09:30:00Z'))).map((d) => d.ancienneteJours)).toEqual([10, 7]);
  });

  it('signature : taux et délai à une décimale, période bornée', async () => {
    await insererDevis(base, [devis('signe', '2026-11-03T09:00:00Z', '10.00', A, '2026-11-05'), devis('envoye', '2026-11-04T09:00:00Z', '10.00', A), devis('envoye', '2026-11-04T10:00:00Z', '10.00', A)]);
    const lignes = await lecteur().signature('mois', '2026-11-15', '2026-12-11');
    expect(lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ debut: '2026-11-01', fin: '2026-11-30', nbCrees: 3, nbSignes: 1, tauxPct: '33.3', delaiMoyenJours: '2.0' });
  });

  it('clients : règle en attente → indisponible avec le motif ; règle ok → synthèse et liste sans donnée personnelle', async () => {
    await insererClients(base, [{ record_id: 'recCLIENT0000001', montant_n1: '250.00', proprietaire_contact: 'Commercial A' }]);
    await insererInscriptions(base, [{ record_id: 'recINSCR00000001', date_inscription: '2026-03-01', client_record_id: 'recCLIENT0000001', desinscrite: true }]);
    await reglerRegleReinscription(base, 'en_attente', 'motif factice');
    expect(await lecteur().clientsAReinscrire('2026-12-11')).toEqual({ disponible: false, motif: 'motif factice' });
    await reglerRegleReinscription(base, 'ok');
    const synthese = await lecteur().clientsAReinscrire('2026-12-11');
    expect(synthese.disponible && synthese.lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ nbClients: 1, nbReinscrits: 0, nbAReinscrire: 1, montantReference: '250.00' });
    expect(await lecteur().listeClientsAReinscrire('2026-12-11')).toEqual([
      { clientRecordId: 'recCLIENT0000001', commercialRecordId: A, nom: 'Commercial A', bloc: 'equipe', montantReference: '250.00' },
    ]);
  });

  it('lot 8 : la date passée au lecteur fixe l’année N ; au 01/01/2027, clients 2026 face à 2027', async () => {
    await insererClients(base, [{ record_id: 'recCLIENT0000001', montant_n1: '250.00', proprietaire_contact: 'Commercial A' }]);
    await insererInscriptions(base, [{ record_id: 'recINSCR00000001', date_inscription: '2026-03-01', client_record_id: 'recCLIENT0000001', desinscrite: true, frais: '90.00' }]);
    await reglerRegleReinscription(base, 'ok');
    const synthese = await lecteur().clientsAReinscrire('2027-01-01');
    expect(synthese).toMatchObject({ disponible: true, anneeReference: 2026 });
    expect(synthese.disponible && synthese.lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ nbClients: 1, nbAReinscrire: 1, montantReference: '90.00' });
    expect((await lecteur().listeClientsAReinscrire('2027-01-01')).map((c) => c.montantReference)).toEqual(['90.00']);
  });

  it('réglages des alertes : lus en base, jamais en dur', async () => {
    const reglages = await lecteur().reglages();
    expect(reglages.find((r) => r.cle === 'heure_alerte_mercredi')).toMatchObject({ valeur: '2000.00', unite: 'heure (HHMM)' });
  });
});
