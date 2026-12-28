import type { ReactNode } from 'react';

import { exigerAcces } from '@/lib/acces/garde';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { causeLisible } from '@/lib/alertes/controle-brief';
import { regrouperJournal, type JournalRegroupe } from '@/lib/alertes/journal';
import type { ControleBrief, ExecutionAlertes, ReglageAlerte } from '@/lib/alertes/lecteur-pilotage';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { lireConfigControleBrief, lireConfigSlack } from '@/lib/env/serveur';
import { accorder } from '@/lib/format/accords';
import { formaterHeure, formaterInstant, formaterJour } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';
import { afficherValeurReglage } from '@/lib/reglages/affichage';

export const dynamic = 'force-dynamic';

const JOURS_JOURNAL = 30;
const NB_EXECUTIONS = 24;

function texteExecution(e: ExecutionAlertes): string {
  const debut = `Passage du ${formaterInstant(new Date(e.debut))}`;
  if (e.statut === 'en_cours') return `${debut} : en cours`;
  // Le message d'un échec est technique : il reste en base et dans les journaux du serveur.
  if (e.statut !== 'succes') return `${debut} : échec, à signaler à l’équipe technique`;
  const morceaux = [
    accorder(e.nbCreees ?? 0, 'évaluation', 'évaluations'),
    accorder(e.nbEnvoyees ?? 0, 'envoi', 'envois'),
    ...e.motifs.map((m) => motifLisible(m)),
    ...(e.message ? [motifLisible(e.message)] : []),
  ];
  return `${debut} : ${morceaux.join(' ; ')}`;
}

const SANS_CONTROLE: Record<string, string> = {
  week_end: 'week-end',
  jour_ferie: 'jour férié',
  brief_plus_tard: 'brief réglé plus tard dans la matinée',
};
const MESSAGE_CONTROLE: Record<string, string> = {
  non_configure: 'message non configuré',
  envoi_en_cours: 'envoi du message coupé avant la fin',
  envoye: 'message envoyé',
  echec: 'échec de l’envoi du message',
};

function texteControle(c: ControleBrief): string {
  const debut = `Contrôle du ${formaterJour(c.jour)}`;
  if (c.briefParti === null) return `${debut} : pas de contrôle, ${SANS_CONTROLE[c.motifNonControle ?? ''] ?? 'motif inconnu'}`;
  if (c.briefParti) return `${debut} : brief parti`;
  return `${debut} : brief non parti, ${causeLisible(c.cause)} ; ${MESSAGE_CONTROLE[c.statutEnvoi] ?? 'message non suivi'}`;
}

/** Contrôle du brief à 10 h 30 (lot 9.5) : son état et ses derniers passages. `null` : lecture impossible. */
function ControlesBrief({ controles, configure }: { controles: ControleBrief[] | null; configure: boolean }) {
  return (
    <>
      <h3>Contrôle du brief à {formaterHeure('10:30')}</h3>
      <p className="note">
        État : {configure ? 'configuré' : 'non configuré'}. Si le brief n’est pas parti, l’équipe technique est prévenue sur Slack.
      </p>
      {controles === null ? (
        <p role="alert">Contrôles indisponibles : la base n’a pas répondu.</p>
      ) : controles.length === 0 ? (
        <p className="note">Aucun contrôle pour l’instant.</p>
      ) : (
        <ul>
          {controles.map((c) => (
            <li key={c.jour}>{texteControle(c)}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Détail replié : évaluations sans alerte, briefs non partis, stock de devis du départ, passages du moteur, contrôles du brief. */
function Details({ journal, executions, controles }: { journal: JournalRegroupe; executions: ExecutionAlertes[]; controles: ReactNode }) {
  return (
    <details>
      <summary>Détail des évaluations</summary>
      {journal.stockDevis > 0 && (
        <p className="note">
          {accorder(journal.stockDevis, 'devis déjà ancien', 'devis déjà anciens')} à la mise en service des alertes : jamais envoyé
          {journal.stockDevis > 1 ? 's' : ''}, à suivre dans la page Devis.
        </p>
      )}
      {journal.details.length === 0 ? (
        <p className="note">Aucune autre évaluation sur la période.</p>
      ) : (
        <ul className="journal">
          {journal.details.map((d) => (
            <li key={d.id}>
              <p>
                <strong>{d.titre}</strong> : {d.statut}
              </p>
              <pre className="message">{d.texte}</pre>
            </li>
          ))}
        </ul>
      )}
      <h3>Derniers passages</h3>
      <ul>
        {executions.map((e) => (
          <li key={e.id}>{texteExecution(e)}</li>
        ))}
      </ul>
      {controles}
    </details>
  );
}

/** Page Alertes : les messages tels que la directrice commerciale les a reçus, le détail replié, les réglages. Affichage seul. */
export default async function Alertes() {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const lecteur = creerLecteurPilotageSupabase();
  const slack = lireConfigSlack(process.env);

  let journal: JournalRegroupe | null = null;
  let executions: ExecutionAlertes[] = [];
  let reglages: ReglageAlerte[] = [];
  try {
    const [lignes, passages, valeurs] = await Promise.all([lecteur.journal(JOURS_JOURNAL), lecteur.executions(NB_EXECUTIONS), lecteur.reglages()]);
    journal = regrouperJournal(lignes);
    executions = passages;
    reglages = valeurs;
  } catch (erreur) {
    console.error(`page alertes : ${(erreur as Error).message}`);
  }

  // Lecture à part : sans elle, le reste de la page s'affiche quand même.
  let controles: ControleBrief[] | null = null;
  try {
    controles = await lecteur.controlesBrief();
  } catch (erreur) {
    console.error(`page alertes, contrôles du brief : ${(erreur as Error).message}`);
  }
  const supervision = !('absentes' in lireConfigControleBrief(process.env));

  return (
    <>
      <EnTete actif="alertes" />
      <main id="contenu">
        <h1>{titreEcran('alertes')}</h1>
        <p className="sous-titre">
          Évaluées chaque heure, heure de Paris. Aucune alerte ni brief si la collecte Airtable est en retard ; aucune alerte d’appels (premier appel tardif,
          activité en baisse) si la collecte Aircall ou Flunter est en retard.
        </p>
        {'absentes' in slack ? (
          <div className="alerte" role="status">
            <p>L’envoi sur Slack n’est pas branché. Les alertes restent visibles ici.</p>
          </div>
        ) : (
          <p className="note">Les messages partent sur Slack, en message direct à la destinataire.</p>
        )}

        <h2>Messages des {JOURS_JOURNAL} derniers jours</h2>
        {journal === null ? (
          <p role="alert">Journal indisponible : la base n’a pas répondu.</p>
        ) : (
          <>
            {journal.messages.length === 0 ? (
              <p>Aucun message sur la période.</p>
            ) : (
              <ul className="journal">
                {journal.messages.map((m) => (
                  <li key={m.id}>
                    <p>
                      <strong>{m.titre}</strong> : {m.statut}
                    </p>
                    <pre className="message">{m.contenu}</pre>
                    {m.devis.length > 0 && (
                      <>
                        <p className="note">Devis comptés dans ce brief :</p>
                        <ul>
                          {m.devis.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Details journal={journal} executions={executions} controles={<ControlesBrief controles={controles} configure={supervision} />} />
          </>
        )}

        <h2>Réglages</h2>
        <p className="note">Modifiables dans la page Réglages ; chaque modification y est journalisée.</p>
        <ul>
          {reglages.map((r) => (
            <li key={r.cle}>
              {r.libelle} : {afficherValeurReglage(r.valeur, r.unite)}
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
