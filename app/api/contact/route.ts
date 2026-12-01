import { NextRequest, NextResponse, after } from "next/server";
import { processContactJobs } from "@/lib/supportAgent/jobs.server";
import { prisma } from "@/lib/db";
import { redactSecrets } from "@/lib/security/secretRedaction";
import { checkRateLimit } from "@/lib/rateLimit";

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FIELD_LENGTH = 240;
const MAX_MESSAGE_LENGTH = 8_000;

function normalized(value: unknown, maxLength = MAX_FIELD_LENGTH): string {
  return String(value ?? "").trim().slice(0, maxLength);
}

export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "anon";
  if (!checkRateLimit(`contact:${ip}`)) {
    return NextResponse.json(
      { error: "Too many requests. Please try again in a minute." },
      { status: 429 }
    );
  }
  try {
    const body = await request.json();
    const {
      name,
      email,
      company,
      topic,
      companySize,
      cloudProvider,
      mainConcern,
      setupMaturity,
      message,
      source,
      aiUsageStatus,
      website,
    } = body;

    // Hidden honeypot. Return a neutral response so bots cannot tune around it.
    if (normalized(website)) {
      return NextResponse.json({ success: true, accepted: false }, { status: 200 });
    }

    const isFreeReview = source === "free-review";
    const isCloudHealthSnapshot = source === "cloud-health-snapshot";
    const cleanName = normalized(name);
    const cleanEmail = normalized(email).toLowerCase();
    const cleanMessage = normalized(message, MAX_MESSAGE_LENGTH);
    if (!cleanName || !cleanEmail) {
      return NextResponse.json(
        { error: "Name and email are required" },
        { status: 400 }
      );
    }
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 });
    }
    if (!isFreeReview && !isCloudHealthSnapshot && !cleanMessage) {
      return NextResponse.json(
        { error: "Message is required" },
        { status: 400 }
      );
    }

    const rawMessage = cleanMessage || (isFreeReview ? "Free Cloud & AI Infrastructure Review request." : isCloudHealthSnapshot ? "Cloud Health Snapshot request." : "");
    const redactedMessage = redactSecrets(rawMessage);

    const safe = {
      name: escapeHtml(cleanName),
      email: escapeHtml(cleanEmail),
      company: escapeHtml(normalized(company) || "Not provided"),
      topic: escapeHtml(normalized(topic) || "Not specified"),
      companySize: escapeHtml(normalized(companySize) || "Not specified"),
      cloudProvider: escapeHtml(normalized(cloudProvider) || "Not specified"),
      mainConcern: escapeHtml(normalized(mainConcern) || "Not specified"),
      setupMaturity: escapeHtml(normalized(setupMaturity) || "Not specified"),
      message: escapeHtml(redactedMessage),
      source: escapeHtml(normalized(source) || "contact"),
      aiUsageStatus: escapeHtml(normalized(aiUsageStatus) || "Not specified"),
    };

    const lead = await prisma.$transaction(async (transaction) => {
      const lead = await transaction.lead.create({
        data: {
          email: safe.email,
          name: safe.name,
          source: "contact",
          status: "created",
          fullPayload: {
            name: safe.name,
            email: safe.email,
            company: safe.company,
            topic: safe.topic,
            companySize: safe.companySize,
            cloudProvider: safe.cloudProvider,
            mainConcern: safe.mainConcern,
            setupMaturity: safe.setupMaturity,
            message: safe.message,
            source: safe.source,
            aiUsageStatus: safe.aiUsageStatus,
          } as object,
        },
      });

      await transaction.agentJob.create({
        data: {
          leadId: lead.id,
          type: "CONTACT_RESOLUTION",
          status: "pending",
          runAt: new Date(),
        },
      });

      return lead;
    });

    // V19 Support (an AI assistant) answers the request by email right after this
    // response; the every-5-minutes worker retries anything that did not finish.
    const delivery: "queued" | "not_configured" = process.env.RESEND_API_KEY ? "queued" : "not_configured";
    after(async () => {
      try { await processContactJobs({ leadId: lead.id }); } catch { /* the cron worker retries */ }
    });

    return NextResponse.json(
      {
        success: true,
        accepted: true,
        referenceId: lead.id,
        delivery,
        message: "Your message was recorded. V19 Support, our AI assistant, will reply by email.",
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Contact form error:", error);
    return NextResponse.json(
      { error: "An error occurred while processing your request. Please try again or email us directly at support@visionxixlabs.com." },
      { status: 500 }
    );
  }
}
