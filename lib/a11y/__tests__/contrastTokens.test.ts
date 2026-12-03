/**
 * WCAG 2.2 SC 1.4.3 guard for the muted-text color tokens on every dark
 * canvas: website + cockpit (app/globals.css, cockpit.css) and the desktop
 * app (desktop/src/styles.css). Reads the real CSS so a regression in any
 * token fails CI.
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {describe,expect,it} from "vitest";
import {AA_NORMAL_TEXT,contrastRatio,parseColor} from "../contrast";

const root = join(__dirname, "../../..");
const css = (file: string) => readFileSync(join(root, file), "utf8");

function block(source: string, selector: RegExp): string {
  const match = selector.exec(source);
  if (!match) throw new Error(`selector_not_found:${selector}`);
  const start = source.indexOf("{", match.index) + 1;
  let depth = 1, i = start;
  while (depth && i < source.length) { if (source[i] === "{") depth++; else if (source[i] === "}") depth--; i++; }
  return source.slice(start, i - 1);
}
function variable(source: string, name: string): string {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(source);
  if (!match) throw new Error(`variable_not_found:${name}`);
  return match[1].replace(/\/\*.*?\*\//g, "").trim();
}

describe("contrast helper", () => {
  it("matches published WCAG reference ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#777777", "#ffffff")).toBeLessThan(AA_NORMAL_TEXT);
    expect(parseColor("17 22 21")).toEqual([17, 22, 21]);
    expect(parseColor("#abc")).toEqual([170, 187, 204]);
  });
});

describe("website and cockpit", () => {
  const globals = css("app/globals.css");
  const body = block(globals, /\nbody \{\n  --color-zinc-500/);
  const backgrounds = ["#000000", "#090a08", "#101010", "#111111", "#151517", "#1a1b1e"];
  it.each(["--color-zinc-500", "--color-zinc-600"])("%s is at least 4.5:1 on every dark canvas", token => {
    const value = variable(body, token);
    for (const background of backgrounds) expect(contrastRatio(value, background), `${token} on ${background}`).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
  it("tertiary text token passes on the public canvases", () => {
    const value = variable(globals, "--text-tertiary");
    for (const background of ["#090a08", "#0d0e0c", "#101010", "#121310", "#181916"]) expect(contrastRatio(value, background)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
  it("light surfaces restore the stock tokens instead of the lifted ones", () => {
    expect(globals).toMatch(/body :is\(\.bg-white, \.bg-zinc-50, \.bg-zinc-100, \.bg-zinc-200, \[data-surface="light"\]\) \{\n  --color-zinc-500: oklch\(55\.2% /);
  });
  it("cockpit muted text and focus outline pass", () => {
    const cockpit = css("components/cockpit/cockpit.css");
    const muted = /:is\(\.text-zinc-500, \.text-zinc-600\) \{ color: (#[0-9a-f]{6}); \}/.exec(cockpit)?.[1];
    expect(muted).toBeDefined();
    for (const background of ["#000000", "#111111", "#151517", "#171717"]) expect(contrastRatio(muted!, background)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    const outline = /\.cockpit-shell :is\(.*?\):focus-visible \{ outline: 2px solid (#[0-9a-f]{6})/.exec(cockpit)?.[1];
    expect(outline).toBeDefined();
    expect(contrastRatio(outline!, "#000000")).toBeGreaterThanOrEqual(3);
  });
});

describe("desktop app", () => {
  const styles = css("desktop/src/styles.css");
  const dark = block(styles, /@layer base \{\n  :root \{/);
  const light = block(styles, /html\[data-theme='light'\] \{/);
  const darkBackgrounds = ["--axiom-bg", "--axiom-bg-elev", "--axiom-surface", "--axiom-surface-2"].map(name => variable(dark, name));
  it.each(["--neutral-zinc-400", "--neutral-zinc-500", "--neutral-zinc-600"])("dark theme %s is at least 4.5:1 on canvas and panels", token => {
    const value = variable(dark, token);
    for (const background of [...darkBackgrounds, "#1a1b1e"]) expect(contrastRatio(value, background), `${token} on ${background}`).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
  it.each(["--neutral-zinc-400", "--neutral-zinc-500", "--neutral-zinc-600"])("light theme %s is at least 4.5:1 on its canvases", token => {
    const value = variable(light, token);
    for (const background of ["#fffef9", "#f0eee6"]) expect(contrastRatio(value, background), `${token} on ${background}`).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
});
