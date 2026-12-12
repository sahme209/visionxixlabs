import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PREFERENCES_UNREAD, subscribeError, subscribeErrorText, subscriptionError, subscriptionErrorText } from "../subscriptionMessages";

describe("subscriptionError", () => {
  it("reads the route's error code", () => {
    expect(subscriptionError({ ok: false, error: "invalid" })).toBe("invalid");
    expect(subscriptionError({ ok: false, error: "rate_limited" })).toBe("rate_limited");
    expect(subscriptionError({ ok: false, error: "unavailable" })).toBe("unavailable");
    expect(subscriptionError({ ok: false, error: "cross_origin_refused" })).toBe("unavailable");
    expect(subscriptionError({})).toBe("unavailable");
  });
  it("treats no answer as the network", () => {
    expect(subscriptionError(null)).toBe("network");
    expect(subscriptionError(undefined)).toBe("network");
  });
});

describe("subscriptionErrorText", () => {
  it("never blames the link for a failure that isn't the link's", () => {
    for (const action of ["confirm", "unsubscribe", "preferences"] as const) {
      for (const error of ["unavailable", "rate_limited", "network"] as const) {
        const t = subscriptionErrorText(action, error);
        expect(t).not.toMatch(/expired|subscribe again/i);
        expect(t).toContain("Try again in a minute");
        if (error !== "network") expect(t).toContain("Nothing changed");
      }
    }
  });
  it("tells someone whose unsubscribe failed that they are still subscribed", () => {
    expect(subscriptionErrorText("unsubscribe", "unavailable")).toContain("you are still subscribed");
    expect(subscriptionErrorText("unsubscribe", "invalid")).not.toMatch(/subscribe again/i);
  });
  it("tells someone whose confirm failed that they aren't subscribed yet", () => {
    expect(subscriptionErrorText("confirm", "unavailable")).toContain("you aren't subscribed yet");
  });
  it("with no answer at all never claims nothing changed, and says repeating is safe", () => {
    for (const action of ["confirm", "unsubscribe", "preferences"] as const) {
      const t = subscriptionErrorText(action, "network");
      expect(t).not.toMatch(/nothing changed|still subscribed|aren't subscribed/i);
      expect(t).toContain("can't tell whether this went through");
      expect(t).toContain("doing it twice is safe");
    }
  });
  it("only an invalid link talks about the link", () => {
    expect(subscriptionErrorText("confirm", "invalid")).toMatch(/expired/);
    expect(subscriptionErrorText("preferences", "invalid")).toMatch(/isn't subscribed any more/);
  });
  it("the settings page's unread line never says the link is missing or expired", () => {
    expect(PREFERENCES_UNREAD).not.toMatch(/expired|missing/i);
    expect(PREFERENCES_UNREAD).toContain("Nothing changed");
  });
});

describe("subscribe form", () => {
  it("reads the subscribe route's error code", () => {
    expect(subscribeError({ ok: false, error: "invalid_email" })).toBe("invalid_email");
    expect(subscribeError({ ok: false, error: "rate_limited" })).toBe("rate_limited");
    expect(subscribeError({ ok: false, error: "cross_origin_refused" })).toBe("unavailable");
    expect(subscribeError(null)).toBe("network");
  });
  it("never says the email couldn't be sent when V19 can't know", () => {
    const t = subscribeErrorText("network");
    expect(t).not.toMatch(/couldn't send/i);
    expect(t).toMatch(/can't tell whether the confirm email went out/);
    expect(t).toMatch(/inbox/);
  });
  it("a refused send says the person isn't subscribed, and a rate limit that nothing was sent", () => {
    expect(subscribeErrorText("unavailable")).toContain("You aren't subscribed until you open a confirm link");
    expect(subscribeErrorText("rate_limited")).toContain("no email was sent");
  });
  it("the form uses the shared wording, in grey", () => {
    const form = readFileSync("components/status/StatusSubscribe.tsx", "utf8");
    expect(form).toContain("subscribeErrorText(subscribeError(r))");
    expect(form).not.toMatch(/rose-|amber-|orange-/);
  });
});

describe("wiring", () => {
  const action = readFileSync("components/status/StatusSubscriptionAction.tsx", "utf8");
  const prefs = readFileSync("components/status/StatusPreferences.tsx", "utf8");
  const page = readFileSync("app/status/subscription/page.tsx", "utf8");
  it("both buttons word their failure from the shared rules", () => {
    for (const src of [action, prefs]) {
      expect(src).toContain("subscriptionErrorText(");
      expect(src).not.toMatch(/link may (have expired|be from)/);
    }
    expect(prefs).toContain('ok === "left" ? "unsubscribe" : "preferences"');
  });
  it("the settings page tells an unreadable subscription apart from a bad link", () => {
    expect(page).toContain('prefs.error === "unavailable" ? <p role="status"');
    expect(page).toContain("PREFERENCES_UNREAD");
  });
});
