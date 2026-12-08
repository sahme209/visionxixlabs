import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redactRuntimeLine } from "@/lib/hosting/hostingKernel";
import { parseTraffic } from "@/lib/hosting/hostingOps";
import { AROUND_MS, droppedCount, findWords, parseRuntimeFilters, runtimeSentence, runtimeWindow } from "@/lib/hosting/hostingRuntimeLog";

const NOW = Date.UTC(2026, 11, 8, 10, 0, 0);

describe("parseRuntimeFilters", () => {
  it("falls back to safe defaults", () => {
    expect(parseRuntimeFilters(new URLSearchParams("range=9y&level=debug&environment=../x&before=abc&around=nope&slot=web&issue=XYZ"), NOW))
      .toEqual({ range: "24h", level: "all", environment: "all", find: "", before: null, around: null, slot: null, issue: null });
    expect(parseRuntimeFilters(new URLSearchParams("issue=0123456789abcdef"), NOW).issue).toBe("0123456789abcdef");
    expect(parseRuntimeFilters(new URLSearchParams("range=1h&level=error&environment=previews&find=time%00out%20orders&before=1765180800000_9"), NOW))
      .toMatchObject({ range: "1h", level: "error", environment: "previews", find: "timeout orders", before: { at: 1765180800000, id: BigInt(9) } });
  });
  it("only takes a request time inside the kept period, and a slot only with it", () => {
    expect(parseRuntimeFilters(new URLSearchParams(`around=${NOW - 60_000}&slot=web-prod`), NOW)).toMatchObject({ around: NOW - 60_000, slot: "web-prod" });
    expect(parseRuntimeFilters(new URLSearchParams(`around=${NOW - 5 * 86_400_000}&slot=web-prod`), NOW)).toMatchObject({ around: null, slot: null });
    expect(parseRuntimeFilters(new URLSearchParams(`around=${NOW + 3_600_000}`), NOW).around).toBeNull();
    expect(parseRuntimeFilters(new URLSearchParams(`around=${NOW}&slot=Web Prod!`), NOW)).toMatchObject({ around: NOW, slot: null });
    expect(parseRuntimeFilters(new URLSearchParams("slot=web-prod"), NOW).slot).toBeNull();
  });
});

describe("runtime window and search", () => {
  it("reads the range, or 30 seconds either side of a request", () => {
    const f = parseRuntimeFilters(new URLSearchParams("range=1h"), NOW);
    expect(runtimeWindow(f, NOW)).toEqual({ from: new Date(NOW - 3_600_000), to: null });
    expect(runtimeWindow({ ...f, around: NOW - 1000 }, NOW)).toEqual({ from: new Date(NOW - 1000 - AROUND_MS), to: new Date(NOW - 1000 + AROUND_MS) });
  });
  it("needs every word, at most six", () => {
    expect(findWords("  timeout  orders ")).toEqual(["timeout", "orders"]);
    expect(findWords("a b c d e f g h")).toHaveLength(6);
  });
});

describe("runtimeSentence", () => {
  it("says how much is held and how much was left out", () => {
    expect(runtimeSentence({ error: 3, warn: 1, info: 120, dropped: 2, droppedLines: 45 }, "last hour"))
      .toBe("Holds 3 errors, 1 warning, 120 other lines in the last hour. 45 more lines were left out in busy minutes (at most 60 a minute are kept, errors first).");
    expect(runtimeSentence({ error: 0, warn: 0, info: 1, dropped: 0, droppedLines: 0 }, "last hour")).toBe("Holds 1 other line in the last hour. Nothing was left out.");
  });
  it("is honest when nothing was printed", () => {
    expect(runtimeSentence({ error: 0, warn: 0, info: 0, dropped: 0, droppedLines: 0 }, "last 24 hours")).toMatch(/agent 0\.10\.0/);
  });
  it("reads the count from a left-out marker", () => {
    expect(droppedCount("12 more lines this minute were left out (at most 60 a minute are kept, errors first)")).toBe(12);
    expect(droppedCount("something else")).toBe(0);
  });
});

