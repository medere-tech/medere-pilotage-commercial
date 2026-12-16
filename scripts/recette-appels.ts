/*
 * Recette du lot 3 (appels), sans rien écrire ailleurs que dans une base locale.
 *
 *   npm run recette:appels
 *   npm run recette:appels -- --jours 2026-12-08,2026-12-09
 *
 * 1. Crée une base PGlite migrée comme la production.
 * 2. Y lance les VRAIES collectes, en lecture seule sur les sources : Airtable
 *    (annuaire Commerciaux, devis), Flunter (GET /v1/calls, 31 jours), et, faute de
 *    clé Aircall (Q12), l'historique Aircall de HubSpot des 31 derniers jours
 *    (recherche d'appels, lecture seule) pour mesurer le dédoublonnage C3.
 *    PHONE_HASH_SECRET absent de .env.local : une clé ÉPHÉMÈRE est tirée pour cette
 *    base jetable seulement ; elle n'est ni affichée ni conservée.
 * 3. Pour 3 commerciaux et 2 jours ouvrés :
 *    - Flunter : appels du tableau de bord comparés aux appels Flunter de HubSpot
 *      (propriétaire = hubspot_id, sortants, jour de Paris), écart expliqué appel
 *      par appel (rapprochement à la seconde, statut Flunter) ;
 *    - Aircall : comparé dans les deux sens à la table Airtable « Appels commerciaux »
 *      (référence de recette, ADR-001), par call_uuid et par commercial, durées comprises ;
 *      sans clé, « non configurée (Q12) ».
 * 4. Paires fusionnées par C3, par commercial, sur 30 jours.
 * N'affiche que des pseudonymes (com1, com2…), des heures, des statuts et des comptes :
 * jamais un nom, un email ni un numéro.
 */
import { randomBytes } from 'node:crypto';

import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { creerHacheurNumeros } from '../src/lib/appels/hachage.ts';
import { executerCollecteAirtable } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { lireAppelsHubspotAircall } from '../src/lib/collecte/appels/hubspot-aircall.ts';
import { PROPRIETES_APPEL } from '../src/lib/hubspot/proprietes.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette appels : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}

const argJours = process.argv.indexOf('--jours');
const JOURS = argJours > 0 ? process.argv[argJours + 1]!.split(',') : ['2026-12-08', '2026-12-09'];
const JOURS_COLLECTE = 31;

const jetonAirtable = exiger('AIRTABLE_TOKEN');
const jetonHubspot = exiger('HUBSPOT_PRIVATE_APP_TOKEN');
exiger('FLUNTER_API_KEY');
const secretHachage = process.env.PHONE_HASH_SECRET?.trim() || randomBytes(48).toString('base64');
console.log(`secret de hachage : ${process.env.PHONE_HASH_SECRET?.trim() ? 'PHONE_HASH_SECRET de .env.local' : 'clé éphémère (PHONE_HASH_SECRET absent), base jetable'}`);
const envAppels = { ...process.env, PHONE_HASH_SECRET: secretHachage };

// ---------- 1 et 2 : collectes réelles dans une base locale ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const depotAppels = creerDepotAppelsPglite(base, horloge);

let t0 = Date.now();
const airtable = await executerCollecteAirtable({ depotCollectes, creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jetonAirtable });
console.log(`collecte airtable ${airtable.mode} : ${airtable.lignes} lignes en ${((Date.now() - t0) / 1000).toFixed(0)} s`);

t0 = Date.now();
const flunter = await executerCollecteFlunter({ depotCollectes, creerDepot: () => depotAppels, env: envAppels, repriseJours: JOURS_COLLECTE });
console.log(
  `collecte flunter : ${flunter.statut === 'succes' ? `${flunter.lignes} appels sortants en ${((Date.now() - t0) / 1000).toFixed(0)} s ; avertissement : ${flunter.avertissement ?? 'aucun'}` : flunter.message}`,
);

const aircall = await executerCollecteAircall({ depotCollectes, creerDepot: () => depotAppels, env: envAppels });
const aircallConfiguree = aircall.statut === 'succes';
console.log(`collecte aircall : ${aircall.statut === 'succes' ? `${aircall.lignes} appels` : aircall.message}`);

