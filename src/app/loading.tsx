'use client';

import { usePathname } from 'next/navigation';

import { ECRANS, Menu } from './_composants/menu';

/** Pendant la lecture des données : le menu et la forme de la page, sans aucune lecture. */
export default function Chargement() {
  const chemin = usePathname();
  const actif = chemin === '/plus' ? 'plus' : (ECRANS.find((e) => e.chemin === chemin)?.cle ?? null);
  return (
    <>
      <Menu actif={actif} />
      <main id="contenu" className="aujourdhui">
        <p className="lecture" role="status">
          Chargement des données
        </p>
        <div className="squelette squelette-titre" aria-hidden="true" />
        <div className="squelette squelette-phrase" aria-hidden="true" />
        <div className="cartes" aria-hidden="true">
          <div className="carte squelette carte-semaine" />
          <div className="carte squelette carte-jour" />
          <div className="carte squelette carte-mois" />
        </div>
        <div className="carte squelette squelette-tableau" aria-hidden="true" />
      </main>
    </>
  );
}
