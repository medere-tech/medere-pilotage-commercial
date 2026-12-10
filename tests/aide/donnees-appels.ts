import type { PGlite } from '@electric-sql/pglite';

/*
 * Jeu de données INVENTÉ pour les tests des appels (lot 3). Aucune donnée réelle :
 * commerciaux « Commercial A »…, adresses en « .example.test » (domaine réservé,
 * RFC 2606), hachés de numéros factices (« h-… »). Les colonnes posées sont celles
 * que les vraies collectes posent (src/lib/collecte/appels/…), rien de plus.
 */

export type CommercialAppels = {
  record_id: string;
  hubspot_name: string;
  perimetre: 'equipe' | 'equipe_ca_seulement' | 'freelance' | 'hors_dashboard' | null;
  statut?: 'actif' | 'plus_actif';
  email?: string | null;
  hubspot_id?: string | null;
};

export const COMMERCIAUX_APPELS: CommercialAppels[] = [
  { record_id: 'recCOMMERCIALA01', hubspot_name: 'Commercial A', perimetre: 'equipe', email: 'commercial.a.adresse-factice', hubspot_id: '9000001' },
  { record_id: 'recCOMMERCIALB01', hubspot_name: 'Commercial B', perimetre: 'equipe', email: 'commercial.b.adresse-factice', hubspot_id: '9000002' },
  { record_id: 'recCOMMERCIALC01', hubspot_name: 'Commercial C', perimetre: 'equipe_ca_seulement', email: 'commercial.c.adresse-factice', hubspot_id: '9000003' },
  { record_id: 'recCOMMERCIALF01', hubspot_name: 'Freelance F', perimetre: 'freelance', email: 'freelance.f.adresse-factice', hubspot_id: '9000004' },
  { record_id: 'recCOMMERCIALH01', hubspot_name: 'Hors H', perimetre: 'hors_dashboard', email: 'hors.h.adresse-factice', hubspot_id: '9000005' },
  { record_id: 'recANCIEN0000001', hubspot_name: 'Ancien Z', perimetre: 'equipe', statut: 'plus_actif', email: 'ancien.z.adresse-factice', hubspot_id: '9000009' },
];

export async function viderAppels(base: PGlite): Promise<void> {
  await base.exec(`
    delete from flunter_calls; delete from flunter_utilisateurs; delete from aircall_calls; delete from aircall_utilisateurs;
    delete from hubspot_aircall_calls; delete from airtable_devis; delete from airtable_commerciaux;
    update reglages set valeur = 30 where cle = 'seuil_decroche_secondes';
  `);
}

export async function insererCommerciauxAppels(base: PGlite, commerciaux: CommercialAppels[] = COMMERCIAUX_APPELS): Promise<void> {
  for (const c of commerciaux) {
    await base.query(
      `insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre, email, hubspot_id)
       values ($1, $2, $3, $4, $5, $6)`,
      [c.record_id, c.hubspot_name, c.statut ?? 'actif', c.perimetre, c.email ?? null, c.hubspot_id ?? null],
    );
  }
}

let compteur = 0;
const id = (prefixe: string) => `${prefixe}-${String(++compteur).padStart(6, '0')}`;

/** Un utilisateur Flunter (uuid technique, email tel que Flunter le rend). */
export async function utilisateurFlunter(base: PGlite, uuid: string, email: string | null): Promise<void> {
  await base.query(
    `insert into flunter_utilisateurs (uuid, email) values ($1, $2) on conflict (uuid) do update set email = excluded.email`,
    [uuid, email],
  );
}

/**
 * Utilisateurs Aircall (identifiant technique → email, tel que l'API le rend dans
 * `user` de chaque appel). 501 à 509 : les commerciaux du jeu, par leur email.
 */
export const UTILISATEURS_AIRCALL: [string, string | null][] = [
  ['501', 'commercial.a.adresse-factice'],
  ['502', 'commercial.b.adresse-factice'],
  ['503', 'commercial.c.adresse-factice'],
  ['504', 'freelance.f.adresse-factice'],
  ['505', 'hors.h.adresse-factice'],
  ['509', 'ancien.z.adresse-factice'],
];

