import type { PGlite } from '@electric-sql/pglite';

import { appelAircall, appelFlunter, appelHubspotAircall, devisFactice, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from './donnees-appels';
import { reglerRegleReinscription } from './donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction } from './donnees-kpi';

/*
 * Quatre mois d'activité inventée (01/09 au 22/12/2026), pour comparer deux écritures d'un même calcul :
 * doublons entre outils, numéros illisibles, historique repris, minuit, appel en cours, achat le jour même
 * ou le jour ouvré suivant, numéro partagé, personne partie. Partagée par les tests « rapide ».
 */
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const F = 'recCOMMERCIALF01';

const jours = (du: string, au: string) => {
  const r: string[] = [];
  for (let t = Date.parse(`${du}T00:00:00Z`); t <= Date.parse(`${au}T00:00:00Z`); t += 86_400_000) r.push(new Date(t).toISOString().slice(0, 10));
  return r;
};

export async function semerActiviteDense(base: PGlite): Promise<void> {
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await utilisateurFlunter(base, 'fl-b', 'commercial.b.adresse-factice');
  await utilisateurFlunter(base, 'fl-f', 'freelance.f.adresse-factice');
  await utilisateurFlunter(base, 'fl-parti', 'ancien.z.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');

  // Historique repris de HubSpot, dont un appel après la bascule (ignoré).
  await appelHubspotAircall(base, { proprietaire: '9000001', debut: '2026-05-04T09:00:00Z', dureeMs: 41_500, numero: 'h-c1' });
  await appelHubspotAircall(base, { proprietaire: '9000002', debut: '2026-05-04T09:00:30Z', dureeMs: 0, numero: null });
  await appelHubspotAircall(base, { proprietaire: '9000001', debut: '2026-12-01T09:00:00Z', dureeMs: 90_000, numero: 'h-c3' });
  // Le premier appel Aircall est entrant (ignoré) ; le premier appel Flunter est un doublon d'Aircall,
  // seul de sa journée : le premier compté est celui du lendemain.
  await appelAircall(base, { utilisateur: '501', debut: '2026-05-20T08:00:00Z', conversation: 60, numero: 'h-c2', direction: 'inbound' });
  await appelAircall(base, { utilisateur: '501', debut: '2026-06-01T09:00:05Z', conversation: 60, numero: 'h-c2' });
  await appelFlunter(base, { utilisateur: 'fl-parti', debut: '2026-05-28T09:00:00Z', duree: 60, numero: 'h-c2' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-01T09:00:40Z', duree: 70, numero: 'h-c2' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-02T09:00:40Z', duree: 70, numero: 'h-c4' });

  // 70 clients de l'année écoulée ; deux partagent un numéro, certains n'en ont pas.
  for (let i = 1; i <= 70; i++) {
    const id = `recCLIENT${String(i).padStart(8, '0')}`;
    await client(base, {
      id,
      montantN1: String(100 + ((i * 37) % 500)),
      proprietaire: ['Commercial A', 'Commercial B', 'Freelance F', 'Inconnu'][i % 4]!,
      telephone: i % 11 === 0 ? null : i === 2 ? 'h-c1' : `h-c${i}`,
      aircallAirtable: i % 13 === 0 ? '2026-12-10T10:00:00Z' : null,
    });
    if (i % 5 === 0) await inscription(base, `recIN${String(i).padStart(12, '0')}`, id, '2026-11-10');
  }

  // Un client appelé pour la dernière fois en juillet : au-delà du seuil de 60 jours.
  await client(base, { id: 'recCLIENTANCIEN1', montantN1: '900', proprietaire: 'Commercial A', telephone: 'h-ancien' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-07-01T09:00:00Z', duree: 60, numero: 'h-ancien' });

  // Un client jamais appelé.
  await client(base, { id: 'recCLIENTJAMAIS01', montantN1: '950', proprietaire: 'Commercial B', telephone: 'h-jamais' });

  let n = 0;
  const equipe = [
    { aircall: '501', flunter: 'fl-a', nom: 'Commercial A' },
    { aircall: '502', flunter: 'fl-b', nom: 'Commercial B' },
    { aircall: '504', flunter: 'fl-f', nom: 'Freelance F' },
  ];
  for (const [i, jour] of jours('2026-09-01', '2026-12-22').entries()) {
    for (const [u, qui] of equipe.entries()) {
      for (let k = 0; k < (i * 5 + u * 3) % 7; k++) {
        const numero = k % 3 === 0 ? `h-c${((i * 3 + k + u * 7) % 90) + 1}` : `h-x${++n}`;
        const debut = new Date(Date.parse(`${jour}T07:20:00Z`) + (k * 53 + i) * 60_000).toISOString();
        if ((i + k) % 2) await appelAircall(base, { utilisateur: qui.aircall, debut, conversation: (k * 17 + i) % 80, numero });
        else await appelFlunter(base, { utilisateur: qui.flunter, debut, duree: (k * 19 + i) % 80, numero });
        // Achat le jour même, le lendemain (jour ouvré ou non) ou trois jours après.
        const c = Number(numero.slice(3));
        if (numero.startsWith('h-c') && c <= 70 && c % 11 !== 0 && i % 4 !== 3) {
          const vente = new Date(Date.parse(`${jour}T00:00:00Z`) + [0, 1, 3][i % 4]! * 86_400_000).toISOString().slice(0, 10);
          const ins = `recIV${String(++n).padStart(12, '0')}`;
          await inscription(base, ins, `recCLIENT${String(c).padStart(8, '0')}`, vente);
          await transaction(base, { date_ca: vente, montant: String(50 + (n % 90)), deal_closer: (i + k) % 5 === 0 ? 'Commercial B' : qui.nom, inscription: ins });
        }
      }
    }
    if (i % 6 === 0) {
      await appelAircall(base, { utilisateur: '502', debut: `${jour}T10:15:35Z`, conversation: 5, numero: `h-c${(i % 60) + 1}` });
      await appelFlunter(base, { utilisateur: 'fl-b', debut: `${jour}T10:15:05Z`, duree: 65, numero: `h-c${(i % 60) + 1}` });
      await appelFlunter(base, { utilisateur: 'fl-b', debut: `${jour}T10:15:50Z`, duree: 65, numero: `h-c${(i % 60) + 1}` });
      await appelFlunter(base, { utilisateur: 'fl-a', debut: `${jour}T11:00:10Z`, duree: 65, numero: null });
      await appelFlunter(base, { utilisateur: 'fl-a', debut: `${jour}T11:00:20Z`, duree: 65, numero: null });
      await appelAircall(base, { utilisateur: '501', debut: `${jour}T22:59:40Z`, conversation: 45, numero: 'h-c5' });
      await appelAircall(base, { utilisateur: '501', debut: `${jour}T23:00:10Z`, sonnerie: null, numero: 'h-c5' });
      await appelAircall(base, { utilisateur: '509', debut: `${jour}T12:00:00Z`, conversation: 90, numero: 'h-c6' });
      await devisFactice(base, { commercial: [A, B, F][i % 3]!, creeLe: `${jour}T10:00:00Z`, montant: '300', statut: i % 4 ? 'envoye' : 'signe', signeLe: i % 4 ? null : jour });
    }
  }
  await appelAircall(base, { utilisateur: '501', debut: '2026-12-22T14:59:00Z', enCours: true, numero: 'h-c7' });
  await base.exec(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
    select s, '2026-12-22T08:00:00Z', '2026-12-22T08:01:00Z', 'succes', 1, 'incrementale' from unnest(array['airtable', 'aircall', 'flunter']) s`);
}
