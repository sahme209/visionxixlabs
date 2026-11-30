import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("resend", () => ({ Resend: class {} }));
vi.mock("@/lib/execution/pluginEngine", () => ({ executePlugin: vi.fn() }));
vi.mock("@/lib/starterToken", () => ({ createStarterToken: vi.fn() }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/axiom/emailTemplates", () => ({ executiveSummaryEmail: vi.fn() }));

import { plainTextEmailHtml } from "../contactResolutionTools";

describe("agent email HTML", () => {
  it("sends agent-written text as text, so injected markup cannot become a link or script", () => {
    const html = plainTextEmailHtml('Hi\n<a href="https://evil.example">Reset password</a><script>x()</script>');
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<script>");
    expect(html).toBe("<p>Hi</p><p>&lt;a href=&quot;https://evil.example&quot;&gt;Reset password&lt;/a&gt;&lt;script&gt;x()&lt;/script&gt;</p>");
  });
});
