import Link from 'next/link';
import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { Ecart, EcartPct, Jauge, Selon } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import { NomPersonne } from '@/app/_composants/nom';
import type { Comparaison } from '@/lib/ca/lecteur';
import { CA_TOTAL } from '@/lib/constats/phrases';
import { formaterEuros, formaterEurosRonds, formaterJour, formaterPct } from '@/lib/format/affichage';
import type { LignePeriode, Periode } from '@/lib/periodes/lecteur';

import { EtiquetteStatut, lienObjectifs } from './equipe';

/*
 * Avancement par personne, semaine ou mois (C35, C37). Un tableau sur ordinateur, des cartes sur
 * téléphone, mêmes chiffres. Aucun calcul : statut, repère et écarts viennent de la base.
 */
const VIDE = '-';

/** Une comparaison en colonne, toujours là : sans référence complète, elle dit une fois quand elle le sera. */
export type ColonneComparaison = { titre: string; court: string; comparaison: Comparaison | null; aPartirDu?: string | null };

/**
 * Absente tous les jours ouvrés passés (compte de la base), ou sans statut pour cause d'absence (C37) :
 * comparer son CA n'aurait pas de sens.
 */
const absenteToutDuLong = (l: LignePeriode, joursEcoules: number) =>
  l.ligne === 'commercial' && ((joursEcoules > 0 && l.joursAbsence >= joursEcoules) || (l.congeJusquau !== null && l.statut === null && l.objectif !== null && Number(l.reperePct) > 0));

function Comparee({ comparaison, l, joursEcoules }: { comparaison: Comparaison; l: LignePeriode; joursEcoules: number }) {
  if (absenteToutDuLong(l, joursEcoules)) return null;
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
  if (l.objectif === null) return l.ligne === 'total' ? <>{VIDE}</> : <span className="attente">{sansStatut(l)}</span>;
  return (
    <>
      <Jauge a={finie ? { ...l, reperePct: null } : l} fine statut={l.statut} repere={l.ligne === 'total' ? 'repère de ce soir' : 'repère des jours terminés'} />
      {l.ligne === 'total' ? null : l.statut !== null ? <EtiquetteStatut statut={l.statut} /> : l.congeJusquau === null ? <span className="attente">{sansStatut(l)}</span> : null}
    </>
  );
}

const euros = (v: string | null) => (v === null ? VIDE : formaterEurosRonds(v));

type Props = { lignes: LignePeriode[]; periode: Periode; debut: string; finie: boolean; titre: string; explication: string; comparaisons: ColonneComparaison[]; joursEcoules: number; notes: ReactNode; calcul: ReactNode };

