import type { Metadata } from "next";
import { CompareClient } from "./CompareClient";

export const metadata: Metadata = {
  title: "Compare workflow evidence — V19",
  description: "V19 is built to take over the release process from the tools you run today. Concrete questions to check that against your own workflow before you move.",
};

export default function ComparePage() {
  return <CompareClient />;
}
