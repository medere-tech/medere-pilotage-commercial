import Link from 'next/link';
import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { EcartPct, Jauge } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import type { Comparaison } from '@/lib/ca/lecteur';
import { formaterDecimale, formaterEuros, formaterJour } from '@/lib/format/affichage';
import type { LignePeriode, Periode } from '@/lib/periodes/lecteur';

import { EtiquetteStatut, lienObjectifs } from './equipe';

/*
 * Avancement par personne, semaine ou mois (C35, C37). Un tableau sur ordinateur, des cartes sur
 * téléphone, mêmes chiffres. Aucun calcul : statut, repère et écarts viennent de la base.
 */
const VIDE = '-';

/** Une comparaison affichée en colonne. Sans référence complète, pas de colonne : la raison est dite une fois, sous le tableau. */
export type ColonneComparaison = { titre: string; comparaison: Comparaison | null };

/**
 * Absente tous les jours ouvrés passés (compte de la base), ou sans statut pour cause d'absence (C37) :
 * comparer son CA n'aurait pas de sens.
 */
const absenteToutDuLong = (l: LignePeriode, joursEcoules: number) =>
  l.ligne === 'commercial' && ((joursEcoules > 0 && l.joursAbsence >= joursEcoules) || (l.congeJusquau !== null && l.statut === null && l.objectif !== null && Number(l.reperePct) > 0));

function Comparee({ comparaison, l, joursEcoules }: { comparaison: Comparaison; l: LignePeriode; joursEcoules: number }) {
  if (absenteToutDuLong(l, joursEcoules)) return <span className="attente">Absence</span>;
  const x = comparaison.lignes.find((y) => y.bloc === l.bloc && y.ligne === l.ligne && y.commercialRecordId === l.commercialRecordId);
  if (!x || x.caReference === null) return <>{VIDE}</>;
  return x.ecartPct === null ? <span className="attente">{Number(x.caReference) === 0 ? 'Aucun CA alors' : 'CA négatif alors'}</span> : <EcartPct pct={x.ecartPct} />;
}

/** Pourquoi cette personne n'a pas de statut. */
function sansStatut(l: LignePeriode): string {
  if (l.objectif === null) return 'Objectif pas encore disponible';
  if (Number(l.reperePct) === 0) return 'Après un premier jour ouvré terminé';
  return 'Absence tous les jours terminés';
}

const Conge = ({ l }: { l: LignePeriode }) => (l.congeJusquau === null ? null : <Etiquette ton="neutre" icone="pause">{`En congé jusqu’au ${formaterJour(l.congeJusquau)}`}</Etiquette>);

function Avancement({ l, finie }: { l: LignePeriode; finie: boolean }) {
  return (
    <>
      <Jauge a={finie ? { ...l, reperePct: null } : l} fine statut={l.statut} repere={l.ligne === 'total' ? 'repère de ce soir' : 'repère des jours terminés'} />
      {l.statut !== null ? <EtiquetteStatut statut={l.statut} /> : l.congeJusquau === null || l.objectif === null ? <span className="attente">{sansStatut(l)}</span> : null}
    </>
  );
}

const euros = (v: string | null) => (v === null ? VIDE : formaterEuros(v));

