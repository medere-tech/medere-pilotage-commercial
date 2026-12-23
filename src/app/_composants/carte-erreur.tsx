import { Icone } from './icones';

export type Ecran = '/' | '/semaine' | '/mois' | '/historique';

/** Recharge la page entière, sans JavaScript. */
export function Reessayer({ action = '/', jour }: { action?: Ecran; jour: string | null }) {
  return (
    <form method="get" action={action}>
      {jour !== null && <input type="hidden" name="jour" value={jour} />}
      <button type="submit" className="bouton">
        Réessayer maintenant
      </button>
    </form>
  );
}

/** La base ne répond pas : ce que ça veut dire, et quoi faire. */
export function CarteErreur({ action, jour }: { action?: Ecran; jour: string | null }) {
  return (
    <section className="carte carte-erreur" role="alert">
      <Icone nom="attention" taille={28} trait={1.8} />
      <h2>Les données ne s’affichent pas.</h2>
      <p>L’outil n’arrive pas à lire ses données. Rien n’est perdu : les chiffres reviendront dès que la connexion sera rétablie.</p>
      <Reessayer action={action} jour={jour} />
    </section>
  );
}
