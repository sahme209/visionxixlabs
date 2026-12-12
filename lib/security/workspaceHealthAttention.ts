/**
 * Workspace health in the desktop Needs you (enterprise round 41). Pure, no runtime imports, so the desktop can use it.
 *
 * Input is the scene `GET /api/desktop/workspace-health` returns (lib/security/workspaceHealth.ts). Only areas that
 * need someone now (tone "bad") make an item: "worth a look" stays on the panel and never interrupts, and an area that
 * couldn't be read makes no item (it is said on the panel, never treated as clear or as a problem).
 */

export interface HealthLineView { id: string; label: string; tone: "ok" | "wait" | "bad" | "unknown" | string; headline: string; bad: number }
export interface HealthSceneView { lines: ReadonlyArray<HealthLineView> }

export interface HealthAttention {
  /** Changes when the area's number of problems changes, so the bell alerts again only then. */
  id: string;
  area: string;
  title: string;
  detail: string;
  problems: number;
}

/** One Needs you item per area that needs someone now, in the scene's order (most urgent first). */
export function workspaceHealthAttention(scene: HealthSceneView | null | undefined): HealthAttention[] {
  if (!scene) return [];
  return scene.lines
    .filter((line) => line.tone === "bad")
    .map((line) => {
      const problems = Math.max(1, line.bad);
      return {
        id: `health:${line.id}:${problems}`,
        area: line.id,
        title: `${line.label}: ${line.headline}`,
        detail: problems === 1 ? "1 problem needs you now" : `${problems} problems need you now`,
        problems,
      };
    });
}
