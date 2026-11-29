# Governance gate 1 — native build and protected install on Amazon Linux 2023 (CI container)

Date: 2026-11-29. PR: https://github.com/sahme209/visionxixlabs/pull/447 (open, not merged).
Owner decision: "go ahead with Governance native build", project thread message
`cmsg_01AEPcPS9zLShcLbEomVANbi3y97bcnj9DUf4vNSuhJ7cM` (2026-11-29T10:50Z). Scope was limited to a
native compile plus host install/remove checks on a free, disposable GitHub-hosted runner.

**Scope of this evidence:** this is CI-container evidence on `amazonlinux:2023`. The container ran on a
free GitHub-hosted `ubuntu-24.04` runner, privileged only inside that disposable runner. It is **not** the
target AMI `ami-001cbfee94278a792`, **not** a production host, **not** time or key-custody qualification
and **not** activation. Governance stayed disabled throughout. No cloud account, credentials, secrets,
production database, deployment or time service was used. The host clock was never touched.

## Outcome

All three permitted attempts are used and each one failed overall. **No further attempt may run without a
new owner decision.**

| Phase | Attempt 1 | Attempt 2 | Attempt 3 (final) |
|---|---|---|---|
| toolchain | passed | passed | passed |
| joined compile (status/publisher, daemon, worker, addon, owner) | failed (restriction-preflight) | failed (owner: `P_PIDFD`) | **passed** (42/42 commands) |
| symbol / import / ELF / dynamic checks | not run | not run (daemon/worker/addon checks passed inside compile) | **passed** (all 4 artifacts) |
| journal check as non-root UID 64001 | passed 11/11 | passed 11/11 | **passed 11/11** |
| journal check as root (includes tmpfs) | passed 13/13 | passed 13/13 | **passed 13/13** |
| host-evaluation package compile | not run | not run | **failed** (controller phase-name bug) |
| protected install | not run | not run | **not run** (needs package) |
| upgrade | not run | not run | **not run** |
| removal and cleanup | not run | not run | **not run** |
| runtime evaluation (bootstrap `evaluate()`) | not run (by design) | not run (by design) | not run (by design) |

### Runs
| Attempt | Head | Workflow run | Job |
|---|---|---|---|
| 1 | `025abcf863b81ab8967f442c92e54a08c0db56e8` | https://github.com/sahme209/visionxixlabs/actions/runs/46256099232 | 141324926301 |
| 2 | `67d8703f7bfc920c1c8fde0b3d9017d52697c53b` | https://github.com/sahme209/visionxixlabs/actions/runs/46256505615 | 141326211795 |
| 3 | `2094c2c5a50d80f1273289861e86dde0b0a205f5` | https://github.com/sahme209/visionxixlabs/actions/runs/46256911815 | 141327479868 |

Each attempt was a new synchronize event bound to the previous head as `before`, with `run_attempt == 1`.
No run was re-run. Each `attempt-N/` directory holds the complete job log (`JOB.log`) and every phase
receipt exactly as uploaded by that run.

## Failures and corrections

1. **Attempt 1:** `restriction-preflight` exited 70. The reviewed network launcher refuses to run with
   ruid 0 (`scripts/linux-compile/network_launcher.c` line 37). The container controller ran everything
   as root, while the passing Ubuntu batch compiled as the ordinary runner user.
   *Correction (attempt 2):* compile phases run in a fixed `setpriv` child with numeric UID/GID 64002, no
   supplementary groups, in a builder-owned 0700 directory. The launcher check is unchanged.
2. **Attempt 2:** 37 of 38 joined phases succeeded, including the operational daemon (54.7 s), worker
   and addon with their symbol checks. `operational-owner` then failed:
   `time_operational_owner.c:147: 'P_PIDFD' undeclared`. AL2023's glibc 2.34 `<sys/wait.h>` predates
   `P_PIDFD` (added in glibc 2.36); Ubuntu 24.04 has 2.39. **This is a genuine AL2023 portability finding
   in frozen source.** `time_parent_binding.c` already carries an `#ifndef P_PIDFD / #define P_PIDFD 3`
   fallback; `time_operational_owner.c` does not.
   *Correction (attempt 3):* for glibc < 2.36 only, the owner compile alone gets `-DP_PIDFD=3`, the Linux
   uapi value that matches the existing fallback. The frozen source was not edited and every other phase
   stayed byte-identical. The deviation is recorded in `attempt-3/joined-compile.json` (`recipeDeviations`).
   A durable fix belongs in a reviewed source change, not a CI flag.
3. **Attempt 3:** the joined compile passed. The first package phase, `eval-locked-metadata`, was killed
   with `output_limit`: its stdout reached 261,874 bytes and the process was stopped (returncode -9),
   with cleanup confirmed. The cause is a bug in this controller. The reused `CompileContext.run` grants
   its 16 MiB stream limit only to phases named exactly `locked-metadata` or `daemon-symbols`, and the
   new name fell back to 256 KiB.
   *Not corrected or run:* the three-attempt limit was reached. The proposed narrow fix is to run the
   host-evaluation metadata in a separate context under a phase name that receives the existing 16 MiB
   allowance. Nothing else would change. It needs a fresh owner decision before any fourth run.

## What attempt 3 established (as observed in the CI logs and receipts)

