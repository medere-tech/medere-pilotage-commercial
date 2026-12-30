import Link from 'next/link';

import { CalculTotal, Chiffre, DeuxCa, Ecart, EcartTotal, Jauge, projection, totalCompare } from '@/app/_composants/chiffres';
import type { Avancement, JourPrecedent } from '@/lib/aujourdhui/lecteur';
import type { LignePersonne } from '@/lib/aujourdhui/journee';
import type { Comparaison, LigneCa } from '@/lib/ca/lecteur';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterEurosRonds, formaterJour, formaterPct } from '@/lib/format/affichage';

import { Calcul } from './calcul';

/* Cartes de synthèse. Affichage seul : la largeur d'une jauge est le pourcentage rendu par la base. */

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });

/** « CA de décembre », « CA d’avril ». */
export function titreMois(debut: string): string {
  const mois = MOIS.format(new Date(`${debut}T12:00:00Z`));
  return `CA ${/^[ao]/.test(mois) ? 'd’' : 'de '}${mois}`;
}

export function CarteSemaine({ a, total, precedente, anDernier }: { a: Avancement; total: string | null; precedente: Comparaison | null; anDernier: Comparaison | null }) {
  const [avantTotal, n1Total] = [totalCompare(precedente), totalCompare(anDernier)];
  const feries = a.feries.map((f) => `${formaterJour(f.jour)} férié`).join(', ');
  return (
    <section className="carte carte-semaine" aria-labelledby="t-semaine">
      <div className="carte-tete">
        <h2 id="t-semaine">CA de la semaine</h2>
        <Link href="/semaine">Voir la semaine</Link>
      </div>
      <DeuxCa equipe={formaterEuros(a.caEquipe)} total={total === null ? null : formaterEuros(total)}>
        <span>
          {a.objectif === null ? 'Objectif pas encore saisi' : `sur ${formaterEurosRonds(a.objectif)}`}
          {a.objectif !== null && a.atteintPct !== null && <span className="hors-telephone">, soit {formaterPct(a.atteintPct)}</span>}
        </span>
      </DeuxCa>
      <Jauge a={a} />
      {a.atteintPct !== null && a.reperePct !== null && (
        <p className="legende-jauge">
          Trait noir : <span className="hors-telephone">où l’on devrait être ce soir</span>
          <span className="hors-ordinateur">repère à ce soir</span>, {accorder(a.joursOuvresEcoules, 'jour ouvré', 'jours ouvrés')} sur {a.joursOuvres}
          {feries && <span className="hors-telephone"> ({feries})</span>}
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
        {avantTotal && (
          <Chiffre nom="Semaine précédente, CA total">
            <EcartTotal pct={avantTotal.ecartPct} />
          </Chiffre>
        )}
        <Chiffre nom="An dernier">
          <Ecart comparaison={anDernier} />
        </Chiffre>
        {n1Total && (
          <Chiffre nom="An dernier, CA total">
            <EcartTotal pct={n1Total.ecartPct} />
          </Chiffre>
        )}
      </dl>
      <Calcul>
        <p>CA net de l’équipe depuis lundi : inscriptions moins désinscriptions, à leur date de comptabilisation. Les freelances n’y sont pas.</p>
        <CalculTotal />
        <p>Trait noir : part des jours ouvrés passés, aujourd’hui compris. Les jours ouvrés vont du lundi au vendredi, hors jours fériés.</p>
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        <p>Semaine précédente et an dernier : mêmes jours ouvrés terminés des deux côtés, sans la journée en cours.</p>
      </Calcul>
    </section>
  );
}

const pour = (nb: number, montant: string) => (nb === 0 ? '0' : `${nb}, pour ${formaterEuros(montant)}`);

export function CarteJour({ jour, total, toutesVentes, precedent, titre, seule = false }: { jour: string; total: LignePersonne; toutesVentes: string | null; precedent: JourPrecedent | null; titre: string; seule?: boolean }) {
  return (
    <section className="carte carte-jour" aria-labelledby="t-jour">
      <h2 id="t-jour">{titre}</h2>
      <DeuxCa moyen equipe={total.ca === null ? 'non lu' : formaterEuros(total.ca.ca)} total={toutesVentes === null ? null : formaterEuros(toutesVentes)} />
      {!seule && <p className="note hors-ordinateur">{total.devis === null ? 'Devis signés non lus' : accorder(total.devis.devisSignes, 'devis signé', 'devis signés')}</p>}
      <dl className={seule ? 'lignes' : 'lignes hors-telephone'}>
        <div>
          <dt>
            {precedent === null ? 'Jour ouvré précédent' : <span className="majuscule">{formaterJour(precedent.jour)}</span>}
          </dt>
          <dd>{precedent === null ? 'non lu' : formaterEuros(precedent.caEquipe)}</dd>
        </div>
        {precedent !== null && (
          <div>
            <dt>
              <span className="majuscule">{formaterJour(precedent.jour)}</span>, CA total
            </dt>
            <dd>{formaterEuros(precedent.caTotal)}</dd>
          </div>
        )}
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
        <CalculTotal />
        <p>Devis envoyés : devis créés ce jour-là. Devis signés : devis dont la signature est datée de ce jour-là, même créés avant.</p>
      </Calcul>
    </section>
  );
}

/** Sur téléphone, le mois est arrondi à l'euro. */
const Montant = ({ m }: { m: string }) => (
  <>
    <span className="hors-telephone">{formaterEuros(m)}</span>
    <span className="hors-ordinateur">{formaterEurosRonds(m)}</span>
  </>
);

export function CarteMois({ a, total }: { a: Avancement; total: string | null }) {
  return (
    <section className="carte carte-mois" aria-labelledby="t-mois">
      <div className="carte-tete">
        <h2 id="t-mois">{titreMois(a.debut)}</h2>
        <Link href="/mois">Voir le mois</Link>
      </div>
      <DeuxCa moyen equipe={<Montant m={a.caEquipe} />} total={total === null ? null : <Montant m={total} />} />
      <p className="note hors-ordinateur">{a.atteintPct === null ? 'Objectif pas encore disponible' : `${formaterPct(a.atteintPct)} de l’objectif`}</p>
      <div className="hors-telephone">
        <Jauge a={a} fine />
      </div>
      <dl className="lignes hors-telephone">
        <div>
          <dt>Objectif</dt>
          <dd>{a.objectif === null ? <span className="attente">pas encore disponible</span> : formaterEurosRonds(a.objectif)}</dd>
        </div>
        {a.atteintPct !== null && (
          <div>
            <dt>Atteint</dt>
            <dd>
              {formaterPct(a.atteintPct)}
              {a.reperePct !== null && `, repère ${formaterPct(a.reperePct)}`}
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
        <CalculTotal />
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        {a.objectif === null && <p>Les objectifs du mois ne sont pas encore saisis dans l’outil.</p>}
      </Calcul>
    </section>
  );
}

/** Le reste du CA de la période, pour que le total se retrouve dans Airtable. */
export function HorsEquipe({ lignes, total }: { lignes: readonly Pick<LigneCa, 'bloc' | 'ligne' | 'ca'>[]; total: string }) {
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
            <b>{total}</b>
          </dt>
          <dd>{ca('total')}</dd>
        </div>
      </dl>
  );
}
