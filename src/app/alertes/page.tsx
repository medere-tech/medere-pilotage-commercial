import { exigerAcces } from '@/lib/acces/garde';
import { EnTete } from '@/app/_composants/navigation';
import type { ExecutionAlertes, LigneJournal, ReglageAlerte } from '@/lib/alertes/lecteur-pilotage';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { formaterMessage } from '@/lib/alertes/message';
import { lireConfigSlack } from '@/lib/env/serveur';
import { formaterDateHeureParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const REGLES: Record<string, string> = {
  brief_matin: 'Brief du matin',
  equipe_mercredi: 'Équipe sous le seuil (mercredi)',
  baisse_n1: 'Baisse face à N-1',
  devis_non_signe: 'Devis non signé',
  jours_sans_vente: 'Jours sans vente',
  premier_appel_tardif: 'Premier appel tardif',
  activite_en_baisse: 'Activité du jour en baisse',
};
const STATUTS: Record<string, string> = {
  a_envoyer: 'à envoyer',
  envoi_en_cours: 'envoi en cours',
  envoye: 'envoyé',
  echec: 'échec d’envoi',
  non_configure: 'Slack non configuré à l’évaluation (jamais envoyée)',
  etat_initial: 'état initial à la mise en service (jamais envoyée)',
  expiree: 'expirée (non envoyée sous le délai du réglage)',
  dans_le_brief: 'dans le brief',
  sans_objet: 'non déclenchée',
};

function texteAlerte(l: LigneJournal): string {
  // Lot 8 bis : une alerte d'appels non déclenchée dit pourquoi (absent, sans appel, moins de jours que le minimum).
  if (!l.declenchee && typeof l.valeurs.motif === 'string') {
    const qui = typeof l.valeurs.nom === 'string' ? `${l.valeurs.nom} : ` : '';
    return `Non déclenchée. ${qui}${l.valeurs.motif}.`;
  }
  if (!l.declenchee) return 'Évaluée, seuil non franchi.';
  try {
    return formaterMessage({ id: l.id, regle: l.regle as never, cle: l.cle, commercial_record_id: l.commercialRecordId, valeurs: l.valeurs });
  } catch (erreur) {
    return `Message illisible : ${(erreur as Error).message}`;
  }
}

/** Page Alertes : journal des alertes et des briefs, exécutions du moteur, réglages, état de Slack. Affichage seul. */
export default async function Alertes() {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const lecteur = creerLecteurPilotageSupabase();
  const slack = lireConfigSlack(process.env);

  let journal: LigneJournal[] | null = null;
  let executions: ExecutionAlertes[] = [];
  let reglages: ReglageAlerte[] = [];
  try {
    [journal, executions, reglages] = await Promise.all([lecteur.journal(30), lecteur.executions(24), lecteur.reglages()]);
  } catch (erreur) {
    console.error(`page alertes : ${(erreur as Error).message}`);
  }

  return (
    <>
      <EnTete actif="alertes" />
      <main id="contenu">
        <h1>Alertes</h1>
        <p className="sous-titre">
          Évaluées chaque heure, heure de Paris. Aucune alerte ni brief si la collecte Airtable est en retard ; aucune alerte d’appels (premier appel tardif,
          activité en baisse) si la collecte Aircall ou Flunter est en retard.
        </p>
        {'absentes' in slack ? (
          <div className="alerte" role="status">
            <p>Envoi Slack non configuré : {slack.absentes.join(' et ')} absente(s). Les alertes restent visibles ici.</p>
          </div>
        ) : (
          <p className="note">Envoi Slack configuré : message direct à la destinataire.</p>
        )}

        <h2>Journal des 30 derniers jours</h2>
        {journal === null ? (
          <p role="alert">Journal indisponible : la base n’a pas répondu.</p>
        ) : journal.length === 0 ? (
          <p>Aucune alerte ni brief évalué sur la période.</p>
        ) : (
          <ul className="journal">
            {journal.map((l) => (
              <li key={l.id}>
                <p>
                  <strong>{REGLES[l.regle] ?? l.regle}</strong> — évaluée le {formaterDateHeureParis(new Date(l.evalueeLe))} —{' '}
                  {STATUTS[l.statutEffectif] ?? l.statutEffectif}
                  {l.erreurEnvoi ? ` (${l.erreurEnvoi})` : ''}
                </p>
                <pre className="message">{texteAlerte(l)}</pre>
              </li>
            ))}
          </ul>
        )}

        <h2>Dernières exécutions</h2>
        <ul>
          {executions.map((e) => (
            <li key={e.id}>
              {formaterDateHeureParis(new Date(e.debut))} : {e.statut}
              {e.nbCreees !== null ? `, ${e.nbCreees} évaluation(s) créée(s)` : ''}
              {e.nbEnvoyees !== null ? `, ${e.nbEnvoyees} envoi(s)` : ''}
              {e.motifs.length > 0 ? ` — ${e.motifs.join(' ; ')}` : ''}
              {e.message ? ` — ${e.message}` : ''}
            </li>
          ))}
        </ul>

        <h2>Réglages</h2>
        <p className="note">Modifiables dans la page Réglages ; chaque modification y est journalisée.</p>
        <ul>
          {reglages.map((r) => (
            <li key={r.cle}>
              {r.libelle} : {r.valeur.replace(/\.00$/, '')} {r.unite}
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
