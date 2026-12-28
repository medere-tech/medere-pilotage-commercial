import type { ReactNode } from 'react';

import { Selon } from '@/app/_composants/chiffres';
import { Etiquette, Icone } from '@/app/_composants/icones';
import { Pagination } from '@/app/_composants/pagination';
import { NonLu } from '@/app/_vue-detaillee/commun';
import { lienClient } from '@/lib/airtable/liens';
import type { SyntheseClients } from '@/lib/alertes/lecteur-pilotage';
import { lienDevis } from '@/lib/alertes/message';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour } from '@/lib/format/affichage';
import { dernierAppel } from '@/lib/kpi/clients-affiches';
import type { ClientPage, DevisPage, PersonneSuivie } from '@/lib/kpi/lecteur-kpi';

/* Listes de la fiche : seulement les devis et les clients de la personne, seulement la page affichée. Aucun nom, téléphone ni email de client (ADR-006). */

type Page = { page: number; adresse: (page: number) => string };

function CarteListe({ id, ancre, titre, note, children }: { id: string; ancre: string; titre: ReactNode; note: string; children: ReactNode }) {
  return (
    <section className="carte carte-journee carte-liste" aria-labelledby={id} id={ancre}>
      <div className="carte-tete">
        <div>
          <h2 id={id}>{titre}</h2>
          <p className="note">{note}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

const TITRE_DEVIS = 'Devis à relancer';
const titreClients = (annee: number | null) => {
  const clients = annee === null ? 'Clients' : `Clients de ${annee}`;
  return <Selon ordinateur={`${clients} pas encore réinscrits`} telephone={`${clients} à réinscrire`} />;
};

export const DevisAttente = () => (
  <CarteListe id="t-relances" ancre="devis" titre={TITRE_DEVIS} note="Lecture en cours.">
    <div className="squelette squelette-liste" aria-hidden="true" />
  </CarteListe>
);
export const ClientsAttente = () => (
  <CarteListe id="t-reinscrire" ancre="clients" titre={titreClients(null)} note="Lecture en cours.">
    <div className="squelette squelette-liste" aria-hidden="true" />
  </CarteListe>
);

/** Une page demandée au-delà de la fin : la liste a pu raccourcir depuis. */
const PageAbsente = ({ adresse }: { adresse: (page: number) => string }) => (
  <p className="notes" role="status">
    Cette page n’existe pas ou n’existe plus.{' '}
    <a href={adresse(1)} className="lien-carte">
      Revenir à la première page
    </a>
  </p>
);

const Ouvrir = ({ href, quoi }: { href: string; quoi: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className="lien-fiche">
    Ouvrir<span className="lecture"> {quoi} dans Airtable, nouvel onglet</span>
    <Icone nom="sortie" taille={14} />
  </a>
);

/** Une ligne sur téléphone : toute la ligne se touche. */
const Rangee = ({ href, nom, detail, montant }: { href: string; nom: string; detail: ReactNode; montant: string }) => (
  <li>
    <a href={href} target="_blank" rel="noreferrer">
      <span>
        {nom}{' '}
        <span className="note">{detail}</span>
      </span>
      <b>
        {montant}
        <span className="lecture">, ouvrir dans Airtable, nouvel onglet</span>
        <Icone nom="sortie" taille={16} />
      </b>
    </a>
  </li>
);

/** Devis à relancer (C33, C55), du plus ancien au plus récent. */
export async function DevisARelancer({ lecture, delai, page, adresse }: Page & { lecture: Promise<{ total: number; montantTotal: string; lignes: DevisPage[] } | null>; delai: Promise<string | null> }) {
  const [d, jours] = await Promise.all([lecture, delai]);
  const depuis = jours === null ? 'Sans signature depuis trop longtemps' : `Sans signature depuis plus de ${jours} jours`;
  if (d === null) {
    return (
      <CarteListe id="t-relances" ancre="devis" titre={TITRE_DEVIS} note={`${depuis}.`}>
        <div className="notes">
          <NonLu quoi="Devis à relancer non lus" />
        </div>
      </CarteListe>
    );
  }
  if (d.lignes.length === 0) {
    return (
      <CarteListe id="t-relances" ancre="devis" titre={TITRE_DEVIS} note={`${depuis}.`}>
        {page > 1 ? <PageAbsente adresse={adresse} /> : <p className="notes">Aucun devis à relancer.</p>}
      </CarteListe>
    );
  }
  const age = (l: DevisPage) => (
    <Etiquette ton={l.tresAncien ? 'erreur' : 'alerte'} icone={l.tresAncien ? 'attention' : 'horloge'}>
      {accorder(l.ancienneteJours, 'jour', 'jours')}
    </Etiquette>
  );
  return (
    <CarteListe id="t-relances" ancre="devis" titre={TITRE_DEVIS} note={`${accorder(d.total, 'devis', 'devis')}, ${formaterEuros(d.montantTotal)}. ${depuis}. Sans nom affiché.`}>
      <div className="defilement tableau-large" role="region" aria-labelledby="t-relances" tabIndex={0}>
        <table className="tableau-liste tableau-fiche">
          <thead>
            <tr>
              <th scope="col">Créé le</th>
              <th scope="col">Montant</th>
              <th scope="col">Ancienneté</th>
              <th scope="col">Fiche</th>
            </tr>
          </thead>
          <tbody>
            {d.lignes.map((l) => (
              <tr key={l.devisRecordId}>
                <th scope="row">
                  {formaterJour(l.creeLe)}{' '}
                  <span className="note">Devis n° {l.rang}</span>
                </th>
                <td>{formaterEuros(l.montant)}</td>
                <td>{age(l)}</td>
                <td>
                  <Ouvrir href={lienDevis(l.devisRecordId)} quoi={`le devis n° ${l.rang}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rangees hors-ordinateur">
        {d.lignes.map((l) => (
          <Rangee key={l.devisRecordId} href={lienDevis(l.devisRecordId)} nom={`Devis du ${formaterJour(l.creeLe)}`} detail={age(l)} montant={formaterEuros(l.montant)} />
        ))}
      </ul>
      <Pagination nom="devis à relancer" unite="Devis" page={page} total={d.total} adresse={adresse} />
    </CarteListe>
  );
}

/** Clients de l'année écoulée à réinscrire (C46), du plus gros montant au plus petit. */
export async function ClientsAReinscrire({ lecture, synthese, personne, page, adresse }: Page & { lecture: Promise<{ total: number; lignes: ClientPage[] } | null>; synthese: Promise<SyntheseClients | null>; personne: PersonneSuivie }) {
  const [d, s] = await Promise.all([lecture, synthese]);
  const annee = s?.disponible ? s.anneeReference : null;
  const siens = s?.disponible ? s.lignes.find((l) => l.commercialRecordId === personne.commercialRecordId) : undefined;
  const carte = (note: string, contenu: ReactNode) => (
    <CarteListe id="t-reinscrire" ancre="clients" titre={titreClients(annee)} note={note}>
      {contenu}
    </CarteListe>
  );
  if (s !== null && !s.disponible) return carte('Situation d’aujourd’hui.', <p className="notes">Clients à réinscrire non disponibles : la règle n’a pas pu être vérifiée dans Airtable.</p>);
  if (d === null) {
    return carte(
      'Situation d’aujourd’hui.',
      <div className="notes">
        <NonLu quoi="Clients à réinscrire non lus" />
      </div>,
    );
  }
  if (d.lignes.length === 0) return carte('Situation d’aujourd’hui.', page > 1 ? <PageAbsente adresse={adresse} /> : <p className="notes">Aucun client à réinscrire.</p>);
  const suivi = !personne.caSeulement;
  return carte(
    `${accorder(d.total, 'client', 'clients')}${siens && annee !== null ? `, ${formaterEuros(siens.montantReference)} en ${annee}` : ''}. Sans nom affiché.`,
    <>
      <div className="defilement tableau-large" role="region" aria-labelledby="t-reinscrire" tabIndex={0}>
        <table className="tableau-liste tableau-fiche">
          <thead>
            <tr>
              <th scope="col">Client</th>
              <th scope="col">{annee === null ? 'Montant' : `Montant ${annee}`}</th>
              <th scope="col">Dernier appel</th>
              <th scope="col">Fiche</th>
            </tr>
          </thead>
          <tbody>
            {d.lignes.map((c) => (
              <tr key={c.clientRecordId}>
                <th scope="row">
                  {c.specialite ?? 'Spécialité non renseignée'}{' '}
                  <span className="note">Client n° {c.rang}</span>
                </th>
                <td>{formaterEuros(c.montantReference)}</td>
                <td>{dernierAppel(c, suivi)}</td>
                <td>
                  <Ouvrir href={lienClient(c.clientRecordId)} quoi={`la fiche du client n° ${c.rang}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="rangees hors-ordinateur">
        {d.lignes.map((c) => (
          <Rangee key={c.clientRecordId} href={lienClient(c.clientRecordId)} nom={c.specialite ?? 'Spécialité non renseignée'} detail={`Dernier appel : ${dernierAppel(c, suivi).toLowerCase()}`} montant={formaterEuros(c.montantReference)} />
        ))}
      </ul>
      <Pagination nom="clients à réinscrire" unite="Clients" page={page} total={d.total} adresse={adresse} />
    </>,
  );
}
