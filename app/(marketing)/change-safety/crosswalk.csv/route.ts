import { crosswalkCsv } from "@/lib/marketing/regulationCrosswalk";

// The mapping only changes with a release, so the file is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(crosswalkCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-change-control-crosswalk.csv"',
    },
  });
}