describe("parseTraffic runtime log", () => {
  const base = { slot: "web-prod", requests: 1, status2xx: 1 };
  it("keeps clean lines from a valid release and strips control characters", () => {
    const [t] = parseTraffic([{ ...base, runtimeLog: { rolloutId: "cmx1abc", dropped: 3, lines: [
      { at: NOW, level: "error", text: "\u001b[31mboom\u001b[0m\u0007 at handler", copy: 2 },
      { at: NOW, level: "loud", text: "x".repeat(5000) },
      { at: "nope", level: "info", text: "bad time" },
      { at: NOW, level: "info", text: "   " },
    ] } }]);
    expect(t!.runtimeLog!.rolloutId).toBe("cmx1abc");
    expect(t!.runtimeLog!.dropped).toBe(3);
    expect(t!.runtimeLog!.lines[0]).toEqual({ at: NOW, level: "error", text: "boom at handler", copy: 2 });
    expect(t!.runtimeLog!.lines[1]!.level).toBe("info");
    expect(t!.runtimeLog!.lines[1]!.text.length).toBeLessThanOrEqual(1000);
    expect(t!.runtimeLog!.lines).toHaveLength(2);
  });
  it("refuses a log with an odd release id and caps the lines at 60", () => {
    const lines = Array.from({ length: 90 }, (_, i) => ({ at: NOW, level: "info", text: `line ${i}` }));
    const [odd] = parseTraffic([{ ...base, runtimeLog: { rolloutId: "../../etc", lines } }]);
    expect(odd!.runtimeLog ?? null).toBeNull();
    const [t] = parseTraffic([{ ...base, runtimeLog: { rolloutId: "cmx1abc", lines } }]);
    expect(t!.runtimeLog!.lines).toHaveLength(60);
    const [none] = parseTraffic([{ ...base, runtimeLog: { rolloutId: "cmx1abc", lines: [] } }]);
    expect(none!.runtimeLog ?? null).toBeNull();
  });
});

describe("redactRuntimeLine", () => {
  it("masks passwords, tokens and connection strings before a line is stored", () => {
    const out = redactRuntimeLine('{"msg":"login","password":"hunter2","apiToken":"abc"} postgres://app:s3cret@db:5432/x Authorization: Bearer eyJabc.def');
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain('"abc"');
    expect(out).not.toContain("s3cret");
    expect(out).not.toContain("eyJabc");
    expect(out).toContain("login");
    expect(redactRuntimeLine("y".repeat(2000)).length).toBeLessThanOrEqual(500);
  });
});

describe("agent runtime log helpers", () => {
  const src = readFileSync("deploy/hosting/agent.mjs", "utf8");
  const fn = (name: string) => src.slice(src.indexOf(`function ${name}(`), src.indexOf("\n}\n", src.indexOf(`function ${name}(`)) + 2);
  const { levelOf, frames } = new Function("Buffer", `${fn("levelOf")}\n${fn("frames")}\nreturn { levelOf, frames };`)(Buffer) as {
    levelOf: (t: string, e: boolean) => string; frames: (b: Buffer) => Array<{ text: string; stderr: boolean }>;
  };
  it("reads a level from the text, JSON loggers and stderr", () => {
    expect(levelOf("Error: connect ECONNREFUSED", false)).toBe("error");
    expect(levelOf('{"level":50,"msg":"x"}', false)).toBe("error");
    expect(levelOf('{"level":"warn","msg":"slow"}', false)).toBe("warn");
    expect(levelOf("request timeout after 3s", true)).toBe("warn");
    expect(levelOf("request timeout after 3s", false)).toBe("info");
    expect(levelOf("GET / 200", true)).toBe("info");
  });
  it("splits Docker's log frames into stdout and stderr", () => {
    const frame = (stream: number, text: string) => { const body = Buffer.from(text); const head = Buffer.alloc(8); head[0] = stream; head.writeUInt32BE(body.length, 4); return Buffer.concat([head, body]); };
    expect(frames(Buffer.concat([frame(1, "hello\n"), frame(2, "oops\n")]))).toEqual([{ text: "hello\n", stderr: false }, { text: "oops\n", stderr: true }]);
    expect(frames(Buffer.from("plain tty output"))).toEqual([{ text: "plain tty output", stderr: false }]);
  });
});
