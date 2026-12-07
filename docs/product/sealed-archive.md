# Sealed 7-year archive (paid add-on)

Status: built, switched off (`V19_PAID_ADDONS=on` **and** `V19_SEALED_ARCHIVE=on` to offer it). Price $290 per 12 months is a proposal until the owner approves it.

## What the customer gets

- Every sealed audit window (seal + all events + workforce records) written once to V19's S3 bucket in Object Lock **COMPLIANCE** mode, locked until seven years after the window ends.
- Backfill of older windows that still have their history; up to 25 windows per workspace per hourly run.
- One self-verifying bundle per window (`v19-sealed-window-v1`, gzipped canonical JSON). `verifyArchiveBundle` recomputes seal hash, events root and records root offline.
- Archived windows count as "a copy outside V19" for retention (`planRetention({ archived })`).
- Owner/admin download through a five-minute presigned link, audited as `sealed_archive.downloaded`.

## Money rules

- Paid once by card for 12 months; never renews on its own. Early renewal stacks, so no days are lost.
- Reminder email 14 days before the paid run ends (once per run, `sealed_archive.reminder_sent`).
- From that reminder on, the panel shows **Renew early, $290 for 12 months** (`archiveRenewEarly`); the new year starts where the running one ends, so no days are lost. Usage & billing → Paid services links straight to it.
- Lapsing stops new archiving only; existing objects stay locked for their seven years.
- Refunded purchases never count as paid.

## Where it is offered

Audit & security → Streams & retention, under the retention policy.

- Full offer: retention is waiting for a copy outside V19 (`not_streamed`) and no audit stream is enabled, or retention is six years or more.
- The full offer opens with the workspace's own reason, in its own facts (`archiveGap`): its retention period and, when
  removal is waiting, the date history is waiting from and that no audit stream sends a copy. The general description follows.
- Quiet one-line offer: everyone else who can buy.
- Nothing: switched off, already running, or not an owner/admin.

The free path sits next to it: audit streams to the customer's own S3, Azure or GCS bucket.

## Code

- Kernel `lib/audit/sealedArchive.ts` (pure), store `lib/audit/sealedArchiveStore.ts`, bucket `lib/audit/sealedArchiveAws.ts`.
- Routes `/api/control/audit/sealed-archive` (GET status/offer/list, `?download=<seq>`; POST checkout) and `/api/cron/sealed-archive` (hourly at :50).
- Table `SealedArchiveObject` (migration `20261206100000_sealed_archive`).
- Panel `components/cockpit/SealedArchivePanel.tsx`.

## Setup before switching on

1. S3 bucket created **with Object Lock enabled** (us-east-2), versioning on, public access blocked.
2. IAM user limited to `s3:PutObject`, `s3:PutObjectRetention`, `s3:GetObject`, `s3:GetObjectVersion` on that bucket (no delete, no `s3:BypassGovernanceRetention`).
3. Vercel Production (sensitive): `V19_ARCHIVE_AWS_REGION`, `V19_ARCHIVE_AWS_BUCKET`, `V19_ARCHIVE_AWS_ACCESS_KEY_ID`, `V19_ARCHIVE_AWS_SECRET_ACCESS_KEY`.
4. Apply migration `20261206100000_sealed_archive` in production.
5. Owner approves the price, then `V19_SEALED_ARCHIVE=on`.

Cost to V19: S3 Standard about $0.023/GB-month; a busy workspace's seven years of windows is typically well under 50 GB.
