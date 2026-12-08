import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({auth:vi.fn(),find:vi.fn(),upsert:vi.fn(),update:vi.fn(),cas:vi.fn(),create:vi.fn(),automations:vi.fn(),validate:vi.fn(),audit:vi.fn(),decrypt:vi.fn(),url:vi.fn()}));
vi.mock('@/lib/desktop/resolveRequestDesktopSession',()=>({resolveRequestDesktopSession:m.auth}));
vi.mock('@/lib/security/credentialVault',()=>({encryptScopedCredential:()=> 'new-cipher',decryptScopedCredential:m.decrypt}));
vi.mock("@/lib/security/customerKeyServer", async () => {
  const vault = await import("@/lib/security/credentialVault");
  return { encryptSecretValue: async (_o: string, v: string, c: string) => vault.encryptScopedCredential(v, c), decryptSecretValue: async (_o: string, v: string, c: string) => vault.decryptScopedCredential(v, c) };
});
vi.mock('@/lib/releaseops/auditEventResponder',()=>({appendAuditEvent:m.audit}));
vi.mock('@/lib/integrations/airflow/airflowClient',()=>({validateAirflowBaseUrl:m.url,AirflowClient:class {validate=m.validate}}));
vi.mock('@/lib/db',()=>{const model={findUnique:m.find,upsert:m.upsert,update:m.update,updateMany:m.cas,create:m.create};return{prisma:{tenantIntegrationConnection:model,durableAgentWorkflow:{findMany:async()=>[]},airflowAutomation:{updateMany:m.automations},$transaction:async(fn:any)=>typeof fn==='function'?fn({tenantIntegrationConnection:model,airflowAutomation:{updateMany:m.automations}}):Promise.all(fn)}}});
import {GET,PUT,DELETE} from '../route';
import {loadAirflowClient} from '@/lib/integrations/airflow/connection';
const actor={id:'session',userId:'owner',organizationId:'tenant',credentialKind:'desktop_session',capabilities:['connections:manage']};
let row:any;
const request=(method='PUT')=>new NextRequest('https://axiom.test/api/desktop/airflow/connection',{method,...(method==='PUT'?{headers:{'content-type':'application/json'},body:JSON.stringify({baseUrl:'https://airflow.example',authMode:'token',token:'synthetic'})}:{})});
beforeEach(()=>{vi.resetAllMocks();row={id:'connection',organizationId:'tenant',provider:'airflow',status:'active',revokedAt:null,updatedAt:new Date('2026-10-26T00:00:00Z'),encryptedCredential:'old-cipher',consentedByUserId:'owner',scopesJson:{baseUrl:'https://airflow.example'},lastValidatedAt:null};m.url.mockImplementation(async(v:string)=>v);m.auth.mockResolvedValue(actor);m.find.mockImplementation(async()=>row?{...row}:null);m.validate.mockResolvedValue({version:'3.3.2',dagCount:1});m.audit.mockResolvedValue(undefined);m.upsert.mockImplementation(async({create,update})=>{row={...(row??{}),...(row?update:create)};return row});m.update.mockImplementation(async({data})=>Object.assign(row,data));m.cas.mockImplementation(async({where,data})=>{if(!row||Object.entries(where).some(([k,v])=>v instanceof Date?row[k]?.getTime()!==v.getTime():row[k]!==v))return{count:0};Object.assign(row,data);return{count:1}});m.create.mockImplementation(async({data})=>{if(row)throw Error('unique');row={...data};return row});m.decrypt.mockReturnValue(JSON.stringify({authMode:'token',token:'synthetic'}));m.automations.mockResolvedValue({count:1})});
it.each(['disconnect','reconnect'])('does not overwrite %s during provider validation',async change=>{m.validate.mockImplementation(async()=>{if(change==='disconnect'){row.status='revoked';row.revokedAt=new Date()}else{row.encryptedCredential='newer-cipher';row.updatedAt=new Date('2026-10-26T00:00:01Z')}return{version:'3.3.2',dagCount:1}});expect((await PUT(request())).status).toBe(409);expect(row.encryptedCredential).toBe(change==='reconnect'?'newer-cipher':'old-cipher');expect(m.audit).not.toHaveBeenCalled()});
it.each([null,{...actor,id:'changed'},{...actor,userId:'other'},{...actor,organizationId:'other'}])('refuses changed authority after validation %j',async current=>{m.auth.mockResolvedValueOnce(actor).mockResolvedValue(current);expect((await PUT(request())).ok).toBe(false);expect(m.upsert).not.toHaveBeenCalled();expect(m.cas).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled()});
it('uses conditional replacement for an ordinary existing connection',async()=>{const response=await PUT(request());expect(response.ok).toBe(true);expect(m.upsert).not.toHaveBeenCalled();expect(m.cas).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({id:'connection',organizationId:'tenant',provider:'airflow',updatedAt:new Date('2026-10-26T00:00:00Z'),encryptedCredential:'old-cipher',revokedAt:null})}));expect(m.audit).toHaveBeenCalledTimes(1)});
it('does not overwrite a connection created while absent-row validation runs',async()=>{row=null;m.validate.mockImplementation(async()=>{row={id:'other',encryptedCredential:'other-cipher'};return{version:'3.3.2',dagCount:1}});expect((await PUT(request())).ok).toBe(false);expect(row.encryptedCredential).toBe('other-cipher');expect(m.upsert).not.toHaveBeenCalled()});
it('creates a new connection without an upsert',async()=>{row=null;expect((await PUT(request())).ok).toBe(true);expect(m.create).toHaveBeenCalledTimes(1);expect(m.upsert).not.toHaveBeenCalled()});
it('refuses active records carrying a revocation timestamp for reads',async()=>{row.revokedAt=new Date();expect((await (await GET(request('GET'))).json()).data.connected).toBe(false);await expect(loadAirflowClient('tenant')).rejects.toThrow();expect(m.decrypt).not.toHaveBeenCalled()});
it('does not retry an unknown replacement acknowledgment',async()=>{m.cas.mockRejectedValue(new Error('lost ack'));expect((await PUT(request())).ok).toBe(false);expect(m.cas).toHaveBeenCalledTimes(1);expect(m.audit).not.toHaveBeenCalled();expect(m.upsert).not.toHaveBeenCalled()});
it('does not disconnect a concurrently replaced connection',async()=>{m.auth.mockImplementation(async()=>{if(m.auth.mock.calls.length===2){row.encryptedCredential='newer';row.updatedAt=new Date('2026-10-26T00:00:01Z')}return actor});expect((await DELETE(request('DELETE'))).status).toBe(409);expect(row.status).toBe('active');expect(m.audit).not.toHaveBeenCalled()});
it('does not label a timestamp-revoked row active',async()=>{row.revokedAt=new Date();const body=await (await GET(request('GET'))).json();expect(body.data.status).toBe('revoked');expect(body.data.connected).toBe(false)});
it('does not expose arbitrary provider or storage errors',async()=>{m.validate.mockRejectedValue(new Error('synthetic-secret-token'));const response=await PUT(request());expect(JSON.stringify(await response.json())).not.toContain('synthetic-secret-token')});
it('rechecks authority before the transaction writes',async()=>{m.auth.mockResolvedValueOnce(actor).mockResolvedValueOnce(actor).mockResolvedValue(null);expect((await PUT(request())).ok).toBe(false);expect(m.cas).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled()});
it('does not downgrade the committed connection when audit recording fails',async()=>{m.audit.mockRejectedValue(new Error('private-audit'));expect((await PUT(request())).ok).toBe(false);expect(m.cas).toHaveBeenCalledTimes(1);expect(row.status).toBe('active')});

