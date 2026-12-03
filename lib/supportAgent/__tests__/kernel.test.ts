import { describe, expect, it } from "vitest";
import { acceptPolish, asksForHuman, asksIfHuman, classifySupportIntent, finalizeReply, forbiddenClaims, AI_DISCLOSURE, HUMAN_QUESTION_ANSWER } from "../kernel";

describe("classifySupportIntent", () => {
  it.each([
    ["I forgot my password", "password_reset"],
    ["can't log in to V19", "password_reset"],
    ["I never received the verification email", "email_verification"],
    ["Lost my phone with the authenticator app, 2FA locked", "mfa_lockout"],
    ["Please refund my credit pack", "refund_request"],
    ["How do I cancel my plan?", "cancel_subscription"],
    ["Where is my invoice?", "billing_question"],
    ["Is V19 down? getting 503", "incident_status"],
    ["Please fill in our vendor security questionnaire (CAIQ)", "vendor_questionnaire"],
    ["DMCA takedown notice for infringing content", "dmca"],
    ["We have a subpoena for records", "legal"],
    ["Can you countersign our DPA this week?", "legal"],
    ["Do you have a data processing agreement we can review?", "vendor_questionnaire"],
    ["Please send your security policies and subprocessor list", "vendor_questionnaire"],
    ["I found an XSS vulnerability", "security_report"],
    ["Please delete my account and all my data (GDPR)", "privacy_request"],
    ["Can you send me a copy of my personal data?", "privacy_request"],
    ["I want to download my data", "privacy_request"],
    ["Can we book a demo call with sales?", "sales_custom"],
    ["How much does the Pro plan cost?", "pricing"],
    ["The deploy page crashes", "bug_report"],
    ["Where do I download the Windows installer?", "download_help"],
    ["We can boost your traffic with our SEO services", "spam"],
    ["How do approval gates work for production?", "how_to"],
  ])("%s → %s", (text, intent) => {
    expect(classifySupportIntent("", text)).toBe(intent);
  });
  it("puts legal ahead of refunds", () => {
    expect(classifySupportIntent("", "My lawyer says you must refund me")).toBe("legal");
  });
});

describe("disclosure", () => {
  it("detects questions about being a bot or a person", () => {
    expect(asksIfHuman("Am I talking to a real person?")).toBe(true);
    expect(asksIfHuman("are you a bot")).toBe(true);
    expect(asksIfHuman("How do I add a person to my workspace?")).toBe(false);
    expect(asksForHuman("I want to speak to a human")).toBe(true);
  });
  it("always signs as an AI assistant and answers the question first when asked", () => {
    const reply = finalizeReply({ body: "Here is how to reset it.", greetingName: "jane doe", disclose: true });
    expect(reply.startsWith("Hi Jane,")).toBe(true);
    expect(reply.indexOf(HUMAN_QUESTION_ANSWER)).toBeLessThan(reply.indexOf("Here is how"));
    expect(reply).toContain(AI_DISCLOSURE);
    expect(finalizeReply({ body: "ok then fine", disclose: false })).toContain(AI_DISCLOSURE);
  });
});

describe("guardrails", () => {
  it.each([
    "We guarantee 99.9% uptime.",
    "Our SLA covers this.",
    "We will respond within 24 hours.",
    "V19 is SOC 2 compliant.",
    "We are SOC 2 Type II certified.",
    "Please send us your API key.",
    "I'm a real person on the team.",
  ])("blocks %s", (text) => {
    expect(forbiddenClaims(text).length).toBeGreaterThan(0);
    expect(() => finalizeReply({ body: text, disclose: false })).toThrow(/support_reply_forbidden/);
  });
  it("allows honest self-assessment wording", () => {
    expect(forbiddenClaims("SOC 2 self-assessment (our own assessment, not an audit report). We haven't had a third-party SOC 2 audit.")).toEqual([]);
  });
});

describe("acceptPolish", () => {
  const template = "I've refunded $49.00. Status is at https://visionxixlabs.com/status.";
  const facts = ["$49.00", "https://visionxixlabs.com/status"];
  it("accepts a warmer rewording that keeps every fact", () => {
    const p = "Good news, I've refunded $49.00 for you! You can always check https://visionxixlabs.com/status.";
    expect(acceptPolish(template, p, facts)).toBe(p);
  });
  it.each([
    ["drops a fact", "I've refunded the money. All good!"],
    ["adds a number", "I've refunded $49.00 and added $10 bonus. https://visionxixlabs.com/status"],
    ["adds a link", "Refunded $49.00, see https://evil.example and https://visionxixlabs.com/status"],
    ["promises a response time", "Refunded $49.00. We will reply within 2 hours. https://visionxixlabs.com/status"],
    ["is not text", null],
  ])("falls back to the template when it %s", (_why, p) => {
    expect(acceptPolish(template, p, facts)).toBe(template);
  });
});
