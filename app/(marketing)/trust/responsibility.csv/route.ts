import { sharedResponsibilityCsv } from "@/lib/trust/sharedResponsibility";

// Changes only with a release, so the file is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(sharedResponsibilityCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-shared-responsibility.csv"',
    },
  });
}
