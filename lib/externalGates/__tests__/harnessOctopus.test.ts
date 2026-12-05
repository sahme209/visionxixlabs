import { describe, expect, it } from "vitest";
import { harnessDecisionRequest, harnessExternalKey, httpsOrigin, octopusSubmitRequest, parseHarnessWaiting, parseOctopusWaiting, pickOctopusIntervention, readAccountName, whoAmIRequest } from "../harnessOctopus";

const harnessBody = { executionId: "Abc123_xyz", orgIdentifier: "default", projectIdentifier: "web", environment: "prod-eu", service: "checkout", commit: "279484C09FBE" };

describe("Harness", () => {
  it("reads the waiting execution and refuses unexpanded expressions", () => {
    const r = parseHarnessWaiting(harnessBody);
    expect(r).toEqual({ ok: true, value: { executionId: "Abc123_xyz", orgIdentifier: "default", projectIdentifier: "web", callbackId: null, commit: "279484c09fbe", pipeline: null, service: "checkout", environment: "prod-eu" } });
    expect(parseHarnessWaiting({ ...harnessBody, executionId: "<+pipeline.executionId>" })).toEqual({ ok: false, error: "missing_harness_ids" });
    expect(parseHarnessWaiting({ ...harnessBody, callbackId: "bad id" })).toEqual({ ok: false, error: "invalid_callback_id" });
  });
  it("approves or rejects the execution's approval step as the service account", () => {
    const r = parseHarnessWaiting({ ...harnessBody, callbackId: "v19" });
    if (!r.ok) throw new Error("parse");
    expect(harnessExternalKey("https://app.harness.io", r.value)).toBe("https://app.harness.io:default:web:Abc123_xyz:v19");
    const { url, init } = harnessDecisionRequest("https://app.harness.io", { token: "pat.x", account: "acct1" }, r.value, "failed", "Not approved in V19");
    expect(url).toBe("https://app.harness.io/gateway/pipeline/api/v1/orgs/default/projects/web/approvals/execution/Abc123_xyz?callback_id=v19");
    expect(init.headers).toMatchObject({ "x-api-key": "pat.x", "Harness-Account": "acct1" });
    expect(JSON.parse(init.body!)).toEqual({ action: "REJECT", comments: "Not approved in V19" });
  });
});

describe("Octopus Deploy", () => {
  it("reads the waiting task", () => {
    expect(parseOctopusWaiting({ taskId: "ServerTasks-88", spaceId: "Spaces-1", project: "Web", release: "1.4.2", environment: "Production" })).toEqual({ ok: true, value: { taskId: "ServerTasks-88", spaceId: "Spaces-1", project: "Web", release: "1.4.2", environment: "Production" } });
    expect(parseOctopusWaiting({ taskId: "#{Octopus.Task.Id}", spaceId: "Spaces-1" })).toEqual({ ok: false, error: "missing_octopus_ids" });
  });
  it("picks exactly one pending manual intervention on the task", () => {
    const item = { Id: "Interruptions-7", IsPending: true, TaskId: "ServerTasks-88", Type: "ManualIntervention", CanTakeResponsibility: true, HasResponsibility: false };
    expect(pickOctopusIntervention({ Items: [item, { ...item, Id: "Interruptions-8", TaskId: "ServerTasks-9" }] }, "ServerTasks-88")).toEqual({ id: "Interruptions-7", canTake: true, hasResponsibility: false });
    expect(pickOctopusIntervention({ Items: [{ ...item, Type: "GuidedFailure" }] }, "ServerTasks-88")).toBeNull();
    expect(pickOctopusIntervention({ Items: [item, { ...item, Id: "Interruptions-9" }] }, "ServerTasks-88")).toBeNull();
    expect(pickOctopusIntervention(null, "ServerTasks-88")).toBeNull();
  });
  it("submits Proceed or Abort with the V19 note", () => {
    const { url, init } = octopusSubmitRequest("https://octo.acme.example", { token: "API-X" }, "Spaces-1", "Interruptions-7", "succeeded", "Approved in V19");
    expect(url).toBe("https://octo.acme.example/api/Spaces-1/interruptions/Interruptions-7/submit");
    expect(init.headers["X-Octopus-ApiKey"]).toBe("API-X");
    expect(JSON.parse(init.body!)).toEqual({ Id: "Interruptions-7", SpaceId: "Spaces-1", Result: "Proceed", Notes: "Approved in V19" });
  });
});

describe("connections", () => {
  it("accepts https origins only", () => {
    expect(httpsOrigin("https://App.Harness.io/ng")).toBe("https://app.harness.io");
    expect(httpsOrigin("http://octo.acme.example")).toBeNull();
    expect(httpsOrigin("https://octo.acme.example:25")).toBeNull();
  });
  it("asks each tool who the key belongs to", () => {
    expect(whoAmIRequest("octopus", "https://o.example", { token: "API-X" }).url).toBe("https://o.example/api/users/me");
    expect(whoAmIRequest("harness", "https://app.harness.io", { token: "pat", account: "a1" }).url).toBe("https://app.harness.io/ng/api/user/currentUser?accountIdentifier=a1");
    expect(readAccountName("octopus", { Username: "v19-service" })).toBe("v19-service");
    expect(readAccountName("harness", { data: { email: "v19@acme.example" } })).toBe("v19@acme.example");
    expect(readAccountName("harness", {})).toBeNull();
  });
});
