import type { ReactNode } from 'react';

import { CarteErreur } from '@/app/_composants/carte-erreur';
import { BandeauRetard } from '@/app/_composants/constat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { NomPersonne } from '@/app/_composants/nom';
import { TetePage } from '@/app/_composants/tete';
import { exigerAcces } from '@/lib/acces/garde';
import type { ClientAReinscrire, DevisArchives, DevisEnAttente, LigneDevisEnAttente, LigneSignature, PeriodeSignature, SyntheseClients } from '@/lib/alertes/lecteur-pilotage';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { lienDevis } from '@/lib/alertes/message';
import { lienClient } from '@/lib/airtable/liens';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { phraseRetard } from '@/lib/constats/phrases';
import { accorder } from '@/lib/format/accords';
import { formaterJour, formaterDecimale, formaterEuros } from '@/lib/format/affichage';
import { creerLire } from '@/lib/lecture';
import { jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('vue devis et clients');

const BLOCS: Record<string, string> = { equipe: 'Équipe', freelances: 'Freelances', non_attribue: 'Non attribué', non_rattache: 'Non rattaché', total: 'Total' };

/** « Total équipe », « Total non attribué », « Total général ». */
const libelleTotal = (bloc: string) => (bloc === 'total' ? 'Total général' : `Total ${(BLOCS[bloc] ?? bloc).toLowerCase()}`);
const PERIODES: { cle: PeriodeSignature; libelle: string }[] = [
  { cle: 'semaine', libelle: 'Semaine en cours' },
  { cle: 'mois', libelle: 'Mois en cours' },
  { cle: '90_jours', libelle: '90 derniers jours' },
];
const MOTIFS_DEVIS: Record<string, string> = {
  sans_statut: 'sans statut (comptés nulle part)',
  signe_sans_date: 'signés sans date de signature (hors du délai moyen)',
};

function libelle(l: { ligne: string; bloc: string; commercialRecordId: string | null; nom: string | null }): ReactNode {
  return l.ligne === 'commercial' ? <NomPersonne id={l.commercialRecordId} nom={l.nom} /> : libelleTotal(l.bloc);
}
/** À qui est un devis ou un client ; sans personne, le bloc où il est compté. */
const aQui = (d: { bloc: string; commercialRecordId: string | null; nom: string | null }) => (d.nom === null ? (BLOCS[d.bloc] ?? d.bloc) : <NomPersonne id={d.commercialRecordId} nom={d.nom} />);

function TableauDevis({ lignes }: { lignes: LigneDevisEnAttente[] }) {
  return (
    <div className="defilement" role="region" aria-labelledby="t-devis" tabIndex={0}>
      <table>
        <caption id="t-devis">Devis envoyés et pas encore signés, par commercial, sans les devis trop anciens (archivés)</caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col" className="nombre">Devis</th>
            <th scope="col" className="nombre">Montant</th>
            <th scope="col" className="nombre">Ancienneté moyenne</th>
            <th scope="col" className="nombre">Plus ancien</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i} className={l.ligne === 'total' ? 'ligne-total' : undefined}>
              <th scope="row">{libelle(l)}</th>
              <td className="nombre">{l.nbDevis}</td>
              <td className="nombre">{formaterEuros(l.montant)}</td>
              <td className="nombre">{l.ancienneteMoyenneJours === null ? '-' : `${formaterDecimale(l.ancienneteMoyenneJours)} j`}</td>
              <td className="nombre">{l.ancienneteMaxJours === null ? '-' : `${l.ancienneteMaxJours} j`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Devis archivés (C33), repliés : consultables, mais plus à relancer. */
function Archives({ archives }: { archives: DevisArchives }) {
  if (archives.nb === 0) return <p className="note">Aucun devis archivé.</p>;
  return (
    <details>
      <summary>
        Devis archivés ({archives.nb}), pour {formaterEuros(archives.montant)}
      </summary>
      <p className="note">
        Devis envoyés depuis plus de {accorder(archives.seuilJours, 'jour', 'jours')} et jamais signés. Ils ne comptent plus dans les devis en attente ni dans les
        relances, mais restent dans les devis créés et le taux de signature. Le délai se change dans la page Réglages.
      </p>
      <ul>
        {archives.liste.map((d) => (
          <li key={d.devisRecordId}>
            {aQui(d)} : {formaterEuros(d.montant)}, créé le {formaterJour(d.creeLe)}, il y a {accorder(d.ancienneteJours, 'jour', 'jours')},{' '}
            <a href={lienDevis(d.devisRecordId)} target="_blank" rel="noreferrer" className="lien-ouvrir">
              ouvrir dans Airtable
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

function TableauSignature({ lignes, id }: { lignes: LigneSignature[]; id: string }) {
  const premiere = lignes[0];
  return (
    <div className="defilement" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>
          {PERIODES.find((p) => p.cle === premiere?.periode)?.libelle}
          {premiere ? ` : devis créés du ${formaterJour(premiere.debut)} au ${formaterJour(premiere.fin)}` : ''}
        </caption>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col" className="nombre">Créés</th>
            <th scope="col" className="nombre">Signés</th>
            <th scope="col" className="nombre">Taux de signature</th>
            <th scope="col" className="nombre">Délai moyen</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => (
            <tr key={i} className={l.ligne === 'total' ? 'ligne-total' : undefined}>
              <th scope="row">{libelle(l)}</th>
              <td className="nombre">{l.nbCrees}</td>
              <td className="nombre">{l.nbSignes}</td>
              <td className="nombre">{l.tauxPct === null ? 'pas de devis' : `${formaterDecimale(l.tauxPct)} %`}</td>
              <td className="nombre">{l.delaiMoyenJours === null ? '-' : `${formaterDecimale(l.delaiMoyenJours)} j`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Clients({ synthese, liste }: { synthese: SyntheseClients; liste: ClientAReinscrire[] }) {
  if (!synthese.disponible) {
    return (
      <div className="alerte" role="status">
        <p>Liste en attente : la règle de réinscription n’a pas pu être vérifiée dans Airtable.</p>
      </div>
    );
  }
  const annee = synthese.anneeReference;
  return (
    <>
      <div className="defilement" role="region" aria-labelledby="t-clients" tabIndex={0}>
        <table>
          <caption id="t-clients">
            Clients {annee} (avec des inscriptions en {annee}) pas encore réinscrits en {annee + 1}
          </caption>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col" className="nombre">Clients {annee}</th>
              <th scope="col" className="nombre">Réinscrits</th>
              <th scope="col" className="nombre">À réinscrire</th>
              <th scope="col" className="nombre">Inscriptions {annee} à réinscrire</th>
            </tr>
          </thead>
          <tbody>
            {synthese.lignes.map((l, i) => (
              <tr key={i} className={l.ligne === 'total' ? 'ligne-total' : undefined}>
                <th scope="row">{libelle(l)}</th>
                <td className="nombre">{l.nbClients}</td>
                <td className="nombre">{l.nbReinscrits}</td>
                <td className="nombre">{l.nbAReinscrire}</td>
                <td className="nombre">{formaterEuros(l.montantReference)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {liste.length === 0 ? <p className="note">Aucun client à réinscrire.</p> : <details>
        <summary>Liste d’action ({accorder(liste.length, 'client', 'clients')}) : lien vers la fiche Airtable, sans donnée de santé</summary>
        <div className="defilement" role="region" aria-label="Liste des clients à réinscrire" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Commercial</th>
                <th scope="col">Fiche</th>
                <th scope="col" className="nombre">Inscriptions {annee}</th>
              </tr>
            </thead>
            <tbody>
              {liste.map((c) => (
                <tr key={c.clientRecordId}>
                  <td>{aQui(c)}</td>
                  <td>
                    <a href={lienClient(c.clientRecordId)} target="_blank" rel="noreferrer" className="lien-ouvrir">
                      Ouvrir dans Airtable
                    </a>
                  </td>
                  <td className="nombre">{formaterEuros(c.montantReference)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>}
    </>
  );
}

/** Vue détaillée du lot 5 : devis en attente, taux de signature (C16), clients à réinscrire (C17). Affichage seul. */
export default async function DevisClients() {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const lecteur = creerLecteurPilotageSupabase();

  const [enAttente, archives, signatures, reinscriptions, fraicheur] = await Promise.all([
    lire('devis', () => Promise.all([lecteur.devisEnAttente(), lecteur.listeDevisEnAttente(), lecteur.anomaliesDevis()])),
    lire('devis archivés', () => lecteur.devisArchives()),
    lire('signature', () => Promise.all(PERIODES.map((p) => lecteur.signature(p.cle)))),
    lire('clients', () => Promise.all([lecteur.clientsAReinscrire(), lecteur.listeClientsAReinscrire()])),
    lire('mises à jour', () => creerLecteurAujourdhuiSupabase().fraicheur()),
  ]);
  const horsLigne = enAttente === null && archives === null && signatures === null && reinscriptions === null;
  const tete = <TetePage titre={titreEcran('devis-clients')} precision={null} fraicheur={fraicheur} retour="/plus" fraicheurTelephone={false} horsLigne={horsLigne} />;
  if (horsLigne) {
    return (
      <>
        <EnTete actif="devis-clients" />
        <main id="contenu" className="aujourdhui">
          {tete}
          <CarteErreur action="/devis-clients" jour={null} />
        </main>
      </>
    );
  }

  const [devis, listeDevis, anomalies]: [LigneDevisEnAttente[] | null, DevisEnAttente[], { motif: string; nb: number }[]] = enAttente ?? [null, [], []];
  const [clients, listeClients]: [SyntheseClients | null, ClientAReinscrire[]] = reinscriptions ?? [null, []];
  if (clients?.disponible === false) console.error(`vue devis et clients, règle non vérifiée : ${clients.motif}`);
  // Aucun appel sur cet écran : un retard des seuls appels n'y change rien.
  const retard = fraicheur?.some((f) => f.enRetard && f.donnee !== 'appels') ? phraseRetard(fraicheur, jourParis(new Date())) : null;
  const indisponible = <p role="alert">Chiffres non lus : la base n’a pas répondu. Réessayez dans quelques minutes.</p>;

  return (
    <>
      <EnTete actif="devis-clients" />
      <main id="contenu">
        {tete}
        {retard !== null && <BandeauRetard phrase={retard} action="/devis-clients" />}
        <p className="sous-titre">Données Airtable, heure de Paris. Équipe, freelances et non attribué sont séparés.</p>

        <h2>Devis en attente</h2>
        {devis === null ? (
          indisponible
        ) : (
          <>
            {listeDevis.length === 0 ? <p className="note">Aucun devis en attente.</p> : <TableauDevis lignes={devis} />}
            {anomalies.some((a) => a.nb > 0) && (
              <div className="alerte" role="status">
                <ul>
                  {anomalies
                    .filter((a) => a.nb > 0)
                    .map((a) => (
                      <li key={a.motif}>
                        Devis {MOTIFS_DEVIS[a.motif] ?? 'à vérifier'} : {a.nb}
                      </li>
                    ))}
                </ul>
              </div>
            )}
            {listeDevis.length > 0 && <details>
              <summary>Devis en attente ({listeDevis.length}), du plus ancien au plus récent</summary>
              <ul>
                {listeDevis.map((d) => (
                  <li key={d.devisRecordId}>
                    {aQui(d)} : {formaterEuros(d.montant)}, {accorder(d.ancienneteJours, 'jour', 'jours')},{' '}
                    <a href={lienDevis(d.devisRecordId)} target="_blank" rel="noreferrer" className="lien-ouvrir">
                      ouvrir dans Airtable
                    </a>
                  </li>
                ))}
              </ul>
            </details>}
          </>
        )}

        {archives === null ? <p role="alert">Devis archivés non lus : la base n’a pas répondu.</p> : <Archives archives={archives} />}

        <h2>Taux de signature et délai moyen</h2>
        <p className="note">Parmi les devis créés dans la période, signés ÷ créés. Délai en jours calendaires.</p>
        {signatures === null ? indisponible : signatures.map((s, i) => <TableauSignature key={PERIODES[i]!.cle} id={`t-sig-${i}`} lignes={s} />)}

        <h2>Clients à réinscrire</h2>
        {clients === null ? indisponible : <Clients synthese={clients} liste={listeClients} />}
      </main>
    </>
  );
}
