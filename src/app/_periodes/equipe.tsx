import Link from 'next/link';
import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { CalculTotal, Chiffre, Jauge, lienObjectifs, ObjectifManquant, PasEncore, type Pour, projection, Selon } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import type { Avancement } from '@/lib/aujourdhui/lecteur';
import { CA_TOTAL } from '@/lib/constats/phrases';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterEurosRonds, formaterPct } from '@/lib/format/affichage';
import type { Periode, Statut } from '@/lib/periodes/lecteur';

const ETIQUETTES: Record<Statut, Parameters<typeof Etiquette>[0]> = {
  atteint: { ton: 'succes', icone: 'coche', children: 'Atteint' },
  dans_le_rythme: { ton: 'marque', icone: 'coche', children: 'Dans le rythme' },
  un_peu_en_retard: { ton: 'alerte', icone: 'horloge', children: 'Un peu en retard' },
  decroche: { ton: 'erreur', icone: 'attention', children: 'Décroche' },
  non_atteint: { ton: 'erreur', icone: 'attention', children: 'Non atteint' },
};

/** Statut face à l'objectif (C37), décidé par la base. */
export function EtiquetteStatut({ statut }: { statut: Statut }) {
  return <Etiquette {...ETIQUETTES[statut]} />;
}

/**
 * CA de l'équipe, ou de toutes les ventes, face à son objectif : même carte pour la semaine et le mois.
 * `children` : chiffres propres à l'écran. `moisSansObjectif` : le mois à saisir quand l'objectif du total manque.
 */
export function CarteCa({ a, pour = 'equipe', moisSansObjectif = null, periode, titreTelephone, statut, finie, children }: { a: Avancement; pour?: Pour; moisSansObjectif?: string | null; periode: Periode; titreTelephone: string; statut: Statut | null; finie: boolean; children: ReactNode }) {
  const [id, equipe] = [pour === 'equipe' ? 't-equipe' : 't-total', pour === 'equipe'];
  const mois = periode === 'mois';
  const depasse = a.depassement !== null && Number(a.depassement) > 0;
  const principaux = (
    <>
      {mois && (
        <Chiffre nom="Atteint" classe="hors-ordinateur">
          {a.atteintPct === null ? <PasEncore>Pas encore disponible</PasEncore> : formaterPct(a.atteintPct)}
        </Chiffre>
      )}
      <Chiffre nom={depasse ? 'Au-dessus de l’objectif' : finie ? 'Il a manqué' : 'Reste à faire'}>{depasse ? formaterEuros(a.depassement!) : a.resteAFaire === null ? <PasEncore>Pas encore disponible</PasEncore> : formaterEuros(a.resteAFaire)}</Chiffre>
      {!finie && (
        <Chiffre nom={`Projection de fin de ${periode}`} court="Projection" classe={mois ? 'hors-telephone' : undefined}>
          {projection(a)}
        </Chiffre>
      )}
    </>
  );
  return (
    <section className="carte carte-equipe" aria-labelledby={id}>
      <div className="carte-tete">
        <h2 id={id}>{equipe ? <Selon ordinateur="CA de l’équipe" telephone={titreTelephone} /> : CA_TOTAL}</h2>
        {statut !== null && <EtiquetteStatut statut={statut} />}
      </div>
      <p className="grand">
        <strong>{formaterEuros(a.ca)}</strong>{' '}
        {(a.objectif !== null || equipe) && (
          <span>
            {a.objectif === null ? 'Objectif pas encore disponible' : `sur ${formaterEurosRonds(a.objectif)}`}
            {mois && a.objectif !== null && a.atteintPct !== null && <span className="hors-telephone">, soit {formaterPct(a.atteintPct)}</span>}
          </span>
        )}
      </p>
      {moisSansObjectif !== null && <ObjectifManquant mois={moisSansObjectif} />}
      <Jauge a={finie ? { ...a, reperePct: null } : a} statut={statut} />
      {!mois && !finie && a.atteintPct !== null && a.reperePct !== null && (
        <p className="legende-jauge hors-ordinateur">
          Trait noir : repère à ce soir, {accorder(a.joursOuvresEcoules, 'jour ouvré', 'jours ouvrés')} sur {a.joursOuvres}
        </p>
      )}
      {equipe && a.objectif === null && mois && (
        <p className="legende-jauge">
          Il arrive dès que toute l’équipe a un objectif. <Link href={lienObjectifs(a.debut)}>Saisir les objectifs</Link>
        </p>
      )}
      {mois ? (
        <dl className="chiffres larges">
          {principaux}
          {children}
        </dl>
      ) : (
        <div className="chiffres-semaine">
          <dl className="chiffres larges">{principaux}</dl>
          <dl className="chiffres larges">{children}</dl>
        </div>
      )}
      <Calcul>
        {!equipe && <CalculTotal periode={periode} />}
        {equipe && <p>CA net de l’équipe {mois ? 'depuis le premier du mois' : 'depuis lundi, week-end compris'} : inscriptions moins désinscriptions, à leur date de comptabilisation. Les freelances n’y sont pas.</p>}
        <p>Trait noir : part des jours ouvrés passés, aujourd’hui compris. Les jours ouvrés vont du lundi au vendredi, hors jours fériés.</p>
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        {mois && <p>{equipe && 'Objectif du mois : somme des objectifs de l’équipe. '}Une vente : une inscription ou un devis de plus de 0 €. Panier moyen : CA net divisé par le nombre de ventes.</p>}
      </Calcul>
    </section>
  );
}
