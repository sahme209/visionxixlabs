import { describe, expect, it } from "vitest";
import { openedInV19By } from "../codeFormat";

describe("openedInV19By", () => {
  it("reads the V19 opener and strips the note", () => {
    expect(openedInV19By("Checkout fails.\n\n_Opened in V19 by **Samir Ahmed**._")).toEqual({ name: "Samir Ahmed", body: "Checkout fails." });
    expect(openedInV19By("_Opened in V19 by **Lee**._")).toEqual({ name: "Lee", body: "" });
  });
  it("ignores bodies without the note or with it mid-text", () => {
    expect(openedInV19By("Plain issue")).toBeNull();
    expect(openedInV19By("_Opened in V19 by **X**._ and more")).toBeNull();
  });
});
