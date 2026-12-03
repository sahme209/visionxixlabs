import { dpaMarkdown } from "@/lib/trust/dpaTemplate";

// The template only changes with a new version, so the file is built once.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(dpaMarkdown(), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": 'attachment; filename="v19-data-processing-agreement-template.md"',
    },
  });
}
