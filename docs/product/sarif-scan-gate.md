# Security scans from SARIF — V19 reads the findings itself

December 9, 2026.

A **Security scan** deployment check used to trust the counts CI sent. It can now
receive the scanner's own report: `sarif`, a SARIF 2.1.0 log up to 4 MB, on
`POST /api/v1/checks/results` (scope `checks:report`). Trivy, Semgrep, CodeQL,
Snyk, Checkov, gosec and most scanners write one.

## What V19 does with it

- Refuses anything that isn't SARIF 2.1.0 with a `tool.driver.name` (422).
- Reads each result: severity from `security-severity` on the result or its rule
  (CVSS: 9.0+ critical, 7.0+ high, 4.0+ medium, above 0 low), else the result's or
  the rule's default level (`error` high, `warning` medium, `note` low).
- Leaves out results whose `kind` isn't `fail` and suppressions that are
  accepted (or have no status).
- Gives each finding a 16-hex fingerprint: the tool's own (partial) fingerprints
  when given, otherwise tool + rule + file + message with numbers normalised.
  Never the line, so moving code keeps the fingerprint.
- Keeps tool, rule, severity, file, line and fingerprint (top 50 rows, deciding
  ones first) plus the fingerprint list for the next comparison. Never code
  snippets or the full message.
- Applies the check's `maxCritical` and `maxHigh` itself: over them is `failed`
  (`over_findings_limit`) whatever CI reported. CI's own `failed` or `error` stands.
- Reads at most 5,000 findings. More than that is `error` (`sarif_truncated`)
  unless it is already over the limits; a cut-short report can't pass.

## Check settings (only with SARIF)

- `newOnly: true` — counts only findings the latest passing result of this check
  for a different `releaseRef` didn't have. Nothing to compare with: every finding
  counts, `noBaseline: true` says so.
- `allowed` — up to 50 lines `<fingerprint> <YYYY-MM-DD> <reason 10–200 chars>`.
  Allowed through the end of that UTC day; from the next day it counts again and
  the result reports `expiredAllowances`. Allowed findings are kept out of the
  baseline fingerprints, so an allowance that ends is never hidden by `newOnly`.

Edited in cockpit Checks (Count only new findings, Allowed findings). The last
result follows the new-era flow rules (`lib/releaseops/sarifPresentation.ts`,
pure; `SarifFindings` in `ChecksBoard.tsx`):

- One sentence first on whether the scan blocks the release and why, for
  example "Blocks the release: 1 critical finding (limit 0). Fix them, or allow
  one you've judged acceptable with a reason and a last day." It never says a
  release has no vulnerabilities.
- Up to ten findings, the ones that count toward the limit first (marked "counts
  toward the limit"), then by severity, with allowed and already-seen ones last.
  Severity is a chip; file and line in plain words.
- Owners and admins get "Copy allow line" on each counting finding: the
  fingerprint and a last day 30 days out, ready to paste into Allowed findings
  with a reason. The button confirms the copy, and says so when copying fails.
  Copying changes nothing; the check is still saved through the normal form.

## Code

- Pure rules: `lib/releaseops/sarifScan.ts` (`parseSarif`, `findingFingerprint`,
  `evaluateSarifScan`, `sarifSummary`); `ALLOWED_FINDING_RE` lives in
  `lib/releaseops/deploymentChecks.ts` with the spec schema.
- Route: `app/api/v1/checks/results/route.ts` (request cap 4 MB + 64 KB only when
  `sarif` is present; everything else keeps the earlier limits).
- Cockpit: `components/cockpit/ChecksBoard.tsx` (`SarifFindings`), `lib/releaseops/sarifPresentation.ts`, `app/api/control/checks/route.ts`.
- SDKs: `sarif` on `reportCheckResult` in TypeScript, Python, Go and Swift.
- Tests: `lib/releaseops/__tests__/sarifScan.test.ts`, the SARIF cases in
  `app/api/v1/checks/results/__tests__/route.test.ts`.

No migration (results use the existing `detail` JSON column).

## Honesty

V19 judges the report CI sends; it does not run the scanner and can't tell
whether CI scanned the right thing. Never say a release has no vulnerabilities.
