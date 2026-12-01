import { accessibilityReportCsv } from "@/lib/trust/accessibilityReport";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(accessibilityReportCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-accessibility-report.csv"',
    },
  });
}
