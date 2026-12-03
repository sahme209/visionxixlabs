/**
 * Issue templates and issue forms (YAML) for V19 Code. Pure: turns a
 * form's answers into the issue's Markdown, the same shape GitHub and
 * Forgejo write ("### Label" then the answer), and says which required
 * answers are missing.
 */

import type { CodeIssueFormField } from "./forgejoCodeClient";

/** One answer: text for input/textarea, chosen option indexes for dropdown/checkboxes. */
export type IssueFormAnswer = string | number[];

/** A field's key in the answers: its id, or its position when it has none. */
export function fieldKey(field: Pick<CodeIssueFormField, "id">, index: number): string {
  return field.id || `field-${index}`;
}

/** Labels of required fields (and required checkboxes) that have no answer yet. */
export function missingAnswers(fields: readonly CodeIssueFormField[], answers: Readonly<Record<string, IssueFormAnswer>>): string[] {
  const missing: string[] = [];
  fields.forEach((field, index) => {
    const answer = answers[fieldKey(field, index)];
    if (field.type === "markdown") return;
    if (field.type === "checkboxes") {
      const chosen = Array.isArray(answer) ? answer : [];
      field.options.forEach((option, k) => { if (option.required && !chosen.includes(k)) missing.push(option.label); });
      return;
    }
    if (!field.required) return;
    const empty = Array.isArray(answer) ? answer.length === 0 : !String(answer ?? "").trim();
    if (empty) missing.push(field.label || "A required field");
  });
  return missing;
}

/** The issue description built from a form's answers. */
export function issueFormBody(fields: readonly CodeIssueFormField[], answers: Readonly<Record<string, IssueFormAnswer>>): string {
  const parts: string[] = [];
  fields.forEach((field, index) => {
    if (field.type === "markdown") return;
    const answer = answers[fieldKey(field, index)];
    const heading = `### ${field.label || "Details"}`;
    if (field.type === "checkboxes") {
      const chosen = Array.isArray(answer) ? answer : [];
      parts.push(`${heading}\n\n${field.options.map((option, k) => `- [${chosen.includes(k) ? "x" : " "}] ${option.label}`).join("\n")}`);
      return;
    }
    if (field.type === "dropdown") {
      const chosen = Array.isArray(answer) ? answer : [];
      const text = chosen.map((k) => field.options[k]?.label).filter(Boolean).join(", ");
      parts.push(`${heading}\n\n${text || "_No response_"}`);
      return;
    }
    const text = typeof answer === "string" ? answer.trim() : "";
    parts.push(`${heading}\n\n${text || "_No response_"}`);
  });
  return parts.join("\n\n");
}

/** Starting answers: each text field's default value. */
export function initialAnswers(fields: readonly CodeIssueFormField[]): Record<string, IssueFormAnswer> {
  const answers: Record<string, IssueFormAnswer> = {};
  fields.forEach((field, index) => {
    if (field.type === "input" || field.type === "textarea") answers[fieldKey(field, index)] = field.value;
    else if (field.type === "dropdown" || field.type === "checkboxes") answers[fieldKey(field, index)] = [];
  });
  return answers;
}
