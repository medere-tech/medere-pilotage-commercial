/*
 * Recette de l'écran Alertes (lot 9.4b) : ce qui est affiché face à ce qui est enregistré. Lecture seule.
 *
 *   npm run recette:alertes
 *
 * 1. Lit la table `alertes` ligne à ligne : c'est la référence.
 * 2. Prépare l'écran comme la page (journal_alertes, regroupement, textes), puis relit les nombres et
 *    les dates DANS LES TEXTES affichés et les compare aux valeurs enregistrées.
 * N'affiche que des comptes et des durées : ni nom, ni montant.
 */
import { createClient } from '@supabase/supabase-js';

import { regrouperJournal, type AlerteMontree } from '../src/lib/alertes/journal.ts';
import { creerLecteurPilotage } from '../src/lib/alertes/lecteur-pilotage.ts';
import { caDuBrief, detailBrief, phraseAlerte, texteEnvoi } from '../src/lib/constats/phrases-alertes.ts';
import { heureParis, jourParis } from '../src/lib/temps/paris.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette alertes : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}
const client = createClient(exiger('SUPABASE_URL'), exiger('SUPABASE_SECRET_KEY'), { auth: { persistSession: false } });

type Brute = { id: number; regle: string; cle: string; commercial_record_id: string | null; declenchee: boolean; valeurs: Record<string, unknown>; evaluee_le: string; statut_envoi: string; envoye_le: string | null; brief_id: number | null };
type Objet = Record<string, unknown>;

const maintenant = new Date();
const jour = jourParis(maintenant);
const depuis = new Date(maintenant.getTime() - 30 * 86_400_000).toISOString();
const brutes: Brute[] = [];
for (;;) {
  const { data, error } = await client.from('alertes').select('*').gt('evaluee_le', depuis).order('id').range(brutes.length, brutes.length + 999);
  if (error) throw new Error(`lecture de alertes : ${error.message}`);
  brutes.push(...(data as Brute[]));
  if (data.length < 1000) break;
}

const durees: Record<string, number> = {};
const lecteur = creerLecteurPilotage(async (fonction, args) => {
  const debut = performance.now();
  const { data, error } = await client.rpc(fonction, args);
  durees[fonction] = Math.round(performance.now() - debut);
  if (error) throw new Error(error.message);
  return data as unknown[];
});
const j = regrouperJournal(await lecteur.journal(30, maintenant), jour);
await lecteur.joursOuvres(jourParis(new Date(depuis)), jour);
await Promise.all([lecteur.reglages(), lecteur.executions(24), lecteur.controlesBrief()]);

let controles = 0;
const ecarts: string[] = [];
function egal(quoi: string, affiche: unknown, attendu: unknown): void {
  controles += 1;
  if (JSON.stringify(affiche) !== JSON.stringify(attendu)) ecarts.push(quoi);
}
/** Nombres écrits dans un texte, dates et heures retirées. */
const nombres = (t: string) =>
  [...t.replace(/\d{2}\/\d{2}(\/\d{4})?/g, '').replace(/\d+\u00a0h\u00a0\d{2}/g, '').matchAll(/\u2212?\d(?:[\d\u00a0]*\d)?(?:,\d+)?/g)].map((m) => Number(m[0].replaceAll('\u00a0', '').replace('\u2212', '-').replace(',', '.')));
const jj = (x: unknown) => (typeof x === 'string' ? `${x.slice(8, 10)}/${x.slice(5, 7)}` : null);
const dates = (t: string) => [...t.matchAll(/(\d{2}\/\d{2})/g)].map((m) => m[1]!);
const heures = (t: string) => [...t.matchAll(/(\d+)\u00a0h\u00a0(\d{2})/g)].map((m) => `${m[1]!.padStart(2, '0')}:${m[2]}`);
const muet = () => 'X';
const parId = new Map(brutes.map((b) => [b.id, b]));
const nul = (x: unknown) => x === null || x === undefined;