/** Un utilisateur Aircall (identifiant technique, email tel qu'Aircall le rend). */
export async function utilisateurAircall(base: PGlite, id: string, email: string | null): Promise<void> {
  await base.query(
    `insert into aircall_utilisateurs (aircall_user_id, email) values ($1, $2)
     on conflict (aircall_user_id) do update set email = excluded.email`,
    [id, email],
  );
}

export async function insererUtilisateursAircall(base: PGlite): Promise<void> {
  for (const [id, email] of UTILISATEURS_AIRCALL) await utilisateurAircall(base, id, email);
}

export type AppelFlunter = { utilisateur: string; debut: string; duree: number; numero?: string | null; entrant?: boolean; statut?: number };

export async function appelFlunter(base: PGlite, a: AppelFlunter): Promise<string> {
  const uuid = id('fl');
  await base.query(
    `insert into flunter_calls (uuid, flunter_user_uuid, numero_hache, est_entrant, statut_appel, issue_appel, duree_secondes, debut)
     values ($1, $2, $3, $4, $5, null, $6, $7)`,
    [uuid, a.utilisateur, a.numero === undefined ? 'h-defaut' : a.numero, a.entrant ?? false, a.statut ?? 7, a.duree, a.debut],
  );
  return uuid;
}

export type AppelAircall = {
  utilisateur: string | null;
  debut: string;
  /** Secondes de sonnerie avant le décroché ; null : jamais décroché. */
  sonnerie?: number | null;
  /** Secondes de conversation (décroché → fin). */
  conversation?: number;
  numero?: string | null;
  direction?: 'outbound' | 'inbound';
  enCours?: boolean;
};

export async function appelAircall(base: PGlite, a: AppelAircall): Promise<string> {
  const callId = id('ac');
  const debut = Date.parse(a.debut);
  const sonnerie = a.sonnerie === undefined ? 5 : a.sonnerie;
  const decroche = sonnerie === null ? null : new Date(debut + sonnerie * 1000).toISOString();
  const fin = a.enCours ? null : new Date(debut + ((sonnerie ?? 20) + (a.conversation ?? 0)) * 1000).toISOString();
  await base.query(
    `insert into aircall_calls (call_id, call_uuid, aircall_user_id, direction, statut, started_at, answered_at, ended_at, numero_hache)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [callId, `CA${callId}`, a.utilisateur, a.direction ?? 'outbound', a.enCours ? 'answered' : 'done', a.debut, decroche, fin, a.numero === undefined ? 'h-defaut' : a.numero],
  );
  return callId;
}

export type AppelHubspotAircall = { proprietaire: string | null; debut: string; dureeMs: number; numero?: string | null; direction?: 'OUTBOUND' | 'INBOUND' };

export async function appelHubspotAircall(base: PGlite, a: AppelHubspotAircall): Promise<string> {
  const hubspotId = id('hs');
  await base.query(
    `insert into hubspot_aircall_calls (hubspot_call_id, hubspot_owner_id, source_detail, direction, started_at, duree_ms, numero_hache)
     values ($1, $2, 'Aircall for Calling & SMS', $3, $4, $5, $6)`,
    [hubspotId, a.proprietaire, a.direction ?? 'OUTBOUND', a.debut, a.dureeMs, a.numero === undefined ? 'h-defaut' : a.numero],
  );
  return hubspotId;
}

export async function devisFactice(
  base: PGlite,
  d: { commercial: string | null; creeLe: string; montant: string; statut?: 'envoye' | 'signe'; signeLe?: string | null },
): Promise<void> {
  await base.query(
    `insert into airtable_devis (record_id, statut, cree_le, date_signature, montant_final, commercial_record_id)
     values ($1, $2, $3, $4, $5, $6)`,
    [id('recDEVIS'), d.statut ?? 'envoye', d.creeLe, d.signeLe ?? null, d.montant, d.commercial],
  );
}
