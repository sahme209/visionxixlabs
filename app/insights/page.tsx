import { permanentRedirect } from "next/navigation";

// The consultancy-era cloud and AI articles that lived here were retired on
// 2026-12-05: they were not about change safety. Old links land on /why.
export default function RetiredInsights() {
  permanentRedirect("/why");
}