if (!aircallConfiguree) {
  // Mesure C3 seulement : historique Aircall de HubSpot, inséré dans la base jetable (bascule nulle : tout est lu).
  t0 = Date.now();
  const maintenant = new Date();
  const lignes = await lireAppelsHubspotAircall({
    jeton: jetonHubspot,
    depuis: new Date(maintenant.getTime() - JOURS_COLLECTE * 86_400_000),
    avant: maintenant,
    hacher: creerHacheurNumeros(secretHachage),
  });
  await depotAppels.enregistrerHubspotAircall(lignes);
  console.log(`historique Aircall de HubSpot (mesure C3 seulement) : ${lignes.length} appels sortants en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

// ---------- 3 : comparaison ----------
const { rows: actifs } = await base.query<{ record_id: string; hubspot_id: string | null; perimetre: string | null }>(
  `select record_id, hubspot_id, perimetre from airtable_commerciaux where statut = 'actif' order by record_id`,
);
const pseudo = new Map(actifs.map((c, i) => [c.record_id, `com${i + 1}`]));

// Les 3 commerciaux de l'équipe qui ont le plus d'appels Flunter sur les jours de recette.
const { rows: choisis } = await base.query<{ commercial_record_id: string; n: number }>(
  `select a.commercial_record_id, count(*)::int as n
     from unnest($1::date[]) j(jour)
     cross join lateral public.appels_sortants(j.jour::timestamp at time zone 'Europe/Paris', (j.jour + 1)::timestamp at time zone 'Europe/Paris') a
     join airtable_commerciaux c on c.record_id = a.commercial_record_id
    where a.source = 'flunter' and c.perimetre = 'equipe' and c.hubspot_id is not null
    group by 1 order by 2 desc, 1 limit 3`,
  [JOURS],
);

type AppelHubspot = { id: string; proprietaire: string | null; instant: number };
async function appelsFlunterHubspot(jour: string): Promise<AppelHubspot[]> {
  const { rows } = await base.query<{ d: Date; f: Date }>(
    `select ($1::date)::timestamp at time zone 'Europe/Paris' as d, ($1::date + 1)::timestamp at time zone 'Europe/Paris' as f`,
    [jour],
  );
  const tout: AppelHubspot[] = [];
  let after: string | undefined;
  do {
    const reponse = await fetch('https://api.hubapi.com/crm/v3/objects/calls/search', {
      method: 'POST', // recherche : endpoint de LECTURE
      headers: { authorization: `Bearer ${jetonHubspot}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        filterGroups: [
          {
            filters: [
              { propertyName: PROPRIETES_APPEL.horodatage, operator: 'GTE', value: String(rows[0]!.d.getTime()) },
              { propertyName: PROPRIETES_APPEL.horodatage, operator: 'LT', value: String(rows[0]!.f.getTime()) },
              { propertyName: PROPRIETES_APPEL.sourceDetail, operator: 'EQ', value: 'Flunter' },
              { propertyName: PROPRIETES_APPEL.direction, operator: 'EQ', value: 'OUTBOUND' },
            ],
          },
        ],
        properties: [PROPRIETES_APPEL.horodatage, PROPRIETES_APPEL.proprietaire],
        limit: 200,
        ...(after ? { after } : {}),
      }),
    });
    if (!reponse.ok) throw new Error(`recette, HubSpot ${jour} : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { results: { id: string; properties: Record<string, string | null> }[]; paging?: { next?: { after?: string } } };
    for (const r of page.results) {
      tout.push({ id: r.id, proprietaire: r.properties[PROPRIETES_APPEL.proprietaire] ?? null, instant: Date.parse(r.properties[PROPRIETES_APPEL.horodatage] ?? '') });
    }
    after = page.paging?.next?.after;
    await new Promise((r) => setTimeout(r, 250));
  } while (after);
  return tout;
}

const heure = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' });
let ecartsInexpliques = 0;
type BilanFlunter = {
  tableau: number;
  doublons: number;
  hubspot: number;
  parStatut: Map<number, number>;
  aboutisAbsents: { debut: Date; duree: number }[];
  hubspotSeuls: number[];
};
async function comparerFlunter(jour: string): Promise<Map<string, BilanFlunter>> {
  const hubspot = await appelsFlunterHubspot(jour);
  const bilans = new Map<string, BilanFlunter>();
  for (const { commercial_record_id: id } of choisis) {
    const commercial = actifs.find((c) => c.record_id === id)!;
    const { rows: api } = await base.query<{ uuid: string; debut: Date; statut: number; duree: number; doublon: string | null }>(
      `select f.uuid, f.debut, f.statut_appel as statut, f.duree_secondes as duree, a.doublon_de as doublon
         from public.appels_sortants(($1::date)::timestamp at time zone 'Europe/Paris', ($1::date + 1)::timestamp at time zone 'Europe/Paris') a
         join flunter_calls f on f.uuid = a.id_source
        where a.source = 'flunter' and a.commercial_record_id = $2
        order by f.debut`,
      [jour, id],
    );
    const hs = hubspot.filter((h) => h.proprietaire === commercial.hubspot_id);
    // Rapprochement à la seconde : HubSpot reçoit de Flunter l'horodatage de création (relevé au lot 3).
    // Flunter compose en parallèle : plusieurs appels partagent la même seconde. HubSpot ne reçoit que
    // des aboutis (statut 7) : chaque appel HubSpot prend d'abord un abouti, puis le plus proche, puis
    // le plus petit uuid — appariement déterministe, d'une exécution à l'autre.
    const libres = new Set(api.map((a) => a.uuid));
    const restants: AppelHubspot[] = [];
    for (const h of [...hs].sort((x, y) => x.instant - y.instant)) {
      const candidats = api
        .filter((a) => libres.has(a.uuid) && Math.abs(h.instant - a.debut.getTime()) <= 1000)
        .sort(
          (x, y) =>
            Number(y.statut === 7) - Number(x.statut === 7) ||
            Math.abs(h.instant - x.debut.getTime()) - Math.abs(h.instant - y.debut.getTime()) ||
            x.uuid.localeCompare(y.uuid),
        );
      if (candidats[0]) libres.delete(candidats[0].uuid);
      else restants.push(h);
    }
    const sansHubspot = api.filter((a) => libres.has(a.uuid));
    const parStatut = new Map<number, number>();
    for (const a of sansHubspot) parStatut.set(a.statut, (parStatut.get(a.statut) ?? 0) + 1);
    bilans.set(id, {
      tableau: api.length,
      doublons: api.filter((a) => a.doublon).length,
      hubspot: hs.length,
      parStatut,
      aboutisAbsents: sansHubspot.filter((a) => a.statut === 7),
      hubspotSeuls: restants.map((h) => h.instant),
    });
  }
  return bilans;
}

const LEGENDE = '(4 sans réponse, 5 occupé, 6 annulé, 8 échec ; 7 abouti)';
console.log(`\nFLUNTER : tableau de bord / HubSpot, ${choisis.length} commerciaux × ${JOURS.length} jours`);
for (const jour of JOURS) {
  for (const [id, b] of await comparerFlunter(jour)) {
    console.log(`${pseudo.get(id)} ${jour} : tableau ${b.tableau} (dont ${b.doublons} doublons C3) ; HubSpot ${b.hubspot} ; écart ${b.tableau - b.hubspot}`);
    console.log(`   appels du tableau absents de HubSpot, par statut Flunter ${JSON.stringify(Object.fromEntries(b.parStatut))} ${LEGENDE}`);
    for (const a of b.aboutisAbsents) console.log(`   aboutis (7) absents de HubSpot : ${heure(a.debut.getTime())}, ${a.duree} s`);
    for (const instant of b.hubspotSeuls) {
      ecartsInexpliques++;
      console.log(`   HubSpot SANS appel Flunter correspondant : ${heure(instant)} — À EXPLIQUER`);
    }
  }
}

// Semaine complète (lundi → dimanche), mêmes commerciaux, totaux seulement.
const SEMAINE_FLUNTER = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const semaine = new Map<string, { tableau: number; hubspot: number; parStatut: Map<number, number>; aboutisAbsents: number; seuls: number }>();
for (const jour of SEMAINE_FLUNTER) {
  for (const [id, b] of await comparerFlunter(jour)) {
    const s = semaine.get(id) ?? { tableau: 0, hubspot: 0, parStatut: new Map<number, number>(), aboutisAbsents: 0, seuls: 0 };
    s.tableau += b.tableau;
    s.hubspot += b.hubspot;
    s.aboutisAbsents += b.aboutisAbsents.length;
    s.seuls += b.hubspotSeuls.length;
    for (const [k, v] of b.parStatut) s.parStatut.set(k, (s.parStatut.get(k) ?? 0) + v);
    semaine.set(id, s);
  }
}
console.log(`\nFLUNTER, semaine ${SEMAINE_FLUNTER[0]} → ${SEMAINE_FLUNTER[6]}`);
for (const [id, s] of semaine) {
  ecartsInexpliques += s.seuls;
  console.log(
    `${pseudo.get(id)} : tableau ${s.tableau} ; HubSpot ${s.hubspot} ; absents de HubSpot par statut ${JSON.stringify(Object.fromEntries(s.parStatut))} ${LEGENDE} ; HubSpot sans appel Flunter : ${s.seuls}`,
  );
}

if (aircallConfiguree) {
  // Référence de recette (ADR-001) : la table Airtable « Appels commerciaux », alimentée par Aircall,
  // rapprochée par call_uuid (= sid de l'API Aircall). Comparaison dans LES DEUX SENS, par commercial :
  // la valeur du select « Commercial » (un email) est comparée EN MÉMOIRE, normalisée comme
  // normaliser_email, à l'email de la table Commerciaux ; aucun email n'est affiché.
  // Durée comparée : conversation = ended_at − answered_at, à la seconde.
  const T = AIRTABLE.tables.appelsCommerciaux;
  const norm = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() || null : null);
  const { rows: equipeAircall } = await base.query<{ commercial_record_id: string; email: string; n: number }>(
    `select a.commercial_record_id, c.email, count(*)::int as n
       from unnest($1::date[]) j(jour)
       cross join lateral public.appels_sortants(j.jour::timestamp at time zone 'Europe/Paris', (j.jour + 1)::timestamp at time zone 'Europe/Paris') a
       join airtable_commerciaux c on c.record_id = a.commercial_record_id
      where a.source = 'aircall' and c.perimetre = 'equipe' and c.email is not null
      group by 1, 2 order by 3 desc, 1 limit 3`,
    [JOURS],
  );
  console.log(`\nAIRCALL : tableau de bord / table Airtable « ${T.nom} », par call_uuid, ${equipeAircall.length} commerciaux × ${JOURS.length} jours`);
  const duree = (a: string | null | undefined, e: string | null | undefined) =>
    a && e ? Math.max(0, Math.round((Date.parse(e) - Date.parse(a)) / 1000)) : 0;
  for (const jour of JOURS) {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${T.id}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    for (const c of [T.champs.callUuid, T.champs.startedAt, T.champs.answeredAt, T.champs.endedAt, T.champs.commercial]) url.searchParams.append('fields[]', c.id);
    url.searchParams.set('filterByFormula', `DATETIME_FORMAT(SET_TIMEZONE({${T.champs.startedAt.id}}, 'Europe/Paris'), 'YYYY-MM-DD') = '${jour}'`);
    const reference: { uuid: string; email: string | null; debut: string; duree: number }[] = [];
    let offset: string | undefined;
    do {
      if (offset) url.searchParams.set('offset', offset);
      const reponse = await fetch(url, { headers: { authorization: `Bearer ${jetonAirtable}` } });
      if (!reponse.ok) throw new Error(`recette, Airtable « ${T.nom} » ${jour} : réponse ${reponse.status}`);
      const page = (await reponse.json()) as { records: { fields: Record<string, string> }[]; offset?: string };
      for (const r of page.records) {
        const f = r.fields;
        if (!f[T.champs.callUuid.id]) continue;
        reference.push({
          uuid: f[T.champs.callUuid.id]!,
          email: norm(f[T.champs.commercial.id]),
          debut: f[T.champs.startedAt.id]!,
          duree: duree(f[T.champs.answeredAt.id], f[T.champs.endedAt.id]),
        });
      }
      offset = page.offset;
      await new Promise((r) => setTimeout(r, 250));
    } while (offset);
    const parUuid = new Map(reference.map((r) => [r.uuid, r]));
    for (const { commercial_record_id: id, email } of equipeAircall) {
      const { rows } = await base.query<{ call_uuid: string | null; debut: Date; duree: string }>(
        `select c.call_uuid, c.started_at as debut, a.duree_conversation::text as duree
           from public.appels_sortants(($1::date)::timestamp at time zone 'Europe/Paris', ($1::date + 1)::timestamp at time zone 'Europe/Paris') a
           join aircall_calls c on c.call_id = a.id_source
          where a.source = 'aircall' and a.commercial_record_id = $2`,
        [jour, id],
      );
      const miens = reference.filter((r) => r.email === norm(email));
      const tableauUuids = new Set(rows.map((r) => r.call_uuid));
      const communs = rows.filter((r) => r.call_uuid && parUuid.has(r.call_uuid));
      const ecartsDuree = communs.filter((r) => Math.abs(Math.round(Number(r.duree)) - parUuid.get(r.call_uuid!)!.duree) > 1);
      const seulsTableau = rows.filter((r) => !r.call_uuid || !parUuid.has(r.call_uuid));
      const seulsReference = miens.filter((r) => !tableauUuids.has(r.uuid));
      const autreCommercial = communs.filter((r) => parUuid.get(r.call_uuid!)!.email !== norm(email)).length;
      console.log(
        `${pseudo.get(id)} ${jour} : tableau ${rows.length} ; référence ${miens.length} ; communs ${communs.length} (dont ${autreCommercial} attribués à un autre commercial dans la référence) ; durées différentes de plus d'1 s : ${ecartsDuree.length}`,
      );
      for (const a of seulsTableau) {
        ecartsInexpliques++;
        console.log(`   tableau seulement : ${heure(a.debut.getTime())} — À EXPLIQUER`);
      }
      for (const r of seulsReference) {
        ecartsInexpliques++;
        console.log(`   référence seulement : ${heure(Date.parse(r.debut))}, conversation ${r.duree} s — À EXPLIQUER`);
      }
      for (const a of ecartsDuree) {
        ecartsInexpliques++;
        console.log(`   durée : tableau ${Math.round(Number(a.duree))} s, référence ${parUuid.get(a.call_uuid!)!.duree} s à ${heure(a.debut.getTime())} — À EXPLIQUER`);
      }
    }
    console.log(`   table de référence, tous commerciaux, ${jour} : ${reference.length} appels`);
  }
} else {
  console.log('\nAIRCALL : non configurée (Q12) — comparaison à la table « Appels commerciaux » impossible sans clé API Aircall.');
}

