import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/* Workflow « Noms » : seul contrôle des PR qui lit un secret, donc le plus petit possible. */
const texte = readFileSync('.github/workflows/noms.yml', 'utf8');
type Etape = { uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
const w = parse(texte) as { on: Record<string, unknown>; permissions: unknown; env?: unknown; jobs: Record<string, { if?: string; env?: unknown; steps: Etape[] }> };
const travaux = Object.values(w.jobs);
const etapes = travaux.flatMap((t) => t.steps);

describe('workflow des noms de commerciaux', () => {
  it('tourne sur chaque PR et sur main, jamais avec les droits de la branche de base', () => {
    expect(Object.keys(w.on).sort()).toEqual(['pull_request', 'push']);
    expect(w.on.pull_request).toBeNull(); // aucun filtre de chemin
    expect(w.on.push).toEqual({ branches: ['main'] });
  });

  it('droits en lecture seule', () => expect(w.permissions).toEqual({ contents: 'read' }));

  it('ignore une PR venue d’un fork, qui ne reçoit aucun secret', () => {
    for (const t of travaux) expect(t.if).toContain('github.event.pull_request.head.repo.full_name == github.repository');
  });

  it('le secret n’est lu que par l’étape de contrôle, jamais en argument', () => {
    expect(texte.match(/secrets\./g)).toHaveLength(1);
    expect(w.env).toBeUndefined();
    for (const t of travaux) expect(t.env).toBeUndefined();
    const avec = etapes.filter((e) => e.env);
    expect(avec).toEqual([expect.objectContaining({ run: 'node scripts/controle-noms.ts', env: { NOMS_COMMERCIAUX: '${{ secrets.NOMS_COMMERCIAUX }}' } })]);
  });

  it('aucune dépendance installée à côté du secret, actions épinglées', () => {
    expect(etapes.map((e) => e.run).filter(Boolean)).toEqual(['node scripts/controle-noms.ts']);
    for (const e of etapes.filter((x) => x.uses)) expect(e.uses).toMatch(/@[0-9a-f]{40}$/);
  });
});
