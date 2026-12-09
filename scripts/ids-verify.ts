/**
 * Revérifie, en lecture seule :
 *  - chaque ID de `src/lib/airtable/ids.ts` contre l'API de schéma Airtable
 *    (tables, champs, types, options de select) ;
 *  - chaque propriété HubSpot de `src/lib/hubspot/proprietes.ts`, par nom interne.
 *
 *   npm run ids:verify
 *
 * Lit AIRTABLE_TOKEN et HUBSPOT_PRIVATE_APP_TOKEN dans `.env.local`. Affiche des
 * noms, jamais d'ID ni de jeton. Un ID disparu fait échouer (code 1) ; un
 * renommage n'est qu'un avertissement (code 0), la lecture se faisant par ID.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { lireSchemaAirtable } from '../src/lib/airtable/schema.ts';
import { conclureVerification, verifierIds } from '../src/lib/airtable/verification-ids.ts';
import { verifierProprietesHubspot } from '../src/lib/hubspot/proprietes.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) {
    console.error(`ids:verify : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
    process.exit(1);
  }
  return valeur;
}

async function proprietesHubspot(jeton: string): Promise<{ name: string; label: string }[]> {
  const reponse = await fetch('https://api.hubapi.com/crm/v3/properties/calls', {
    headers: { Authorization: `Bearer ${jeton}` },
  });
  if (!reponse.ok) throw new Error(`ids:verify : HubSpot, propriétés des appels : réponse ${reponse.status}`);
  const corps = (await reponse.json()) as { results?: { name: string; label: string }[] };
  if (!Array.isArray(corps.results)) throw new Error('ids:verify : HubSpot, réponse sans liste de propriétés');
  return corps.results;
}

const schema = await lireSchemaAirtable({ baseId: AIRTABLE.base.id, jeton: exiger('AIRTABLE_TOKEN') });
const resultat = verifierIds(AIRTABLE, schema);
resultat.erreurs.push(...verifierProprietesHubspot(await proprietesHubspot(exiger('HUBSPOT_PRIVATE_APP_TOKEN'))));

let champs = 0;
let options = 0;
for (const table of Object.values(AIRTABLE.tables)) {
  for (const champ of Object.values(table.champs) as { options?: object }[]) {
    champs++;
    options += Object.keys(champ.options ?? {}).length;
  }
}

const { code, lignes } = conclureVerification(resultat);
for (const ligne of lignes) (ligne.startsWith('ÉCHEC') ? console.error : console.warn)(ligne);
console.log(
  `ids:verify : ${code === 0 ? 'conforme' : 'ÉCHEC'} — Airtable : ${Object.keys(AIRTABLE.tables).length} tables, ${champs} champs, ` +
    `${options} options ; HubSpot : propriétés des appels par nom interne ; ` +
    `${resultat.erreurs.length} échec(s), ${resultat.avertissements.length} avertissement(s)`,
);
process.exit(code);
