'use client';

import { usePathname } from 'next/navigation';

import { Icone } from './_composants/icones';
import { ECRANS, Menu } from './_composants/menu';

const Trait = ({ classe }: { classe: string }) => <div className={`squelette ${classe}`} />;

/** Pendant la lecture des données : le menu, le titre et la forme de la page, sans aucune lecture (maquette E_Chargement). */
export default function Chargement() {
  const chemin = usePathname();
  const ecran = ECRANS.find((e) => e.chemin === chemin);
  return (
    <>
      <Menu actif={chemin === '/plus' ? 'plus' : (ecran?.cle ?? null)} />
      <main id="contenu" className="aujourdhui">
        <header className="page-tete">
          <div>{ecran && <h1>{ecran.libelle}</h1>}</div>
          <p className="chargement" role="status">
            <Icone nom="chargement" taille={16} />
            Chargement des données
          </p>
        </header>
        <div className="squelettes" aria-hidden="true">
          <Trait classe="squelette-phrase" />
          <Trait classe="squelette-suite" />
        </div>
        <div className="cartes">
          {['carte-semaine', 'carte-jour', 'carte-mois'].map((c) => (
            <div key={c} className={`carte ${c}`} aria-hidden="true">
              {['t-40', 't-65', 't-jauge', 't-90', 't-78', 't-66'].map((t) => (
                <Trait key={t} classe={t} />
              ))}
            </div>
          ))}
        </div>
        {chemin === '/' && (
          <section className="carte squelette-journee hors-telephone">
            <h2>La journée, par commercial</h2>
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} aria-hidden="true">
                <Trait classe="t-nom" />
                <Trait classe="t-fenetre" />
                <Trait classe="t-chiffres" />
              </div>
            ))}
          </section>
        )}
      </main>
    </>
  );
}
