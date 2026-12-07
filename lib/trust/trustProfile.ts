/**
 * The Trust Center as one machine-readable JSON document, for vendor-risk tools and procurement
 * scripts that would otherwise scrape the page. It is assembled from the same data files as the
 * page and the CSVs, so it can never say more than they do: no certifications, every gap and
 * "No" answer included, and each item points back to where a person can check it.
 */
import { CONTROL_LIBRARY_LAST_REVIEWED, TRUST_CONTROLS, controlCounts } from "./controlLibrary";
import { DOCUMENT_LIBRARY_LAST_REVIEWED, SUBPROCESSOR_CHANGES, SUBPROCESSOR_NOTICE_DAYS, TRUST_DOCUMENTS, subprocessorObjectionDeadline, subprocessorStartDate } from "./documentLibrary";
import { QUESTIONNAIRE_LAST_REVIEWED, SECURITY_QUESTIONNAIRE } from "./securityQuestionnaire";
import { SECURITY_UPDATES } from "./securityUpdates";
import { CSA_STAR, SECURITY_POLICIES, SECURITY_POLICY_ADOPTED, SECURITY_POLICY_VERSION, SUBPROCESSORS, TRUST_CENTER_LAST_REVIEWED } from "./trustCenter";
import { VENDOR_PROFILE } from "./vendorProfile";
import { LEAVING_LAST_REVIEWED, SOURCE_ESCROW } from "./leaving";
import { EXPORT_EXCLUDED, FULL_EXPORT_SCHEMA, EXPORT_TABLES } from "@/lib/compliance/workspaceExportTables";
import { STATUSPAGE_PATHS } from "@/lib/status/statuspageFormat";
import { UPTIME_HISTORY_CSV_PATH } from "@/lib/status/uptimeHistoryCsv";
import { INCIDENT_REGISTER_CSV_PATH, INCIDENT_REGISTER_DAYS } from "@/lib/status/incidentRegisterCsv";
import { MAINTENANCE_CALENDAR_PATH } from "@/lib/status/maintenanceCalendar";
import { STATUS_HISTORY_DAYS, UPTIME_WINDOWS_DAYS } from "@/lib/status/statusHistory";
import { TRUST_CHANGES_FEED_PATH } from "./trustChanges";
import { FRAMEWORK_NAMES } from "@/lib/compliance/regulatorFrameworks";
import { CONTROL_ORDER, REGULATION_PAGES, REGULATION_PAGES_LAST_REVIEWED, regulationControlRows } from "@/lib/marketing/regulationPages";
import { SHARED_RESPONSIBILITY_CSV_PATH, SHARED_RESPONSIBILITY_LAST_REVIEWED, SHARED_RESPONSIBILITY_PATH } from "./sharedResponsibility";

/** Bumped only when a field is removed or changes meaning; new fields keep the version. */
export const TRUST_PROFILE_SCHEMA = "v19-trust-profile/1";
export const TRUST_PROFILE_PATH = "/trust/profile.json";

const ASSURANCE_STATEMENT =
  "All assurance information here is self-assessed. Vision XIX Labs LLC holds no SOC 2 report, no ISO/IEC 27001 certificate and no third-party penetration test report. Framework references are our own mapping for your auditor to confirm.";

const AVAILABILITY_STATEMENT =
  "No contractual uptime or support SLA is offered. Availability figures are measured from hourly checks and published, not promised; an hour that could not be checked is counted as not checked, never as up.";

const UPTIME_COUNTING_RULE =
  "Uptime figures start at the first hourly check. Hours before checks began are left out; every hour after that which was not checked or not operational counts against the figure. Until a 7, 30 or 90-day window is fully covered, the figure is labelled \"since <date>\" instead of the window length.";

const AI_AGENTS_STATEMENT =
  "V19's own Agent builds only on its own v19/ branches; merges, deploys, CI/CD changes and anything aimed at production wait for a person. Background goals and sandbox runs are off until an owner or admin switches them on. Third-party coding agents are governed through the agent gateway and a guard hook with stated limits. When the Agent says work is done, that is its own claim, not something V19 verifies.";

function latest(...dates: string[]): string {
  return [...dates].sort().at(-1) ?? "";
}

function abs(origin: string, href: string): string {
  return /^https?:\/\//.test(href) ? href : `${origin}${href}`;
}

/** The newest review date across every part of the Trust Center: what the page and profile both show. */
export const TRUST_LAST_REVIEWED = latest(TRUST_CENTER_LAST_REVIEWED, CONTROL_LIBRARY_LAST_REVIEWED, DOCUMENT_LIBRARY_LAST_REVIEWED, QUESTIONNAIRE_LAST_REVIEWED);