export function Personnes({ lignes, periode, debut, finie, titre, comparaisons, joursEcoules, notes }: { lignes: LignePeriode[]; periode: Periode; debut: string; finie: boolean; titre: string; comparaisons: ColonneComparaison[]; joursEcoules: number; notes: ReactNode }) {
  const equipe = lignes.filter((l) => l.bloc === 'equipe');
  const personnes = equipe.filter((l) => l.ligne === 'commercial');
  const mois = periode === 'mois';
  const avecObjectif = equipe.some((l) => l.objectif !== null);
  const sansAucun = personnes.every((l) => l.objectif === null);
  const colonnes = comparaisons.filter((c): c is ColonneComparaison & { comparaison: Comparaison } => c.comparaison?.disponible === true);
  const ventes = mois
    ? [
        { titre: 'Projection', valeur: (l: LignePeriode) => euros(l.projection) },
        { titre: 'Ventes', valeur: (l: LignePeriode) => String(l.nbVentes) },
        { titre: 'Panier moyen', valeur: (l: LignePeriode) => euros(l.panierMoyen) },
      ]
    : [];
  return (
    <section className="carte carte-journee" aria-labelledby="t-personnes">
      <div className="carte-tete">
        <div>
          <h2 id="t-personnes">{titre}</h2>
          <p className="note">
            {sansAucun ? (
              <>
                Objectifs personnels pas encore disponibles pour ce mois. <Link href={lienObjectifs(debut)}>Saisir les objectifs</Link>
              </>
            ) : (
              <>
                {!mois && 'Objectif du mois ramené aux jours ouvrés de la semaine. '}
                {!finie && 'Trait noir : où en être, jours ouvrés terminés seulement.'}
              </>
            )}
          </p>
        </div>
      </div>
      <div className="defilement tableau-large" role="region" aria-labelledby="t-personnes" tabIndex={0}>
        <table className="tableau-periode">
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              {avecObjectif && <th scope="col">Avancement</th>}
              <th scope="col" className="nombre">CA</th>
              {avecObjectif && (
                <>
                  <th scope="col" className="nombre">Objectif</th>
                  <th scope="col" className="nombre">Atteint</th>
                  <th scope="col" className="nombre">Reste</th>
                </>
              )}
              {[...ventes, ...colonnes].map((c) => (
                <th key={c.titre} scope="col" className="nombre">
                  {c.titre}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...personnes, ...equipe.filter((l) => l.ligne === 'total')].map((l) => (
              <tr key={l.commercialRecordId ?? 'total'} className={l.ligne === 'total' ? 'ligne-total' : undefined}>
                <th scope="row">
                  {l.ligne === 'total' ? 'Équipe' : (l.nom ?? 'Sans nom')}
                  <Conge l={l} />
                  {l.retour !== null && <small> Retour {formaterJour(l.retour)}</small>}
                </th>
                {avecObjectif && (
                  <td className="avancement">
                    <Avancement l={l} finie={finie} />
                  </td>
                )}
                <td className="nombre fort">{formaterEuros(l.ca)}</td>
                {avecObjectif && (
                  <>
                    <td className="nombre">{euros(l.objectif)}</td>
                    <td className="nombre">{l.atteintPct === null ? VIDE : `${formaterDecimale(l.atteintPct)} %`}</td>
                    <td className="nombre">{euros(l.resteAFaire)}</td>
                  </>
                )}
                {ventes.map((c) => (
                  <td key={c.titre} className="nombre">
                    {c.valeur(l)}
                  </td>
                ))}
                {colonnes.map((c) => (
                  <td key={c.titre} className="nombre">
                    <Comparee comparaison={c.comparaison} l={l} joursEcoules={joursEcoules} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cartes-telephone">
        {personnes.map((l) => (
          <article key={l.commercialRecordId} className="carte carte-personne">
            <h3>
              <span>{l.nom ?? 'Sans nom'}</span>{' '}
              <span>{formaterEuros(l.ca)}</span>
            </h3>
            <Conge l={l} />
            {l.retour !== null && <p className="raison">Retour {formaterJour(l.retour)}</p>}
            {avecObjectif && (
              <div className="avancement">
                <Avancement l={l} finie={finie} />
                {l.atteintPct !== null && l.objectif !== null && (
                  <span>
                    {formaterDecimale(l.atteintPct)} % de {formaterEuros(l.objectif)}
                  </span>
                )}
              </div>
            )}
            <dl className="chiffres trois">
              {l.resteAFaire !== null && (
                <div>
                  <dt>Reste</dt>
                  <dd>{formaterEuros(l.resteAFaire)}</dd>
                </div>
              )}
              {ventes.map((c) => (
                <div key={c.titre}>
                  <dt>{c.titre}</dt>
                  <dd>{c.valeur(l)}</dd>
                </div>
              ))}
              {colonnes.map((c) => (
                <div key={c.titre}>
                  <dt>{c.titre}</dt>
                  <dd>
                    <Comparee comparaison={c.comparaison} l={l} joursEcoules={joursEcoules} />
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
      <div className="notes">
        {notes}
        <Calcul>
          <p>Statut : CA de la personne face à la part de son objectif attendue à la fin du dernier jour ouvré terminé. La journée en cours n’est comptée dans le repère qu’une fois finie. L’équipe, elle, garde un repère qui compte aujourd’hui, comme sur KPI du jour.</p>
          <p>Aucun statut sans objectif, avant un premier jour ouvré terminé, ou pour une personne absente tous les jours terminés. Une absence ne change pas l’objectif.</p>
          <p>La limite entre « Un peu en retard » et « Décroche » se change dans la page Réglages.</p>
        </Calcul>
      </div>
    </section>
  );
}

/** Freelances : suivis à part, sans objectif ni statut. */
export function Freelances({ lignes }: { lignes: LignePeriode[] }) {
  const personnes = lignes.filter((l) => l.bloc === 'freelances' && l.ligne === 'commercial');
  if (personnes.length === 0) return null;
  return (
    <section className="carte" aria-labelledby="t-freelances">
      <div className="carte-tete">
        <h2 id="t-freelances">Freelances</h2>
        <p className="note">Suivis à part, non comptés dans le CA de l’équipe</p>
      </div>
      <dl className="lignes lignes-freelances">
        {personnes.map((l) => (
          <div key={l.commercialRecordId}>
            <dt>{l.nom ?? 'Sans nom'}</dt>
            <dd>
              {formaterEuros(l.ca)}{' '}
              {l.nbVentes > 0 && <small>{l.nbVentes > 1 ? `${l.nbVentes} ventes` : '1 vente'}</small>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
