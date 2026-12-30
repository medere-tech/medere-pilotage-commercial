'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';

/** Bloc replié : ses données ne sont lues qu'à sa première ouverture (lot 9.7b). `lire` refait le contrôle d'accès. */
export function Repli({ titre, classe, lire, children }: { titre: ReactNode; classe?: string; lire: () => Promise<ReactNode>; children?: ReactNode }) {
  const [contenu, setContenu] = useState<ReactNode>(null);
  const [, demarrer] = useTransition();
  const demande = useRef(false);

  function ouvrir() {
    if (demande.current) return;
    demande.current = true;
    demarrer(async () => {
      try {
        const lu = await lire();
        demarrer(() => setContenu(lu));
      } catch {
        // Le serveur a journalisé l'erreur. Fermer puis rouvrir le bloc relance la lecture.
        demande.current = false;
        demarrer(() => setContenu(<p role="alert">Détail non lu : la connexion a échoué. Fermez puis rouvrez ce bloc.</p>));
      }
    });
  }

  return (
    <details className={classe} onToggle={(e) => e.currentTarget.open && ouvrir()}>
      <summary>{titre}</summary>
      {children}
      {contenu ?? (
        <p className="chargement" role="status">
          Chargement des données
        </p>
      )}
    </details>
  );
}
