// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_QUESTIONS,
  NO_MATCH_HREF,
  answerQuestion,
  answerQuestionnaire,
  assistantSummary,
  assistedAnswersCsv,
  splitQuestions,
} from "@/lib/trust/questionnaireAssistant";
import { TRUST_SEARCH_INDEX } from "@/lib/trust/trustSearch";
import { QuestionnaireAssistant } from "../questionnaire-assistant/QuestionnaireAssistant";

afterEach(cleanup);

describe("splitQuestions", () => {
  it("strips numbering and question ids, keeps one question per line", () => {
    const text = "1. Do you support SSO?\nQ2: Is data encrypted at rest?\nIAM-02 - Do you support MFA?\n\n  \n- Where is data hosted?\na) Do you have a DPA?";
    expect(splitQuestions(text)).toEqual([
      "Do you support SSO?",
      "Is data encrypted at rest?",
      "Do you support MFA?",
      "Where is data hosted?",
      "Do you have a DPA?",
    ]);
  });

  it("takes the longest cell of a row pasted from a spreadsheet", () => {
    expect(splitQuestions("A.1\tDo you support SAML single sign-on?\tYes/No")).toEqual(["Do you support SAML single sign-on?"]);
  });

  it("caps the number of questions", () => {
    const many = Array.from({ length: MAX_QUESTIONS + 20 }, (_, i) => `Question number ${i} about backups?`).join("\n");
    expect(splitQuestions(many)).toHaveLength(MAX_QUESTIONS);
  });
});

describe("answerQuestion", () => {
  it("finds published answers for common questions", () => {
    expect(answerQuestion("Do you support SAML single sign-on?").match?.id).toBe("IAM-01");
    expect(answerQuestion("Do you support multi-factor authentication?").match?.id).toBe("IAM-02");
    expect(answerQuestion("Do you have a SOC 2 Type II report?")).toMatchObject({ strength: "likely" });
  });

  it("says when nothing published answers the question", () => {
    const a = answerQuestion("Zxqv blorptastic?");
    expect(a).toMatchObject({ strength: "none", match: null, alsoSee: [] });
  });

  it("only ever returns entries that are already published", () => {
    const published = new Set(TRUST_SEARCH_INDEX);
    for (const a of answerQuestionnaire("Is data encrypted?\nDo you train AI on our data?\nWhere is data hosted?\nDo you run backups?")) {
      for (const e of [a.match, ...a.alsoSee]) if (e) expect(published.has(e)).toBe(true);
    }
  });
});

describe("assistedAnswersCsv", () => {
  it("has one row per question, links every row and quotes away spreadsheet formulas", () => {
    const answers = answerQuestionnaire("Do you support SSO?\n=HYPERLINK(\"x\") Zxqv?");
    const csv = assistedAnswersCsv(answers, "https://example.test");
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('"Your question"');
    expect(lines[1]).toContain("https://example.test/docs/sso-setup");
    expect(lines[2]).toContain(`"'=HYPERLINK`);
    expect(lines[2]).toContain(`https://example.test${NO_MATCH_HREF}`);
    expect(assistantSummary(answers).none).toBe(1);
  });
});

describe("QuestionnaireAssistant", () => {
  it("answers pasted questions and shows unanswered ones honestly", () => {
    render(createElement(QuestionnaireAssistant));
    fireEvent.change(screen.getByLabelText("Your questions"), { target: { value: "Do you support SSO?\nZxqv blorptastic?" } });
    fireEvent.click(screen.getByRole("button", { name: "Find published answers" }));
    const list = screen.getByRole("list", { name: "Questionnaire answers" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByRole("link", { name: /single sign-on/i }).getAttribute("href")).toBe("/docs/sso-setup");
    expect(within(items[1]).getByText("No published answer")).toBeTruthy();
    expect(within(items[1]).getByRole("link", { name: "Ask through the Security topic" }).getAttribute("href")).toBe(NO_MATCH_HREF);
    expect(screen.getByRole("button", { name: "Download answers (CSV)" })).toBeTruthy();
  });

  it("is linked from the Trust Center search, the sitemap and the demo", () => {
    const root = process.cwd();
    expect(fs.readFileSync(path.join(root, "app/(marketing)/trust/TrustOverview.tsx"), "utf8")).toContain('href="/trust/questionnaire-assistant"');
    expect(fs.readFileSync(path.join(root, "app/sitemap.ts"), "utf8")).toContain('"/trust/questionnaire-assistant"');
    expect(fs.readFileSync(path.join(root, "lib/demo/demoScenarios.ts"), "utf8")).toContain('route: "/trust/questionnaire-assistant"');
  });
});
