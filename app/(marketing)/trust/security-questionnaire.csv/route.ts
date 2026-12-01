import { questionnaireCsv } from "@/lib/trust/securityQuestionnaire";

// The answers only change with a release, so the file is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(questionnaireCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-security-questionnaire.csv"',
    },
  });
}
