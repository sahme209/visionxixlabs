import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { BLOG_POSTS, getPostBySlug } from "../posts";

describe("blog posts", () => {
  it("has unique slugs and exactly one featured post", () => {
    const slugs = BLOG_POSTS.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(BLOG_POSTS.filter((p) => p.featured)).toHaveLength(1);
  });

  it("marks every pre-rename post as archived and nothing current", () => {
    for (const p of BLOG_POSTS) {
      expect(Boolean(p.archived)).toBe(p.publishedAt < "2026-12-01");
    }
  });

  it("puts the change-safety post first with its sources and a working next link", () => {
    const post = getPostBySlug("three-outages-that-skipped-the-pipeline");
    expect(post).toBeDefined();
    expect(BLOG_POSTS.find((p) => p.featured)?.slug).toBe(post!.slug);
    expect(post!.sources?.length).toBeGreaterThanOrEqual(3);
    for (const s of post!.sources!) expect(s.href).toMatch(/^https:\/\//);
    expect(post!.next?.href).toBe("/change-safety#estimate");
    expect(existsSync("app/(marketing)/change-safety/page.tsx")).toBe(true);
  });

  it("states the detection limit and makes no prevention or compliance claim", () => {
    const text = getPostBySlug("three-outages-that-skipped-the-pipeline")!.body.join("\n");
    expect(text).toMatch(/governs the changes it is told about/);
    expect(text).toMatch(/audit log is delivered/);
    expect(text).not.toMatch(/would have prevented|guarantee|compliant|certified/i);
  });
});

describe("finance post-mortem post", () => {
  it("cites regulators and keeps the detection limit", () => {
    const post = getPostBySlug("the-server-that-was-missed-and-the-migration-that-moved-everyone")!;
    expect(post.archived).toBeUndefined();
    expect(post.sources!.map((s) => s.href)).toEqual(expect.arrayContaining(["https://www.sec.gov/news/press-release/2013-222"]));
    const text = post.body.join("\n");
    expect(text).toMatch(/only when their audit logs reach V19/);
    expect(text).not.toMatch(/would have prevented|guarantee|compliant|certified/i);
  });
});