/** The incident response plan's control: its status says whether the plan has been tested. */
const INCIDENT_PLAN_CONTROL = TRUST_CONTROLS.find((c) => c.id === "ENG-07");
/** Hours to notify a customer after confirming a security incident (DPA section 7, POL-04). */
export const CUSTOMER_NOTICE_HOURS = 72;

export function trustProfile(origin = "https://visionxixlabs.com") {
  const counts = controlCounts();
  const vendor = (label: string) => VENDOR_PROFILE.find((v) => v.label === label)?.detail ?? null;
  return {
    schema: TRUST_PROFILE_SCHEMA,
    lastReviewed: TRUST_LAST_REVIEWED,
    trustCenterUrl: `${origin}/trust`,
    company: {
      legalName: vendor("Legal name"),
      entityType: vendor("Entity type"),
      address: vendor("Business address"),
      product: vendor("Product"),
      securityContact: `${origin}/contact?topic=security`,
      securityTxt: `${origin}/.well-known/security.txt`,
    },
    assurance: {
      statement: ASSURANCE_STATEMENT,
      certifications: [] as string[],
      thirdPartyPenetrationTest: false,
      csaStar: { level: CSA_STAR.level, questionnaire: CSA_STAR.questionnaire, status: CSA_STAR.status, submitted: CSA_STAR.submitted, registryUrl: CSA_STAR.registryUrl },
      selfAssessments: [
        { name: "SOC 2 Trust Services Criteria self-assessment", audited: false, url: `${origin}/trust/soc2-self-assessment.csv` },
        { name: "WCAG 2.2 AA conformance report (self-evaluated)", audited: false, url: `${origin}/trust/accessibility-report.csv` },
      ],
    },
    controls: {
      lastReviewed: CONTROL_LIBRARY_LAST_REVIEWED,
      counts,
      items: TRUST_CONTROLS.map((c) => ({ id: c.id, title: c.title, category: c.category, status: c.status, detail: c.detail, evidence: abs(origin, c.evidence), soc2Mapping: c.soc2 ?? null, iso27001Mapping: c.iso27001 ?? null })),
    },
    questionnaire: {
      lastReviewed: QUESTIONNAIRE_LAST_REVIEWED,
      items: SECURITY_QUESTIONNAIRE.map((q) => ({ id: q.id, domain: q.domain, question: q.question, answer: q.answer, detail: q.detail, reference: abs(origin, q.reference) })),
    },
    availability: {
      statement: AVAILABILITY_STATEMENT,
      uptimeSla: false,
      statusPage: `${origin}/status`,
      uptimeHistoryCsv: `${origin}${UPTIME_HISTORY_CSV_PATH}`,
      historyDays: 90,
      statusJson: `${origin}/api/status`,
      incidentFeed: `${origin}/status/feed.xml`,
      incidentRegisterCsv: `${origin}${INCIDENT_REGISTER_CSV_PATH}`,
      incidentRegisterDays: INCIDENT_REGISTER_DAYS,
      maintenanceCalendar: `${origin}${MAINTENANCE_CALENDAR_PATH}`,
      statuspageApi: STATUSPAGE_PATHS.map((p) => `${origin}${p}`),
      badge: `${origin}/status/badge.svg`,
      uptimeBadge: `${origin}/status/uptime.svg?days=30`,
      uptimeWindowsDays: [...UPTIME_WINDOWS_DAYS],
      uptimeCounting: UPTIME_COUNTING_RULE,
    },
    incidentResponse: {
      plan: `${origin}/trust/policies/pol-04`,
      planControl: "ENG-07",
      planControlStatus: INCIDENT_PLAN_CONTROL?.status ?? null,
      tabletopTested: INCIDENT_PLAN_CONTROL?.status === "in_place",
      customerNoticeHours: CUSTOMER_NOTICE_HOURS,
      noticeCommitment: `${origin}/trust/dpa#incidents`,
      incidentList: `${origin}${INCIDENT_REGISTER_CSV_PATH}`,
      incidentListDays: INCIDENT_REGISTER_DAYS,
      incidentListSince: `${origin}${INCIDENT_REGISTER_CSV_PATH}?since={YYYY-MM-DD}`,
      incidentFeed: `${origin}/status/feed.xml`,
      firstUpdateMedian: `${origin}/status#status-past`,
      firstUpdateMedianDays: STATUS_HISTORY_DAYS,
    },
    aiAgents: {
      statement: AI_AGENTS_STATEMENT,
      productionChangesNeedPerson: true,
      backgroundGoalsDefault: "off",
      sandboxRunsDefault: "off",
      agentDoneClaimVerified: false,
      buildMode: `${origin}/docs/permissions-model#build-mode`,
      backgroundGoals: `${origin}/docs/permissions-model#background-goals`,
      sandboxRuns: `${origin}/docs/runners#agent-runs`,
      thirdPartyAgents: `${origin}/docs/agent-gateway#guard-hook`,
      answers: SECURITY_QUESTIONNAIRE.filter((q) => q.domain === "AI agents").map((q) => ({ id: q.id, question: q.question, answer: q.answer, reference: abs(origin, q.reference) })),
    },
    portability: {
      page: `${origin}/trust/leaving`,
      lastReviewed: LEAVING_LAST_REVIEWED,
      fullExport: { schema: FULL_EXPORT_SCHEMA, format: "zip of ndjson with sha-256 manifest", rowLimit: null, ownerOnly: true, audited: true, tables: EXPORT_TABLES.map((t) => t.name), excluded: [...EXPORT_EXCLUDED] },
      retentionAfterClose: { exportWindowDays: 30, deletedWithinFurtherDays: 60 },
      sourceEscrow: { available: SOURCE_ESCROW.available, eligibility: "annual commitment", agentSigned: SOURCE_ESCROW.agentSigned, status: SOURCE_ESCROW.statusText },
    },
    changeSafety: {
      statement: "How V19's seven change controls map to each framework's change-management requirements, for your own audit or assessment. The mapping is our reading for your auditor to confirm. Vision XIX Labs holds none of these certifications or authorizations.",
      lastReviewed: REGULATION_PAGES_LAST_REVIEWED,
      controls: [...CONTROL_ORDER],
      crosswalkCsv: `${origin}/change-safety/crosswalk.csv`,
      readinessCheck: "Each framework page has a self-check you answer in your browser. Nothing is sent to V19, and \"Download your answers (CSV)\" saves a file made on your device. It is a self-check, not an assessment or legal advice.",
      frameworks: REGULATION_PAGES.map((p) => ({
        id: p.framework,
        name: FRAMEWORK_NAMES[p.framework],
        page: `${origin}/change-safety/${p.slug}`,
        brief: `${origin}/change-safety/${p.slug}/brief`,
        readinessCheck: `${origin}/change-safety/${p.slug}#readiness`,
        certificationHeld: false,
        references: Object.fromEntries(regulationControlRows(p).map((r) => [r.key, r.reference])),
        sources: p.sources.map((src) => src.href),
      })),
    },
    sharedResponsibility: {
      page: `${origin}${SHARED_RESPONSIBILITY_PATH}`,
      csv: `${origin}${SHARED_RESPONSIBILITY_CSV_PATH}`,
      lastReviewed: SHARED_RESPONSIBILITY_LAST_REVIEWED,
    },
    subprocessors: SUBPROCESSORS.map((s) => ({ name: s.name, purpose: s.purpose, data: s.data, location: s.location, inUseFrom: subprocessorStartDate(s.name) })),
    subprocessorFeed: `${origin}/trust/subprocessors.xml`,
    subprocessorChangeNotice: {
      noticeDays: SUBPROCESSOR_NOTICE_DAYS,
      terms: `${origin}/trust/dpa#subprocessors`,
      changes: SUBPROCESSOR_CHANGES.map((c) => ({
        id: c.id,
        announced: c.date,
        kind: c.kind,
        subprocessors: [...c.subprocessors],
        summary: c.summary,
        inUseFrom: c.inUseFrom ?? null,
        objectBy: subprocessorObjectionDeadline(c),
        urgent: c.urgent === true,
      })),
    },
    changesFeed: `${origin}${TRUST_CHANGES_FEED_PATH}`,
    policies: {
      version: SECURITY_POLICY_VERSION,
      adopted: SECURITY_POLICY_ADOPTED,
      items: SECURITY_POLICIES.map((p) => ({ id: p.id, title: p.title, url: `${origin}/trust/policies/${p.slug}` })),
    },
    documents: TRUST_DOCUMENTS.map((d) => ({ id: d.id, title: d.title, kind: d.kind, access: d.access, detail: d.detail, url: d.href ? abs(origin, d.href) : null, updated: d.updated })),
    securityUpdates: SECURITY_UPDATES.map((u) => ({ date: u.date, kind: u.kind, title: u.title, url: abs(origin, u.href) })),
  };
}

export type TrustProfile = ReturnType<typeof trustProfile>;

export function trustProfileJson(origin?: string): string {
  return `${JSON.stringify(trustProfile(origin), null, 2)}\n`;
}
