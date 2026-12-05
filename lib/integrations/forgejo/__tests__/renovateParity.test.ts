// Renovate (V19 Code) must follow the same dependency policy as Dependabot (GitHub) until the switch.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parse } from "yaml";

type Rule = { matchManagers?: string[]; matchFileNames?: string[]; matchPackageNames?: string[]; matchUpdateTypes?: string[]; groupName?: string; enabled?: boolean; prConcurrentLimit?: number; schedule?: string[] };
type DependabotUpdate = { "package-ecosystem": string; directory: string; "open-pull-requests-limit": number; groups: Record<string, { "update-types"?: string[]; patterns?: string[] }>; ignore?: Array<{ "dependency-name": string; "update-types"?: string[] }>; schedule: { interval: string } };

const root = process.cwd();
const dependabot = parse(readFileSync(join(root, ".github/dependabot.yml"), "utf8")) as { updates: DependabotUpdate[] };
const renovate = createRequire(import.meta.url)(join(root, "deploy/forge/renovate/config.js")) as { platform: string; onboarding: boolean; requireConfig: string; packageRules: Rule[]; enabledManagers: string[] };

const MANAGER: Record<string, string> = { npm: "npm", cargo: "cargo", "github-actions": "github-actions" };
const FILE: Record<string, string | undefined> = { "npm:/": "package.json", "npm:/desktop": "desktop/package.json" };

function rulesFor(update: DependabotUpdate): Rule[] {
  const manager = MANAGER[update["package-ecosystem"]];
  const file = FILE[`${update["package-ecosystem"]}:${update.directory}`];
  return renovate.packageRules.filter((r) => r.matchManagers?.includes(manager) && (!file || r.matchFileNames?.includes(file)));
}

describe("Renovate on V19 Code mirrors Dependabot", () => {
  it("runs against Forgejo only, with no repository-side config or onboarding PR", () => {
    expect(renovate.platform).toBe("forgejo");
    expect(renovate.onboarding).toBe(false);
    expect(renovate.requireConfig).toBe("ignored");
    expect(renovate.enabledManagers.sort()).toEqual([...new Set(dependabot.updates.map((u) => MANAGER[u["package-ecosystem"]]))].sort());
  });

  for (const update of dependabot.updates) {
    const label = `${update["package-ecosystem"]} ${update.directory}`;
    it(`has every Dependabot group for ${label}`, () => {
      const rules = rulesFor(update);
      for (const [name, group] of Object.entries(update.groups)) {
        const rule = rules.find((r) => r.groupName === name);
        expect(rule, `${label}: group ${name}`).toBeDefined();
        if (group["update-types"]) expect(rule!.matchUpdateTypes?.slice().sort()).toEqual(group["update-types"].slice().sort());
      }
      expect(Math.max(...rules.map((r) => r.prConcurrentLimit ?? 0))).toBe(update["open-pull-requests-limit"]);
    });

    it(`keeps every Dependabot exclusion for ${label}`, () => {
      const disabled = rulesFor(update).filter((r) => r.enabled === false);
      for (const ignore of update.ignore ?? []) {
        const name = ignore["dependency-name"];
        const majorOnly = ignore["update-types"]?.includes("version-update:semver-major") ?? false;
        const rule = disabled.find((r) => r.matchPackageNames?.includes(name) && (majorOnly ? r.matchUpdateTypes?.includes("major") : !r.matchUpdateTypes));
        expect(rule, `${label}: ${name}${majorOnly ? " (major)" : ""} must be excluded`).toBeDefined();
      }
      // Nothing excluded on V19 Code that Dependabot still updates.
      for (const r of disabled) for (const name of r.matchPackageNames ?? []) {
        expect((update.ignore ?? []).some((i) => i["dependency-name"] === name), `${label}: ${name} only excluded on V19 Code`).toBe(true);
      }
    });
  }
});
