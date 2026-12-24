import { Icone } from './icones';

export type Ecran = '/' | '/semaine' | '/mois' | '/historique' | '/kpi';
/** Ce que l'adresse portait déjà (période de la Vue détaillée) : à garder en rechargeant. */
export type Champs = Record<string, string>;

/** Recharge la page entière, sans JavaScript. */
export function Reessayer({ action = '/', jour, champs = {} }: { action?: Ecran; jour: string | null; champs?: Champs }) {
  return (
    <form method="get" action={action}>
      {jour !== null && <input type="hidden" name="jour" value={jour} />}
      {Object.entries(champs).map(([nom, valeur]) => (
        <input key={nom} type="hidden" name={nom} value={valeur} />
      ))}
      <button type="submit" className="bouton">
        Réessayer maintenant
      </button>
    </form>
  );
}

/** La base ne répond pas : ce que ça veut dire, et quoi faire. */
export function CarteErreur({ action, jour, champs }: { action?: Ecran; jour: string | null; champs?: Champs }) {
  return (
    <section className="carte carte-erreur" role="alert">
      <Icone nom="attention" taille={28} trait={1.8} />
      <h2>Les données ne s’affichent pas.</h2>
      <p>L’outil n’arrive pas à lire ses données. Rien n’est perdu : les chiffres reviendront dès que la connexion sera rétablie.</p>
      <Reessayer action={action} jour={jour} champs={champs} />
    </section>
  );
}
