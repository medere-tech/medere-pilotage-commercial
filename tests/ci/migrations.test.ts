import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/*
 * ADR-007 : les migrations de production sont appliquées par GitHub Actions,
 * jamais depuis un poste. Ces tests figent les règles de sécurité du workflow
 * `.github/workflows/migrations.yml`. Le dépôt est public : une PR venant d'un
 * fork ne doit jamais recevoir de secret ni rien appliquer.
 */
const CHEMIN = '.github/workflows/migrations.yml';
const VERSION_CLI = '3.5.0';
const SECRETS_ATTENDUS = ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'SUPABASE_PROJECT_ID'];

interface Etape {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
interface Job {
  if?: string;
  environment?: string | { name: string };
  concurrency?: { group: string; 'cancel-in-progress': boolean | string };
  permissions?: unknown;
  env?: Record<string, string>;
  steps: Etape[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: unknown;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}

function texte(): string {
  return readFileSync(CHEMIN, 'utf8');
}
function workflow(): Workflow {
  return parse(texte()) as Workflow;
}
/** Commandes `supabase db push` d'un job, une par ligne de `run`. */
function dbPush(job: Job): string[] {
  return job.steps
    .flatMap((e) => (e.run ?? '').split('\n'))
    .map((l) => l.trim())
    .filter((l) => /^supabase\s+db\s+push\b/.test(l));
}
function jobs(): [string, Job][] {
  return Object.entries(workflow().jobs);
}
/** Le job qui applique : celui dont un `db push` n'est pas un essai à blanc. */
function jobApplication(): Job {
  const trouves = jobs().filter(([, j]) => dbPush(j).some((c) => !c.includes('--dry-run')));
  expect(trouves.map(([n]) => n)).toHaveLength(1);
  return trouves[0]![1];
}
function jobEssai(): Job {
  const trouves = jobs().filter(([, j]) => dbPush(j).length > 0 && dbPush(j).every((c) => c.includes('--dry-run')));
  expect(trouves.map(([n]) => n)).toHaveLength(1);
  return trouves[0]![1];
}

describe('workflow migrations : déclencheurs', () => {
  it('se déclenche sur une PR qui touche supabase/**, un push sur main qui touche les migrations, et à la main', () => {
    const on = workflow().on;
    expect(Object.keys(on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
    expect(on.pull_request).toEqual({ paths: ['supabase/**'] });
    expect(on.push).toEqual({ branches: ['main'], paths: ['supabase/migrations/**'] });
  });

  it("n'utilise jamais pull_request_target (dépôt public)", () => {
    expect(Object.keys(workflow().on)).not.toContain('pull_request_target');
    expect(texte()).not.toMatch(/pull_request_target/);
  });
});

describe('workflow migrations : essai à blanc sur PR', () => {
  it('ne tourne que sur une PR, jamais sur une PR venue d’un fork', () => {
    const condition = jobEssai().if ?? '';
    expect(condition).toContain("github.event_name == 'pull_request'");
    expect(condition).toContain('github.event.pull_request.head.repo.full_name == github.repository');
  });

  it('ne fait que des essais à blanc vers le projet distant, sans confirmation', () => {
    const commandes = dbPush(jobEssai());
    expect(commandes.length).toBeGreaterThan(0);
    for (const c of commandes) {
      expect(c).toMatch(/\s--dry-run(\s|$)/);
      expect(c).toMatch(/\s--remote(\s|$)/);
      expect(c).not.toMatch(/--yes/);
    }
  });

  it("n'utilise pas l'environnement production", () => {
    expect(jobEssai().environment).toBeUndefined();
  });
});

describe('workflow migrations : application en production', () => {
  it("s'exécute dans l'environnement GitHub « production »", () => {
    const env = jobApplication().environment;
    expect(typeof env === 'string' ? env : env?.name).toBe('production');
  });

  it("n'applique que depuis main, sur un push ou un lancement manuel", () => {
    const condition = jobApplication().if ?? '';
    expect(condition).toContain("github.ref == 'refs/heads/main'");
    expect(condition).toContain("github.event_name == 'push'");
    expect(condition).toContain("github.event_name == 'workflow_dispatch'");
    expect(condition).not.toContain('pull_request');
  });

  it('applique vers le projet distant lié, avec --yes, en une seule commande', () => {
    const applications = dbPush(jobApplication()).filter((c) => !c.includes('--dry-run'));
    expect(applications).toHaveLength(1);
    expect(applications[0]).toMatch(/\s--remote(\s|$)/);
    expect(applications[0]).toMatch(/\s--yes(\s|$)/);
  });

  it('un seul déploiement à la fois, jamais annulé en cours', () => {
    const c = jobApplication().concurrency;
    expect(c).toBeDefined();
    // Groupe fixe : deux exécutions, quelle que soit la branche, partagent le même verrou.
    expect(c!.group).toBe('migrations-production');
    expect(c!['cancel-in-progress']).toBe(false);
    // Pas de concurrence au niveau du workflow, qui pourrait annuler une application.
    expect(workflow().concurrency).toBeUndefined();
  });
});

describe('workflow migrations : sécurité', () => {
  it('épingle chaque action par une empreinte de commit complète', () => {
    const utilisees = jobs().flatMap(([, j]) => j.steps.map((e) => e.uses).filter((u): u is string => !!u));
    expect(utilisees.length).toBeGreaterThan(0);
    for (const u of utilisees) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    // Chaque ligne `uses:` porte en commentaire la version lisible de l'empreinte.
    for (const ligne of texte().split('\n').filter((l) => /^\s*(-\s*)?uses:/.test(l))) {
      expect(ligne).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });

  it('a des permissions minimales : lecture du contenu seulement, nulle part élargies', () => {
    expect(workflow().permissions).toEqual({ contents: 'read' });
    for (const [, j] of jobs()) expect(j.permissions).toBeUndefined();
  });

  it("ne lit que les trois secrets attendus, par l'environnement du job, jamais dans une commande", () => {
    const lus = [...texte().matchAll(/\$\{\{\s*secrets\.(\w+)\s*\}\}/g)].map((m) => m[1]);
    expect([...new Set(lus)].sort()).toEqual(SECRETS_ATTENDUS);
    for (const [, j] of jobs()) {
      for (const e of j.steps) {
        expect(e.run ?? '').not.toMatch(/secrets\./);
        expect(JSON.stringify(e.with ?? {})).not.toMatch(/secrets\./);
      }
    }
    expect(texte()).not.toMatch(/secrets:\s*inherit/);
  });

  it('ne lance jamais la CLI en mode bavard ni ne passe le mot de passe en argument', () => {
    const commandes = jobs().flatMap(([, j]) => j.steps.map((e) => e.run ?? ''));
    for (const c of commandes) {
      expect(c).not.toMatch(/--debug/);
      expect(c).not.toMatch(/--password|-p\s/);
    }
  });
});

describe('CLI Supabase : une seule version', () => {
  it(`installe la CLI ${VERSION_CLI} par l'action officielle, version exacte`, () => {
    const setup = jobs().flatMap(([, j]) => j.steps.filter((e) => e.uses?.startsWith('supabase/setup-cli@')));
    expect(setup.length).toBe(jobs().length);
    for (const e of setup) expect(e.with?.version).toBe(VERSION_CLI);
  });

  it('la documentation cite la même version partout', () => {
    const doc = readFileSync('docs/mise-en-service.md', 'utf8');
    const versions = [...doc.matchAll(/supabase@(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    expect(versions.length).toBeGreaterThan(0);
    expect([...new Set(versions)]).toEqual([VERSION_CLI]);
  });

  it('le projet a un seul fichier de configuration, celui que crée la CLI 3 (config.jsonc)', () => {
    expect(existsSync('supabase/config.jsonc')).toBe(true);
    expect(existsSync('supabase/config.toml')).toBe(false);
    expect(existsSync('supabase/config.json')).toBe(false);
  });
});