- **Toolchain (pinned and recorded):**
  - Image `amazonlinux:2023.12.20261117.0@sha256:9cf762f5…5736a7` (`/etc/os-release`: Amazon Linux
    2023.12.20261117). `/etc/dnf/vars/releasever` was absent, so `observed: null`.
  - glibc 2.34; gcc 11.5.0-5.amzn2023.0.5; binutils 2.41-50.amzn2023.0.5; git 2.50.1; python3.11 3.11.18;
    kernel-headers 6.1.190; coreutils 8.32; acl 2.4.0. Full rpm list is in `attempt-3/toolchain.json`.
  - Rust 1.99.1 (rustc `58cf8f9c35b355199727627d07ae34a4e2846d67`, cargo `5f94df478`, LLVM 23.1.1)
    installed with rustup-init 1.29.3 (sha256 `b1c8cb14…6c55`). The cargo, rustc and rustdoc binaries and
    the libstd/libcore rlibs are **byte-identical** to the passing Ubuntu batch's recorded hashes.
  - Node v24.22.2 (`node-v24.22.2-linux-x64.tar.xz`, sha256 `48cc0e21…af75`). Its Node-API headers match
    the earlier recorded SDK proof.
- **Joined compile:**
  - Inputs were hash-verified against the original `operational-joined-compiler/INPUT-PACKET.json` and
    the assembled-source receipts (`verify_packet`, `prepare_sources`).
  - All 42 supervised commands exited 0 with owned cleanup confirmed. The network-restricted launcher's
    filter program hash equals the Ubuntu proof, and the restriction preflight passed.
  - All 10,875 frozen inputs matched at the end (manifest `f5e6faf0…b0d4`). The daemon built in 52.9 s.
  - The only recipe deviation is the owner `-DP_PIDFD=3` described above.
- **Symbol checks (ELF64 x86-64 PIE / shared object, required symbols, dynamic libraries):**

  | Artifact | sha256 | Bytes | NEEDED |
  |---|---|---|---|
  | daemon | `a7fc7aa7…c86c7fb4` | 3,130,392 | libgcc_s, libm, libc |
  | worker | `05082bc2…295a40a7` | 27,080 | libc |
  | addon | `34438d1d…6f75918e` | 82,568 | libc (all 31 reviewed Node-API imports) |
  | owner | `2d46ea59…ca666a1a` | 51,472 | libc |

  These are AL2023 builds. Hashes are not expected to match the Ubuntu batch.
- **Original-attempt journal, unmodified `governance_linux_host_check.py`:** 11/11 scenarios as non-root
  UID 64001 and 13/13 as root (including root-owned and tmpfs journals), with real POSIX ACLs and cleanup
  confirmed. This held on all three attempts.

## Not established (gate 1 remains open)

- Host-evaluation package build on AL2023 (`axiom-host-evaluation`, `host_reader.node`,
  `host_reader_launcher`): **not reached**.
- Protected install into `/opt/axiom-host-evaluation` + `/etc/axiom-host-evaluation/packet.json`,
  bootstrap validation, atomic upgrade and removal/cleanup: **not run**. The code exists in
  `scripts/governance_al2023_native.py`, but it has never executed on a host.
- Runtime evaluation (`evaluate()`: service masking, NTP-sourced producer, reader): deliberately
  **not run**. The container has no systemd, and starting a time-steering service or touching the clock
  is out of scope.
- Target AMI compatibility, a production host, time/key custody, fleet/people/provider acceptance and
  Governance activation.
- The `P_PIDFD` portability gap in `time_operational_owner.c` needs a reviewed source fix.

## Attempt 4 (29 Nov 2026, run 46263912297, head 579edf4dc): accepted for CI-container scope

Owner approval: Samir typed "approve one more Governance AL2023 run on PR 447" in the project thread
(message cmsg_01AEPcPS9zLShcLbEomVANbi1TWwzTtq4rXh4hHuoViEsW, bound as OWNER_DECISION). The only
change from attempt 3: the package metadata step reuses the existing `locked-metadata` phase name, so the
unchanged CompileContext gives it its existing 16 MiB stream allowance. No limit was added or widened.

Result (`attempt-4/SUMMARY.json`, 205 s, `accepted: true`, Governance stays disabled):

- toolchain, joined compile, symbol checks, journal (user and root): passed again.
- **Package compile: passed** (host-evaluation binary, reader addon and launcher built on AL2023).
- **Protected install: passed.** Exact tree, fixed file modes and packet file checks verified.
  `bootstrapHostOpsValidate` returned `packet_refused` because the compatibility binding does not hold
  in a CI container (`compatibilityBindingHolds: false`): the packet is bound to the target AMI, not to
  this runner. That refusal is the expected safe outcome here, not a pass of host validation.
- **Atomic upgrade: passed** (`renameat2(RENAME_EXCHANGE)`, only COMPATIBILITY.json changed).
- **Removal and cleanup: passed.** All fixed paths absent, host snapshot unchanged.
- Runtime evaluation: not run (no systemd in the container; touching the clock is out of scope).

Still not established: target AMI ami-001cbfee94278a792 compatibility, production host installation,
runtime time-source behaviour, time/key custody, fleet/people/provider acceptance, Governance activation.
The `P_PIDFD` define remains a CI workaround pending a reviewed source fix.
