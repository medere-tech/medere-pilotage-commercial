/*
 * Envoi Slack des alertes et du brief (lot 5) : message direct à la destinataire
 * (SLACK_DESTINATAIRE_ID), par l'app du bot (SLACK_BOT_TOKEN). Documentation Slack
 * relue le 11/12/2026 (docs.slack.dev, méthodes conversations.open et chat.postMessage) :
 *  - permissions minimales du jeton de bot : `im:write` (ouvrir la conversation
 *    directe) et `chat:write` (y poster) ; rien d'autre ;
 *  - un ID d'utilisateur passé en `channel` à chat.postMessage poste dans la
 *    conversation de l'utilisateur avec Slackbot ; l'ID « D… » rendu par
 *    conversations.open vise la conversation avec l'app ;
 *  - la réponse porte `ok` : il est toujours vérifié.
 * Le jeton ne sort jamais de l'en-tête Authorization ; aucun message d'erreur ne le contient.
 */

type Fetch = (url: URL | string, init?: RequestInit) => Promise<Response>;

export type EnvoiSlack = (texte: string) => Promise<void>;

const API = 'https://slack.com/api';

async function appeler(fetch: Fetch, jeton: string, methode: string, parametres: Record<string, string>): Promise<Record<string, unknown>> {
  let reponse: Response;
  try {
    reponse = await fetch(`${API}/${methode}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: new URLSearchParams(parametres).toString(),
    });
  } catch (erreur) {
    throw new Error(`Slack, ${methode} : appel impossible (${erreur instanceof Error ? erreur.name : 'erreur réseau'})`, { cause: erreur });
  }
  if (!reponse.ok) throw new Error(`Slack, ${methode} : réponse HTTP ${reponse.status}`);
  let corps: Record<string, unknown>;
  try {
    corps = (await reponse.json()) as Record<string, unknown>;
  } catch {
    throw new Error(`Slack, ${methode} : réponse illisible (pas du JSON)`);
  }
  if (corps.ok !== true) {
    const code = typeof corps.error === 'string' && /^[a-z0-9_]+$/.test(corps.error) ? corps.error : 'inconnue';
    throw new Error(`Slack, ${methode} : erreur « ${code} »`);
  }
  return corps;
}

export function creerEnvoiSlack(entree: { jeton: string; destinataire: string; fetch?: Fetch }): EnvoiSlack {
  const fetch = entree.fetch ?? globalThis.fetch;
  let conversation: string | null = null;
  return async (texte: string) => {
    if (conversation === null) {
      const corps = await appeler(fetch, entree.jeton, 'conversations.open', { users: entree.destinataire });
      const id = (corps.channel as { id?: unknown } | undefined)?.id;
      if (typeof id !== 'string' || id === '') throw new Error('Slack, conversations.open : réponse sans ID de conversation');
      conversation = id;
    }
    await appeler(fetch, entree.jeton, 'chat.postMessage', { channel: conversation, text: texte });
  };
}
