import Link from 'next/link';
import type { ReactNode } from 'react';

import { Icone } from '@/app/_composants/icones';
import type { Avancement } from '@/lib/aujourdhui/lecteur';
import type { LignePersonne } from '@/lib/aujourdhui/journee';
import type { Comparaison, LigneCa } from '@/lib/ca/lecteur';
import { accorder } from '@/lib/format/accords';
import { formaterDecimale, formaterEcartPct, formaterEuros, formaterJour } from '@/lib/format/affichage';

import { Calcul } from './calcul';

/* Cartes de synthèse. Affichage seul : la largeur d'une jauge est le pourcentage rendu par la base. */

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** « CA de décembre », « CA d’avril ». */
export function titreMois(debut: string): string {
  const mois = MOIS.format(new Date(`${debut}T12:00:00Z`));
  return `CA ${/^[ao]/.test(mois) ? 'd’' : 'de '}${mois}`;
}

function Jauge({ a, fine = false }: { a: Avancement; fine?: boolean }) {
  if (a.atteintPct === null) return null;
  const repere = a.reperePct === null ? '' : `, repère de ce soir : ${formaterDecimale(a.reperePct)} %`;
  return (
    <div className={fine ? 'jauge jauge-fine' : 'jauge'} role="img" aria-label={`${formaterDecimale(a.atteintPct)} % de l’objectif atteint${repere}`}>
      <span className="jauge-plein" style={{ width: `${Math.min(100, Math.max(0, Number(a.atteintPct)))}%` }} />
      {a.reperePct !== null && <span className="jauge-repere" style={{ left: `${Number(a.reperePct)}%` }} />}
    </div>
  );
}

/** Écart avec une période passée, ou la raison de son absence : jamais un pourcentage sur une référence incomplète. */
function Ecart({ comparaison: c }: { comparaison: Comparaison | null }) {
  if (c === null) return <b className="attente">non lu</b>;
  const pct = c.lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total')?.ecartPct ?? null;
  if (pct !== null) {
    const n = Number(pct);
    return (
      <b className={n > 0 ? 'hausse' : n < 0 ? 'baisse' : undefined}>
        {n !== 0 && <Icone nom={n > 0 ? 'hausse' : 'baisse'} taille={12} trait={2.6} />}
        {formaterEcartPct(pct)}
      </b>
    );
  }
  if (c.motif === 'reference_non_couverte' && c.couverture !== null) {
    const [annee, reste] = [Number(c.couverture.slice(0, 4)), c.couverture.slice(4)];
    return <b className="attente">Disponible à partir de {MOIS_ANNEE.format(new Date(`${annee + 1}${reste}T12:00:00Z`))}</b>;
  }
  if (c.motif === 'aucun_jour_ecoule') return <b className="attente">Après le premier jour ouvré terminé</b>;
  return <b className="attente">Pas de période comparable</b>;
}

