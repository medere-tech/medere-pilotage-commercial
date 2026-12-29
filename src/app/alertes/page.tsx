import Link from 'next/link';
import type { ReactNode } from 'react';

import { CarteErreur } from '@/app/_composants/carte-erreur';
import { EcartPct } from '@/app/_composants/chiffres';
import { BandeauRetard, Constat } from '@/app/_composants/constat';
import { Etiquette, Icone } from '@/app/_composants/icones';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { TexteAvecNoms } from '@/app/_composants/nom';
import { Pagination } from '@/app/_composants/pagination';
import { TetePage } from '@/app/_composants/tete';
import { exigerAcces } from '@/lib/acces/garde';
import { listerJours, regrouperJournal, type AlerteMontree, type BriefMontre, type JourDeBrief } from '@/lib/alertes/journal';
import type { LigneJournal } from '@/lib/alertes/lecteur-pilotage';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { formaterMessage } from '@/lib/alertes/message';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { phraseRetard } from '@/lib/constats/phrases';
import { caDuBrief, detailBrief, majuscule, phraseAlerte, phraseConstatAlertes, texteEnvoi } from '@/lib/constats/phrases-alertes';
import { lireConfigControleBrief, lireConfigSlack } from '@/lib/env/serveur';
import { accorder } from '@/lib/format/accords';
import { formaterHeure, formaterInstant, formaterJour } from '@/lib/format/affichage';
import { creerAnnuaire, nomsCourts, type Annuaire } from '@/lib/format/noms';
import { lireNumeroPage, nbPages, TAILLE_PAGE } from '@/lib/kpi/pagination';
import { creerLire } from '@/lib/lecture';
import { valeurFormulaire } from '@/lib/reglages/validation';
import { decalerJour, heureParis, jourParis } from '@/lib/temps/paris';

import { ControlesBrief, Details } from './details';

export const dynamic = 'force-dynamic';

const JOURS_JOURNAL = 30;
const NB_EXECUTIONS = 24;
/** Jours montrés d'emblée, comme dans la maquette ; les autres se déplient. */
const JOURS_MONTRES = 7;
const lire = creerLire('page alertes');

type Parametres = Record<string, string | string[] | undefined>;
type Court = (nom: string) => string;

const TONS = { urgent: ['erreur', 'attention', 'Urgent'], a_relancer: ['alerte', 'horloge', 'À relancer'] } as const;

/** Une ligne du journal illisible se signale à sa place, sans emporter la page. */
function lisible<T>(cle: string, texte: () => T): T | null {
  try {
    return texte();
  } catch (erreur) {
    console.error(`page alertes, ${cle} : ${(erreur as Error).message}`);
    return null;
  }
}
const ILLISIBLE = { niveau: 'urgent', titre: 'Alerte illisible', detail: 'À signaler à l’équipe technique' } as const;
const textesAlerte = (a: AlerteMontree, court: Court) => lisible(`alerte ${a.cle}`, () => phraseAlerte(a, court)) ?? ILLISIBLE;

/** Où agir : la fiche de la personne, ou les devis. Une alerte d'équipe n'a pas de lien. */
function LienAlerte({ alerte: a, court, forme }: { alerte: AlerteMontree; court: Court; forme: 'action' | 'ouvrir' }) {
  const classe = forme === 'ouvrir' ? 'lien-ouvrir' : undefined;
  if (a.commercialRecordId !== null) {
    return (
      <Link href={{ pathname: '/commerciaux', query: { commercial: a.commercialRecordId } }} className={classe}>
        {forme === 'action' ? 'Préparer un point' : 'Ouvrir'}
        {a.nom !== null && <span className="lecture">{forme === 'action' ? ` avec ${court(a.nom)}` : ` la fiche de ${court(a.nom)}`}</span>}
      </Link>
    );
  }
  if (a.regle !== 'devis_franchis') return null;
  return (
    <Link href="/devis-clients" className={classe}>
      {forme === 'action' ? 'Voir les devis' : 'Ouvrir'}
      {forme === 'ouvrir' && <span className="lecture"> les devis</span>}
    </Link>
  );
}

