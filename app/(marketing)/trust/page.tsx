import type { Metadata } from "next";
import { TrustClient } from "./TrustClient";

export const metadata: Metadata = {
  title: "Trust — V19",
  description: "The controls V19 enforces today, its known limits, subprocessors, security questionnaire and SOC 2 self-assessment. No certification is claimed.",
};

export default function TrustPage() {
  return <TrustClient />;
}
