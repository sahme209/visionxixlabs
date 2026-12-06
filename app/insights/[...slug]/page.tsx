import { permanentRedirect } from "next/navigation";

// Retired article URLs (/insights/<slug>) also land on /why.
export default function RetiredInsightArticle() {
  permanentRedirect("/why");
}
