/**
 * capture-screenshots.test.ts - proves the screenshot capture matrix is wired
 * to projects that actually exist.
 *
 * The failure this guards against is silent. `capture-screenshots.sh` passes a
 * project name straight to `playwright test --project=`, and a name that no
 * longer resolves does not produce a screenshot folder - it produces a run that
 * captures nothing while the surrounding shell keeps going. Someone then reads
 * a stale folder as a fresh capture, which is exactly the mistake the
 * per-project wipe in e2e/global-setup.ts was added to prevent.
 *
 * It also pins the composition of `test:e2e:screenshots` itself: that script is
 * the one a design review runs, and it has to cover both devices in both
 * palettes. It quietly covered only the light phone until 2026-08-22, which is
 * how the desktop surface went un-reviewed in both palettes.
 *
 * Runner: bun test
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(import.meta.dir, '../..');
const PACKAGE_JSON = join(REPO_ROOT, 'package.json');
const PLAYWRIGHT_CONFIG = join(REPO_ROOT, 'e2e/playwright.config.ts');
const RUNNER = 'scripts/testing/capture-screenshots.sh';

/** Every `name:` declared in the config's `projects` array. */
function declaredProjects(): string[] {
  const source = readFileSync(PLAYWRIGHT_CONFIG, 'utf8');
  return [...source.matchAll(/^\s{6}name: '([^']+)',$/gm)].map((m) => m[1]);
}

/** The capture scripts, as `{ script name -> project list }`. */
function captureScripts(): Map<string, string[]> {
  const { scripts } = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')) as {
    scripts: Record<string, string>;
  };
  const found = new Map<string, string[]>();
  for (const [name, command] of Object.entries(scripts)) {
    if (!command.includes(RUNNER)) continue;
    const args = command.slice(command.indexOf(RUNNER) + RUNNER.length).trim();
    found.set(name, args.length > 0 ? args.split(/\s+/) : []);
  }
  return found;
}

describe('screenshot capture matrix', () => {
  test('the config declares the projects the tests below expect', () => {
    // Guards the regex above: if the config is reformatted so `name:` no
    // longer matches, every other test here would pass vacuously.
    expect(declaredProjects()).toContain('chromium');
    expect(declaredProjects().length).toBeGreaterThan(5);
  });

  test('every capture script names only real Playwright projects', () => {
    const declared = new Set(declaredProjects());
    for (const [script, projects] of captureScripts()) {
      expect(projects.length).toBeGreaterThan(0);
      for (const project of projects) {
        expect({ script, project, exists: declared.has(project) }).toEqual({
          script,
          project,
          exists: true,
        });
      }
    }
  });

  test('test:e2e:screenshots covers both devices in both palettes', () => {
    const projects = captureScripts().get('test:e2e:screenshots');
    expect(projects).toBeDefined();
    // Phone and desktop, light and dark. Named explicitly rather than derived,
    // because the point of the assertion is that dropping one is a test
    // failure and not a quieter capture run.
    expect(new Set(projects)).toEqual(
      new Set([
        'mobile-chrome',
        'mobile-chrome-dark',
        'chromium',
        'chromium-dark',
      ]),
    );
  });

  test('each full-suite dark project pairs a light project of the same device', () => {
    const declared = declaredProjects();
    // A dark capture is only readable next to its light twin: the audit reads
    // the pair to separate a colour bug from a layout bug. `docs-*` projects
    // are excluded - they capture the documentation set, whose pairing is
    // handled by captureDocShot's filename suffixes, not by folder names.
    const darkProjects = declared.filter(
      (name) => name.endsWith('-dark') && !name.startsWith('docs-'),
    );
    expect(darkProjects.length).toBeGreaterThan(0);
    for (const dark of darkProjects) {
      const light = dark.replace(/-dark$/, '');
      expect({ dark, light, exists: declared.includes(light) }).toEqual({
        dark,
        light,
        exists: true,
      });
    }
  });

  test('every full-suite capture project is reachable from some script', () => {
    const scripted = new Set([...captureScripts().values()].flat());
    // chromium-themed is the custom-theme axis and only matches receipt specs;
    // it still needs an entry point so a themed pass does not require someone
    // to reconstruct the playwright invocation by hand.
    for (const project of ['chromium-themed', 'mobile-safari']) {
      expect({ project, scripted: scripted.has(project) }).toEqual({
        project,
        scripted: true,
      });
    }
  });
});
