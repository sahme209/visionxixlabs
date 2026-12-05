import { controlLibraryCsv } from "@/lib/trust/controlLibrary";

// The control library only changes with a release, so the file is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(controlLibraryCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-security-controls.csv"',
    },
  });
}
