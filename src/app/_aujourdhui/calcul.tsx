import type { ReactNode } from 'react';

/** « Comment c'est calculé » : sous chaque groupe de chiffres, replié, sur toutes les tailles d'écran. */
export function Calcul({ children }: { children: ReactNode }) {
  return (
    <details className="calcul">
      <summary>Comment c’est calculé</summary>
      <div>{children}</div>
    </details>
  );
}