// ---------- 3 bis : devis du jour, un jour et une semaine, contre une lecture brute d'Airtable ----------
// Règles réécrites ici indépendamment de devis_jour : envoyés = créés ce jour-là (heure de création
// native, heure de Paris), signés = statut « Signé » et date de signature ce jour-là ; tous blocs.
{
  const D = AIRTABLE.tables.devis;
  const tout: { cree: string; statut: string | null; signature: string | null; montant: number }[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${D.id}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const c of [D.champs.statut, D.champs.dateSignature, D.champs.montantFinal]) url.searchParams.append('fields[]', c.id);
    url.searchParams.set('filterByFormula', `OR(IS_AFTER(CREATED_TIME(), '2026-11-25'), IS_AFTER({${D.champs.dateSignature.id}}, '2026-11-25'))`);
    if (offset) url.searchParams.set('offset', offset);
    const reponse = await fetch(url, { headers: { authorization: `Bearer ${jetonAirtable}` } });
    if (!reponse.ok) throw new Error(`recette, Airtable « ${D.nom} » : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: { createdTime: string; fields: Record<string, unknown> }[]; offset?: string };
    for (const r of page.records) {
      tout.push({
        cree: r.createdTime,
        statut: (r.fields[D.champs.statut.id] as string | undefined) ?? null,
        signature: (r.fields[D.champs.dateSignature.id] as string | undefined) ?? null,
        montant: Math.round(Number(r.fields[D.champs.montantFinal.id] ?? 0) * 100),
      });
    }
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 250));
  } while (offset);
  const jourDeParis = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const SEMAINE = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  const centimes = (n: number) => (n / 100).toFixed(2);
  const reference = (jours: string[]) => {
    const envoyes = tout.filter((d) => jours.includes(jourDeParis(d.cree)));
    const signes = tout.filter((d) => d.statut === D.champs.statut.options.signe.nom && d.signature !== null && jours.includes(d.signature));
    return {
      envoyes: envoyes.length,
      m_envoyes: centimes(envoyes.reduce((s, d) => s + d.montant, 0)),
      signes: signes.length,
      m_signes: centimes(signes.reduce((s, d) => s + d.montant, 0)),
    };
  };
  const tableau = async (jours: string[]) => {
    const { rows } = await base.query<{ envoyes: number; m_envoyes: string; signes: number; m_signes: string }>(
      `select coalesce(sum(devis_envoyes), 0)::int envoyes, to_char(coalesce(sum(montant_envoyes), 0), 'FM999999990.00') m_envoyes,
              coalesce(sum(devis_signes), 0)::int signes, to_char(coalesce(sum(montant_signes), 0), 'FM999999990.00') m_signes
         from unnest($1::date[]) j(jour) cross join lateral public.devis_jour(j.jour) d
        where d.ligne = 'total'`,
      [jours],
    );
    return rows[0]!;
  };
  console.log('\nDEVIS DU JOUR : tableau de bord (totaux de blocs) / lecture brute d’Airtable');
  for (const [libelle, jours] of [...JOURS.map((j) => [j, [j]] as const), [`semaine ${SEMAINE[0]} → ${SEMAINE[6]}`, SEMAINE] as const]) {
    const a = reference([...jours]);
    const t = await tableau([...jours]);
    const egal = JSON.stringify(a) === JSON.stringify(t);
    if (!egal) ecartsInexpliques++;
    console.log(`${libelle} : Airtable ${JSON.stringify(a)} ; tableau ${JSON.stringify(t)} ; ${egal ? 'égal' : 'ÉCART — À EXPLIQUER'}`);
  }
}

// ---------- 4 : paires fusionnées (C3), 30 jours ----------
const { rows: paires } = await base.query<{ commercial_record_id: string; paires_aircall_flunter: number; fusions_meme_source: number }>(
  `select commercial_record_id, paires_aircall_flunter, fusions_meme_source from public.paires_fusionnees(now() - interval '30 days', now())`,
);
console.log(`\nC3, 30 derniers jours (Aircall : ${aircallConfiguree ? 'API Aircall' : 'historique HubSpot faute de clé'}) : paires Aircall + Flunter fusionnées par commercial`);
for (const p of paires) console.log(`${pseudo.get(p.commercial_record_id) ?? 'inconnu'} : ${p.paires_aircall_flunter} paires Aircall+Flunter ; ${p.fusions_meme_source} fusions dans une même source`);
const { rows: totalPaires } = await base.query<{ n: number }>(`select coalesce(sum(paires_aircall_flunter), 0)::int n from public.paires_fusionnees(now() - interval '30 days', now())`);
console.log(`total : ${totalPaires[0]!.n} paires`);

console.log(`\nécarts inexpliqués (Flunter face à HubSpot, Aircall face à la table de référence) : ${ecartsInexpliques}`);
console.log(`(table Airtable de référence Aircall : ${AIRTABLE.tables.appelsCommerciaux.nom})`);
if (ecartsInexpliques > 0) process.exitCode = 1;
await base.close();
