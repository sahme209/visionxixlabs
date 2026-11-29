# Governance gate 2 — target AMI on a disposable EC2 instance (29 Nov 2026)

**Owner approval:** Samir typed "Ok aws test server" (message `cmsg_01AEPcPS9zLShcLbEomVANbi6LKci8NgfyFTNuqeG3Pard`,
2026-11-29T18:58Z), then "You do it all i give you full permission" (`cmsg_01AEPcPS9zLShcLbEomVANbiSv9VDj8tXXxFf4zJweS873`).

**Controller:** `scripts/governance_ec2_gate2.py` at commit `7672b09230a788ca86afca29f1c08502b7678f25`
(branch `claude/governance-ec2-gate2`). It refuses unless the IMDSv2 identity document shows account
895544788479, us-east-2, `ami-001cbfee94278a792`, x86_64, and HEAD equals the pinned commit.

**Launch:** AWS CloudShell in account 895544788479 (us-east-2), `aws ec2 run-instances` with
`--instance-initiated-shutdown-behavior terminate`, IMDSv2 required, default VPC subnet us-east-2a, no key pair.
The account's free plan only allows free-tier types, so the type is `c7i-flex.large` (2 vCPU, 4 GiB, free-tier
eligible). User data: `user-data-run1.sh` (sha256 prefix `82afea9e0f17b71a`). Run 2 is the same file after two
edits: the source is cloned into a world-readable `/srv/v19-gate2/repo` with `umask 022`, and two extra
fields are added to the console summary.

## Run 1: i-03b593a332e4ca4e7 (19:10–19:11Z), not accepted
- identity **passed** (target AMI, account, region); toolchain **passed**; journal user 11/11 and root 13/13 **passed**.
- joined-compile **failed**: the non-root build user (UID 64002) could not read the source under `/root/repo`
  (root's 0700 home). The stderr was `can't open file '/root/repo/scripts/governance_al2023_native.py': Permission denied`.
  This is a launcher placement error, not a product finding. Nothing was installed and the evaluation did not run.

## Run 2: i-0eec69331d97e6856 (19:22–19:27Z), **accepted**
Console summary (`AXIOM-GATE2-RESULT`), 296.8 s:

| Phase | Result |
|---|---|
| identity (account, region, target AMI, x86_64, pinned HEAD) | passed |
| toolchain (pinned Rust 1.99.1, Node 24.22.2) | passed |
| joined compile (daemon, worker, addon, owner) | passed |
| symbol / import / ELF / dynamic checks | passed |
| host-evaluation package compile | passed |
| journal, non-root UID 64001 | passed 11/11 |
| journal, root | passed 13/13 |
| protected install | passed: `bootstrapHostOpsValidate: passed`, `compatibilityBindingHolds: true` (first time the binding holds) |
| runtime evaluation (unmodified bootstrap `evaluate()`) | **passed**: `observed: true`, `cleanupKnown: true`, `sourceFailures: []` |

Reader observation: `sourceGeneration host-evaluation-1`, publication 9, disruptionMarker 0, p0 ≤ p1 ≤ p2
(333572463934 / 333572464047 / 333573162637 ns), `strictTimeAuthority: false`. The time services (chronyd, ntpd,
systemd-timesyncd, ecs) stayed masked on that disposable instance until termination, as designed.

**Host termination verified externally:** both instances are `terminated` ("User initiated", self-shutdown
with terminate behavior). After the run there were 0 pending/running/stopped instances and 0 EBS volumes in
us-east-2. Cost: free-tier-eligible type, about 6 minutes in total.

## Established
- Native build, symbol checks and protected install on the exact target AMI `ami-001cbfee94278a792`.
- The bootstrap compatibility binding holds on that AMI (it was refused in the CI container, as expected).
- One real host evaluation: the producer synchronized against Amazon Time Sync, the reader made one complete
  observation and the owned cleanup finished.

## Still not established (Governance stays disabled)
- Production host installation and the people/process around it.
- Time and key custody (who holds the signing keys, rotation, recovery).
- Fleet, people and provider acceptance.
- The reviewed source fix for `P_PIDFD` in `time_operational_owner.c` (only needed on glibc < 2.36; this AMI uses the CI define path as before).
- Governance activation. That needs an owner decision on custody, not just a passing host gate.
- Full per-phase receipts stayed on the terminated instance. Only the console summary above was exported.
  A future run should upload receipts to S3 before shutdown.
