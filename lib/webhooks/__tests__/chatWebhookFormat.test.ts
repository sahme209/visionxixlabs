import { describe, expect, it } from "vitest";
import { chatDestination, chatMessageBody, chatMessageText } from "../chatWebhookFormat";

describe("chat webhook destinations", () => {
  it("recognizes only exact Discord, Google Chat and Slack incoming-webhook addresses", () => {
    expect(chatDestination("https://discord.com/api/webhooks/123456/abc_DEF-9")).toBe("discord");
    expect(chatDestination("https://discordapp.com/api/v10/webhooks/1/x")).toBe("discord");
    expect(chatDestination("https://chat.googleapis.com/v1/spaces/AAAA1/messages?key=k&token=t")).toBe("google_chat");
    expect(chatDestination("https://hooks.slack.com/services/T0/B0/xyz")).toBe("slack");
    expect(chatDestination("https://discord.com.evil.io/api/webhooks/1/x")).toBeNull();
    expect(chatDestination("http://discord.com/api/webhooks/1/x")).toBeNull();
    expect(chatDestination("https://discord.com/api/users/1")).toBeNull();
    expect(chatDestination("https://hooks.slack.com:8443/services/T0/B0/x")).toBeNull();
    expect(chatDestination("https://example.com/hook")).toBeNull();
    expect(chatDestination("not a url")).toBeNull();
  });
  it("writes a readable message with the event meaning and short details", () => {
    const text = chatMessageText({ type: "deployment.blocked", data: { repository: "acme/web", environment: "production", reason: "freeze\nactive", nested: { x: 1 } } });
    expect(text.split("\n")).toEqual(["V19 · deployment.blocked", expect.stringContaining("release gate refused"), "repository: acme/web", "environment: production", "reason: freeze active"]);
  });
  it("uses each tool's format and never triggers Discord mentions", () => {
    const d = JSON.parse(chatMessageBody("discord", { type: "webhook.ping", data: { actor: "@everyone" } }));
    expect(d.allowed_mentions).toEqual({ parse: [] });
    expect(d.content).toContain("Test message from V19");
    expect(d.content).not.toContain("@everyone");
    expect(Object.keys(JSON.parse(chatMessageBody("google_chat", { type: "webhook.ping", data: {} })))).toEqual(["text"]);
    expect(Object.keys(JSON.parse(chatMessageBody("slack", { type: "webhook.ping", data: {} })))).toEqual(["text"]);
  });
  it("bounds long messages", () => {
    const data = Object.fromEntries(["repository", "environment", "service", "commit", "reason", "actor", "status", "url"].map((k) => [k, "x".repeat(500)]));
    expect(chatMessageText({ type: "deployment.failed", data }).length).toBeLessThanOrEqual(1800);
  });
});
