import Link from 'next/link';
import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { Chiffre, Jauge, projection } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import type { Avancement } from '@/lib/aujourdhui/lecteur';
import { accorder } from '@/lib/format/accords';
import { formaterDecimale, formaterEuros, formaterJour } from '@/lib/format/affichage';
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

/** Adresse de la saisie des objectifs du mois qui contient ce jour. */
export const lienObjectifs = (jour: string) => ({ pathname: '/reglages', query: { mois: jour.slice(0, 7) }, hash: 'objectifs' });

/** CA de l'équipe face à son objectif : même carte pour la semaine et le mois. `children` : chiffres propres à l'écran. */
export function CarteEquipe({ a, periode, statut, finie, children }: { a: Avancement; periode: Periode; statut: Statut | null; finie: boolean; children: ReactNode }) {
  const feries = a.feries.map((f) => `${formaterJour(f.jour)} férié`).join(', ');
  const mois = periode === 'mois';
  return (
    <section className="carte carte-equipe" aria-labelledby="t-equipe">
      <div className="carte-tete">
        <h2 id="t-equipe">CA de l’équipe</h2>
        {statut !== null && <EtiquetteStatut statut={statut} />}
      </div>
      <p className="grand">
        <strong>{formaterEuros(a.caEquipe)}</strong>{' '}
        <span>{a.objectif === null ? 'Objectif pas encore disponible' : `sur ${formaterEuros(a.objectif)}${a.atteintPct === null ? '' : `, soit ${formaterDecimale(a.atteintPct)} %`}`}</span>
      </p>
      <Jauge a={finie ? { ...a, reperePct: null } : a} statut={statut} />
      {!finie && a.atteintPct !== null && a.reperePct !== null && (
        <p className="legende-jauge">
          Trait noir : où l’on devrait être ce soir, {accorder(a.joursOuvresEcoules, 'jour ouvré', 'jours ouvrés')} sur {a.joursOuvres}
          {feries && ` (${feries})`}
        </p>
      )}
      {a.objectif === null && mois && (
        <p className="legende-jauge">
          Il arrive dès que toute l’équipe a un objectif. <Link href={lienObjectifs(a.debut)}>Saisir les objectifs</Link>
        </p>
      )}
      <dl className="chiffres deux">
        {a.depassement !== null && Number(a.depassement) > 0 ? (
          <Chiffre nom="Au-dessus de l’objectif">{formaterEuros(a.depassement)}</Chiffre>
        ) : (
          <Chiffre nom={finie ? 'Il a manqué' : 'Reste à faire'}>{a.resteAFaire === null ? <span className="attente">Pas encore disponible</span> : formaterEuros(a.resteAFaire)}</Chiffre>
        )}
        {!finie && <Chiffre nom={`Projection de fin de ${periode}`}>{projection(a)}</Chiffre>}
        {children}
      </dl>
      <Calcul>
        <p>CA net de l’équipe {mois ? 'depuis le premier du mois' : 'depuis lundi, week-end compris'} : inscriptions moins désinscriptions, à leur date de comptabilisation. Les freelances n’y sont pas.</p>
        <p>Trait noir : part des jours ouvrés passés, aujourd’hui compris. Les jours ouvrés vont du lundi au vendredi, hors jours fériés.</p>
        <p>Projection : ce qui est fait les jours terminés, plus la moyenne d’un jour ouvré terminé pour chaque jour ouvré qui reste.</p>
        {mois && <p>Objectif du mois : somme des objectifs de l’équipe. Une vente : une inscription ou un devis de plus de 0 €. Panier moyen : CA net divisé par le nombre de ventes.</p>}
      </Calcul>
    </section>
  );
}