const briefsBruts = brutes.filter((b) => b.regle === 'brief_matin');
egal('nombre de briefs', j.briefs.length, briefsBruts.length);
for (const brut of briefsBruts) {
  const b = j.briefs.find((x) => x.jour === brut.cle)!;
  const q = `brief ${brut.cle}`;
  const v = brut.valeurs;
  const s = v.semaine as Objet;
  const c = (v.comparaison_semaine_precedente ?? {}) as Objet;
  const d = v.devis_en_attente as Objet;
  const f = v.devis_franchis as Objet;
  const a = v.activite as Objet | undefined;
  const t = detailBrief(b.valeurs, muet);
  const ca = 'dernier_jour_ouvre' in v ? v.ca_dernier_jour_ouvre : v.ca_veille;
  egal(`${q}, CA`, nombres(t.ca ?? ''), nul(ca) ? [] : [ca]);
  egal(`${q}, CA dans la liste`, caDuBrief(b.valeurs).ca, t.ca);
  egal(`${q}, jour du CA`, dates(t.quand), nul(v.dernier_jour_ouvre) ? [] : [jj(v.dernier_jour_ouvre)]);
  egal(`${q}, CA de la semaine`, nombres(t.semaine.ca), [s.ca_equipe]);
  egal(`${q}, objectif`, nombres(t.semaine.objectif), [s.objectif]);
  egal(`${q}, reste à faire`, nombres(t.semaine.reste), [s.reste_a_faire]);
  egal(`${q}, projection`, nombres(t.semaine.projection ?? ''), nul(s.projection) ? [] : [s.projection]);
  egal(`${q}, projection à venir`, dates(t.semaine.projectionLe ?? ''), nul(s.projection_disponible_le) ? [] : [jj(s.projection_disponible_le)]);
  egal(`${q}, écart`, t.comparaison.pct === null ? null : Number(t.comparaison.pct), c.disponible === true ? (c.ecart_pct ?? null) : null);
  egal(`${q}, comparaison`, c.disponible === true ? nombres(t.comparaison.texte) : [], c.disponible === true ? [c.ca, c.ca_reference, c.k] : []);
  egal(`${q}, devis en attente`, nombres(t.devis), [d.nb_devis ?? 0, d.montant ?? 0]);
  egal(`${q}, devis au-delà du seuil`, nombres(t.franchis ?? ''), f.nb === 0 ? [f.seuil_jours] : [f.nb, f.seuil_jours, f.montant]);
  egal(`${q}, absents`, t.activite?.absents.map((x) => dates(x)[0] ?? null) ?? null, a ? (a.en_conge as Objet[]).map((p) => jj(p.retour)) : null);
  egal(`${q}, sans appel`, t.activite?.sansAppel.length ?? null, a ? (a.sans_appel as unknown[]).length : null);
  // Le brief liste les alertes que le message contenait, et le compte de devis est celui des lignes liées.
  const enregistrees = (v.alertes as Objet[]).map((x) => String(x.id));
  egal(`${q}, alertes`, b.alertes.filter((x) => x.regle !== 'devis_franchis').map((x) => x.cle).sort(), enregistrees.sort());
  const devis = brutes.filter((x) => x.brief_id === brut.id && x.regle === 'devis_non_signe');
  egal(`${q}, lignes de devis`, [devis.length, Math.round(devis.reduce((n, x) => n + Number(x.valeurs.montant) * 100, 0))], [f.nb, Math.round(Number(f.montant) * 100)]);
  egal(`${q}, nombre d’alertes`, b.nbAlertes, enregistrees.length + (devis.length > 0 ? 1 : 0));
  egal(`${q}, heure d’envoi`, heures(texteEnvoi(b.envoi).court), brut.statut_envoi === 'envoye' ? [heureParis(new Date(brut.envoye_le!))] : []);
}

const CHIFFRES: Record<string, (v: Objet) => unknown[]> = {
  jours_sans_vente: (v) => [v.nb_jours],
  premier_appel_tardif: () => [],
  activite_en_baisse: (v) => [v.nb_appels, v.moyenne_appels],
  objectif_mi_mois: (v) => [v.seuil_pct, v.ca, v.objectif, v.atteint_pct, ...(v.jours_absence === 0 ? [] : [v.jours_absence])],
  equipe_mercredi: (v) => [v.seuil_pct, v.ca_equipe, v.objectif],
  baisse_n1: (v) => [Math.abs(Number(v.ecart_pct)), v.ca, v.ca_reference, v.k],
  devis_franchis: (v) => [v.nb, v.seuil_jours, v.montant],
};
const montrees: AlerteMontree[] = [...j.aujourdhui, ...j.passees];
for (const a of montrees) {
  const groupe = a.regle === 'devis_franchis';
  const brut = parId.get(Number(a.cle.replace('devis-', '')))!;
  const v = (groupe ? brut.valeurs.devis_franchis : brut.valeurs) as Objet;
  const p = phraseAlerte(a, muet);
  const texte = `${p.titre} ; ${p.detail}`;
  egal(`alerte ${a.cle}, chiffres`, nombres(texte), CHIFFRES[a.regle]!(v));
  egal(`alerte ${a.cle}, dates`, dates(texte), [jj(a.regle === 'jours_sans_vente' ? v.derniere_vente : v.jour)].filter((x) => x !== null));
  egal(`alerte ${a.cle}, heures`, heures(texte), a.regle === 'premier_appel_tardif' ? [String(v.heure_premier_appel).slice(0, 5), String(v.heure_limite).slice(0, 5)] : []);
  const envoi = brut.brief_id === null ? brut : parId.get(brut.brief_id)!;
  egal(`alerte ${a.cle}, envoi`, [a.envoi.statut, a.envoi.le === null ? null : Date.parse(a.envoi.le)], [envoi.statut_envoi, envoi.envoye_le === null ? null : Date.parse(envoi.envoye_le)]);
}
// Chaque alerte déclenchée une seule fois : ligne propre, ou un seul groupe de devis par brief.
const attendues = [
  ...brutes.filter((b) => b.declenchee && b.regle !== 'brief_matin' && b.regle !== 'devis_non_signe' && b.statut_envoi !== 'etat_initial').map((b) => String(b.id)),
  ...new Set(brutes.filter((b) => b.regle === 'devis_non_signe' && b.brief_id !== null).map((b) => `devis-${b.brief_id}`)),
].sort();
egal('chaque alerte une seule fois', montrees.map((a) => a.cle).sort(), attendues);
egal('devis du départ', j.stockDevis, brutes.filter((b) => b.statut_envoi === 'etat_initial').length);
const { data: pastille, error } = await client.rpc('nb_alertes_du_jour', { p_maintenant: maintenant.toISOString() });
if (error) throw new Error(`nb_alertes_du_jour : ${error.message}`);
egal('alertes du jour, pastille du menu', j.aujourdhui.length, (pastille as { nb: number }[])[0]!.nb);

console.log(`journal : ${brutes.length} lignes ; ${j.briefs.length} briefs, ${j.aujourdhui.length} alertes aujourd’hui, ${j.passees.length} passées, ${j.stockDevis} devis du départ`);
console.log(`durées de lecture (ms) : ${Object.entries(durees).map(([f, ms]) => `${f} ${ms}`).join(', ')}`);
for (const e of ecarts) console.log(`ÉCART : ${e}`);
console.log(`${controles} contrôles, ${ecarts.length} écart${ecarts.length > 1 ? 's' : ''}`);
if (ecarts.length > 0) process.exitCode = 1;
