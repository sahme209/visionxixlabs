import { describe, expect, it, vi } from "vitest";
import { createJiraFetcher } from "../jiraFetcher";
import { createLinearFetcher } from "../linearFetcher";
import { createServiceNowFetcher } from "../serviceNowFetcher";
import { createAzureDevOpsFetcher } from "../azureDevOpsFetcher";

// A ticket or work-item system that never answers must not hold a release check open:
// every call carries an abort signal (15 s), and an aborted call fails like any other error.
function timingOutFetch() {
  // What fetch does when its signal's timeout fires.
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> => { throw new DOMException("The operation timed out.", "TimeoutError"); });
}

const calls: Array<[string, (f: typeof fetch) => Promise<unknown>]> = [
  ["Jira", (f) => createJiraFetcher({ baseUrl: "https://acme.example.test", email: "a@example.test", apiToken: "t", fetchImpl: f }).listIssues({})],
  ["Linear", (f) => createLinearFetcher({ apiKey: "k", fetchImpl: f }).listIssues({})],
  ["ServiceNow", (f) => createServiceNowFetcher({ instanceUrl: "https://acme.example.test", user: "u", pass: "p", fetchImpl: f }).listChanges({})],
  ["Azure DevOps", (f) => createAzureDevOpsFetcher({ pat: "p", fetchImpl: f }).listPullRequests({ org: "o", project: "p", repository: "r" } as never, {})],
];

describe("ticket and work-item fetchers", () => {
  it.each(calls)("%s sends every call with a timeout signal and fails when it fires", async (_name, call) => {
    const f = timingOutFetch();
    await expect(call(f as unknown as typeof fetch)).rejects.toThrow(/timed out/);
    const init = f.mock.calls[0]![1]!;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal!.aborted).toBe(false);
  });
});
