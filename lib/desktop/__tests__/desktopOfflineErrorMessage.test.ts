import { describe, expect, it } from "vitest";
import { humanError, OFFLINE_MESSAGE, plainError } from "../../../desktop/src/lib/errorMessages";

describe("offline errors", () => {
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "error sending request for url (https://visionxixlabs.com/api/desktop/environments)"])("explains %s as a connection problem", (raw) => {
    expect(plainError(raw)).toBe(OFFLINE_MESSAGE);
    expect(humanError(raw, "fallback")).toBe(OFFLINE_MESSAGE);
  });
  it("keeps other sentences and codes as before", () => {
    expect(plainError("Production needs a branch policy.")).toBe("Production needs a branch policy.");
    expect(humanError("some_unknown_code", "fallback")).toBe("fallback");
  });
});
