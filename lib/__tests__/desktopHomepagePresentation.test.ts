import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function source(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

describe("desktop homepage presentation contract", () => {
  it("uses a direct, stable headline without character-level animation", () => {
    const page = source("components/marketing/AxiomPublicHero.tsx");

    expect(page).toContain("Change safety for regulated teams.");
    expect(page).toContain("Built for teams that answer to auditors. Free to start.");
    expect(page).not.toContain("SplitText");
    expect(page).not.toContain('splitBy="char"');
  });

  it("aligns navigation and hero to the same wide desktop grid", () => {
    const page = source("app/page.tsx");
    const navigation = source("components/Navigation.tsx");

    expect(page).toContain('max-w-[1280px]');
    expect(navigation).toContain('max-w-[1280px]');
    expect(navigation).toContain('xl:flex');
    expect(navigation).toContain('xl:hidden');
  });

  it("keeps the hero atmosphere calm and removes the split-screen beam", () => {
    const page = source("app/page.tsx");
    expect(page).toContain('axiom-canvas');
    expect(page).not.toContain('hero-beam-vertical');
    expect(page).not.toContain('hero-beam-flare');
    expect(page).not.toContain('hero-beam-converge');
  });

  it("gives the product walkthrough a complete operational frame", () => {
    const page = source("app/page.tsx");
    expect(page).toContain('Request completeness');
    expect(page).toContain('Immutable history');
    expect(page).toContain('SHA-256 digest');
    expect(page).toContain('Technical validation');
    expect(page).toContain('Functional validation');
  });

  it("uses a quiet support control instead of the oversized glowing pill", () => {
    const chat = source("components/AIChatWidget.tsx");

    expect(chat).toContain('Ask Axiom');
    expect(chat).not.toContain('chat-bubble-glow');
    expect(chat).not.toContain('Let&apos;s chat');
  });
});
