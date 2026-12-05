import { describe, expect, it } from "vitest";
import { boundedPageText, htmlToReadableText, normalizeWebSearchOutput, parseWebPageArgs, parseWebSearchArgs, WEB_PAGE_MAX_TEXT_CHARS } from "../webResearch";

describe("parseWebSearchArgs", () => {
  it("accepts one trimmed single-line query", () => {
    expect(parseWebSearchArgs({ query: "  latest  Node LTS\n" })).toEqual({ ok: true, query: "latest Node LTS" });
  });
  it.each([null, [], {}, { query: 3 }, { query: "a" }, { query: "x".repeat(401) }, { query: "ok query", extra: 1 }])("refuses %j", args => {
    expect(parseWebSearchArgs(args)).toEqual({ ok: false, error: "invalid_web_search_query" });
  });
});

describe("parseWebPageArgs", () => {
  it("accepts an https URL and drops the fragment", () => {
    const parsed = parseWebPageArgs({ url: "https://example.com/a?b=1#top" });
    expect(parsed.ok && parsed.url.toString()).toBe("https://example.com/a?b=1");
  });
  it.each(["ftp://example.com", "file:///etc/passwd", "https://user:pw@example.com", "https://example.com:8443/", "not a url", "javascript:alert(1)"])("refuses %s", url => {
    expect(parseWebPageArgs({ url })).toEqual({ ok: false, error: "invalid_web_url" });
  });
  it("refuses extra keys", () => {
    expect(parseWebPageArgs({ url: "https://example.com", headers: {} })).toEqual({ ok: false, error: "invalid_web_url" });
  });
});

describe("normalizeWebSearchOutput", () => {
  it("keeps cited hits, drops unsafe or duplicate URLs and bounds excerpts", () => {
    const result = normalizeWebSearchOutput("q", {
      search_id: "s1",
      results: [
        { url: "https://a.example/one", title: "One", publish_date: "2026-11-30T10:00:00Z", excerpts: ["first", "second"] },
        { url: "https://a.example/one", title: "Dup", excerpts: [] },
        { url: "javascript:alert(1)", title: "Bad", excerpts: [] },
        { url: "https://b.example/two", title: "", excerpts: ["x".repeat(5_000)] },
      ],
    });
    expect(result?.results).toHaveLength(2);
    expect(result?.results[0]).toEqual({ title: "One", url: "https://a.example/one", published: "2026-11-30", excerpt: "first\nsecond" });
    expect(result?.results[1].title).toBe("b.example");
    expect(result?.results[1].excerpt.length).toBeLessThanOrEqual(1_200);
  });
  it("caps the number of hits at eight", () => {
    const results = Array.from({ length: 20 }, (_, i) => ({ url: `https://e.example/${i}`, title: `t${i}`, excerpts: ["e"] }));
    expect(normalizeWebSearchOutput("q", { results })?.results).toHaveLength(8);
  });
  it("returns null for an error output", () => {
    expect(normalizeWebSearchOutput("q", { error: "api_error", message: "down" })).toBeNull();
    expect(normalizeWebSearchOutput("q", undefined)).toBeNull();
  });
});

describe("htmlToReadableText", () => {
  it("keeps headings and paragraphs, drops scripts, styles and navigation", () => {
    const { title, text } = htmlToReadableText(`<html><head><title>Release &amp; notes</title><style>p{}</style></head>
      <body><nav>Home Menu</nav><h1>Version 2</h1><p>Fixed&nbsp;a bug.</p><script>steal()</script><ul><li>One</li></ul><footer>Legal</footer></body></html>`);
    expect(title).toBe("Release & notes");
    expect(text).toBe("Version 2\nFixed a bug.\n- One");
  });
});

describe("boundedPageText", () => {
  it("truncates long text and says so", () => {
    const long = boundedPageText("a".repeat(WEB_PAGE_MAX_TEXT_CHARS + 10));
    expect(long.truncated).toBe(true);
    expect(long.text.length).toBe(WEB_PAGE_MAX_TEXT_CHARS + 1);
    expect(boundedPageText("short")).toEqual({ text: "short", truncated: false });
  });
});
