import type { ReactNode } from 'react';

import { Etiquette, Icone } from '@/app/_composants/icones';
import { NomPersonne, TexteAvecNoms } from '@/app/_composants/nom';
import { placerBarre, type Groupe, type LignePersonne } from '@/lib/aujourdhui/journee';
import type { PlusLongTrou } from '@/lib/aujourdhui/lecteur';
import { formaterDureeHeures, formaterEuros, formaterEurosRonds, formaterHeure, formaterJour, formaterPct, formaterPctRond } from '@/lib/format/affichage';
import { CA_TOTAL } from '@/lib/constats/phrases';
import { accorder } from '@/lib/format/accords';
import type { Annuaire } from '@/lib/format/noms';

/*
 * La journée par personne : un tableau sur ordinateur, des cartes sur téléphone. Un seul des deux est
 * affiché (l'autre est en display: none, donc ignoré aussi par les lecteurs d'écran). Aucun total
 * n'est additionné ici : la ligne Équipe vient de la base.
 */
export type Bornes = { debut: string; fin: string };

const NON_LU = 'non lu';

function Barre({ p, bornes }: { p: LignePersonne; bornes: Bornes | null }) {
  const a = p.activite!;
  const { premier, dernier, trouDebut } = a.heuresBrutes;
  if (premier === null || dernier === null) return null;
  const barre = bornes === null ? null : placerBarre({ bornes, premier, dernier, trouDebut, trouSecondes: a.plusLongTrouSecondes });
  return (
    <div className="journee-barre">
      {barre && (
        <div className="barre" aria-hidden="true">
          <span className="barre-plein" style={{ left: `${barre.debut}%`, width: `${barre.largeur}%` }} />
          {barre.trou && <span className="barre-trou" style={{ left: `${barre.trou.debut}%`, width: `${barre.trou.largeur}%` }} />}
        </div>
      )}
      <p>
        <span className={p.tardif ? 'tardif' : undefined}>
          <span className="lecture">Premier appel à </span>
          {a.heurePremierAppel}
          {p.tardif && ', tardif'}
        </span>
        <span>
          <span className="lecture">, dernier à </span>
          {a.heureDernierAppel}
        </span>
      </p>
    </div>
  );
}

const sous = (texte: ReactNode) => (
  <>
    {' '}
    <small>{texte}</small>
  </>
);

function trou(p: LignePersonne): { duree: string; debut: string | null } {
  const a = p.activite;
  if (a === null) return { duree: NON_LU, debut: null };
  if (a.plusLongTrouSecondes === null) return { duree: '-', debut: null };
  return { duree: formaterDureeHeures(a.plusLongTrouSecondes), debut: a.plusLongTrouDebut };
}

const soir = (p: LignePersonne) => {
  if (p.soir === null) return { appels: NON_LU, ventes: null };
  return { appels: p.soir.appels === null ? null : accorder(p.soir.appels, 'appel', 'appels'), ventes: accorder(p.soir.ventes, 'vente', 'ventes') };
};

function CellulesAppels({ p, trouEquipe, annuaire, lePlusLong = false }: { p: LignePersonne; trouEquipe?: PlusLongTrou | null; annuaire?: Annuaire; lePlusLong?: boolean }) {
  const a = p.activite!;
  const t = trou(p);
  return (
    <>
      <td>{a.nbAppels}</td>
      <td>{formaterDureeHeures(a.dureeTotaleSecondes)}</td>
      <td>
        {a.nbDecroches}
        {a.tauxDecrochePct !== null && sous(formaterPct(a.tauxDecrochePct))}
      </td>
      <td>{a.contactsUniques}</td>
      <td>
        {trouEquipe ? formaterDureeHeures(trouEquipe.dureeSecondes) : lePlusLong ? <span className="tardif">{t.duree}</span> : t.duree}
        {trouEquipe ? sous(annuaire && trouEquipe.nom !== null ? <TexteAvecNoms texte={trouEquipe.nom} annuaire={annuaire} /> : trouEquipe.nom) : t.debut && sous(`dès ${t.debut}`)}
      </td>
    </>
  );
}

const zero = <span className="nul">0</span>;

function CellulesVentes({ p }: { p: LignePersonne }) {
  // En congé et sans aucune vente : cellules vides. Une vente faite pendant un congé reste visible.
  if (p.retour !== null && p.ca !== null && Number(p.ca.ca) === 0 && p.devis !== null && p.devis.devisEnvoyes + p.devis.devisSignes === 0) return <td colSpan={4} />;
  const s = soir(p);
  return (
    <>
      <td>
        {s.appels ?? s.ventes}
        {s.appels !== null && s.ventes !== null && sous(s.ventes)}
      </td>
      <td className={p.ca !== null && Number(p.ca.ca) === 0 ? 'nul' : 'fort'}>{p.ca === null ? NON_LU : formaterEuros(p.ca.ca)}</td>
      {p.devis === null ? (
        <>
          <td>{NON_LU}</td>
          <td>{NON_LU}</td>
        </>
      ) : (
        <>
          <td>
            {p.devis.devisEnvoyes > 0 ? p.devis.devisEnvoyes : zero}
            {p.devis.devisEnvoyes > 0 && sous(formaterEurosRonds(p.devis.montantEnvoyes))}
          </td>
          <td>
            {p.devis.devisSignes > 0 ? p.devis.devisSignes : zero}
            {p.devis.devisSignes > 0 && sous(formaterEurosRonds(p.devis.montantSignes))}
          </td>
        </>
      )}
    </>
  );
}

