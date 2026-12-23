'use client';

import { useEffect } from 'react';

/** Erreur imprévue pendant l'affichage d'une page. Le détail reste dans les journaux du serveur. */
export default function Erreur({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(`affichage de la page : ${error.digest ?? 'erreur du navigateur'}`);
  }, [error]);
  return (
    <main id="contenu" className="aujourdhui">
      <section className="carte carte-erreur" role="alert">
        <h1>Cette page ne s’affiche pas.</h1>
        <p>Rien n’est perdu. Réessayez, puis revenez à l’accueil si la page ne s’affiche toujours pas.</p>
        <div className="actions">
          <button type="button" className="bouton" onClick={() => retry()}>
            Réessayer maintenant
          </button>
          {/* Rechargement complet voulu : l'état de la page en erreur est abandonné. */}
          <form method="get" action="/">
            <button type="submit" className="bouton bouton-second">
              Revenir à l’accueil
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
