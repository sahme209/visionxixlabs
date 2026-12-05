import { NextResponse, type NextRequest } from "next/server";
import { readRegulatorPackWithReport } from "@/lib/compliance/regulatorPackRead";
import { drawSample, parseSampleSize, parseSeed, sampleCsv, samplePopulation } from "@/lib/compliance/auditorRoom";
import { openAuditorRoomByToken, recordAuditorRoomView } from "@/lib/compliance/auditorRoomStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

/** GET ?size=&seed= — the auditor's sample as CSV. Same rows as the page for the same size and seed. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const opened = await openAuditorRoomByToken(token);
  if (!opened.ok) return NextResponse.json({ ok: false, error: "room_not_available" }, { status: 404, headers: noStore });
  const { room } = opened;
  let data;
  try { data = await readRegulatorPackWithReport(room.organizationId, room.framework, room.periodFrom, room.periodTo); } catch { return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore }); }
  const size = parseSampleSize(req.nextUrl.searchParams.get("size"));
  const seed = parseSeed(req.nextUrl.searchParams.get("seed"), room.id);
  const sample = drawSample(samplePopulation(data.report, data.pack), size, seed);
  await recordAuditorRoomView(room, { packDigest: data.pack.digest, sampleSize: sample.length, seed, download: true });
  const csv = sampleCsv(sample, { framework: data.pack.frameworkName, from: data.pack.from.slice(0, 10), to: data.pack.to.slice(0, 10), seed, packDigest: data.pack.digest });
  return new NextResponse(csv, { headers: { ...noStore, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="v19-${room.framework}-sample-${seed}.csv"` } });
}
