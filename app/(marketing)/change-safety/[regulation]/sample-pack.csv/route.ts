import { REGULATION_PAGES, regulationPage } from "@/lib/marketing/regulationPages";
import { samplePackCsv } from "@/lib/marketing/samplePack";

// Built once per regulation from fixed sample data.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return REGULATION_PAGES.map((p) => ({ regulation: p.slug }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ regulation: string }> }): Promise<Response> {
  const page = regulationPage((await params).regulation);
  if (!page) return new Response("Not found", { status: 404 });
  return new Response(samplePackCsv(page.framework), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="v19-sample-${page.slug}-evidence-pack.csv"`,
    },
  });
}
