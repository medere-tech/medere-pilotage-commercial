import type { ReactNode } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { EcartPct } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import { NonLu } from '@/app/_vue-detaillee/commun';
import { COMPARAISON, etapeFiche, sujetEntretien } from '@/lib/constats/phrases-fiche';
import { motifLisible } from '@/lib/format/motifs';
import type { CleEtape, Etape, Fiche } from '@/lib/kpi/lecteur-kpi';
import type { ClePeriode } from '@/lib/kpi/periode';

/** Ce qu'on écrit quand il n'y a rien à mesurer. */
const SANS_DONNEE: Partial<Record<CleEtape, string>> = {
  appels_par_jour: 'Aucun jour travaillé',
  taux_decroche: 'Aucun appel',
  conversion: 'Aucun contact joint',
  signature: 'Aucun devis créé',
  panier_moyen: 'Aucune vente',
};

function Tuile({ e }: { e: Etape }) {
  const { nom, valeur } = etapeFiche(e.etape);
  const reperes = [e.avant === null ? null : `avant ${valeur(e.avant)}`, e.equipe === null ? null : `équipe ${valeur(e.equipe)}`].filter((x) => x !== null);
  return (
    <li className={e.plusForteBaisse ? 'etape etape-baisse' : 'etape'}>
      <h3>{nom}</h3>
      {e.valeur === null ? (
        <p className="attente">{e.motif === 'non_suivi' ? 'Non suivi' : e.motif === 'indisponible' ? 'Non disponible' : (SANS_DONNEE[e.etape] ?? 'Non disponible')}</p>
      ) : (
        <p className="etape-valeur">{valeur(e.valeur)}</p>
      )}
      {e.ecartPct !== null && (
        <p>
          <EcartPct pct={e.ecartPct} />
        </p>
      )}
      {reperes.length > 0 && <p className="note">{reperes.join(', ')}</p>}
      {e.plusForteBaisse && (
        <Etiquette ton="erreur" icone="baisse">
          Plus forte baisse
        </Etiquette>
      )}
    </li>
  );
}

function CarteEtapes({ cle, children }: { cle: ClePeriode; children: ReactNode }) {
  return (
    <section className="carte carte-etapes" aria-labelledby="t-etapes">
      <div className="carte-tete">
        <h2 id="t-etapes">De l’appel à la vente</h2>
        <p className="note hors-telephone">{COMPARAISON[cle]}</p>
      </div>
      {children}
    </section>
  );
}

export const EtapesAttente = ({ cle }: { cle: ClePeriode }) => (
  <CarteEtapes cle={cle}>
    <p className="lecture" role="status">
      Lecture en cours
    </p>
    <div className="squelette squelette-etapes" aria-hidden="true" />
  </CarteEtapes>
);

/** C52 : cinq étapes, face à la période précédente et à l'équipe. La base désigne la plus forte baisse. */
export async function Etapes({ fiche, cle }: { fiche: Promise<Fiche | null>; cle: ClePeriode }) {
  const f = await fiche;
  if (f === null) {
    return (
      <CarteEtapes cle={cle}>
        <NonLu />
      </CarteEtapes>
    );
  }
  const raison = f.etapes.find((e) => e.detailMotif !== null)?.detailMotif;
  return (
    <CarteEtapes cle={cle}>
      <ol className="etapes">
        {f.etapes
          .filter((e) => e.etape !== 'premier_appel')
          .map((e) => (
            <Tuile key={e.etape} e={e} />
          ))}
      </ol>
      {raison && <p className="note">Contacts qui achètent, non disponible : {motifLisible(raison)}.</p>}
      <Calcul>
        <p>Appels par jour : appels passés les jours ouvrés terminés, absences et journées spéciales retirées. Pour l’équipe : moyenne des personnes, sans les freelances.</p>
        <p>Contacts qui achètent : une vente du même commercial le jour de l’appel ou le jour ouvré suivant. Devis signés : parmi les devis créés dans la période ; les plus récents ont eu moins de temps pour l’être.</p>
        <p>« Plus forte baisse » ne s’affiche que si l’écart est net et si les deux périodes ont assez d’appels, de devis ou de ventes.</p>
      </Calcul>
    </CarteEtapes>
  );
}

export const EntretienAttente = () => (
  <section className="carte carte-entretien" aria-labelledby="t-entretien">
    <h2 id="t-entretien">À aborder en entretien</h2>
    <div className="squelette squelette-question" aria-hidden="true" />
  </section>
);

/** C54 : trois sujets au plus, choisis et rangés par la base. */
export async function Entretien({ fiche }: { fiche: Promise<Fiche | null> }) {
  const f = await fiche;
  return (
    <section className="carte carte-entretien" aria-labelledby="t-entretien">
      <h2 id="t-entretien">À aborder en entretien</h2>
      {f === null ? (
        <NonLu quoi="Sujets non lus" />
      ) : f.sujets.length === 0 ? (
        <p className="vide">Aucun sujet particulier sur cette période.</p>
      ) : (
        <ol className="sujets">
          {f.sujets.map((s) => {
            const { titre, detail } = sujetEntretien(s);
            return (
              <li key={titre}>
                <b>{titre}</b>
                <p>{detail}</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
