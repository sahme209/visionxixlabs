import { describe, expect, it } from "vitest";
import { buildRuleCover, cvCellId, cvCloseUp, CV_CONTROLS } from "../ruleCover";
import { CV_DATA, CV_NOW } from "./ruleCoverFixtures";
import { renderRuleCover } from "../ruleCoverRender";

type Node = { type: string; props: Record<string, unknown> | null; children: unknown[] };
const h = (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props, children });
const buttons = (node: unknown, out: Node[] = []): Node[] => {
  if (Array.isArray(node)) node.forEach((n) => buttons(n, out));
  else if (node && typeof node === "object") { const n = node as Node; if (n.type === "button") out.push(n); buttons(n.children, out); }
  return out;
};
const action = (tree: unknown) => buttons(tree).find((b) => b.props?.className === "cu-act");

const scene = (data = CV_DATA) => buildRuleCover({ data, width: 1100 });
const cell = (repo: string, env: string, s = scene()) => s.cells.find((c) => c.id === cvCellId(repo, env))!;

describe("Cover", () => {
  it("counts what a rule covers, what production refuses and what deploys unchecked", () => {
    const s = scene();
    expect([s.ruled, s.refused, s.open]).toEqual([6, 1, 5]);
    expect(s.headline).toBe("5 of 12 repository and environment pairs deploy without a rule");
    expect(s.sub).toBe("6 pairs are under a rule. 1 production pair has no rule and refuses every deploy. Outside production, no rule means a deploy is not checked against branch rules.");
  });

  it("fills one ring segment per required control", () => {
    const c = cell("web", "prod");
    expect(c.on).toHaveLength(CV_CONTROLS.length);
    expect(c.count).toBe(7);
    expect(c.caption).toBe("main +1");
    expect(cell("web", "dev")).toMatchObject({ state: "ruled", count: 1, caption: "*" });
  });

  it("treats a switched-off rule as no rule, and production without one as refusing", () => {
    expect(cell("docs", "prod")).toMatchObject({ state: "refused", count: 0, caption: "" });
    expect(cell("docs", "dev").state).toBe("open");
  });

  it("says so when everything is covered, or only production is waiting", () => {
    const covered = scene({ ...CV_DATA, repositories: [CV_DATA.repositories[0]!] });
    expect(covered.headline).toBe("Every repository and environment pair has a rule");
    const waiting = scene({ repositories: [{ id: "docs", name: "acme/docs" }], environments: [CV_DATA.environments[2]!], rules: CV_DATA.rules });
    expect(waiting.headline).toBe("Nothing deploys unchecked; 1 production pair has no rule yet");
    expect(scene({ repositories: [], environments: [], rules: [] }).headline).toBe("No repositories or environments yet");
  });

  it("opens a crossing with every control, required or not, and when the rules changed", () => {
    const c = cvCloseUp(scene(), cvCellId("web", "prod"), CV_NOW, "UTC")!;
    expect(c.title).toBe("acme/web to Production");
    expect(c.steps.map((s) => [s.time, s.label])).toEqual([
      ["10:00:00", "Rule for main created"],
      ["09:00:00", "Rule for release/* created"],
      ["08:30:15", "Rule for main last changed"],
    ]);
    const fact = (label: string) => c.facts.find((f) => f.label === label)?.value;
    expect(fact("Branches")).toBe("main, release/*");
    expect(fact("Passing tests")).toBe("Required: v19/tests, build");
    expect(fact("Promotion from an earlier environment")).toBe("Required, from Staging");
    expect(fact("Release tag")).toBe("Not required");
    expect(fact("Who changed it")).toMatch(/audit log/);
  });

  it("explains an empty crossing", () => {
    const refused = cvCloseUp(scene(), cvCellId("docs", "prod"), CV_NOW, "UTC")!;
    expect(refused.tone).toBe("bad");
    expect(refused.facts.find((f) => f.label === "Rule")?.value).toBe("None switched on (1 switched off)");
    expect(refused.facts.find((f) => f.label === "What happens")?.value).toMatch(/refused until a rule exists/);
    const open = cvCloseUp(scene(), cvCellId("api", "dev"), CV_NOW, "UTC")!;
    expect(open.steps).toHaveLength(0);
    expect(open.facts.find((f) => f.label === "What happens")?.value).toMatch(/not checked against a branch rule/);
    expect(cvCloseUp(scene(), "nope", CV_NOW)).toBeNull();
  });

  it("draws the repositories with gaps first: production refusing, then the most unchecked", () => {
    expect(scene().rows.map((r) => r.id)).toEqual(["docs", "infra", "api", "web"]);
  });

  it("offers to add the missing rule for exactly that pair, to people who may add rules", () => {
    const s = scene(); const id = cvCellId("docs", "prod"); const added: string[][] = [];
    const tree = renderRuleCover(h, s, { selectedId: id, onSelect: () => {}, closeUp: cvCloseUp(s, id, CV_NOW, "UTC"), onOpenRules: () => {}, onAddRule: (r, e) => added.push([r, e]) });
    const act = action(tree)!;
    expect(act.children).toEqual(["Add a rule here"]);
    (act.props!.onClick as () => void)();
    expect(added).toEqual([["docs", "prod"]]);
    // Without the right to add rules the close-up only leads to the list.
    expect(action(renderRuleCover(h, s, { selectedId: id, onSelect: () => {}, closeUp: cvCloseUp(s, id, CV_NOW, "UTC"), onOpenRules: () => {} }))!.children).toEqual(["Go to the rules"]);
  });

  it("leads a pair that has a rule to its rules, not to adding one", () => {
    const s = scene(); const id = cvCellId("web", "prod");
    expect(action(renderRuleCover(h, s, { selectedId: id, onSelect: () => {}, closeUp: cvCloseUp(s, id, CV_NOW, "UTC"), onOpenRules: () => {}, onAddRule: () => {} }))!.children).toEqual(["Go to the rules"]);
  });
});
