import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ anthropic: vi.fn(), openai: vi.fn(), online: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { models = { list: m.anthropic }; } }));
vi.mock("openai", () => ({ default: class { models = { list: m.openai }; } }));
vi.mock("@/lib/ai/installationDispatchMode", () => ({ assertOnlineAIDispatch: m.online }));
vi.mock("@/lib/billing/isolatedApplication/runtime", () => ({ denyIsolatedExternalIO: () => undefined }));

import { checkProviderKey } from "../byokKeyCheck";

beforeEach(() => { vi.clearAllMocks(); m.online.mockReturnValue(undefined); });

it("accepts a key the provider answers for", async () => {
  m.anthropic.mockResolvedValue({ data: [] });
  expect(await checkProviderKey("anthropic", "k")).toBe("accepted");
  m.openai.mockResolvedValue({ data: [] });
  expect(await checkProviderKey("openai", "k")).toBe("accepted");
});

it("rejects only on a clear not-authorized answer", async () => {
  m.anthropic.mockRejectedValue(Object.assign(new Error("bad key k"), { status: 401 }));
  expect(await checkProviderKey("anthropic", "k")).toBe("rejected");
  m.openai.mockRejectedValue(Object.assign(new Error("x"), { status: 403 }));
  expect(await checkProviderKey("openai", "k")).toBe("rejected");
  m.anthropic.mockRejectedValue(Object.assign(new Error("busy"), { status: 529 }));
  expect(await checkProviderKey("anthropic", "k")).toBe("unknown");
  m.anthropic.mockRejectedValue(new Error("timeout"));
  expect(await checkProviderKey("anthropic", "k")).toBe("unknown");
});

it("does not call out from an offline installation", async () => {
  m.online.mockImplementation(() => { throw new Error("offline"); });
  expect(await checkProviderKey("anthropic", "k")).toBe("unknown");
  expect(m.anthropic).not.toHaveBeenCalled();
});
