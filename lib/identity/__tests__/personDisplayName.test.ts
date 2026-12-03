/** SU01b/SU02: a sign-up without a name is greeted by a name derived from the email. */
import { expect, it } from "vitest";
import { displayNameFromEmail, personDisplayName } from "../personDisplayName";

it("derives a readable name from the email local part", () => {
  expect(displayNameFromEmail("rosa@quarrypay.test")).toBe("Rosa");
  expect(displayNameFromEmail("rosa.alvarez+ci@quarrypay.test")).toBe("Rosa Alvarez");
  expect(displayNameFromEmail("ROSA_ALVAREZ@x.test")).toBe("Rosa Alvarez");
  expect(displayNameFromEmail("12345@x.test")).toBeUndefined();
  expect(displayNameFromEmail(undefined)).toBeUndefined();
});

it("prefers a stored name and never shows an email when a name can be derived", () => {
  expect(personDisplayName("Rosa Alvarez", "rosa@quarrypay.test")).toBe("Rosa Alvarez");
  expect(personDisplayName("", "rosa@quarrypay.test")).toBe("Rosa");
  expect(personDisplayName("   ", "rosa@quarrypay.test")).toBe("Rosa");
  expect(personDisplayName(null, "rosa@quarrypay.test")).toBe("Rosa");
  expect(personDisplayName("rosa@quarrypay.test", undefined)).toBe("Rosa");
  expect(personDisplayName(null, "1234@x.test")).toBe("1234@x.test");
  expect(personDisplayName(null, null)).toBeUndefined();
});
