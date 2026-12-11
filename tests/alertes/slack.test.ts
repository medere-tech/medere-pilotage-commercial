import { describe, expect, it } from 'vitest';

import { creerEnvoiSlack } from '@/lib/alertes/slack';

/*
 * Envoi Slack (lot 5) : message direct à la destinataire par l'app du bot.
 * Documentation Slack relue le 11/12/2026 (docs.slack.dev) :
 *  - chat.postMessage, scope bot `chat:write` ; un ID d'utilisateur (U…) en `channel`
 *    poste dans la conversation de l'utilisateur avec Slackbot : pour écrire dans la
 *    conversation AVEC L'APP, il faut l'ID de la conversation directe (D…) ;
 *  - conversations.open, scope bot `im:write`, `users` = un seul ID : ouvre (ou
 *    retrouve) cette conversation directe et rend son ID ;
 *  - toujours vérifier le champ `ok` de la réponse.
 * Aucun appel réseau réel : `fetch` factice. Jeton et ID factices.
 */

const JETON = 'xoxb-jeton-factice-0000';
const DESTINATAIRE = 'UFACTICE01';

type Appel = { url: string; auth: string | null; corps: URLSearchParams };

function slackFactice(reponses: ((methode: string) => Response | undefined)[] = []) {
  const appels: Appel[] = [];
  const fetch = async (url: URL | string, init?: RequestInit) => {
    const u = String(url);
    appels.push({ url: u, auth: new Headers(init?.headers).get('authorization'), corps: new URLSearchParams(String(init?.body ?? '')) });
    const methode = u.split('/').pop()!;
    for (const r of reponses) {
      const rep = r(methode);
      if (rep) return rep;
    }
    if (methode === 'conversations.open') return Response.json({ ok: true, channel: { id: 'DFACTICE01' } });
    if (methode === 'chat.postMessage') return Response.json({ ok: true, ts: '1.0' });
    return Response.json({ ok: false, error: 'unknown_method' });
  };
  return { appels, fetch };
}

describe('creerEnvoiSlack', () => {
  it('ouvre la conversation directe avec l’app, puis y poste le texte, jeton en en-tête', async () => {
    const slack = slackFactice();
    const envoyer = creerEnvoiSlack({ jeton: JETON, destinataire: DESTINATAIRE, fetch: slack.fetch });
    await envoyer('Bonjour');
    expect(slack.appels.map((a) => a.url)).toEqual(['https://slack.com/api/conversations.open', 'https://slack.com/api/chat.postMessage']);
    expect(slack.appels.every((a) => a.auth === `Bearer ${JETON}`)).toBe(true);
    expect(slack.appels[0]!.corps.get('users')).toBe(DESTINATAIRE);
    expect(slack.appels[1]!.corps.get('channel')).toBe('DFACTICE01');
    expect(slack.appels[1]!.corps.get('text')).toBe('Bonjour');
    // Le jeton ne voyage jamais dans le corps.
    expect(slack.appels.some((a) => [...a.corps.values()].some((v) => v.includes(JETON)))).toBe(false);
  });

  it('n’ouvre la conversation qu’une fois pour plusieurs messages', async () => {
    const slack = slackFactice();
    const envoyer = creerEnvoiSlack({ jeton: JETON, destinataire: DESTINATAIRE, fetch: slack.fetch });
    await envoyer('un');
    await envoyer('deux');
    expect(slack.appels.map((a) => a.url.split('/').pop())).toEqual(['conversations.open', 'chat.postMessage', 'chat.postMessage']);
  });

  it('« ok: false » est une erreur, avec la méthode et le code Slack, jamais le jeton', async () => {
    const slack = slackFactice([(m) => (m === 'conversations.open' ? Response.json({ ok: false, error: 'messages_tab_disabled' }) : undefined)]);
    const envoyer = creerEnvoiSlack({ jeton: JETON, destinataire: DESTINATAIRE, fetch: slack.fetch });
    const erreur = await envoyer('x').catch((e: Error) => e);
    expect(erreur).toBeInstanceOf(Error);
    expect((erreur as Error).message).toBe('Slack, conversations.open : erreur « messages_tab_disabled »');
    expect((erreur as Error).message).not.toContain(JETON);
  });

  it('une réponse HTTP en échec est une erreur avec le statut', async () => {
    const slack = slackFactice([(m) => (m === 'chat.postMessage' ? new Response('indisponible', { status: 503 }) : undefined)]);
    const envoyer = creerEnvoiSlack({ jeton: JETON, destinataire: DESTINATAIRE, fetch: slack.fetch });
    await expect(envoyer('x')).rejects.toThrow('Slack, chat.postMessage : réponse HTTP 503');
  });

  it('une conversation sans ID est refusée', async () => {
    const slack = slackFactice([(m) => (m === 'conversations.open' ? Response.json({ ok: true, channel: {} }) : undefined)]);
    const envoyer = creerEnvoiSlack({ jeton: JETON, destinataire: DESTINATAIRE, fetch: slack.fetch });
    await expect(envoyer('x')).rejects.toThrow('Slack, conversations.open : réponse sans ID de conversation');
  });
});
