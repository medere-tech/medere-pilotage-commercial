import Link from 'next/link';

import { CalculTotal, Chiffre, Ecart, Jauge, ObjectifManquant, projection, type Pour } from '@/app/_composants/chiffres';
import type { Avancement, JourPrecedent } from '@/lib/aujourdhui/lecteur';
import type { Comparaison, LigneCa, LigneDevisJour } from '@/lib/ca/lecteur';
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

/** `moisSansObjectif` : le mois à saisir quand l'objectif du total manque (carte du total seulement). */
type Carte = { a: Avancement; pour?: Pour; moisSansObjectif?: string | null };

export function CarteSemaine({ a, pour = 'equipe', moisSansObjectif = null, precedente, anDernier }: Carte & { precedente: Comparaison | null; anDernier: Comparaison | null }) {
  const id = pour === 'equipe' ? 't-semaine' : 't-semaine-total';
  const feries = a.feries.map((f) => `${formaterJour(f.jour)} férié`).join(', ');
  return (
    <section className="carte carte-semaine" aria-labelledby={id}>
      <div className="carte-tete">
        <h2 id={id}>{pour === 'equipe' ? 'CA de la semaine' : 'CA total de la semaine (toutes les ventes)'}</h2>
        <Link href="/semaine">Voir la semaine</Link>
      </div>
      <p className="grand">
        <strong>{formaterEuros(a.ca)}</strong>{' '}
        {(a.objectif !== null || pour === 'equipe') && (
          <span>
            {a.objectif === null ? 'Objectif pas encore saisi' : `sur ${formaterEurosRonds(a.objectif)}`}
            {a.objectif !== null && a.atteintPct !== null && <span className="hors-telephone">, soit {formaterPct(a.atteintPct)}</span>}
          </span>
        )}
      </p>
      {moisSansObjectif !== null && <ObjectifManquant mois={moisSansObjectif} />}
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
          <Ecart comparaison={precedente} pour={pour} />
        </Chiffre>
        <Chiffre nom="An dernier">
          <Ecart comparaison={anDernier} pour={pour} />
        </Chiffre>
      </dl>
      <Calcul>
        {pour === 'equipe' ? <p>CA net de l’équipe depuis lundi : inscriptions moins désinscriptions, à leur date de comptabilisation. Les freelances n’y sont pas.</p> : <CalculTotal periode="semaine" />}
        <p>Trait noir : part des jours ouvrés passés, aujourd’hui compris. Les jours ouvrés vont du lundi au vendredi, hors jours fériés.</p>
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        <p>Semaine précédente et an dernier : mêmes jours ouvrés terminés des deux côtés, sans la journée en cours.</p>
      </Calcul>
    </section>
  );
}

const devisPour = (nb: number, montant: string) => (nb === 0 ? '0' : `${nb}, pour ${formaterEuros(montant)}`);

/** CA d'un jour, équipe ou toutes les ventes, face au jour ouvré précédent. null : non lu ; `devis` absent : la base ne les compte pas pour toutes les ventes. */
export function CarteJour({ jour, ca, devis, precedent, titre, pour = 'equipe', seule = false }: { jour: string; ca: string | null; devis?: LigneDevisJour | null; precedent: JourPrecedent | null; titre: string; pour?: Pour; seule?: boolean }) {
  const id = pour === 'equipe' ? 't-jour' : 't-jour-total';
  return (
    <section className={`carte carte-jour${seule ? ' seule' : ''}`} aria-labelledby={id}>
      <h2 id={id}>{titre}</h2>
      <p className="grand moyen">
        <strong>{ca === null ? 'non lu' : formaterEuros(ca)}</strong>
      </p>
      {!seule && devis !== undefined && <p className="note hors-ordinateur">{devis === null ? 'Devis signés non lus' : accorder(devis.devisSignes, 'devis signé', 'devis signés')}</p>}
      <dl className={seule ? 'lignes' : 'lignes hors-telephone'}>
        <div>
          <dt>
            {precedent === null ? 'Jour ouvré précédent' : <span className="majuscule">{formaterJour(precedent.jour)}</span>}
          </dt>
          <dd>{precedent === null ? 'non lu' : formaterEuros(pour === 'equipe' ? precedent.caEquipe : precedent.caTotal)}</dd>
        </div>
        {devis !== undefined && (
          <>
            <div>
              <dt>Devis signés</dt>
              <dd>{devis === null ? 'non lu' : devisPour(devis.devisSignes, devis.montantSignes)}</dd>
            </div>
            <div>
              <dt>Devis envoyés</dt>
              <dd>{devis === null ? 'non lu' : devisPour(devis.devisEnvoyes, devis.montantEnvoyes)}</dd>
            </div>
          </>
        )}
      </dl>
      <Calcul>
        {pour === 'equipe' ? <p>CA net de l’équipe daté du {formaterJour(jour)}, freelances non compris, comparé au jour ouvré précédent en entier.</p> : <CalculTotal />}
        {devis !== undefined && <p>Devis envoyés : devis créés ce jour-là. Devis signés : devis dont la signature est datée de ce jour-là, même créés avant.</p>}
      </Calcul>
    </section>
  );
}

/** Sur téléphone, le mois est arrondi à l'euro. */
export function CarteMois({ a, pour = 'equipe', moisSansObjectif = null }: Carte) {
  const id = pour === 'equipe' ? 't-mois' : 't-mois-total';
  return (
    <section className="carte carte-mois" aria-labelledby={id}>
      <div className="carte-tete">
        <h2 id={id}>{pour === 'equipe' ? titreMois(a.debut) : titreMois(a.debut).replace('CA', 'CA total')}</h2>
        <Link href="/mois">Voir le mois</Link>
      </div>
      <p className="grand moyen">
        <strong>
          <span className="hors-telephone">{formaterEuros(a.ca)}</span>
          <span className="hors-ordinateur">{formaterEurosRonds(a.ca)}</span>
        </strong>
      </p>
      {moisSansObjectif !== null ? <ObjectifManquant mois={moisSansObjectif} /> : <p className="note hors-ordinateur">{a.atteintPct === null ? 'Objectif pas encore disponible' : `${formaterPct(a.atteintPct)} de l’objectif`}</p>}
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
        {pour === 'equipe' ? <p>CA net de l’équipe depuis le premier du mois, freelances non compris.</p> : <CalculTotal periode="mois" />}
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        {pour === 'equipe' && a.objectif === null && <p>Les objectifs du mois ne sont pas encore saisis dans l’outil.</p>}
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
