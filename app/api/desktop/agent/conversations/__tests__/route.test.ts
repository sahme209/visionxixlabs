import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolveRequestDesktopSession: vi.fn(),
  create: vi.fn(),
  findMany: vi.fn(),
  consumeToken: vi.fn(),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolveRequestDesktopSession }));
vi.mock("@/lib/api/rateLimiter", () => ({ consumeToken: mocks.consumeToken }));
vi.mock("@/lib/db", () => ({ prisma: { agentConversation: { create: mocks.create, findMany: mocks.findMany } } }));

function request(body: object) {
  return new NextRequest("https://visionxixlabs.com/api/desktop/agent/conversations", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
const session = { id: "sess-1", userId: "user-1", organizationId: "org-1", credentialKind: "desktop_session" as const };

describe("GET /api/desktop/agent/conversations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeToken.mockReturnValue({ allowed: true });
    mocks.resolveRequestDesktopSession.mockResolvedValue(session);
    mocks.findMany.mockResolvedValue([]);
  });

  it("lists only the caller's conversations in recent order", async () => {
    mocks.findMany.mockResolvedValue([{
      id: "conv_1", title: "Deploy widgets", _count: { turns: 2 },
      createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-02T00:00:00Z"),
    }]);
    const { GET } = await import("../route");
    const res = await GET(new NextRequest("https://visionxixlabs.com/api/desktop/agent/conversations"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.conversations[0]).toMatchObject({ id: "conv_1", title: "Deploy widgets", turnCount: 2 });
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: "org-1", userId: "user-1" },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    }));
  });
});

describe("POST /api/desktop/agent/conversations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeToken.mockReturnValue({ allowed: true });
    mocks.resolveRequestDesktopSession.mockResolvedValue(session);
  });

  it("requires a desktop session", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(undefined);
    const { POST } = await import("../route");
    const res = await POST(request({}));
    expect(res.status).toBe(401);
  });

  it("creates a conversation scoped to the caller's org", async () => {
    mocks.create.mockResolvedValue({ id: "conv_1", title: null, createdAt: new Date("2026-01-01") });
    const { POST } = await import("../route");
    const res = await POST(request({}));
    const body = await res.json();
    expect(res.status).toBe(201);
    expect(body.data.id).toBe("conv_1");
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organizationId: "org-1", userId: "user-1" }) }));
  });
});

const historyUrl = "https://visionxixlabs.com/api/desktop/agent/conversations";
it("paginates with a stable bounded cursor while retaining caller ownership", async () => {
  mocks.resolveRequestDesktopSession.mockResolvedValue(session);
  mocks.consumeToken.mockReturnValue({allowed:true});
  const date = new Date("2026-01-02T00:00:00Z");
  mocks.findMany.mockResolvedValue(Array.from({length:51},(_,index)=>({id:`conv_${100-index}`,title:"Airflow",_count:{turns:0},createdAt:date,updatedAt:date})));
  const {GET}=await import("../route");
  const first=await (await GET(new NextRequest(historyUrl+"?q=Airflow"))).json();
  expect(first.data.conversations).toHaveLength(50);
  expect(first.data.nextCursor).toEqual(expect.any(String));
  await GET(new NextRequest(historyUrl+"?q=Airflow&cursor="+first.data.nextCursor));
  const turnMatch={role:{in:["user","assistant"]},content:{contains:"Airflow",mode:"insensitive"}};
  expect(mocks.findMany).toHaveBeenLastCalledWith(expect.objectContaining({where:{organizationId:"org-1",userId:"user-1",AND:[{OR:[{title:{contains:"Airflow",mode:"insensitive"}},{turns:{some:turnMatch}}]},{OR:[{updatedAt:{lt:date}},{updatedAt:date,id:{lt:"conv_51"}}]}]},take:51}));
});

it("finds chats by what was said in them and shows where", async () => {
  mocks.resolveRequestDesktopSession.mockResolvedValue(session);
  mocks.consumeToken.mockReturnValue({allowed:true});
  const date = new Date("2026-01-02T00:00:00Z");
  mocks.findMany.mockResolvedValue([
    {id:"conv_a",title:"Release prep",_count:{turns:4},createdAt:date,updatedAt:date,turns:[{role:"assistant",content:"The staging deploy failed because the Airflow DAG import timed out after 30 seconds."}]},
    {id:"conv_b",title:"Airflow upgrade",_count:{turns:2},createdAt:date,updatedAt:date,turns:[]},
  ]);
  const {GET}=await import("../route");
  const body=await (await GET(new NextRequest(historyUrl+"?q=airflow"))).json();
  expect(body.data.searchesMessages).toBe(true);
  expect(body.data.conversations[0]).toMatchObject({id:"conv_a",match:{role:"assistant",excerpt:"The staging deploy failed because the Airflow DAG import timed out after 30 seconds."}});
  expect(body.data.conversations[1].match).toBeUndefined();
  expect(mocks.findMany).toHaveBeenLastCalledWith(expect.objectContaining({select:expect.objectContaining({turns:{where:{role:{in:["user","assistant"]},content:{contains:"airflow",mode:"insensitive"}},orderBy:{createdAt:"asc"},take:1,select:{role:true,content:true}}})}));
});
it.each(["?cursor=bad","?q="+"a".repeat(201),"?q=a%00b","?cursor="+Buffer.from(JSON.stringify(["not-date","foreign"])).toString("base64url")])("rejects malformed history query before database access: %s",async suffix=>{
  mocks.resolveRequestDesktopSession.mockResolvedValue(session);mocks.findMany.mockClear();
  const {GET}=await import("../route");
  expect((await GET(new NextRequest(historyUrl+suffix))).status).toBe(400);expect(mocks.findMany).not.toHaveBeenCalled();
});
it("returns private bounded failure instead of exposing database errors",async()=>{
  mocks.resolveRequestDesktopSession.mockResolvedValue(session);mocks.consumeToken.mockReturnValue({allowed:true});mocks.findMany.mockRejectedValue(new Error("private database host"));
  const {GET}=await import("../route");const response=await GET(new NextRequest(historyUrl));
  expect(response.status).toBe(503);expect(response.headers.get("cache-control")).toBe("private, no-store");expect(await response.text()).not.toContain("private database host");
});
