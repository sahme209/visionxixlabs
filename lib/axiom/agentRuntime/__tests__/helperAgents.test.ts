import { describe, expect, it, vi } from "vitest";
import { HELPER_AGENT_TOOL, HELPER_ANSWER_MAX_CHARS, helperToolNames, parseHelperTasks, runHelperAgents } from "../helperAgents";
import { TOOL_REGISTRY, findTool } from "../tools";
import { ROUTINE_TOOLS } from "../routines";

describe("helper agents", () => {
  it("accepts one to three tasks and names untitled ones from their first line", () => {
    expect(parseHelperTasks({ tasks: [{ instruction: "Read the deploy workflow\nand list its jobs" }] })).toEqual({ ok: true, tasks: [{ title: "Read the deploy workflow", instruction: "Read the deploy workflow\nand list its jobs" }] });
    expect(parseHelperTasks({ tasks: [] })).toEqual({ ok: false, error: "helper_tasks_required" });
    expect(parseHelperTasks({ tasks: Array.from({ length: 4 }, () => ({ instruction: "x" })) })).toEqual({ ok: false, error: "too_many_helper_tasks" });
    expect(parseHelperTasks({ tasks: [{ title: "Empty", instruction: "  " }] })).toEqual({ ok: false, error: "invalid_helper_task" });
    expect(parseHelperTasks({ tasks: [{ instruction: "x".repeat(2_001) }] })).toEqual({ ok: false, error: "invalid_helper_task" });
  });

  it("runs helpers at the same time and keeps going when one fails", async () => {
    let running = 0, peak = 0;
    const result = await runHelperAgents([{ title: "A", instruction: "a" }, { title: "B", instruction: "b" }, { title: "C", instruction: "c" }], async task => {
      running += 1; peak = Math.max(peak, running);
      await new Promise(resolve => setTimeout(resolve, 5));
      running -= 1;
      if (task.title === "B") throw new Error("boom");
      if (task.title === "C") return { ok: false, error: "workspace_ai_credits_exhausted" };
      return { ok: true, answer: "y".repeat(HELPER_ANSWER_MAX_CHARS + 50) };
    });
    expect(peak).toBe(3);
    expect(result.helpers.map(helper => [helper.title, helper.ok, helper.error])).toEqual([["A", true, undefined], ["B", false, "helper_failed"], ["C", false, "workspace_ai_credits_exhausted"]]);
    expect(result.helpers[0].answer!.length).toBe(HELPER_ANSWER_MAX_CHARS + 1);
    expect(result.note).toContain("read-only helper agents");
  });

  it("passes a stop from the person straight through", async () => {
    const abort = Object.assign(new Error("stopped"), { name: "AbortError" });
    await expect(runHelperAgents([{ title: "A", instruction: "a" }], vi.fn(async () => { throw abort; }))).rejects.toBe(abort);
  });

  it("gives helpers only low-risk tools, never routines or helpers of their own", () => {
    const tools = helperToolNames(TOOL_REGISTRY, ROUTINE_TOOLS);
    expect(tools).not.toContain(HELPER_AGENT_TOOL);
    expect(tools.some(name => ROUTINE_TOOLS.has(name))).toBe(false);
    expect(tools.every(name => findTool(name)?.riskLevel === "low")).toBe(true);
    expect(tools).toContain("read_github_file");
    expect(findTool(HELPER_AGENT_TOOL)?.riskLevel).toBe("low");
  });
});
