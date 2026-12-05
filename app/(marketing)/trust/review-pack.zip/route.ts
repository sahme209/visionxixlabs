import { REVIEW_PACK_FILENAME, reviewPackZip } from "@/lib/trust/reviewPack";

// The documents only change with a release, so the zip is built once.
export const dynamic = "force-static";

export async function GET(): Promise<Response> {
  const zip = await reviewPackZip();
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${REVIEW_PACK_FILENAME}"`,
    },
  });
}