export function Personnes({ lignes, periode, debut, finie, titre, explication, comparaisons, joursEcoules, notes, calcul }: Props) {
  const equipe = lignes.filter((l) => l.bloc === 'equipe');
  const personnes = equipe.filter((l) => l.ligne === 'commercial');
  const rangees = [...personnes, ...equipe.filter((l) => l.ligne === 'total'), ...lignes.filter((l) => l.bloc === 'total')];
  const mois = periode === 'mois';
  const sansAucun = personnes.every((l) => l.objectif === null);
  return (
    <section className="carte carte-journee" aria-labelledby="t-personnes">
      <div className="carte-tete">
        <div>
          <h2 id="t-personnes">
            <Selon ordinateur={titre} telephone="Par commercial" />
          </h2>
          {sansAucun ? (
            <p className="note">
              Objectifs personnels pas encore disponibles pour ce mois. <Link href={lienObjectifs(debut)}>Saisir les objectifs</Link>
            </p>
          ) : (
            <p className="note hors-telephone">{explication}</p>
          )}
        </div>
      </div>
      <div className="defilement tableau-large" role="region" aria-labelledby="t-personnes" tabIndex={0}>
        <table className={`tableau-periode tableau-${periode}`}>
          <thead>
            <tr>
              <th scope="col">Commercial</th>
              <th scope="col">Avancement</th>
              {['CA', 'Objectif', 'Atteint', 'Reste', ...(mois ? ['Projection', 'Ventes', 'Panier moyen'] : []), ...comparaisons.map((c) => c.titre)].map((t) => (
                <th key={t} scope="col" className="nombre">
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rangees.map((l, i) => {
              const absente = absenteToutDuLong(l, joursEcoules);
              // Ligne de toutes les ventes : son CA et ses écarts seulement, le reste se juge sur l'équipe.
              const toutesVentes = l.bloc === 'total';
              return (
                <tr key={l.commercialRecordId ?? l.bloc} className={l.ligne === 'total' ? 'ligne-total' : undefined}>
                  <th scope="row">{toutesVentes ? CA_TOTAL : l.ligne === 'total' ? 'Équipe' : <NomPersonne id={l.commercialRecordId} nom={l.nom} />}</th>
                  <td className="avancement">
                    <Conge l={l} />
                    {!absente && <Avancement l={l} finie={finie} />}
                  </td>
                  <td className="nombre fort">{formaterEuros(l.ca)}</td>
                  <td className="nombre">{euros(l.objectif)}</td>
                  <td className="nombre">{absente ? null : l.atteintPct === null ? VIDE : formaterPct(l.atteintPct)}</td>
                  <td className="nombre">{absente ? null : euros(l.resteAFaire)}</td>
                  {mois && (
                    <>
                      <td className="nombre">{absente ? null : euros(l.projection)}</td>
                      <td className="nombre">{toutesVentes ? VIDE : absente && l.nbVentes === 0 ? null : l.nbVentes}</td>
                      <td className="nombre">{toutesVentes ? VIDE : absente && l.nbVentes === 0 ? null : euros(l.panierMoyen)}</td>
                    </>
                  )}
                  {comparaisons.map((c) =>
                    c.comparaison?.disponible ? (
                      <td key={c.titre} className="nombre">
                        <Comparee comparaison={c.comparaison} l={l} joursEcoules={joursEcoules} />
                      </td>
                    ) : (
                      // Une seule case pour toute la colonne : la raison est la même pour tout le monde.
                      i === 0 && (
                        <td key={c.titre} className="nombre indisponible" rowSpan={rangees.length}>
                          <Ecart comparaison={c.comparaison} aPartirDu={c.aPartirDu} />
                        </td>
                      )
                    ),
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="cartes-telephone">
        {personnes.map((l) =>
          l.congeJusquau !== null && Number(l.ca) === 0 ? (
            <article key={l.commercialRecordId} className="carte carte-personne">
              <h3>
                <span>
                  <NomPersonne id={l.commercialRecordId} nom={l.nom} />
                </span>{' '}
                <Etiquette ton="neutre" icone="pause">
                  En congé
                </Etiquette>
              </h3>
              <p className="raison">{l.retour === null ? `Jusqu’au ${formaterJour(l.congeJusquau)}` : `Retour ${formaterJour(l.retour)}`}</p>
            </article>
          ) : (
            <article key={l.commercialRecordId} className="carte carte-personne">
              <h3>
                <span>
                  <NomPersonne id={l.commercialRecordId} nom={l.nom} />
                </span>{' '}
                <span>{formaterEuros(l.ca)}</span>
              </h3>
              <Conge l={l} />
              <div className="avancement">
                <Avancement l={l} finie={finie} />
                {l.atteintPct !== null && l.objectif !== null && (
                  <span>
                    {formaterPct(l.atteintPct)} de {formaterEurosRonds(l.objectif)}
                  </span>
                )}
              </div>
              <dl className="chiffres trois">
                {mois ? (
                  <>
                    <div>
                      <dt>Projection</dt>
                      <dd>{euros(l.projection)}</dd>
                    </div>
                    <div>
                      <dt>Ventes</dt>
                      <dd>{l.panierMoyen === null ? l.nbVentes : `${l.nbVentes} à ${formaterEurosRonds(l.panierMoyen)}`}</dd>
                    </div>
                  </>
                ) : (
                  <div>
                    <dt>Reste</dt>
                    <dd>{euros(l.resteAFaire)}</dd>
                  </div>
                )}
                {(mois ? comparaisons.slice(0, 1) : comparaisons).map((c) => (
                  <div key={c.titre}>
                    <dt>{c.court}</dt>
                    <dd>{c.comparaison?.disponible ? <Comparee comparaison={c.comparaison} l={l} joursEcoules={joursEcoules} /> : <Ecart comparaison={c.comparaison} aPartirDu={c.aPartirDu} />}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ),
        )}
      </div>
      <div className="notes">
        {notes}
        <Calcul>
          {calcul}
          <p>Statut : CA de la personne face à la part de son objectif attendue à la fin du dernier jour ouvré terminé. La journée en cours n’est comptée dans le repère qu’une fois finie. L’équipe, elle, garde un repère qui compte aujourd’hui, comme sur KPI du jour.</p>
          <p>Aucun statut sans objectif, avant un premier jour ouvré terminé, ou pour une personne absente tous les jours terminés. Une absence ne change pas l’objectif.</p>
          <p>La limite entre « Un peu en retard » et « Décroche » se change dans la page Réglages. Objectif, reste, projection et panier moyen sont arrondis à l’euro.</p>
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
            <dt>
              <NomPersonne id={l.commercialRecordId} nom={l.nom} />
            </dt>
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
