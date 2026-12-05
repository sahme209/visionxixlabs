import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LAUNCH_FILM, SHORT_FILMS } from "../V19Films";

const dir = path.join(process.cwd(), "public/media/films");
const films = [LAUNCH_FILM, ...SHORT_FILMS];

describe("V19 films", () => {
  it("ships a video, poster and captions file for every film", () => {
    for (const film of films) {
      for (const ext of ["mp4", "jpg", "vtt"]) expect(existsSync(path.join(dir, `${film.slug}.${ext}`)), `${film.slug}.${ext}`).toBe(true);
      expect(readFileSync(path.join(dir, `${film.slug}.vtt`), "utf8").startsWith("WEBVTT")).toBe(true);
    }
  });

  it("keeps each video small enough to stream on a phone", () => {
    for (const film of films) expect(statSync(path.join(dir, `${film.slug}.mp4`)).size).toBeLessThan(4 * 1024 * 1024);
  });

  it("does not load video before a visitor presses play", () => {
    const source = readFileSync(path.join(process.cwd(), "components/marketing/V19Films.tsx"), "utf8");
    expect(source).toContain('preload="none"');
    expect(source).not.toMatch(/autoPlay/);
  });

  it("makes no compliance or customer claims", () => {
    for (const film of films) expect(`${film.title} ${film.summary}`).not.toMatch(/SOC ?2|certified|compliant|customers? (say|trust)/i);
  });
});
