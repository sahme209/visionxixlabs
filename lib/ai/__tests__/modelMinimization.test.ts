import { describe, expect, it } from "vitest";
import { minimizeForModel, redactSensitiveIdentifiers } from "../contextRedaction";

describe("personal and health identifiers never reach a model", () => {
  it.each([
    ["SSN 123-45-6789 on file", "us_ssn", "123-45-6789"],
    ["card 4111 1111 1111 1111 declined", "payment_card", "4111 1111 1111 1111"],
    ["card 5500-0000-0000-0004", "payment_card", "5500-0000-0000-0004"],
    ["wire to GB82 WEST 1234 5698 7654 32 today", "iban", "GB82 WEST 1234 5698 7654 32"],
  ])("masks %s", (input, kind, raw) => {
    const r = redactSensitiveIdentifiers(input);
    expect(r.text).not.toContain(raw);
    expect(r.text).toContain(`[REDACTED:${kind}]`);
    expect(r.redactions[kind]).toBe(1);
  });

  it("keeps the label for labelled health identifiers", () => {
    expect(redactSensitiveIdentifiers("MRN: A1234567 admitted").text).toBe("MRN: [REDACTED:medical_record_number] admitted");
    expect(redactSensitiveIdentifiers("patient id 88-21934").text).toBe("patient id [REDACTED:medical_record_number]");
    expect(redactSensitiveIdentifiers("DOB: 04/12/1987").text).toBe("DOB: [REDACTED:date_of_birth]");
    expect(redactSensitiveIdentifiers("date of birth 1987-04-12").text).toBe("date of birth [REDACTED:date_of_birth]");
    expect(redactSensitiveIdentifiers("Member ID: XJH448812").text).toBe("Member ID: [REDACTED:health_plan_id]");
  });

  it("leaves ordinary deploy text alone", () => {
    const text = "Deploy run 43612814611 of commit 7b341565 at 2026-12-07 12:30 by dev@example.com, build 1733616000000, version 1.2.3, port 5432";
    expect(redactSensitiveIdentifiers(text).text).toBe(text);
    expect(redactSensitiveIdentifiers("card 4111 1111 1111 1112").text).toContain("4111 1111 1111 1112"); // fails Luhn
    expect(redactSensitiveIdentifiers("id 000-12-3456").text).toContain("000-12-3456"); // never-issued SSN range
  });

  it("minimizeForModel removes credentials and identifiers together and is idempotent", () => {
    const r = minimizeForModel("DB_PASSWORD=hunter2hunter2 SSN 123-45-6789");
    expect(r.text).toBe("DB_PASSWORD=[REDACTED:assigned_secret] SSN [REDACTED:us_ssn]");
    expect(r.redactions).toEqual({ assigned_secret: 1, us_ssn: 1 });
    expect(minimizeForModel(r.text).text).toBe(r.text);
  });
});
