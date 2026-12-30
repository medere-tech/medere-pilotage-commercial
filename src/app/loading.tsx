'use client';

import { usePathname } from 'next/navigation';

import { CarteAttente, TableauAttente, Trait } from './_composants/attentes';
import { Icone } from './_composants/icones';
import { ECRANS, Menu } from './_composants/menu';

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
            <CarteAttente key={c} classe={c} />
          ))}
        </div>
        {chemin === '/' && <TableauAttente titre="La journée, par commercial" classe="carte hors-telephone" />}
      </main>
    </>
  );
}
