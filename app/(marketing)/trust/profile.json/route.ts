import { trustProfileJson } from "@/lib/trust/trustProfile";

// Built from the same data files as the Trust Center, so it only changes with a release.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(trustProfileJson(), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
