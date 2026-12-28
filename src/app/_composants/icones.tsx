/** Icônes au trait de la maquette, dessinées sur une grille de 20. Décoratives : le texte voisin porte toujours le sens. */
const TRACES = {
  soleil: 'M13.4 10a3.4 3.4 0 11-6.8 0 3.4 3.4 0 016.8 0zM10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4',
  semaine: 'M3 16V9M7.7 16V5M12.3 16v-5M17 16V7',
  mois: 'M5.5 4h9A2.5 2.5 0 0117 6.5v8a2.5 2.5 0 01-2.5 2.5h-9A2.5 2.5 0 013 14.5v-8A2.5 2.5 0 015.5 4zM3 8.5h14M7 2.5v3M13 2.5v3',
  historique: 'M2.5 14.5l4.5-5 3.5 3 7-8M13 4.5h4.5V9',
  analyse: 'M14.5 9a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0zM13.2 13.2L17.5 17.5',
  personne: 'M13.5 6.5a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0zM3.5 17c.6-3.4 3.2-5 6.5-5s5.9 1.6 6.5 5',
  devis: 'M5.5 2.5h6l4 4v11h-10zM11.5 2.5v4h4M8 10.5h5M8 13.5h5',
  cloche: 'M5 8.5a5 5 0 0110 0c0 4 1.5 5 1.5 5h-13S5 12.5 5 8.5zM8.3 16.5a2 2 0 003.4 0',
  reglages: 'M3 6h8M15 6h2M3 14h2M9 14h8M15 6a2 2 0 11-4 0 2 2 0 014 0zM9 14a2 2 0 11-4 0 2 2 0 014 0z',
  plus: 'M4 10h.1M10 10h.1M16 10h.1',
  droite: 'M7.5 4.5L13 10l-5.5 5.5',
  gauche: 'M12.5 4.5L7 10l5.5 5.5',
  bas: 'M4.5 7.5L10 13l5.5-5.5',
  hausse: 'M10 16V4M5 9l5-5 5 5',
  baisse: 'M10 4v12M5 11l5 5 5-5',
  coche: 'M4 10.5l4 4 8-9',
  attention: 'M10 3.5V12M10 16v.3',
  horloge: 'M17.5 10a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0zM10 5.8V10l2.8 2',
  pause: 'M7 5v10M13 5v10',
  chargement: 'M16 6.5A7 7 0 103.5 12M16.5 2.5v4h-4',
  sortie: 'M8 4H4v12h12v-4M11 3.5h5.5V9M16.5 3.5L9 11',
  bien: 'M18 10a8 8 0 11-16 0 8 8 0 0116 0zM6.5 10.5l2.5 2.5 4.5-5.5',
} as const;
export type NomIcone = keyof typeof TRACES;

export function Icone({ nom, taille = 20, trait = 1.6 }: { nom: NomIcone; taille?: number; trait?: number }) {
  return (
    <svg className="icone" width={taille} height={taille} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={trait} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRACES[nom]} />
    </svg>
  );
}

/** Étiquette d'état : une icône et un mot, jamais la couleur seule. */
export function Etiquette({ ton, icone, children }: { ton: 'succes' | 'alerte' | 'erreur' | 'neutre' | 'marque'; icone: NomIcone; children: string }) {
  return (
    <span className={`etiquette etiquette-${ton}`}>
      <Icone nom={icone} taille={12} trait={3} />
      {children}
    </span>
  );
}
