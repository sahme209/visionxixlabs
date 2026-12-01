import { soc2SelfAssessmentCsv } from "@/lib/trust/soc2SelfAssessment";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(soc2SelfAssessmentCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-soc2-self-assessment.csv"',
    },
  });
}
