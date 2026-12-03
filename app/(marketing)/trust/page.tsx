import type { Metadata } from "next";
import { TrustClient } from "./TrustClient";

export const metadata: Metadata = {
  title: "Trust Center — V19",
  description: "V19 security and procurement review in one place: data flow, subprocessors, security policies, SOC 2 and CSA STAR self-assessments, DPA template and vulnerability disclosure. No certifications claimed that we do not hold.",
};

export default function TrustPage() {
  return <TrustClient />;
}
