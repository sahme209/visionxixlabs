import { createHmac } from "node:crypto";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { verifyHmac } from "../incidentWebhookReceiver";

const body = '{"event":{"event_type":"incident.triggered"}}';
const sig = (secret: string) => createHmac("sha256", secret).update(body).digest("hex");

it("accepts plain, sha256= and PagerDuty v1= signatures, including a rotation list", () => {
  expect(verifyHmac("s3cret", body, sig("s3cret"))).toBe(true);
  expect(verifyHmac("s3cret", body, `sha256=${sig("s3cret")}`)).toBe(true);
  expect(verifyHmac("s3cret", body, `v1=${sig("old")},v1=${sig("s3cret")}`)).toBe(true);
});

it("refuses a wrong or malformed signature", () => {
  expect(verifyHmac("s3cret", body, `v1=${sig("other")}`)).toBe(false);
  expect(verifyHmac("s3cret", body, "v1=zz")).toBe(false);
  expect(verifyHmac("s3cret", body + " ", sig("s3cret"))).toBe(false);
});
