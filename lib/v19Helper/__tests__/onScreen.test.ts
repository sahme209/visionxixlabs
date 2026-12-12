// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { visibleHeadings } from "../onScreen";

describe("visibleHeadings", () => {
  it("reads page headings but not the helper's own, hidden ones or form values", () => {
    document.body.innerHTML = `<main><h1>Deployments</h1><h2>Waiting for approval</h2><input value="secret"/><h3 hidden>Old</h3><div aria-hidden="true"><h2>Decor</h2></div></main>
      <aside class="v19-helper-panel"><h2>V19 AI</h2></aside>`;
    expect(visibleHeadings()).toEqual(["Deployments", "Waiting for approval"]);
  });
});