function Aujourdhui({ alertes, vide, court, annuaire }: { alertes: AlerteMontree[]; vide: string; court: Court; annuaire: Annuaire }) {
  return (
    <section className="carte a-traiter alertes-du-jour" aria-labelledby="t-du-jour">
      <div className="carte-tete">
        <h2 id="t-du-jour">Aujourd’hui</h2>
        <Link href="/reglages#alertes">Modifier les seuils</Link>
      </div>
      {alertes.length === 0 ? (
        <p className="vide">{vide}</p>
      ) : (
        <ul>
          {alertes.map((a) => {
            const p = textesAlerte(a, court);
            const [ton, icone, mot] = TONS[p.niveau];
            const envoi = a.envoi.le !== null ? formaterHeure(heureParis(new Date(a.envoi.le))) : texteEnvoi(a.envoi, undefined, true).court;
            const agir = a.commercialRecordId !== null || a.regle === 'devis_franchis';
            return (
              <li key={a.cle} className={agir ? 'avec-lien' : undefined}>
                <Etiquette ton={ton} icone={icone}>
                  {mot}
                </Etiquette>
                <div>
                  <b>
                    <TexteAvecNoms texte={p.titre} annuaire={annuaire} />
                  </b>{' '}
                  <span className="note hors-telephone">
                    <TexteAvecNoms texte={p.detail} annuaire={annuaire} />
                  </span>{' '}
                  <span className="note hors-ordinateur">
                    {envoi}. <TexteAvecNoms texte={p.detail} annuaire={annuaire} />
                  </span>
                </div>
                <span className="note heure-envoi hors-telephone">{envoi}</span>
                {agir && <LienAlerte alerte={a} court={court} forme="action" />}
                {agir && <Icone nom="droite" taille={18} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function LigneJour({ jour, brief, choisi }: JourDeBrief & { choisi: boolean }) {
  const nom = <b>{majuscule(formaterJour(jour))}</b>;
  if (brief === null) {
    return (
      <li>
        <div>
          <span>
            {nom} <span className="note">Pas de brief ce jour-là</span>
          </span>
        </div>
      </li>
    );
  }
  const ca = lisible(`brief du ${jour}`, () => caDuBrief(brief.valeurs));
  const alertes = brief.nbAlertes === 0 ? 'Aucune alerte' : accorder(brief.nbAlertes, 'alerte', 'alertes');
  const { titre } = texteEnvoi(brief.envoi);
  return (
    <li>
      <Link href={{ pathname: '/alertes', query: { brief: jour }, hash: 'brief' }} aria-current={choisi ? 'true' : undefined}>
        <span>
          {nom} <span className="note">{alertes}</span> {titre !== null && <span className="note">{majuscule(titre.replace(/^Brief /, ''))}</span>}
        </span>{' '}
        <span>
          <b>{ca?.ca ?? 'Non disponible'}</b>{' '}
          <span className="note">{ca?.dernierJourOuvre === false ? 'veille' : 'dernier jour ouvré'}</span>
        </span>
      </Link>
    </li>
  );
}

function ListeBriefs({ jours, choisi }: { jours: JourDeBrief[]; choisi: string | null }) {
  const liste = (js: JourDeBrief[]) => (
    <ul>
      {js.map((j) => (
        <LigneJour key={j.jour} {...j} choisi={j.jour === choisi} />
      ))}
    </ul>
  );
  const anciens = jours.slice(JOURS_MONTRES);
  return (
    <section className="carte liste-briefs" aria-labelledby="t-briefs">
      <h2 id="t-briefs">Briefs du matin</h2>
      {jours.length === 0 ? (
        <p className="vide">Aucun brief sur les {JOURS_JOURNAL} derniers jours.</p>
      ) : (
        <>
          {liste(jours.slice(0, JOURS_MONTRES))}
          {anciens.length > 0 && (
            <details open={anciens.some((j) => j.jour === choisi)}>
              <summary>Briefs plus anciens</summary>
              {liste(anciens)}
            </details>
          )}
        </>
      )}
    </section>
  );
}

const Ligne = ({ nom, children }: { nom: string; children: ReactNode }) => (
  <div>
    <dt>{nom}</dt>
    <dd>{children}</dd>
  </div>
);

/** Un brief tel qu'il est inscrit au journal : rien n'est recalculé. */
function Brief({ brief, court, annuaire }: { brief: BriefMontre; court: Court; annuaire: Annuaire }) {
  const envoi = texteEnvoi(brief.envoi);
  const d = lisible(`brief du ${brief.jour}`, () => detailBrief(brief.valeurs, court));
  const message = lisible(`message du ${brief.jour}`, () => formaterMessage({ id: 0, regle: 'brief_matin', cle: brief.jour, commercial_record_id: null, valeurs: brief.valeurs }));
  return (
    <section className="carte brief" aria-labelledby="brief">
      <div className="carte-tete">
        <h2 id="brief">Brief du {formaterJour(brief.jour)}</h2>
        {envoi.titre === null && (
          <Etiquette ton={brief.envoi.statut === 'envoye' ? 'succes' : 'neutre'} icone={brief.envoi.statut === 'envoye' ? 'coche' : 'horloge'}>
            {envoi.court}
          </Etiquette>
        )}
      </div>
      {envoi.titre !== null && (
        <div className="brief-non-recu">
          <Icone nom="attention" trait={2} />
          <p>
            <b>{envoi.titre}</b> <span>{envoi.raison}</span>
          </p>
        </div>
      )}
      {d === null ? (
        <p role="alert">Brief illisible : à signaler à l’équipe technique.</p>
      ) : (
        <>
          <p className="brief-phrase">
            {majuscule(d.quand)}
            {'\u00a0'}: {d.ca === null ? 'CA non disponible.' : <><em>{d.ca}</em> de CA.</>}
          </p>
          <div className="brief-partie">
            <h3>Semaine à date</h3>
            <dl className="lignes">
              <Ligne nom="CA">
                {d.semaine.ca} sur {d.semaine.objectif}
              </Ligne>
              <Ligne nom="Reste à faire">{d.semaine.reste}</Ligne>
              <Ligne nom="Projection">
                {d.semaine.projection ?? <span className="attente">{d.semaine.projectionLe === null ? 'Après un premier jour ouvré terminé' : `Disponible ${d.semaine.projectionLe}`}</span>}
              </Ligne>
              <Ligne nom="Face à la semaine précédente">
                {d.comparaison.pct !== null && <EcartPct pct={d.comparaison.pct} />} <span className="attente">{d.comparaison.texte}</span>
              </Ligne>
            </dl>
          </div>
          <div className="brief-partie">
            <h3>Devis en attente</h3>
            <p>{d.devis}</p>
            {d.franchis !== null && <p className="note">{d.franchis}</p>}
          </div>
          {d.activite !== null && (
            <>
              <div className="brief-partie">
                <h3>Activité du {d.activite.jour ?? 'dernier jour ouvré'}</h3>
                {d.activite.nonVerifiee !== null ? (
                  <p>Alertes d’appels non vérifiées : {d.activite.nonVerifiee}</p>
                ) : (
                  <p>
                    <TexteAvecNoms texte={d.activite.sansAppel.length === 0 ? 'Personne sans appel' : `Sans appel : ${d.activite.sansAppel.join(', ')}`} annuaire={annuaire} />
                  </p>
                )}
              </div>
              <div className="brief-partie">
                <h3>Absents</h3>
                {d.activite.absents.length === 0 ? (
                  <p>Personne</p>
                ) : (
                  <ul>
                    {d.activite.absents.map((a) => (
                      <li key={a}>
                        <TexteAvecNoms texte={a} annuaire={annuaire} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </>
      )}
      <div className="brief-partie">
        <h3>Alertes du jour</h3>
        {brief.alertes.length === 0 ? (
          <p>Aucune alerte</p>
        ) : (
          <ul className="brief-alertes">
            {brief.alertes.map((a) => {
              const p = textesAlerte(a, court);
              const [ton, icone] = TONS[p.niveau];
              return (
                <li key={a.cle}>
                  <span className={`ton-${ton}`}>
                    <Icone nom={icone} taille={16} trait={2} />
                  </span>
                  <span>
                    <TexteAvecNoms texte={p.titre} annuaire={annuaire} />{' '}
                    <span className="note">
                      <TexteAvecNoms texte={p.detail} annuaire={annuaire} />
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {message !== null && (
        <details className="brief-partie">
          <summary>Texte du message Slack</summary>
          <p className="note">Les chiffres sont ceux inscrits au moment du brief. La formulation est celle d’aujourd’hui : elle a pu changer depuis.</p>
          <pre className="message">{message}</pre>
        </details>
      )}
    </section>
  );
}

function AlertesPassees({ alertes, page, brief, court, annuaire }: { alertes: AlerteMontree[]; page: number; brief: string | null; court: Court; annuaire: Annuaire }) {
  const courante = Math.min(page, Math.max(1, nbPages(alertes.length)));
  const lignes = alertes.slice((courante - 1) * TAILLE_PAGE, courante * TAILLE_PAGE).map((a) => ({
    a,
    ...textesAlerte(a, court),
    quand: a.envoi.le !== null ? majuscule(formaterInstant(new Date(a.envoi.le))) : `${majuscule(formaterJour(a.jour))}, ${texteEnvoi(a.envoi, undefined, true).court.replace(/^[EN]/, (l) => l.toLowerCase())}`,
  }));
  return (
    <section className="carte alertes-passees" aria-labelledby="t-passees">
      <h2 id="t-passees">Alertes passées</h2>
      <p className="note">Chaque alerte est envoyée une seule fois. Vous la retrouvez ensuite ici pendant {JOURS_JOURNAL} jours.</p>
      {lignes.length === 0 ? (
        <p className="vide">Aucune alerte sur les {JOURS_JOURNAL} derniers jours.</p>
      ) : (
        <>
          <div className="defilement hors-telephone">
            <table aria-labelledby="t-passees">
              <thead>
                <tr>
                  <th scope="col">Envoyée</th>
                  <th scope="col">Alerte</th>
                  <th scope="col">Détail</th>
                  <th scope="col">Voir</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map((l) => (
                  <tr key={l.a.cle}>
                    <td>{l.quand}</td>
                    <th scope="row">
                      <TexteAvecNoms texte={l.titre} annuaire={annuaire} />
                    </th>
                    <td>
                      <TexteAvecNoms texte={l.detail} annuaire={annuaire} />
                    </td>
                    <td>
                      <LienAlerte alerte={l.a} court={court} forme="ouvrir" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="hors-ordinateur">
            {lignes.map((l) => (
              <li key={l.a.cle}>
                <b>
                  <TexteAvecNoms texte={l.titre} annuaire={annuaire} />
                </b>{' '}
                <span className="note">
                  {l.quand}. <TexteAvecNoms texte={l.detail} annuaire={annuaire} />
                </span>
              </li>
            ))}
          </ul>
          <Pagination nom="alertes passées" unite="Alertes" page={courante} total={alertes.length} adresse={(n) => `/alertes?${brief === null ? '' : `brief=${brief}&`}page=${n}#t-passees`} />
        </>
      )}
    </section>
  );
}

/** Toutes les personnes du journal : deux personnes au même prénom gardent leur nom entier, même si une seule a une alerte. */
function personnesDuJournal(lignes: Pick<LigneJournal, 'commercialRecordId' | 'valeurs'>[]): { id: string | null; nom: string }[] {
  const texte = (x: unknown) => (typeof x === 'string' ? x : null);
  return lignes.flatMap(({ commercialRecordId, valeurs: v }) => {
    const a = (v.activite ?? {}) as Record<string, unknown>;
    const inscrites = [a.en_conge, a.sans_appel].flatMap((l) => (Array.isArray(l) ? (l as Record<string, unknown>[]) : []));
    return [{ id: commercialRecordId, nom: texte(v.nom) }, ...inscrites.map((p) => ({ id: texte(p.commercial_record_id), nom: texte(p.nom) }))].flatMap(({ id, nom }) => (nom === null ? [] : [{ id, nom }]));
  });
}

/** Page Alertes (maquette) : alertes du jour, briefs du matin, alertes passées, lus au journal. Affichage seul. */
export default async function Alertes({ searchParams }: { searchParams: Promise<Parametres> }) {
  // Contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const parametres = await searchParams;
  const lecteur = creerLecteurPilotageSupabase();
  const maintenant = new Date();
  const jour = jourParis(maintenant);

  const [lignes, fraicheur, ouvres, reglages, executions, controles] = await Promise.all([
    lire('journal', () => lecteur.journal(JOURS_JOURNAL)),
    lire('mises à jour', () => creerLecteurAujourdhuiSupabase().fraicheur()),
    lire('jours ouvrés', () => lecteur.joursOuvres(decalerJour(jour, -JOURS_JOURNAL), jour)),
    lire('réglages', () => lecteur.reglages()),
    lire('passages', () => lecteur.executions(NB_EXECUTIONS)),
    lire('contrôles du brief', () => lecteur.controlesBrief()),
  ]);
  const tete = <TetePage titre={titreEcran('alertes')} precision={formaterJour(jour)} fraicheur={fraicheur} retour="/plus" fraicheurTelephone={false} horsLigne={lignes === null} />;

  if (lignes === null) {
    return (
      <>
        <EnTete actif="alertes" />
        <main id="contenu" className="aujourdhui">
          {tete}
          <CarteErreur action="/alertes" jour={null} />
        </main>
      </>
    );
  }

  const heure = (cle: string) => {
    const r = reglages?.find((x) => x.cle === cle);
    return r === undefined ? null : valeurFormulaire(r);
  };
  const fin = heure('heure_fin_brief_matin');
  const fenetrePassee = fin !== null && heureParis(maintenant) >= fin;
  const journal = regrouperJournal(lignes, jour);
  const personnes = personnesDuJournal(lignes);
  const court = nomsCourts(personnes.map((p) => p.nom));
  const annuaire = creerAnnuaire(personnes, court);
  const retard = fraicheur === null ? null : phraseRetard(fraicheur, jour);
  const jours = listerJours(journal.briefs, ouvres, jour, fenetrePassee);
  const demande = journal.briefs.find((b) => b.jour === parametres.brief) ?? null;
  const brief = demande ?? journal.briefs[0] ?? null;
  const constat = phraseConstatAlertes(
    { alertes: journal.aujourdhui, briefDuJour: journal.briefs.find((b) => b.jour === jour) ?? null, jourOuvre: ouvres === null ? null : ouvres.includes(jour), heureBrief: heure('heure_brief_matin'), fenetrePassee },
    court,
  );

  return (
    <>
      <EnTete actif="alertes" />
      <main id="contenu" className="aujourdhui">
        {tete}
        {retard !== null && <BandeauRetard phrase={retard} action="/alertes" champs={demande === null ? {} : { brief: demande.jour }} />}
        <Constat phrase={constat} annuaire={annuaire} />
        {'absentes' in lireConfigSlack(process.env) && (
          <div className="alerte" role="status">
            <p>L’envoi sur Slack n’est pas branché. Les alertes restent visibles ici.</p>
          </div>
        )}
        <Aujourdhui alertes={journal.aujourdhui} vide={constat.suite ?? constat.titre} court={court} annuaire={annuaire} />
        <div className="briefs">
          <ListeBriefs jours={jours} choisi={brief?.jour ?? null} />
          {brief !== null && <Brief brief={brief} court={court} annuaire={annuaire} />}
        </div>
        <AlertesPassees alertes={journal.passees} page={lireNumeroPage(parametres.page)} brief={demande?.jour ?? null} court={court} annuaire={annuaire} />
        <Details
          journal={journal}
          executions={executions}
          controles={<ControlesBrief controles={controles} configure={!('absentes' in lireConfigControleBrief(process.env))} />}
        />
      </main>
    </>
  );
}
