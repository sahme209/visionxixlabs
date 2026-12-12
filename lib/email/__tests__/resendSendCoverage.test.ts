import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Resend } from "resend";
import { RESEND_SEND_TIMEOUT_MS, resendSendOptions } from "../resendSend";

/** Every source file (not tests) under these roots. */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** The text of each `emails.send(...)` call, parentheses balanced. */
function sendCalls(text: string): string[] {
  const calls: string[] = [];
  let i = text.indexOf("emails.send(");
  while (i >= 0) {
    let k = i + "emails.send(".length;
    let depth = 1;
    let quote: string | null = null;
    while (depth && k < text.length) {
      const c = text[k];
      if (quote) {
        if (c === "\\") k++;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      k++;
    }
    calls.push(text.slice(i, k));
    i = text.indexOf("emails.send(", k);
  }
  return calls;
}

describe("Resend sends have a time limit", () => {
  it("every emails.send in lib/, app/ and components/ passes resendSendOptions()", () => {
    const root = process.cwd();
    const missing: string[] = [];
    let seen = 0;
    for (const dir of ["lib", "app", "components"]) {
      for (const file of sources(join(root, dir))) {
        for (const call of sendCalls(readFileSync(file, "utf8"))) {
          seen++;
          if (!call.includes("resendSendOptions()")) missing.push(`${file.slice(root.length + 1)}: ${call.slice(0, 80)}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });

  it("a hung Resend API returns the SDK's ordinary error after the limit instead of waiting forever", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const hung = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    vi.stubGlobal("fetch", hung);
    try {
      const started = Date.now();
      const result = await new Resend("re_test").emails.send(
        { from: "a@example.test", to: "b@example.test", subject: "s", text: "t" },
        { signal: AbortSignal.timeout(50) },
      );
      expect(result.data).toBeNull();
      expect(result.error).not.toBeNull();
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(hung).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("gives each send a fresh 15 s signal", () => {
    expect(RESEND_SEND_TIMEOUT_MS).toBe(15_000);
    const a = resendSendOptions().signal;
    const b = resendSendOptions().signal;
    expect(a).not.toBe(b);
    expect(a.aborted).toBe(false);
  });
});