const enConge = <Etiquette ton="neutre" icone="pause">En congé</Etiquette>;
const sansAppel = (aujourdhui: boolean) => (
  <Etiquette ton="alerte" icone="horloge">
    {aujourdhui ? 'Sans appel aujourd’hui' : 'Sans appel ce jour-là'}
  </Etiquette>
);

/** Lu, présent, et pas un seul appel : un vrai zéro, à la différence d'un congé ou d'un appel non lu. */
const sansUnAppel = (p: LignePersonne) => p.activite !== null && p.activite.nbAppels === 0 && p.retour === null && !p.caSeulement;

/** Ce qui remplace les chiffres d'appels quand il n'y en a pas : congé, suivi du CA seulement, aucun appel. */
function raisonSansAppels(p: LignePersonne, aujourdhui: boolean): ReactNode | null {
  if (p.activite !== null && p.activite.nbAppels > 0) return null;
  if (p.retour !== null) return <>Retour {formaterJour(p.retour)}</>;
  if (p.caSeulement) return <>Suivi sur le CA seulement</>;
  if (p.activite === null) return <>Appels non lus</>;
  return sansAppel(aujourdhui);
}

type Props = { groupe: Groupe; bornes: Bornes | null; aujourdhui: boolean };

export function TableauJournee({ groupe, bornes, aujourdhui, nom, total, toutesVentes = null, trouEquipe, annuaire }: Props & { nom: string; total: string | null; toutesVentes?: string | null; trouEquipe: PlusLongTrou | null; annuaire?: Annuaire }) {
  const plage = bornes === null ? 'Journée' : `Journée, de ${formaterHeure(bornes.debut)} à ${formaterHeure(bornes.fin)}`;
  return (
    <div className="defilement tableau-large" role="region" aria-label={nom} tabIndex={0}>
      <table className="tableau-journee" aria-label={nom}>
        <thead>
          <tr>
            <th scope="col">Commercial</th>
            <th scope="col">{plage}</th>
            <th scope="col">Appels</th>
            <th scope="col">Au téléphone</th>
            <th scope="col">Décrochés</th>
            <th scope="col">Contacts joints</th>
            <th scope="col">Plus long trou</th>
            <th scope="col">Soir et week-end</th>
            <th scope="col">CA du jour</th>
            <th scope="col">Devis envoyés</th>
            <th scope="col">Devis signés</th>
          </tr>
        </thead>
        <tbody>
          {groupe.personnes.map((p) => {
            const raison = raisonSansAppels(p, aujourdhui);
            return (
              <tr key={p.cle}>
                <th scope="row">
                  <NomPersonne id={p.cle} nom={p.nom} />
                  {p.retour !== null && enConge}
                </th>
                {raison ? (
                  <>
                    <td className="raison">{raison}</td>
                    {sansUnAppel(p) ? (
                      <>
                        <td>{zero}</td>
                        <td colSpan={4} />
                      </>
                    ) : (
                      <td colSpan={5} />
                    )}
                  </>
                ) : (
                  <>
                    <td>
                      <Barre p={p} bornes={bornes} />
                    </td>
                    <CellulesAppels p={p} lePlusLong={trouEquipe !== null && p.activite?.plusLongTrouSecondes === trouEquipe.dureeSecondes} />
                  </>
                )}
                <CellulesVentes p={p} />
              </tr>
            );
          })}
        </tbody>
        {total !== null && (
          <tfoot>
            <tr>
              <th scope="row">{total}</th>
              {groupe.total.activite === null ? (
                <td className="raison" colSpan={6}>
                  Appels non lus
                </td>
              ) : (
                <>
                  <td>
                    <Barre p={groupe.total} bornes={null} />
                  </td>
                  <CellulesAppels p={groupe.total} trouEquipe={trouEquipe} annuaire={annuaire} />
                </>
              )}
              <CellulesVentes p={groupe.total} />
            </tr>
            <tr>
              <th scope="row">{CA_TOTAL}</th>
              <td colSpan={7} />
              <td className="fort">{toutesVentes === null ? NON_LU : formaterEuros(toutesVentes)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function Paire({ nom, children }: { nom: string; children: ReactNode }) {
  return (
    <div>
      <dt>{nom}</dt>
      <dd>{children}</dd>
    </div>
  );
}
const compte = (nb: number, montant: string) => (nb === 0 ? '0' : `${nb}, pour ${formaterEurosRonds(montant)}`);

const Chiffres = ({ p }: { p: LignePersonne }) => (
  <>
    <Paire nom="Appels">{p.activite!.nbAppels}</Paire>
    <Paire nom="Au téléphone">{formaterDureeHeures(p.activite!.dureeTotaleSecondes)}</Paire>
    <Paire nom="Décrochés">
      {p.activite!.nbDecroches}
      {p.activite!.tauxDecrochePct !== null && `, ${formaterPctRond(p.activite!.tauxDecrochePct)}`}
    </Paire>
  </>
);

/** L'équipe : six chiffres, tous visibles. */
function CarteTotal({ p, nom }: { p: LignePersonne; nom: string }) {
  return (
    <article className="carte carte-personne carte-total">
      <h3>
        <span>{nom}</span> <span>{p.ca === null ? NON_LU : formaterEuros(p.ca.ca)}</span>
      </h3>
      {p.activite === null && <p className="raison">Appels non lus</p>}
      <dl className="chiffres trois">
        {p.activite !== null && (
          <>
            <Chiffres p={p} />
            <Paire nom="Contacts joints">{p.activite.contactsUniques}</Paire>
          </>
        )}
        <Paire nom="Devis envoyés">{p.devis?.devisEnvoyes ?? NON_LU}</Paire>
        <Paire nom="Devis signés">{p.devis?.devisSignes ?? NON_LU}</Paire>
      </dl>
    </article>
  );
}

function Carte({ p, bornes, aujourdhui }: { p: LignePersonne; bornes: Bornes | null; aujourdhui: boolean }) {
  const raison = raisonSansAppels(p, aujourdhui);
  const a = p.activite;
  const t = trou(p);
  const s = soir(p);
  return (
    <article className="carte carte-personne">
      <h3>
        <span>
          <NomPersonne id={p.cle} nom={p.nom} />
        </span>{' '}
        {p.retour !== null && Number(p.ca?.ca ?? 0) === 0 ? enConge : <span>{p.ca === null ? NON_LU : formaterEuros(p.ca.ca)}</span>}
      </h3>
      {p.retour !== null && Number(p.ca?.ca ?? 0) !== 0 && enConge}
      {raison ? (
        <p className="raison">
          {raison}
          {p.caSeulement && p.retour === null && p.devis !== null && `. Devis : ${accorder(p.devis.devisEnvoyes, 'envoyé', 'envoyés')}, ${accorder(p.devis.devisSignes, 'signé', 'signés')}.`}
        </p>
      ) : (
        <>
          <Barre p={p} bornes={bornes} />
          <dl className="chiffres trois">
            <Chiffres p={p} />
          </dl>
          <details>
            <summary>
              Tout voir<span className="lecture"> pour {p.nom ?? 'cette personne'}</span>
              <Icone nom="bas" taille={16} trait={1.8} />
            </summary>
            <dl className="lignes">
              <Paire nom="Contacts uniques joints">{a!.contactsUniques}</Paire>
              <Paire nom="Plus long trou">
                {t.duree}
                {t.debut && `, dès ${t.debut}`}
              </Paire>
              <Paire nom="Soir et week-end">{[s.appels, s.ventes].filter((x) => x !== null).join(', ')}</Paire>
              <Paire nom="Devis envoyés">{p.devis === null ? NON_LU : compte(p.devis.devisEnvoyes, p.devis.montantEnvoyes)}</Paire>
              <Paire nom="Devis signés">{p.devis === null ? NON_LU : compte(p.devis.devisSignes, p.devis.montantSignes)}</Paire>
            </dl>
          </details>
        </>
      )}
    </article>
  );
}

export function CartesJournee({ groupe, bornes, aujourdhui, total, toutesVentes = null }: Props & { total: string | null; toutesVentes?: string | null }) {
  return (
    <div className="cartes-telephone">
      {total !== null && <CarteTotal p={groupe.total} nom={total} />}
      {total !== null && (
        <article className="carte carte-personne carte-total">
          <h3>
            <span>{CA_TOTAL}</span> <span>{toutesVentes === null ? NON_LU : formaterEuros(toutesVentes)}</span>
          </h3>
        </article>
      )}
      {groupe.personnes.map((p) => (
        <Carte key={p.cle} p={p} bornes={bornes} aujourdhui={aujourdhui} />
      ))}
    </div>
  );
}

export function LegendeBarre() {
  return (
    <p className="legende-barre">
      <span>
        <i className="repere-plein" />
        Du premier au dernier appel
      </span>
      <span>
        <i className="repere-trou" />
        Plus long trou sans appel
      </span>
    </p>
  );
}