it.each(['revoke','reconnect'])('refuses a connection changed during DNS validation: %s',async change=>{m.url.mockImplementation(async(v:string)=>{if(change==='revoke'){row.revokedAt=new Date();row.status='revoked'}else{row.encryptedCredential='newer-cipher';row.updatedAt=new Date('2026-10-26T00:00:01Z')}return v});await expect(loadAirflowClient('tenant')).rejects.toThrow();expect(m.decrypt).not.toHaveBeenCalled()});

it("returns the same workspace's recorded validation without accessing credentials", async () => {
  row.lastValidatedAt = new Date("2026-11-22T09:00:00Z");
  const response = await GET(request("GET"));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect((await response.json()).data).toMatchObject({connected:true, status:"active", lastValidatedAt:row.lastValidatedAt.toISOString()});
  expect(m.auth).toHaveBeenCalledTimes(2);
  expect(m.auth).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({recordHeartbeat:false, allowApiKey:false, requiredCapability:"workspace:read"}));
  expect(m.decrypt).not.toHaveBeenCalled();
  expect(m.validate).not.toHaveBeenCalled();
});
it("withholds pending metadata when the paired session changes", async () => {
  m.auth.mockResolvedValueOnce(actor).mockResolvedValueOnce({...actor, id:"replaced"});
  const response = await GET(request("GET"));
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ok:false,error:"desktop_session_required"});
});
it("separates unavailable Airflow storage from a verified missing connection", async () => {
  m.find.mockRejectedValueOnce(new Error("private database failure")).mockResolvedValueOnce(null);
  const outage=await GET(request("GET"));
  expect(outage.status).toBe(503);
  expect(await outage.json()).toEqual({ok:false,error:"airflow_connection_unavailable"});
  const missing=await GET(request("GET"));
  expect(missing.status).toBe(200);
  expect(await missing.json()).toEqual({ok:true,data:{connected:false,status:"not_connected"}});
});
