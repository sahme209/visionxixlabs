import { describe, expect, it } from "vitest";
import { boardColumn, labelsForColumn, referencedIssues } from "../issueBoard";
import { fieldKey, initialAnswers, issueFormBody, missingAnswers } from "../issueTemplates";
import type { CodeIssueFormField } from "../forgejoCodeClient";

const label = (name: string) => ({ name });

describe("boardColumn", () => {
  it("puts closed issues in Done", () => {
    expect(boardColumn({ state: "closed", labels: [label("status/in-progress")] }, true)).toEqual({ column: "done", automatic: false });
  });
  it("follows a status label, case-insensitively, over an open pull request", () => {
    expect(boardColumn({ state: "open", labels: [label("bug"), label("Status/In-Progress")] }, true)).toEqual({ column: "in_progress", automatic: false });
  });
  it("places unlabeled issues automatically", () => {
    expect(boardColumn({ state: "open", labels: [label("bug")] }, true)).toEqual({ column: "in_review", automatic: true });
    expect(boardColumn({ state: "open", labels: [] }, false)).toEqual({ column: "todo", automatic: true });
  });
});

describe("labelsForColumn", () => {
  it("swaps the status label and keeps the others", () => {
    expect(labelsForColumn(["bug", "status/to-do"], "in_review")).toEqual(["bug", "status/in-review"]);
    expect(labelsForColumn(["bug", "status/in-review"], "done")).toEqual(["bug"]);
  });
});

describe("referencedIssues", () => {
  it("finds #N mentions but not URLs or entities", () => {
    expect(referencedIssues("Fixes #12 and refs #4, see #12")).toEqual([12, 4]);
    expect(referencedIssues("https://x.test/a/#7 &#39; issue#5")).toEqual([]);
  });
});

const field = (over: Partial<CodeIssueFormField>): CodeIssueFormField => ({ type: "input", id: "", label: "", description: "", placeholder: "", value: "", options: [], multiple: false, required: false, ...over });
const FORM: CodeIssueFormField[] = [
  field({ type: "markdown", value: "Thanks for reporting." }),
  field({ type: "textarea", id: "what", label: "What happened?", required: true, value: "It broke" }),
  field({ type: "dropdown", id: "platform", label: "Platform", options: [{ label: "iOS", required: false }, { label: "Android", required: false }] }),
  field({ type: "checkboxes", id: "terms", label: "Checks", options: [{ label: "I searched existing issues", required: true }, { label: "Optional", required: false }] }),
  field({ type: "input", label: "Version" }),
];

describe("issue forms", () => {
  it("keys fields by id or position", () => {
    expect(fieldKey({ id: "what" }, 1)).toBe("what");
    expect(fieldKey({ id: "" }, 4)).toBe("field-4");
  });
  it("starts with defaults and lists missing required answers", () => {
    const answers = initialAnswers(FORM);
    expect(answers).toEqual({ what: "It broke", platform: [], terms: [], "field-4": "" });
    expect(missingAnswers(FORM, answers)).toEqual(["I searched existing issues"]);
    expect(missingAnswers(FORM, { ...answers, what: "  " })).toEqual(["What happened?", "I searched existing issues"]);
    expect(missingAnswers(FORM, { ...answers, terms: [0] })).toEqual([]);
  });
  it("writes the description the way GitHub and Forgejo do", () => {
    expect(issueFormBody(FORM, { what: "It broke\n", platform: [1], terms: [0], "field-4": "" })).toBe(
      "### What happened?\n\nIt broke\n\n### Platform\n\nAndroid\n\n### Checks\n\n- [x] I searched existing issues\n- [ ] Optional\n\n### Version\n\n_No response_",
    );
  });
});