function Chiffre({ nom, children }: { nom: string; children: ReactNode }) {
  return (
    <div>
      <dt>{nom}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const projection = (a: Avancement) =>
  a.projection !== null ? formaterEuros(a.projection) : <span className="attente">{a.projectionDisponibleLe ? `À partir du ${formaterJour(a.projectionDisponibleLe)}` : 'Pas encore disponible'}</span>;

export function CarteSemaine({ a, precedente, anDernier }: { a: Avancement; precedente: Comparaison | null; anDernier: Comparaison | null }) {
  const feries = a.feries.map((f) => `${formaterJour(f.jour)} férié`).join(', ');
  return (
    <section className="carte carte-semaine" aria-labelledby="t-semaine">
      <div className="carte-tete">
        <h2 id="t-semaine">CA de la semaine</h2>
        <Link href="/semaine">Voir la semaine</Link>
      </div>
      <p className="grand">
        <strong>{formaterEuros(a.caEquipe)}</strong>{' '}
        <span>{a.objectif === null ? 'Objectif pas encore saisi' : `sur ${formaterEuros(a.objectif)}${a.atteintPct === null ? '' : `, soit ${formaterDecimale(a.atteintPct)} %`}`}</span>
      </p>
      <Jauge a={a} />
      {a.atteintPct !== null && a.reperePct !== null && (
        <p className="legende-jauge">
          Trait noir : où l’on devrait être ce soir, {accorder(a.joursOuvresEcoules, 'jour ouvré', 'jours ouvrés')} sur {a.joursOuvres}
          {feries && ` (${feries})`}
        </p>
      )}
      <dl className="chiffres">
        {a.depassement !== null && Number(a.depassement) > 0 ? (
          <Chiffre nom="Au-dessus de l’objectif">{formaterEuros(a.depassement)}</Chiffre>
        ) : (
          <Chiffre nom="Reste à faire">{a.resteAFaire === null ? '-' : formaterEuros(a.resteAFaire)}</Chiffre>
        )}
        <Chiffre nom="Projection">{projection(a)}</Chiffre>
        <Chiffre nom="Semaine précédente">
          <Ecart comparaison={precedente} />
        </Chiffre>
        <Chiffre nom="An dernier">
          <Ecart comparaison={anDernier} />
        </Chiffre>
      </dl>
      <Calcul>
        <p>CA net de l’équipe depuis lundi : inscriptions moins désinscriptions, à leur date de comptabilisation. Les freelances n’y sont pas.</p>
        <p>Trait noir : part des jours ouvrés passés, aujourd’hui compris. Les jours ouvrés vont du lundi au vendredi, hors jours fériés.</p>
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        <p>Semaine précédente et an dernier : mêmes jours ouvrés terminés des deux côtés, sans la journée en cours.</p>
      </Calcul>
    </section>
  );
}

const pour = (nb: number, montant: string) => (nb === 0 ? '0' : `${nb}, pour ${formaterEuros(montant)}`);

export function CarteJour({ jour, total, precedent, titre }: { jour: string; total: LignePersonne; precedent: { jour: string; caEquipe: string } | null; titre: string }) {
  return (
    <section className="carte carte-jour" aria-labelledby="t-jour">
      <h2 id="t-jour">{titre}</h2>
      <p className="grand moyen">
        <strong>{total.ca === null ? 'non lu' : formaterEuros(total.ca.ca)}</strong>
      </p>
      <dl className="lignes">
        <div>
          <dt>
            {precedent === null ? (
              'Jour ouvré précédent'
            ) : (
              <Link className="majuscule" href={{ pathname: '/', query: { jour: precedent.jour } }} aria-label={`Voir la journée du ${formaterJour(precedent.jour)}`}>
                {formaterJour(precedent.jour)}
              </Link>
            )}
          </dt>
          <dd>{precedent === null ? 'non lu' : formaterEuros(precedent.caEquipe)}</dd>
        </div>
        <div>
          <dt>Devis signés</dt>
          <dd>{total.devis === null ? 'non lu' : pour(total.devis.devisSignes, total.devis.montantSignes)}</dd>
        </div>
        <div>
          <dt>Devis envoyés</dt>
          <dd>{total.devis === null ? 'non lu' : pour(total.devis.devisEnvoyes, total.devis.montantEnvoyes)}</dd>
        </div>
      </dl>
      <Calcul>
        <p>CA net de l’équipe daté du {formaterJour(jour)}, freelances non compris, comparé au jour ouvré précédent en entier.</p>
        <p>Devis envoyés : devis créés ce jour-là. Devis signés : devis dont la signature est datée de ce jour-là, même créés avant.</p>
      </Calcul>
    </section>
  );
}

export function CarteMois({ a }: { a: Avancement }) {
  return (
    <section className="carte carte-mois" aria-labelledby="t-mois">
      <div className="carte-tete">
        <h2 id="t-mois">{titreMois(a.debut)}</h2>
        <Link href="/mois">Voir le mois</Link>
      </div>
      <p className="grand moyen">
        <strong>{formaterEuros(a.caEquipe)}</strong>
      </p>
      <Jauge a={a} fine />
      <dl className="lignes">
        <div>
          <dt>Objectif</dt>
          <dd>{a.objectif === null ? <span className="attente">pas encore disponible</span> : formaterEuros(a.objectif)}</dd>
        </div>
        {a.atteintPct !== null && (
          <div>
            <dt>Atteint</dt>
            <dd>
              {formaterDecimale(a.atteintPct)} %{a.reperePct !== null && `, repère ${formaterDecimale(a.reperePct)} %`}
            </dd>
          </div>
        )}
        <div>
          <dt>Projection</dt>
          <dd>{projection(a)}</dd>
        </div>
      </dl>
      <Calcul>
        <p>CA net de l’équipe depuis le premier du mois, freelances non compris.</p>
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        {a.objectif === null && <p>Les objectifs du mois ne sont pas encore saisis dans l’outil.</p>}
      </Calcul>
    </section>
  );
}

/** Le reste du CA du jour, pour que le total se retrouve dans Airtable. */
export function HorsEquipe({ lignes }: { lignes: readonly LigneCa[] }) {
  const ca = (bloc: LigneCa['bloc']) => {
    const l = lignes.find((x) => x.bloc === bloc && x.ligne === 'total');
    return l ? formaterEuros(l.ca) : 'non lu';
  };
  return (
    <dl className="lignes">
        <div>
          <dt>Équipe</dt>
          <dd>{ca('equipe')}</dd>
        </div>
        <div>
          <dt>Freelances</dt>
          <dd>{ca('freelances')}</dd>
        </div>
        <div>
          <dt>Non attribué : Direct DPC, ancien commercial, nom inconnu ou personne non suivie ici</dt>
          <dd>{ca('non_attribue')}</dd>
        </div>
        <div>
          <dt>En attente : commercial pas encore renseigné, rattaché la nuit suivante</dt>
          <dd>{ca('en_attente')}</dd>
        </div>
        <div>
          <dt>
            <b>Total du jour</b>
          </dt>
          <dd>{ca('total')}</dd>
        </div>
      </dl>
  );
}
