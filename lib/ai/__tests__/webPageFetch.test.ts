import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fetchPublicWebPage } from "../webPageFetch";

type Page = { status: number; location?: string; contentType: string; body: Buffer };
const html = (body: string): Page => ({ status: 200, contentType: "text/html; charset=utf-8", body: Buffer.from(body) });

describe("fetchPublicWebPage", () => {
  it("returns readable text and the page title", async () => {
    const get = vi.fn(async () => html("<title>Docs</title><h1>Hello</h1><p>World</p>"));
    const result = await fetchPublicWebPage(new URL("https://docs.example.com/x"), { get });
    expect(result).toEqual({ ok: true, result: { kind: "web_page", url: "https://docs.example.com/x", title: "Docs", text: "Hello\nWorld", truncated: false } });
  });

  it.each(["http://localhost/", "http://127.0.0.1/", "http://169.254.169.254/latest/meta-data", "http://10.0.0.5/", "http://printer.local/", "http://db.internal/", "http://[::1]/", "http://intranet/"])("refuses %s before any request", async url => {
    const get = vi.fn();
    expect(await fetchPublicWebPage(new URL(url), { get })).toEqual({ ok: false, error: "web_page_private_address" });
    expect(get).not.toHaveBeenCalled();
  });

  it("follows a public redirect but refuses a redirect into a private address", async () => {
    const get = vi.fn()
      .mockResolvedValueOnce({ status: 302, location: "/moved", contentType: "", body: Buffer.alloc(0) })
      .mockResolvedValueOnce(html("<p>moved here</p>"));
    const ok = await fetchPublicWebPage(new URL("https://a.example.com/start"), { get });
    expect(ok.ok && ok.result.url).toBe("https://a.example.com/moved");

    const bad = vi.fn().mockResolvedValueOnce({ status: 301, location: "http://169.254.169.254/", contentType: "", body: Buffer.alloc(0) });
    expect(await fetchPublicWebPage(new URL("https://a.example.com/"), { get: bad })).toEqual({ ok: false, error: "web_page_private_address" });
    expect(bad).toHaveBeenCalledTimes(1);
  });

  it("stops after four redirects", async () => {
    const get = vi.fn(async () => ({ status: 302, location: "/again", contentType: "", body: Buffer.alloc(0) }));
    expect(await fetchPublicWebPage(new URL("https://loop.example.com/"), { get })).toEqual({ ok: false, error: "web_page_unreachable" });
    expect(get).toHaveBeenCalledTimes(5);
  });

  it("refuses binary types, HTTP errors and oversize bodies", async () => {
    expect(await fetchPublicWebPage(new URL("https://a.example.com/f.zip"), { get: async () => ({ status: 200, contentType: "application/zip", body: Buffer.alloc(4) }) }))
      .toEqual({ ok: false, error: "web_page_unsupported_type" });
    expect(await fetchPublicWebPage(new URL("https://a.example.com/404"), { get: async () => ({ status: 404, contentType: "text/html", body: Buffer.alloc(0) }) }))
      .toEqual({ ok: false, error: "web_page_http_error" });
    expect(await fetchPublicWebPage(new URL("https://a.example.com/big"), { get: async () => { throw new Error("web_page_too_large"); } }))
      .toEqual({ ok: false, error: "web_page_too_large" });
  });

  it("maps a connect-time private DNS answer to a private-address refusal", async () => {
    const get = async () => { throw Object.assign(new Error("web_page_private_address"), { code: "EV19PRIVATE" }); };
    expect(await fetchPublicWebPage(new URL("https://rebind.example.com/"), { get })).toEqual({ ok: false, error: "web_page_private_address" });
  });

  it("returns plain text and JSON as is", async () => {
    const result = await fetchPublicWebPage(new URL("https://api.example.com/v.json"), { get: async () => ({ status: 200, contentType: "application/json", body: Buffer.from('{"v":"1.2.3"}') }) });
    expect(result.ok && result.result.text).toBe('{"v":"1.2.3"}');
  });
});
