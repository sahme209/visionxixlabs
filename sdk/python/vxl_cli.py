#!/usr/bin/env python3
"""
vxl — VisionXIXLabs command-line interface.

A single-file Python CLI that wraps the v1 API surface and ships a
local webhook receiver with HMAC-SHA256 signature verification. Zero
external dependencies beyond the stdlib + the sibling visionxixlabs.py
SDK.

Install:

    # Drop sdk/python/vxl_cli.py + sdk/python/visionxixlabs.py somewhere
    # on $PATH and chmod +x:
    chmod +x sdk/python/vxl_cli.py
    ln -s "$(pwd)/sdk/python/vxl_cli.py" /usr/local/bin/vxl

Usage:

    export VXL_API_KEY="vxlk_live_…"

    vxl whoami                                # confirm auth + workspace
    vxl gate                                  # release-gate verdict; exit 1 on blocked
    vxl trigger --repo acme/example "Add /healthz route"
    vxl runs list --status running --limit 5
    vxl runs get <runId>
    vxl listen --port 8080 --secret <endpoint-secret>
    vxl audit export --format csv --since 2026-11-01 --out audit.csv
    vxl verify --env production [--commit <sha>]
    vxl host deploy ./my-app --app web         # deploy a folder; prints its own HTTPS address
    vxl host canary --app web                  # gradual rollouts: share of traffic, errors and p95 per version
    vxl host canary promote --app web --env production
    vxl slot book --env production --title api@3f2a91c --at next --id-only
    vxl slot wait --env production --timeout 30   # exit 0 once this key's owner's slot is open
    vxl lane wait --env production --run "$CI_RUN_ID" --repository acme/api   # exit 0 once it's this run's turn
    vxl lane done --env production --run "$CI_RUN_ID" --result succeeded

Every subcommand accepts `--json` to emit machine-readable output for
piping into jq / scripts. Exit codes are stable:

    0   success
    1   command-level failure (gate blocked, run failed, etc.)
    2   bad CLI invocation (missing args, etc.)
    3   API error (4xx / 5xx — message printed to stderr)
    4   network / transport error
    5   webhook signature verification failed (listen subcommand)

Designed to drop into CI:

    if ! vxl gate; then
        echo "Quality gate blocked — refusing to deploy."
        exit 1
    fi
"""

from __future__ import annotations

import argparse
import fnmatch
import gzip
import hashlib
import io
import tarfile
import hmac
import http.server
import json
import os
import re
import sys
import time
import uuid
from datetime import datetime
from typing import Any, Dict, List, NoReturn, Optional

# The sibling SDK file is part of this package; import it relative to
# this script's directory so the CLI works no matter where it's symlinked.
_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _THIS_DIR)
from visionxixlabs import VisionXIXLabs, VXLApiError, verify_webhook_signature  # noqa: E402

# ============================ exit codes ============================

EXIT_OK = 0
EXIT_COMMAND_FAILED = 1
EXIT_BAD_INVOCATION = 2
EXIT_API_ERROR = 3
EXIT_NETWORK_ERROR = 4
EXIT_SIGNATURE_FAILED = 5

# The server accepts Idempotency-Key values of 8 to 200 characters.
IDEMPOTENCY_KEY_MIN = 8
IDEMPOTENCY_KEY_MAX = 200

# ============================ helpers ============================

ANSI_GREEN = "\033[32m"
ANSI_RED = "\033[31m"
ANSI_AMBER = "\033[33m"
ANSI_CYAN = "\033[36m"
ANSI_DIM = "\033[2m"
ANSI_BOLD = "\033[1m"
ANSI_RESET = "\033[0m"


def _color_enabled() -> bool:
    """Disable ANSI colors when piping or when NO_COLOR is set."""
    if os.environ.get("NO_COLOR"):
        return False
    return sys.stdout.isatty()


def color(s: str, code: str) -> str:
    if not _color_enabled():
        return s
    return f"{code}{s}{ANSI_RESET}"


def die(msg: str, exit_code: int = EXIT_BAD_INVOCATION) -> NoReturn:
    sys.stderr.write(color(f"vxl: {msg}\n", ANSI_RED))
    sys.exit(exit_code)


def emit_json(obj: Any) -> None:
    """Print canonical JSON to stdout; for piping into jq."""
    print(json.dumps(obj, indent=2, sort_keys=True, default=str))


def resolve_api_key(explicit: Optional[str]) -> str:
    if explicit:
        return explicit
    key = os.environ.get("VXL_API_KEY")
    if not key:
        die(
            "no API key. Set VXL_API_KEY in the environment or pass --api-key.",
        )
    return key


def make_client(api_key: Optional[str], base_url: Optional[str]) -> VisionXIXLabs:
    return VisionXIXLabs(
        api_key=resolve_api_key(api_key),
        base_url=base_url or os.environ.get("VXL_API_BASE", "https://visionxixlabs.com"),
    )


API_KEY_REFUSED = "V19 refused the API key (it may be revoked or mistyped). Check VXL_API_KEY."
_SERVER_MESSAGE_LIMIT = 160


def describe_api_error(e: VXLApiError) -> str:
    """One plain sentence for an API error: never the raw body, HTML or internal error codes."""
    status = e.status
    if e.code == "invalid_response":
        text = ("V19 could not be reached: something else answered (a proxy, captive portal or "
                "wrong VXL_API_BASE can cause this).")
    elif status == 401:
        text = API_KEY_REFUSED
    elif status == 403:
        text = "This API key isn't allowed to do that. Check its scopes in V19."
    elif status == 404:
        text = "V19 couldn't find that. Check the ID, or VXL_API_BASE if you set it."
    elif status == 429:
        text = "Too many requests, or this workspace's API quota is used up. Try again later."
    elif status >= 500:
        text = "V19 had a problem answering. Try again in a moment."
    else:
        text = "V19 refused the request."
    detail = " ".join((e.server_message or "").split())
    if detail and "<" not in detail:
        if len(detail) > _SERVER_MESSAGE_LIMIT:
            detail = detail[:_SERVER_MESSAGE_LIMIT - 1].rstrip() + "…"
        text += f" V19 said: {detail}"
    return f"{text} (HTTP {status})" if status else text


def handle_api_call(fn: Any) -> Dict[str, Any]:
    """Wrap an SDK call so VXLApiError + network errors map to clean exits."""
    try:
        return fn()  # type: ignore[no-any-return]
    except VXLApiError as e:
        sys.stderr.write(color(f"vxl: {describe_api_error(e)}\n", ANSI_RED))
        if e.retry_after_seconds:
            sys.stderr.write(color(
                f"     retry-after: {e.retry_after_seconds}s\n", ANSI_DIM,
            ))
        sys.exit(EXIT_API_ERROR)
    except OSError:
        sys.stderr.write(color("vxl: V19 could not be reached. Check your network connection and try again.\n", ANSI_RED))
        sys.exit(EXIT_NETWORK_ERROR)


# ============================ subcommands ============================


def cmd_whoami(args: argparse.Namespace) -> None:
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(client.whoami)
    if args.json:
        emit_json(data)
        return
    api_key = data.get("apiKey", {})
    org = data.get("organization", {})
    quota = data.get("quota", {})
    print(color("Workspace", ANSI_BOLD))
    print(f"  id:        {color(str(org.get('id', '?')), ANSI_CYAN)}")
    print(f"  plan tier: {org.get('planTier', '?')}")
    print()
    print(color("API key", ANSI_BOLD))
    print(f"  id:        {api_key.get('id', '?')}")
    print(f"  env:       {api_key.get('env', '?')}")
    print(f"  scopes:    {', '.join(api_key.get('scopes', []))}")
    print()
    print(color("Quota", ANSI_BOLD))
    limit = quota.get("monthlyLimit")
    current = quota.get("currentCalls", 0)
    remaining = quota.get("remaining")
    near_limit = bool(quota.get("nearLimit"))
    limit_str = f"{limit:,}" if isinstance(limit, int) else "unlimited"
    remaining_str = f"{remaining:,}" if isinstance(remaining, int) else "∞"
    badge = color("NEAR LIMIT", ANSI_AMBER) if near_limit else color("healthy", ANSI_GREEN)
    print(f"  monthly:   {current:,} / {limit_str}  ·  remaining {remaining_str}  ·  {badge}")


def cmd_gate(args: argparse.Namespace) -> None:
    """Release-gate check. Exits 1 when blocked — designed for CI deploy gating."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(client.release_gate)
    if args.json:
        emit_json(data)
        # Even in --json mode the exit code reflects the verdict.
        if not data.get("hasRun"):
            sys.exit(EXIT_OK)
        gate = data.get("gate") or {}
        sys.exit(EXIT_OK if gate.get("passed") else EXIT_COMMAND_FAILED)
        return

    if not data.get("hasRun"):
        print(color("No eval runs completed yet for this workspace.", ANSI_DIM))
        sys.exit(EXIT_OK)
    gate = data.get("gate") or {}
    passed = bool(gate.get("passed"))
    pass_rate = gate.get("passRate", 0)
    avg_score = gate.get("averageScore", 0)
    summary = gate.get("summary", "")
    badge = color("PASSED", ANSI_GREEN) if passed else color("BLOCKED", ANSI_RED)
    print(f"{badge}  pass rate {pass_rate * 100:.1f}%  ·  avg score {avg_score:.2f}")
    print(color(summary, ANSI_DIM))
    blockers = gate.get("blockers") or []
    if blockers:
        print()
        print(color("Blockers:", ANSI_BOLD))
        for b in blockers:
            print(f"  · {color(b.get('kind', '?'), ANSI_AMBER)}  {b.get('message', '')}")
    sys.exit(EXIT_OK if passed else EXIT_COMMAND_FAILED)


def cmd_trigger(args: argparse.Namespace) -> None:
    if not args.instruction:
        die("missing instruction. Pass it as the last positional arg.")
    if not args.repo:
        die("--repo is required (e.g. owner/name).")
    client = make_client(args.api_key, args.base_url)
    instruction = " ".join(args.instruction).strip()
    idempotency_key = args.idempotency_key or f"vxl_cli_{uuid.uuid4()}"
    data = handle_api_call(lambda: client.start_coding_run(
        instruction=instruction,
        repo_ref=args.repo,
        branch_hint=args.branch,
        metadata={"_via": "vxl_cli", "_idem_source": "cli"},
    ))
    # Note: visionxixlabs.start_coding_run() currently sends no idempotency
    # header; the CLI generates one here for visibility/debug.
    data["_clientIdempotencyKey"] = idempotency_key
    if args.json:
        emit_json(data)
        return
    print(color("✓ Run started", ANSI_GREEN))
    print(f"  runId:           {color(data.get('runId', '?'), ANSI_CYAN)}")
    print(f"  correlationId:   {data.get('correlationId', '?')}")
    print(f"  status:          {data.get('status', '?')}")
    print(f"  pollUrl:         {data.get('pollUrl', '?')}")
    print(f"  idempotencyKey:  {color(idempotency_key, ANSI_DIM)}")


def cmd_ask(args: argparse.Namespace) -> None:
    """Ask Axiom's agent gateway before acting. Exit 0 only when the action may proceed.

    Designed for CI and scripts: `vxl ask deploy --target acme/web --env production
    --summary "Ship v2" --wait 900 && ./deploy.sh`. Exit 1 when denied, rejected or
    still waiting at the timeout.
    """
    if not args.target or not args.summary:
        die("--target and --summary are required.")
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.request_agent_approval(
        action_kind=args.action_kind, target=args.target, summary=args.summary,
        environment=args.env, agent_name=args.agent, changed_files=args.file or None,
    ))
    request = data.get("request") or {}
    deadline = time.monotonic() + max(0, args.wait)
    while (not request.get("mayProceed")) and request.get("reason") == "awaiting_approval" and time.monotonic() < deadline:
        if not args.json:
            print(color(f"… waiting for approval of {request.get('id', '?')}", ANSI_DIM))
        time.sleep(max(1, args.poll))
        polled = handle_api_call(lambda: client.get_agent_approval(str(request.get("id"))))
        request = polled.get("request") or request
    if args.json:
        emit_json({**data, "request": request})
    else:
        ok = bool(request.get("mayProceed"))
        # HOLD means a person can still approve it; DENIED means policy refuses it and waiting won't help.
        denied = request.get("reason") in ("denied_by_policy", "rejected") or request.get("status") in ("rejected", "denied")
        badge = color("PROCEED", ANSI_GREEN) if ok else color("DENIED", ANSI_RED) if denied else color("HOLD", ANSI_RED)
        print(f"{badge}  {request.get('id', '?')}  {request.get('reason', '?')}  ({request.get('riskLevel', '?')} risk)")
        for reason in (request.get("policyReasons") or [])[:6]:
            print(color(f"  · {reason}", ANSI_DIM))
    sys.exit(EXIT_OK if request.get("mayProceed") else EXIT_COMMAND_FAILED)


def cmd_freeze(args: argparse.Namespace) -> None:
    """Stop deployments now (POST /api/v1/environments/freeze). Scope: freeze:start. Only starts a freeze."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.freeze_deployments(args.scope, args.hours, args.reason, args.idempotency_key))
    if args.json:
        sys.stdout.write(json.dumps(data, indent=2, sort_keys=True) + "\n")
        return
    if data.get("duplicate"):
        print("Already frozen for this idempotency key; nothing changed.")
        return
    print(color(f"Frozen until {data.get('endsAt')}: {', '.join(data.get('environments') or [])}", ANSI_BOLD))
    for s in data.get("skipped") or []:
        print(f"  not changed: {s}")
    print("Owners and admins can end it early from the desktop app (Settings → Environments) or the cockpit Overview.")


AUDIT_EXPORT_COLUMNS = ["occurredAt", "action", "outcome", "actorKind", "actorUserId", "entityRef", "correlationId", "source", "errorCode", "id"]
AUDIT_EXPORT_MAX_PAGES = 200  # 200 pages x 1000 events


def _csv_cell(value: Any) -> str:
    """Same rules as the web export: formula-like cells get a leading apostrophe; quote when needed."""
    if value is None:
        return ""
    text = str(value)
    if text[:1] in ("=", "+", "-", "@", "\t", "\r"):
        text = "'" + text
    if any(c in text for c in (",", '"', "\n", "\r")):
        text = '"' + text.replace('"', '""') + '"'
    return text


def format_audit_events(events: list, fmt: str) -> str:
    if fmt == "ndjson":
        return "".join(json.dumps({c: e.get(c) for c in AUDIT_EXPORT_COLUMNS}, separators=(",", ":")) + "\n" for e in events)
    lines = [",".join(AUDIT_EXPORT_COLUMNS)]
    lines.extend(",".join(_csv_cell(e.get(c)) for c in AUDIT_EXPORT_COLUMNS) for e in events)
    return "\r\n".join(lines) + "\r\n"


def cmd_audit_export(args: argparse.Namespace) -> None:
    """Export the audit log (GET /api/v1/audit/events, scope audit:read) as CSV or NDJSON, oldest first."""
    since = args.since
    if since:
        try:
            datetime.fromisoformat(since.replace("Z", "+00:00"))
        except ValueError:
            die("--since must be an ISO 8601 date or time, e.g. 2026-11-01 or 2026-11-01T00:00:00Z.")
    client = make_client(args.api_key, args.base_url)
    events: list = []
    cursor: Optional[str] = None
    for _ in range(AUDIT_EXPORT_MAX_PAGES):
        page = handle_api_call(lambda: client.list_audit_events(cursor=cursor, since=since if cursor is None else None))
        events.extend(page.get("events") or [])
        cursor = page.get("nextCursor")
        if not page.get("hasMore") or not cursor:
            break
    else:
        sys.stderr.write(color(f"vxl: stopped after {len(events)} events; narrow --since to export the rest.\n", ANSI_AMBER))
    text = format_audit_events(events, args.format)
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        sys.stderr.write(f"Wrote {len(events)} audit events to {args.out} ({args.format}).\n")
    else:
        sys.stdout.write(text)
    sys.exit(EXIT_OK)


def verify_problems(evidence: Dict[str, Any]) -> list:
    problems = []
    if (evidence.get("buildOnce") or {}).get("status") == "missing":
        problems.append("no build-once image digest is recorded for this commit")
    if (evidence.get("provenance") or {}).get("status") == "failed":
        problems.append("provenance check failed (" + str((evidence.get("provenance") or {}).get("reason") or "attestation does not match") + ")")
    return problems


def cmd_verify(args: argparse.Namespace) -> None:
    """Print the release evidence V19 recorded for an environment's deployment (scope audit:read).

    Exits 0 when the build-once digest is recorded and provenance did not fail, 1 otherwise.
    """
    if args.commit and not re.fullmatch(r"[0-9a-fA-F]{40}", args.commit):
        die("--commit must be the full 40-character commit SHA.")
    client = make_client(args.api_key, args.base_url)
    evidence = handle_api_call(lambda: client.get_release_evidence(args.env, args.commit.lower() if args.commit else None)).get("data") or {}
    problems = verify_problems(evidence)
    if args.json:
        emit_json({**evidence, "verified": not problems, "problems": problems})
        sys.exit(EXIT_COMMAND_FAILED if problems else EXIT_OK)
    deployment = evidence.get("deployment") or {}
    build = evidence.get("buildOnce") or {}
    sbom = evidence.get("sbom") or {}
    prov = evidence.get("provenance") or {}
    policy = evidence.get("branchPolicy") or {}
    print(color(f"Release evidence · {evidence.get('environment', args.env)} · {str(evidence.get('commit', ''))[:12]}", ANSI_BOLD))
    if deployment:
        print(f"  Deployment:     {deployment.get('repository')}@{deployment.get('ref')} · {deployment.get('status')}{' (' + str(deployment.get('conclusion')) + ')' if deployment.get('conclusion') else ''}")
    print(f"  Build-once:     {build.get('digest') or 'missing'}" + (" (signed)" if build.get("signed") else ""))
    if sbom.get("status") == "ready":
        print(f"  SBOM:           {sbom.get('added', 0)} added, {sbom.get('removed', 0)} removed, {sbom.get('changed', 0)} changed vs running image")
    else:
        print(f"  SBOM:           {str(sbom.get('status', 'not_reported')).replace('_', ' ')}")
    prov_line = str(prov.get("status", "unknown")).replace("_", " ")
    if prov.get("signer"):
        prov_line += f" · signer {prov.get('signer')}" + (" · SLSA" if prov.get("slsa") else "")
    print(f"  Provenance:     {prov_line}")
    print(f"  Branch policy:  {policy.get('status', 'unknown')}")
    if problems:
        for p in problems:
            print(color(f"✗ {p}", ANSI_RED))
        sys.exit(EXIT_COMMAND_FAILED)
    print(color("✓ Evidence recorded", ANSI_GREEN))
    sys.exit(EXIT_OK)


def cmd_deploy(args: argparse.Namespace) -> None:
    """Start a governed deployment (POST /api/v1/deployments). Scope: deploy:request.

    Exits 0 when dispatched (or, with --wait, when it completes successfully), 1 when it completed
    unsuccessfully or --wait timed out, 3 when a gate refused it (the gate's code is printed, e.g.
    deploy_approval_required; retry with the same --idempotency-key after people approve).
    """
    key = (args.idempotency_key or "").strip()
    if not IDEMPOTENCY_KEY_MIN <= len(key) <= IDEMPOTENCY_KEY_MAX:
        die(f"--idempotency-key must be {IDEMPOTENCY_KEY_MIN} to {IDEMPOTENCY_KEY_MAX} characters (got {len(key)}). Use a value that is stable per pipeline run, e.g. ci-$GITHUB_RUN_ID.")
    args.idempotency_key = key
    client = make_client(args.api_key, args.base_url)
    options: Dict[str, Any] = {"ref": args.ref, "refKind": args.ref_kind}
    if args.change_ticket:
        options["changeTicket"] = args.change_ticket
    if args.promoted_from:
        options["promotedFromExecutionId"] = args.promoted_from
    data = handle_api_call(lambda: client.create_deployment(args.repo, args.env, args.idempotency_key, **options))
    execution = (data.get("data") or {}).get("execution") or {}
    if not args.wait or not execution.get("id"):
        if args.json:
            emit_json(data)
        else:
            print(color(f"Dispatched {args.repo}@{args.ref} to {args.env}", ANSI_BOLD) + (f" · {execution.get('id')}" if execution.get("id") else ""))
        sys.exit(EXIT_OK)
    deadline = time.time() + args.timeout
    status: Dict[str, Any] = execution
    while status.get("status") != "completed" and time.time() < deadline:
        time.sleep(args.poll_seconds)
        status = handle_api_call(lambda: client.get_deployment(execution["id"])).get("data") or {}
    if args.json:
        emit_json(status)
    elif status.get("status") != "completed":
        print(color(f"✗ Still {status.get('status')} after {args.timeout}s", ANSI_RED))
    else:
        ok = status.get("conclusion") == "success"
        print(color(f"✓ Deployed ({status.get('conclusion')})", ANSI_GREEN) if ok else color(f"✗ Deployment {status.get('conclusion')}", ANSI_RED))
    sys.exit(EXIT_OK if status.get("status") == "completed" and status.get("conclusion") == "success" else EXIT_COMMAND_FAILED)


# ============================ host deploy (V19 Hosting) ============================

# Never uploaded, whatever the ignore file says: version control, dependencies, build output and local secrets.
ALWAYS_SKIP_DIRS = {".git", ".hg", ".svn", "node_modules", ".next", ".turbo", ".vercel", "__pycache__", ".venv", "venv", ".pytest_cache", ".mypy_cache"}
ALWAYS_SKIP_FILES = (".env", ".env.*", "*.pem", "*.key", ".DS_Store")
HOST_UPLOAD_MAX = 50 * 1024 * 1024


def read_ignore_patterns(folder: str) -> list:
    """Patterns from .v19ignore, or .gitignore when there is none (simple glob lines; ! negation is not supported)."""
    for name in (".v19ignore", ".gitignore"):
        path = os.path.join(folder, name)
        if os.path.isfile(path):
            with open(path, "r", encoding="utf-8", errors="replace") as f:
                return [ln.strip() for ln in f if ln.strip() and not ln.lstrip().startswith(("#", "!"))]
    return []


def ignored(rel: str, is_dir: bool, patterns: list) -> bool:
    name = rel.rsplit("/", 1)[-1]
    if is_dir and name in ALWAYS_SKIP_DIRS:
        return True
    if not is_dir and any(fnmatch.fnmatch(name, p) for p in ALWAYS_SKIP_FILES) and name not in (".env.example", ".env.sample"):
        return True
    for raw in patterns:
        pat = raw.rstrip("/")
        dir_only = raw.endswith("/")
        if dir_only and not is_dir:
            continue
        anchored = pat.startswith("/") or "/" in pat
        pat = pat.lstrip("/")
        if anchored:
            if fnmatch.fnmatch(rel, pat) or fnmatch.fnmatch(rel, pat + "/*"):
                return True
        elif fnmatch.fnmatch(name, pat):
            return True
    return False


def pack_folder(folder: str) -> tuple:
    """The folder as a gzip'd tar without a top folder, the files it holds, and the files left out."""
    patterns = read_ignore_patterns(folder)
    buf = io.BytesIO()
    included, skipped = 0, 0
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for root, dirs, files in os.walk(folder):
                rel_root = os.path.relpath(root, folder).replace(os.sep, "/")
                rel_root = "" if rel_root == "." else rel_root
                keep_dirs = []
                for d in sorted(dirs):
                    rel = f"{rel_root}/{d}" if rel_root else d
                    if ignored(rel, True, patterns) or os.path.islink(os.path.join(root, d)):
                        skipped += 1
                    else:
                        keep_dirs.append(d)
                dirs[:] = keep_dirs
                for name in sorted(files):
                    rel = f"{rel_root}/{name}" if rel_root else name
                    full = os.path.join(root, name)
                    if ignored(rel, False, patterns) or os.path.islink(full) or not os.path.isfile(full):
                        skipped += 1
                        continue
                    info = tar.gettarinfo(full, arcname=rel)
                    info.uid = info.gid = 0
                    info.uname = info.gname = ""
                    info.mtime = 0
                    with open(full, "rb") as f:
                        tar.addfile(info, f)
                    included += 1
    return buf.getvalue(), included, skipped


HOST_DONE = {"healthy", "failed", "removed", "superseded", "cancelled"}


def cmd_host_deploy(args: argparse.Namespace) -> None:
    """Deploy a folder to V19 Hosting: upload it, follow the build and print the deployment's own HTTPS address.

    Exits 0 when the deployment is live, 1 when it failed or --timeout passed, 3 on an API error.
    """
    folder = os.path.abspath(args.folder)
    if not os.path.isdir(folder):
        die(f"{args.folder} is not a folder.")
    archive, included, skipped = pack_folder(folder)
    if included == 0:
        die("Nothing to upload: every file is ignored (see .v19ignore or .gitignore).")
    if len(archive) > HOST_UPLOAD_MAX:
        die(f"The folder is {len(archive) // 1048576} MB compressed; the limit is 50 MB. Add a .v19ignore to leave out build output and dependencies.")
    client = make_client(args.api_key, args.base_url)
    if not args.json:
        print(color(f"Uploading {included} files ({max(1, len(archive) // 1024)} KB, {skipped} left out) to {args.app}", ANSI_DIM))
    created = handle_api_call(lambda: client.deploy_hosting_folder(args.app, archive, args.message))
    deployment = created.get("data") or {}
    dep_id = deployment.get("id")
    if not dep_id:
        die("V19 did not return a deployment id.", EXIT_API_ERROR)
    if not args.json:
        print(color(f"Deployment {dep_id}", ANSI_BOLD) + (f" · {deployment.get('url')}" if deployment.get("url") else ""))
    if args.no_wait:
        if args.json:
            emit_json(deployment)
        sys.exit(EXIT_OK)
    deadline = time.time() + args.timeout
    after: Optional[str] = None
    status = deployment
    while time.time() < deadline:
        time.sleep(args.poll_seconds)
        data = handle_api_call(lambda: client.get_hosting_deployment(dep_id, after)).get("data") or {}
        status = data.get("deployment") or status
        for line in data.get("logs") or []:
            after = line.get("id") or after
            if not args.json:
                print(color(f"[{line.get('stream')}] ", ANSI_DIM) + str(line.get("text", "")))
        if status.get("status") in HOST_DONE:
            break
    if args.json:
        emit_json(status)
    elif status.get("status") == "healthy":
        print(color(f"✓ Live at {status.get('url') or '(the server has no public IP yet)'}", ANSI_GREEN))
    elif status.get("status") in HOST_DONE:
        print(color(f"✗ Deployment {status.get('status')}: {status.get('reason') or 'see the log above'}", ANSI_RED))
    else:
        print(color(f"✗ Still {status.get('status')} after {args.timeout}s. Follow it in V19 → Hosting → {args.app} → Previews.", ANSI_RED))
    sys.exit(EXIT_OK if status.get("status") == "healthy" else EXIT_COMMAND_FAILED)


def _reraise(e: BaseException) -> NoReturn:
    raise e


HOST_RELEASE_DONE = {"live", "rolling_out", "failed", "replaced", "removed", "cancelled"}


def _host_release(args: argparse.Namespace, start: Any, verb: str) -> None:
    """Start a governed promote or redeploy, wait for approval when people must approve, then follow it to live.

    Exits 0 when live (or rolling out gradually), 1 when it failed or --timeout passed, 3 when V19 refused it
    (the reason is printed), 4 when V19 could not be reached.
    """
    key = (args.idempotency_key or f"vxl-host-{uuid.uuid4().hex}").strip()
    if not IDEMPOTENCY_KEY_MIN <= len(key) <= IDEMPOTENCY_KEY_MAX:
        die(f"--idempotency-key must be {IDEMPOTENCY_KEY_MIN} to {IDEMPOTENCY_KEY_MAX} characters (got {len(key)}).")
    client = make_client(args.api_key, args.base_url)
    deadline = time.time() + args.timeout
    told = False
    while True:
        try:
            started = start(client, key)
            break
        except VXLApiError as e:
            if e.code != "deploy_approval_required" or args.no_wait:
                handle_api_call(lambda: _reraise(e))
            if not told:
                sys.stderr.write(color(f"{e.server_message or 'Waiting for approval.'}\n", ANSI_DIM))
                sys.stderr.write(color(f"Waiting for approval (retry key {key}); Ctrl-C stops waiting, the request stays open.\n", ANSI_DIM))
                told = True
            if time.time() >= deadline:
                sys.stderr.write(color(f"vxl: still waiting for approval after {args.timeout}s. Run again with --idempotency-key {key} once it is approved.\n", ANSI_RED))
                sys.exit(EXIT_COMMAND_FAILED)
            time.sleep(args.poll_seconds)
        except OSError as e:
            handle_api_call(lambda: _reraise(e))
    data = started.get("data") or {}
    release_id = data.get("releaseId")
    if not args.json:
        print(color(str(data.get("message") or f"{verb} started."), ANSI_BOLD))
    if args.no_wait or not release_id:
        if args.json:
            emit_json(data)
        elif not release_id:
            print(color("Follow it in V19 → Hosting → Deployments.", ANSI_DIM))
        sys.exit(EXIT_OK)
    release: Dict[str, Any] = {}
    last_state = None
    while time.time() < deadline:
        release = handle_api_call(lambda: client.get_hosting_release(args.app, release_id)).get("data", {}).get("release") or {}
        state = release.get("state")
        if state != last_state and not args.json:
            print(color(f"  {_STATE_WORD.get(state, state)}", _STATE_COLOR.get(state, ANSI_DIM)))
            last_state = state
        if state in HOST_RELEASE_DONE:
            break
        time.sleep(args.poll_seconds)
    state = release.get("state")
    if args.json:
        emit_json({**data, "release": release})
    elif state == "live":
        print(color(f"✓ Live in {data.get('environment')}" + (f" at {release.get('url')}" if release.get("url") else ""), ANSI_GREEN))
    elif state == "rolling_out":
        print(color(f"✓ Rolling out gradually in {data.get('environment')} ({release.get('canaryPercent')}% of traffic). Move it on with vxl host canary {args.app}.", ANSI_GREEN))
    elif state == "failed":
        failure = release.get("failure") or {}
        print(color(f"✗ Failed: {failure.get('title') or release.get('reason') or 'see vxl host inspect ' + args.app + ' ' + release_id}", ANSI_RED))
    elif state == "cancelled":
        print(color(f"✗ Cancelled before it went live: {release.get('reason') or 'by a member'}. The previous version keeps serving.", ANSI_RED))
    elif state in ("replaced", "removed"):
        print(color(f"✗ Another release replaced it before it went live (vxl host ls {args.app}).", ANSI_RED))
    else:
        print(color(f"✗ Still {_STATE_WORD.get(state, state or 'starting')} after {args.timeout}s. Follow it with vxl host inspect {args.app} {release_id}.", ANSI_RED))
    sys.exit(EXIT_OK if state in ("live", "rolling_out") else EXIT_COMMAND_FAILED)


def cmd_host_promote(args: argparse.Namespace) -> None:
    """Run the release live in one environment in another (POST /api/v1/hosting/apps/{app}/releases). Scope: deploy:request."""
    _host_release(args, lambda client, key: client.promote_hosting_release(args.app, args.to, key, from_environment=args.source, change_ticket=args.change_ticket), "Promotion")


def cmd_host_redeploy(args: argparse.Namespace) -> None:
    """Deploy the branch live in an environment again, or another branch (POST /api/v1/hosting/apps/{app}/releases). Scope: deploy:request."""
    _host_release(args, lambda client, key: client.redeploy_hosting_app(args.app, args.env, key, ref=args.ref, change_ticket=args.change_ticket), "Deploy")


def cmd_host_cancel(args: argparse.Namespace) -> None:
    """Cancel a release still in progress (POST /api/v1/hosting/apps/{app}/releases/{id}/cancel). Scope: deploy:request.

    Exits 0 when cancelled, 3 when V19 refuses (for example it already finished), 4 when V19 could not be reached.
    The version serving now keeps serving; nothing is rolled back.
    """
    note = (args.note or "").strip() or None
    if note and len(note) > 200:
        die("--note must be at most 200 characters.")
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.cancel_hosting_release(args.app, args.release, note)).get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(color(f"✓ Cancelled {args.release}. The previous version keeps serving.", ANSI_GREEN))
    if data.get("effect"):
        print(color(str(data["effect"]), ANSI_DIM))


def _pct(rate) -> str:
    return "-" if rate is None else f"{rate * 100:.1f}%"


def cmd_host_canary(args: argparse.Namespace) -> None:
    """Show or act on gradual rollouts (GET/POST /api/v1/hosting/apps/{app}/canary). Scope: deploy:request.

    With no action, prints each environment's setting and running release; exits 0. With advance, promote or
    rollback, acts on --env's running release; a release that is not rolling out exits 3 with its code.
    """
    if args.action and not args.env:
        die("--env is required with advance, promote or rollback.")
    client = make_client(args.api_key, args.base_url)
    if args.action:
        data = handle_api_call(lambda: client.act_on_hosting_canary(args.app, args.env, args.action))
        result = data.get("data") or {}
        if args.json:
            emit_json(result)
            return
        state = result.get("state")
        if state == "promoted":
            print(color(f"✓ {args.env}: the new release now gets all traffic; the previous version stops.", ANSI_GREEN))
        elif state == "rolled_back":
            print(color(f"✓ {args.env}: rolled back; all traffic is on the live version again.", ANSI_GREEN))
        else:
            print(color(f"✓ {args.env}: the new release now gets {result.get('percent')}% of traffic.", ANSI_GREEN))
        return
    data = handle_api_call(lambda: client.get_hosting_canary(args.app)).get("data") or {}
    envs = data.get("environments") or []
    if args.env:
        envs = [e for e in envs if args.env in ((e.get("environment") or {}).get("slug"), (e.get("environment") or {}).get("id"))]
    if args.json:
        emit_json(envs)
        return
    for e in envs:
        env = e.get("environment") or {}
        policy = e.get("gradualRollout") or {}
        steps = policy.get("steps") or []
        if steps:
            pace = "moved on by hand" if policy.get("stepMinutes") is None else f"{policy.get('stepMinutes')} min each"
            setting = " -> ".join(f"{n}%" for n in steps + [100]) + f", {pace}" + (", automatic rollback" if policy.get("autoRollback") else "")
        else:
            setting = "all traffic at once"
        print(color(str(env.get("name") or env.get("slug")), ANSI_BOLD) + color(f"  ({setting})", ANSI_DIM))
        canary = e.get("canary")
        if not canary:
            print("  nothing rolling out")
            continue
        summary = canary.get("summary") or {}
        new, live = summary.get("canary") or {}, summary.get("stable") or {}
        ends = canary.get("stepEndsAt")
        print(f"  {str(canary.get('commitSha', ''))[:7]} on {canary.get('percent')}% of traffic" + (f", next step at {ends}" if ends else ", waiting to be moved on"))
        for label, v in (("live", live), ("new ", new)):
            p95 = v.get("p95Ms")
            print(f"    {label}  {v.get('requests', 0):>8} requests  {_pct(v.get('errorRate')):>6} server errors  p95 {'-' if p95 is None else str(p95) + ' ms'}")


def _ago(iso: Optional[str], now: Optional[float] = None) -> str:
    """'4m ago', '3h ago', '2d ago' from an ISO 8601 time; '-' when there is none."""
    if not iso:
        return "-"
    try:
        then = datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return "-"
    secs = max(0, int((now if now is not None else time.time()) - then))
    if secs < 60:
        return f"{secs}s ago"
    if secs < 3600:
        return f"{secs // 60}m ago"
    if secs < 86400:
        return f"{secs // 3600}h ago"
    return f"{secs // 86400}d ago"


_STATE_COLOR = {"live": ANSI_GREEN, "rolling_out": ANSI_CYAN, "building": ANSI_DIM, "failed": ANSI_RED, "replaced": ANSI_DIM, "removed": ANSI_DIM, "cancelled": ANSI_DIM}
_STATE_WORD = {"live": "live", "rolling_out": "rolling out", "building": "building", "failed": "failed", "replaced": "replaced", "removed": "removed", "cancelled": "cancelled"}


def cmd_host_apps(args: argparse.Namespace) -> None:
    """List hosted apps, their environments, addresses and what is live (GET /api/v1/hosting/apps). Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    apps = (handle_api_call(client.list_hosting_apps).get("data") or {}).get("apps") or []
    if args.json:
        emit_json(apps)
        return
    if not apps:
        print("No hosted apps yet. Create one in V19 → Hosting → New app.")
        return
    for a in apps:
        print(color(str(a.get("slug")), ANSI_BOLD) + color(f"  {a.get('name')} · {a.get('repository')}", ANSI_DIM))
        envs = a.get("environments") or []
        if not envs:
            print("  no environments yet")
        width = max([len(str(e.get("name") or e.get("slug"))) for e in envs] + [4])
        for e in envs:
            live = e.get("live")
            what = color(f"live {str(live.get('commitSha', ''))[:7]} since {_ago(live.get('since'))}", ANSI_GREEN) if live else color("nothing live", ANSI_DIM)
            print(f"  {str(e.get('name') or e.get('slug')).ljust(width)}  {e.get('url') or '(no address yet)'}  {what}")


def cmd_host_ls(args: argparse.Namespace) -> None:
    """List an app's releases, newest first (GET /api/v1/hosting/apps/{app}/releases). Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.list_hosting_releases(args.app, args.env, args.limit)).get("data") or {}
    releases = data.get("releases") or []
    if args.json:
        emit_json(releases)
        return
    if not releases:
        print("No releases yet." if not args.env else f"No releases in {args.env} yet.")
        return
    env_width = max([len(str((r.get("environment") or {}).get("name") or "-")) for r in releases] + [3])
    for r in releases:
        env = str((r.get("environment") or {}).get("name") or "-").ljust(env_width)
        state = r.get("state") or "replaced"
        word = _STATE_WORD.get(state, state)
        if state == "rolling_out" and r.get("canaryPercent") is not None:
            word = f"{word} {r.get('canaryPercent')}%"
        health = r.get("health") or {}
        pill = health.get("pill")
        title = r.get("commitTitle") or (r.get("reason") if state == "failed" else "") or ""
        extra = ("rollback · " if r.get("rollback") else "") + (f"{r.get('startedBy')} · " if r.get("startedBy") else "")
        line = f"{r.get('id')}  {env}  {color(word.ljust(14), _STATE_COLOR.get(state, ANSI_DIM))}  {str(r.get('commitSha', ''))[:7]}  {_ago(r.get('createdAt')).rjust(7)}  {extra}{title[:70]}"
        print(line + (color(f"  [{pill}]", ANSI_AMBER) if pill else ""))


def cmd_host_inspect(args: argparse.Namespace) -> None:
    """Show one release in full (GET /api/v1/hosting/apps/{app}/releases/{id}). Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    r = (handle_api_call(lambda: client.get_hosting_release(args.app, args.release)).get("data") or {}).get("release") or {}
    if args.json:
        emit_json(r)
        return
    state = r.get("state") or "replaced"
    env = (r.get("environment") or {}).get("name") or "no environment"
    print(color(f"Release {r.get('id')}", ANSI_BOLD) + "  " + color(_STATE_WORD.get(state, state), _STATE_COLOR.get(state, ANSI_DIM)) + color(f"  in {env}", ANSI_DIM))
    print(f"  commit   {r.get('commitSha')}" + (f"  ({r.get('branch')})" if r.get("branch") else ""))
    if r.get("commitTitle"):
        print(f"  title    {r.get('commitTitle')}")
    print(f"  started  {_ago(r.get('createdAt'))}" + (f" by {r.get('startedBy')}" if r.get("startedBy") else "") + ("  (a rollback)" if r.get("rollback") else ""))
    if r.get("url"):
        print(f"  address  {r.get('url')}")
    failure = r.get("failure")
    if failure:
        print(color(f"\nWhy it failed: {failure.get('title')}", ANSI_RED))
        print(f"  {failure.get('detail')}")
        if failure.get("evidence"):
            print(color(f"  > {failure.get('evidence')}", ANSI_DIM))
    elif state == "failed" and r.get("reason"):
        print(color(f"\nWhy it failed: {r.get('reason')}", ANSI_RED))
    health = r.get("health")
    if health:
        print(color("\nHealth", ANSI_BOLD))
        print(f"  {health.get('sentence')}")
    changes = r.get("changes")
    if changes:
        print(color("\nWhat changed", ANSI_BOLD))
        print(f"  {changes.get('sentence')}")
        for label, key, count_key in (("new", "added", "addedCount"), ("left out", "removed", "removedCount")):
            commits = changes.get(key) or []
            for c in commits[:10]:
                print(f"  {'+' if key == 'added' else '-'} {str(c.get('sha', ''))[:7]} {c.get('title') or '(no message)'}" + color(f"  {c.get('author')}" if c.get("author") else "", ANSI_DIM))
            more = int(changes.get(count_key) or 0) - min(len(commits), 10)
            if more > 0:
                print(color(f"    and {more} more {label}", ANSI_DIM))
        if changes.get("compareUrl"):
            print(color(f"  {changes.get('compareUrl')}", ANSI_DIM))


def _log_line(kind: str, line: Dict[str, Any]) -> str:
    at = str(line.get("at", ""))[:19].replace("T", " ")
    env = str(line.get("environment") or "")
    if kind == "requests":
        status = int(line.get("status") or 0)
        code = ANSI_RED if status >= 500 else ANSI_AMBER if status >= 400 else ANSI_DIM
        return f"{color(at, ANSI_DIM)}  {env}  {line.get('method')} {line.get('path')}  {color(str(status), code)}  {line.get('ms')} ms"
    level = str(line.get("level") or "info")
    tag = {"error": color("ERROR", ANSI_RED), "warn": color("WARN ", ANSI_AMBER), "dropped": color("GAP  ", ANSI_DIM)}.get(level, color("INFO ", ANSI_DIM))
    copy = f" #{line.get('copy')}" if line.get("copy") not in (None, 0, 1) else ""
    return f"{color(at, ANSI_DIM)}  {env}{copy}  {tag}  {line.get('text')}"


_ENV_SOURCE = {"environment": "environment", "shared": "shared variable", "app_all": "app, all environments", "app_env": "app, this environment", "secret": "V19 secret"}
_PLAIN_VALUE_RE = re.compile(r"^[A-Za-z0-9_./:@,+=-]*$")


def _env_quote(value: str) -> str:
    """A value as a .env line writes it: bare when safe, otherwise double-quoted with escapes."""
    if _PLAIN_VALUE_RE.match(value):
        return value
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r") + '"'


def _pick_env(environments: List[Dict[str, Any]], ref: Optional[str]) -> Optional[Dict[str, Any]]:
    """The environment named by slug or id (case-insensitive); with no name, the first (development before production)."""
    if not environments:
        return None
    if not ref:
        return environments[0]
    for e in environments:
        if ref.lower() in (str(e.get("slug", "")).lower(), str(e.get("id", "")).lower(), str(e.get("name", "")).lower()):
            return e
    return None


def env_file_text(app: Dict[str, Any], env: Dict[str, Any], variables: List[Dict[str, Any]]) -> str:
    """The .env file `vxl host env pull` writes: plain values only; secrets are named in a comment, never valued."""
    lines = [f"# {app.get('name') or app.get('slug')} · {env.get('name')} — written by vxl host env pull", "# Plain variables only. V19 secrets are never downloaded.", ""]
    secrets = []
    for v in variables:
        cell = (v.get("values") or {}).get(env.get("id"))
        if not cell:
            continue
        if cell.get("secret"):
            secrets.append(str(v.get("key")))
            continue
        lines.append(f"{v.get('key')}={_env_quote(str(cell.get('value') or ''))}")
    if secrets:
        lines += ["", "# V19 secrets this environment also gets (set them yourself for local runs):"] + [f"# {k}=" for k in secrets]
    return "\n".join(lines) + "\n"


def cmd_host_env_ls(args: argparse.Namespace) -> None:
    """List what each environment starts with (GET /api/v1/hosting/apps/{app}/env). Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.list_hosting_env(args.app)).get("data") or {}
    envs = data.get("environments") or []
    if args.env:
        one = _pick_env(envs, args.env)
        if not one:
            sys.stderr.write(f"No environment {args.env!r} for this app. It has: {', '.join(str(e.get('slug')) for e in envs) or 'none'}.\n")
            sys.exit(1)
        envs = [one]
    variables = data.get("variables") or []
    previews = data.get("previews") or {"all": {}, "branches": []}
    if args.json:
        emit_json({"environments": envs, "variables": variables, "previews": previews})
        return
    if not variables and not _has_preview_variables(previews):
        print("No variables yet. Add them in V19 → Hosting → the app → Environment.")
        return
    for e in envs:
        print(color(str(e.get("name") or e.get("slug")), ANSI_BOLD))
        width = max([len(str(v.get("key"))) for v in variables] + [3])
        for v in variables:
            cell = (v.get("values") or {}).get(e.get("id"))
            if not cell:
                if e.get("id") in (v.get("missingIn") or []):
                    print(f"  {str(v.get('key')).ljust(width)}  " + color("missing here (set in another environment)", ANSI_AMBER))
                continue
            shown = color("(secret, not shown)", ANSI_DIM) if cell.get("secret") else str(cell.get("value") or "")
            if len(shown) > 60 and not cell.get("secret"):
                shown = shown[:57] + "..."
            print(f"  {str(v.get('key')).ljust(width)}  {shown}  " + color(_ENV_SOURCE.get(str(cell.get('source')), str(cell.get('source'))), ANSI_DIM))
    if not args.env and _has_preview_variables(previews):
        print(previews_text(previews, envs[0] if envs else None))


def _has_preview_variables(previews: Dict[str, Any]) -> bool:
    return bool(previews.get("all")) or any(b.get("variables") for b in previews.get("branches") or [])


def previews_text(previews: Dict[str, Any], first_env: Optional[Dict[str, Any]]) -> str:
    """The Previews block of `vxl host env ls`: what previews add on top of the first environment's plain values."""
    base = f"{first_env.get('name') or first_env.get('slug')}'s plain values" if first_env else "the first environment's plain values"
    out = [color("Previews", ANSI_BOLD) + color(f"  start from {base}, never secrets", ANSI_DIM)]
    groups = [("all previews", previews.get("all") or {})] + [(f"previews of {b.get('branch')}", b.get("variables") or {}) for b in previews.get("branches") or []]
    keys = [k for _, vars_ in groups for k in vars_]
    width = max([len(str(k)) for k in keys] + [3])
    for label, vars_ in groups:
        for k, v in sorted(vars_.items()):
            shown = str(v) if len(str(v)) <= 60 else str(v)[:57] + "..."
            out.append(f"  {str(k).ljust(width)}  {shown}  " + color(label, ANSI_DIM))
    return "\n".join(out)


def preview_env_file_text(app: Dict[str, Any], first_env: Optional[Dict[str, Any]], variables: List[Dict[str, Any]], previews: Dict[str, Any], branch: Optional[str]) -> str:
    """The .env a preview of `branch` (or any preview) starts with: the first environment's plain values, then the app's
    variables for all previews, then for that branch. Previews never get secrets, so none are named."""
    merged: Dict[str, str] = {}
    for v in variables:
        cell = (v.get("values") or {}).get(first_env.get("id")) if first_env else None
        if cell and not cell.get("secret"):
            merged[str(v.get("key"))] = str(cell.get("value") or "")
    merged.update({str(k): str(v) for k, v in (previews.get("all") or {}).items()})
    if branch:
        for b in previews.get("branches") or []:
            if b.get("branch") == branch:
                merged.update({str(k): str(v) for k, v in (b.get("variables") or {}).items()})
    what = f"preview of {branch}" if branch else "preview"
    lines = [f"# {app.get('name') or app.get('slug')} · {what} — written by vxl host env pull", "# Plain variables only. Previews never get V19 secrets.", ""]
    lines += [f"{k}={_env_quote(v)}" for k, v in merged.items()]
    return "\n".join(lines) + "\n"


def cmd_host_env_pull(args: argparse.Namespace) -> None:
    """Write an environment's plain variables to a local .env file (secrets named, never valued). Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.list_hosting_env(args.app)).get("data") or {}
    envs = data.get("environments") or []
    if getattr(args, "branch", None) and not getattr(args, "preview", False):
        args.preview = True
    if getattr(args, "preview", False):
        if args.env:
            sys.stderr.write("Pick one: --env for an environment, or --preview for what a preview starts with.\n")
            sys.exit(1)
        env = envs[0] if envs else None
        text = preview_env_file_text(data.get("app") or {"slug": args.app}, env, data.get("variables") or [], data.get("previews") or {}, args.branch)
        label = f"a preview of {args.branch}" if args.branch else "a preview"
    else:
        env = _pick_env(envs, args.env)
        if not env:
            sys.stderr.write((f"No environment {args.env!r} for this app. It has: {', '.join(str(e.get('slug')) for e in envs) or 'none'}." if args.env else "This app has no environments yet.") + "\n")
            sys.exit(1)
        text = env_file_text(data.get("app") or {"slug": args.app}, env, data.get("variables") or [])
        label = str(env.get("name"))
    if args.file == "-":
        sys.stdout.write(text)
        return
    if os.path.exists(args.file) and not args.yes:
        sys.stderr.write(f"{args.file} already exists. Add --yes to replace it, or --file - to print instead.\n")
        sys.exit(1)
    with open(args.file, "w", encoding="utf-8") as fh:
        fh.write(text)
    count = sum(1 for line in text.splitlines() if line and not line.startswith("#"))
    print(f"Wrote {count} variable{'s' if count != 1 else ''} from {label} to {args.file}.")


def _env_scope(args: argparse.Namespace) -> str:
    """Where the change goes: an environment slug, "*", or "preview" (then args.branch narrows it to one branch)."""
    preview = bool(getattr(args, "preview", False) or getattr(args, "branch", None))
    if [bool(args.env), bool(args.all), preview].count(True) != 1:
        sys.stderr.write("Say where: --env <environment> for one environment, --all for every environment, or --preview [--branch B] for previews.\n")
        sys.exit(1)
    return "preview" if preview else "*" if args.all else args.env


def cmd_host_env_add(args: argparse.Namespace) -> None:
    """Add or change one app variable (POST /api/v1/hosting/apps/{app}/env). Scope: hosting:variables.
    With no value on the command line it is read from standard input, so it stays out of shell history."""
    scope = _env_scope(args)
    value = args.value
    if value is None:
        if sys.stdin.isatty():
            sys.stderr.write(f"Value for {args.key} (then Enter): ")
            sys.stderr.flush()
            value = sys.stdin.readline().rstrip("\r\n")
        else:
            value = sys.stdin.read().rstrip("\r\n")
    client = make_client(args.api_key, args.base_url)
    if scope == "preview":
        data = handle_api_call(lambda: client.set_hosting_preview_variable(args.app, args.key, value, getattr(args, "branch", None), args.plain)).get("data") or {}
    else:
        data = handle_api_call(lambda: client.set_hosting_variable(args.app, args.key, value, scope, args.plain)).get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(color(str(data.get("message") or "Saved."), ANSI_GREEN if data.get("change") != "unchanged" else ANSI_DIM))


def cmd_host_env_rm(args: argparse.Namespace) -> None:
    """Remove one app variable (DELETE /api/v1/hosting/apps/{app}/env). Scope: hosting:variables."""
    scope = _env_scope(args)
    client = make_client(args.api_key, args.base_url)
    if scope == "preview":
        data = handle_api_call(lambda: client.remove_hosting_preview_variable(args.app, args.key, getattr(args, "branch", None))).get("data") or {}
    else:
        data = handle_api_call(lambda: client.remove_hosting_variable(args.app, args.key, scope)).get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(color(str(data.get("message") or "Removed."), ANSI_GREEN))


def shared_variables_text(data: Dict[str, Any]) -> str:
    """What `vxl host shared ls` prints: each shared variable, where it applies and the apps that get it."""
    rows = data.get("variables") or []
    if not rows:
        return color("No shared variables yet. Add one with vxl host shared add KEY --apps a,b.", ANSI_DIM)
    out: List[str] = []
    for v in rows:
        out.append(f"{color(str(v.get('key')), ANSI_BOLD)}={v.get('value')}  " + color(f"({v.get('environmentName')})", ANSI_DIM))
        apps = ", ".join(str(a) for a in (v.get("apps") or [])) or "no apps"
        out.append(f"  apps: {apps}")
        if v.get("overriddenIn"):
            out.append(color("  its own value wins in: " + ", ".join(str(a) for a in v["overriddenIn"]), ANSI_DIM))
    return "\n".join(out)


def cmd_host_shared_ls(args: argparse.Namespace) -> None:
    """List shared variables (GET /api/v1/hosting/shared-variables). Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.list_hosting_shared_variables()).get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(shared_variables_text(data))


def _shared_environment(args: argparse.Namespace) -> str:
    if getattr(args, "preview", False):
        return "preview"
    return args.env or "*"


def cmd_host_shared_add(args: argparse.Namespace) -> None:
    """Add or replace one shared variable (POST /api/v1/hosting/shared-variables). Scope: hosting:variables.
    With no value on the command line it is read from standard input, so it stays out of shell history."""
    if args.env and args.preview:
        sys.stderr.write("Choose --env or --preview, not both.\n")
        sys.exit(2)
    apps = [a.strip() for a in str(args.apps or "").split(",") if a.strip()]
    if not apps:
        sys.stderr.write("Name the apps that get it: --apps web,api\n")
        sys.exit(2)
    value = args.value
    if value is None:
        if sys.stdin.isatty():
            sys.stderr.write(f"Value for {args.key} (then Enter): ")
            sys.stderr.flush()
            value = sys.stdin.readline().rstrip("\r\n")
        else:
            value = sys.stdin.read().rstrip("\r\n")
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.set_hosting_shared_variable(args.key, value, apps, _shared_environment(args), args.plain)).get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(color(str(data.get("message") or "Saved."), ANSI_GREEN))
    if data.get("overriddenIn"):
        print(color("Its own value wins in: " + ", ".join(str(a) for a in data["overriddenIn"]), ANSI_DIM))


def cmd_host_shared_rm(args: argparse.Namespace) -> None:
    """Remove one shared variable (DELETE /api/v1/hosting/shared-variables). Scope: hosting:variables."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.remove_hosting_shared_variable(args.key, _shared_environment(args))).get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(color(str(data.get("message") or "Removed."), ANSI_GREEN))


_DOMAIN_WAITING = ("waiting_server", "dns_unknown", "add_record", "fix_record", "remove_ipv6", "waiting_https", "https_failed")
_RECORD_VERB = {"add": "Add", "change": "Change to", "remove": "Remove"}


def domains_text(data: Dict[str, Any], env_ref: Optional[str] = None) -> str:
    """What `vxl host domains` prints: one block per environment, each custom domain's step and the exact records."""
    out: List[str] = []
    for e in data.get("environments") or []:
        if env_ref and env_ref.lower() not in (str(e.get("slug", "")).lower(), str(e.get("id", "")).lower(), str(e.get("name", "")).lower()):
            continue
        out.append(color(str(e.get("name") or e.get("slug")), ANSI_BOLD) + (color(f"  {e.get('defaultAddress')}", ANSI_DIM) if e.get("defaultAddress") else ""))
        domains = e.get("domains") or []
        if not domains:
            out.append(color("  No custom domains here.", ANSI_DIM))
        for d in domains:
            step = str(d.get("step"))
            mark = color("ready", ANSI_GREEN) if step == "ready" else color("needs you", ANSI_AMBER) if step in ("add_record", "fix_record", "remove_ipv6", "https_failed") else color("waiting", ANSI_DIM)
            out.append(f"  {d.get('domain')}  {mark}  {d.get('headline')}")
            if d.get("redirectsTo"):
                out.append(color(f"    Sends every visit on to https://{d.get('redirectsTo')} (domain redirect).", ANSI_DIM))
            if d.get("detail") and step != "ready":
                out.append(color(f"    {d.get('detail')}", ANSI_DIM))
            records = d.get("records") or []
            if records:
                out.append(f"    In the DNS settings for {d.get('zone')}:")
                for r in records:
                    now = f" (now {', '.join(r.get('now') or [])})" if r.get("action") == "change" and r.get("now") else ""
                    out.append(f"      {_RECORD_VERB.get(str(r.get('action')), str(r.get('action')))}  {r.get('type')}  {r.get('name')}  {r.get('value')}{now}")
            if step == "ready" and (d.get("https") or {}).get("validTo"):
                out.append(color(f"    HTTPS valid until {str(d['https']['validTo'])[:10]}, renews on its own.", ANSI_DIM))
            if d.get("partner"):
                out.append(color(f"    Tip: add {d.get('partner')} too, so both addresses work.", ANSI_DIM))
    sentence = data.get("sentence")
    if sentence:
        out += ["", str(sentence)]
    return "\n".join(out)


def _domains_settled(data: Dict[str, Any], env_ref: Optional[str]) -> bool:
    for e in data.get("environments") or []:
        if env_ref and env_ref.lower() not in (str(e.get("slug", "")).lower(), str(e.get("id", "")).lower(), str(e.get("name", "")).lower()):
            continue
        if any(str(d.get("step")) in _DOMAIN_WAITING for d in e.get("domains") or []):
            return False
    return True


def cmd_host_domains(args: argparse.Namespace) -> None:
    """Show where each custom domain stands and the exact DNS records it needs (GET /api/v1/hosting/apps/{app}/domains).
    --wait checks again every --poll-seconds until every domain is ready or the minutes run out. Scope: hosting:read."""
    client = make_client(args.api_key, args.base_url)
    deadline = time.monotonic() + max(0.0, float(args.wait or 0)) * 60
    while True:
        data = handle_api_call(lambda: client.list_hosting_domains(args.app)).get("data") or {}
        envs = data.get("environments") or []
        if args.env and not _pick_env(envs, args.env):
            sys.stderr.write(f"No environment {args.env!r} for this app. It has: {', '.join(str(e.get('slug')) for e in envs) or 'none'}.\n")
            sys.exit(1)
        settled = _domains_settled(data, args.env)
        if not args.wait or settled or time.monotonic() >= deadline:
            break
        sys.stderr.write(color(f"Not ready yet. Checking again in {int(args.poll_seconds)} s (Ctrl+C to stop).\n", ANSI_DIM))
        time.sleep(args.poll_seconds)
    if args.json:
        emit_json(data)
    else:
        print(domains_text(data, args.env))
    if args.wait and not settled:
        sys.stderr.write("Still not ready when the wait ran out.\n")
        sys.exit(2)


def cmd_host_logs(args: argparse.Namespace) -> None:
    """Print an app's runtime output or logged requests, and keep printing new lines with --follow
    (GET /api/v1/hosting/apps/{app}/logs). Scope: hosting:read. Ctrl+C stops following and exits 0."""
    kind = "requests" if args.requests else "runtime"
    level = "error" if args.errors and kind == "runtime" else None
    status = "5xx" if args.errors and kind == "requests" else None
    client = make_client(args.api_key, args.base_url)
    fetch = lambda after: handle_api_call(lambda: client.read_hosting_logs(args.app, kind, args.env, level, status, args.find, after, args.lines)).get("data") or {}  # noqa: E731
    data = fetch(None)
    for line in data.get("lines") or []:
        print(json.dumps(line) if args.json else _log_line(kind, line), flush=True)
    if not args.follow:
        return
    cursor = data.get("cursor")
    if not args.json:
        sys.stderr.write(color("Following new lines (Ctrl+C to stop). Lines reach V19 about once a minute.\n", ANSI_DIM))
    try:
        while True:
            time.sleep(args.poll_seconds)
            data = fetch(cursor)
            for line in data.get("lines") or []:
                print(json.dumps(line) if args.json else _log_line(kind, line), flush=True)
            cursor = data.get("cursor") or cursor
    except KeyboardInterrupt:
        sys.exit(EXIT_OK)


def cmd_runbook_run(args: argparse.Namespace) -> None:
    """Ask to run a runbook (POST /api/v1/runbooks/runs). Scope: runbook:request.

    The run always waits for an approval from someone other than the key's owner, so this exits 0 once the
    request is recorded; approve it in the cockpit under Runbooks. A gate refusal (freeze, change window,
    missing change ticket, environment not allowed) exits 3 with its code.
    """
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.request_runbook_run(args.key, args.env, args.reason, change_ticket=args.change_ticket, source=args.source))
    run = data.get("data") or {}
    if args.json:
        emit_json(data)
        return
    print(color(f"Asked to run {args.key} in {args.env}", ANSI_BOLD) + (f" · {run.get('id')}" if run.get("id") else ""))
    print(f"  {run.get('status')}: needs {run.get('requiredApprovals')} approval(s) from someone other than this key's owner.")


def cmd_runbook_list(args: argparse.Namespace) -> None:
    """List the latest runbook runs (GET /api/v1/runbooks/runs). Scope: runbook:request."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.list_runbook_runs())
    runs = data.get("data") or []
    if args.json:
        emit_json(runs)
        return
    if not runs:
        print("No runbook runs yet.")
        return
    for r in runs:
        print(f"{r.get('id')}  {r.get('runbookKey')} → {r.get('environment')}  {r.get('status')}  {r.get('approvals')}/{r.get('requiredApprovals')} approvals" + (f"  {r.get('conclusion')}" if r.get("conclusion") else ""))


def _print_slot(slot: Dict[str, Any]) -> None:
    print(f"  {slot.get('id')}  {slot.get('title')}  {slot.get('startsAt')} → {slot.get('endsAt')}  (opens {slot.get('opensAt')})")


def cmd_watch_status(args: argparse.Namespace) -> None:
    """V19 Watch services with the verdict on the release live now (GET /api/v1/watch). Scope: watch:read.

    Exits 1 when any service is failing, 0 otherwise ("unknown" is never counted as healthy, but doesn't fail).
    """
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(client.get_watch).get("data") or {}
    services = data.get("services") or []
    if args.json:
        emit_json(data)
    else:
        if not services:
            print(color("No services are watched yet.", ANSI_DIM))
        tone = {"healthy": ANSI_GREEN, "failing": ANSI_RED, "degraded": ANSI_AMBER}
        for svc in services:
            sig = svc.get("signal") or {}
            verdict = str(sig.get("verdict", "unknown"))
            print(f"{color(verdict.upper(), tone.get(verdict, ANSI_DIM))}  {svc.get('name', '?')}  {color(str(svc.get('environmentName', '')), ANSI_DIM)}  {color(str(svc.get('id', '')), ANSI_DIM)}")
            for reason in (sig.get("reasons") or [])[:3]:
                print(f"    {reason}")
            for check in svc.get("checks") or []:
                print(f"    check {check.get('id')}  {check.get('name')}")
    failing = any(((s.get("signal") or {}).get("verdict") == "failing") for s in services)
    sys.exit(EXIT_COMMAND_FAILED if failing else EXIT_OK)


def cmd_watch_run(args: argparse.Namespace) -> None:
    """Run one Watch check now (POST /api/v1/watch run_check), at most every 30 s. Exits 1 when it fails. Scope: watch:manage."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.manage_watch("run_check", id=args.check))
    if args.json:
        emit_json(data)
    run = data.get("result") or {}
    ok = bool(run.get("ok"))
    if not args.json:
        print(color("PASSED", ANSI_GREEN) if ok else color("FAILED", ANSI_RED), run.get("failure") or "")
    sys.exit(EXIT_OK if ok else EXIT_COMMAND_FAILED)


def cmd_watch_mute(args: argparse.Namespace) -> None:
    """Quiet a service's outage alerts for planned work: 60, 240 or 1440 minutes, 0 to unmute. Scope: watch:manage."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.manage_watch("mute_service", serviceId=args.service, minutes=args.minutes))
    if args.json:
        emit_json(data)
        return
    print("Alerts back on." if args.minutes == 0 else f"Alerts muted for {args.minutes} minutes. Outages are still recorded.")


def cmd_watch_incident(args: argparse.Namespace) -> None:
    """Post a status page incident, or add an update to one (--update ID). Subscribers are emailed. Scope: watch:manage."""
    client = make_client(args.api_key, args.base_url)
    if args.update:
        data = handle_api_call(lambda: client.manage_watch("update_incident", id=args.update, state=args.state or "monitoring", message=args.message))
    else:
        if not args.page or not args.title:
            sys.stderr.write("vxl: --page and --title are needed to post a new incident.\n")
            sys.exit(EXIT_BAD_INVOCATION)
        fields: Dict[str, Any] = {"title": args.title, "impact": args.impact, "serviceIds": args.service or [], "message": args.message}
        if args.state:
            fields["state"] = args.state
        data = handle_api_call(lambda: client.manage_watch("post_incident", pageId=args.page, **fields))
    if args.json:
        emit_json(data)
        return
    print(f"Posted. Incident {data.get('id', '')}".rstrip())


def cmd_slot_book(args: argparse.Namespace) -> None:
    """Book a deploy slot as the key's owner (POST /api/v1/deploy-slots). Scope: deploy:slots.

    --at is "now" (default), "next" (the first clear time in 14 days) or an ISO 8601 time. Retrying with the
    same --title returns the slot already booked. Prints the slot id alone with --id-only, so a later step
    can cancel it. A refused booking exits 3 with the calendar's code.
    """
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.book_deploy_slot(args.env, args.title, starts_at=args.at, minutes=args.minutes, repository=args.repository, ref=args.ref, note=args.note))
    booked = data.get("data") or {}
    slot = booked.get("slot") or {}
    if args.json:
        emit_json(data)
        return
    if args.id_only:
        print(slot.get("id", ""))
        return
    print(color(("Already booked" if booked.get("reused") else "Booked") + f" {args.env}", ANSI_BOLD))
    _print_slot(slot)
    for w in booked.get("warnings") or []:
        print(f"  ! {w}")


def cmd_slot_status(args: argparse.Namespace) -> None:
    """Where the key's owner stands on an environment, its slots ahead and clear times (GET /api/v1/deploy-slots).

    Exits 0 when the slot rule would let a deploy through now, 1 when it would not. Scope: deploy:slots.
    """
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.get_deploy_slots(args.env, minutes=args.minutes))
    view = data.get("data") or {}
    standing = view.get("standing") or {}
    if args.json:
        emit_json(view)
    else:
        print(standing.get("message", ""))
        for slot in view.get("slots") or []:
            print(f"  {'yours ' if slot.get('yours') else ''}{slot.get('title')}  {slot.get('startsAt')} → {slot.get('endsAt')}  {slot.get('bookedBy')}")
        openings = view.get("openings") or []
        if openings:
            print("Clear times: " + ", ".join(o.get("startsAt", "") for o in openings))
    sys.exit(EXIT_OK if standing.get("mayDeployNow") else EXIT_COMMAND_FAILED)


def cmd_slot_wait(args: argparse.Namespace) -> None:
    """Wait until the slot rule would let this key's owner deploy (their slot is open), checking every
    --every seconds for at most --timeout minutes. Exits 0 when it may deploy, 1 on timeout. Scope: deploy:slots.
    """
    client = make_client(args.api_key, args.base_url)
    deadline = time.monotonic() + args.timeout * 60
    last = ""
    while True:
        standing = (handle_api_call(lambda: client.get_deploy_slots(args.env)).get("data") or {}).get("standing") or {}
        if standing.get("mayDeployNow"):
            print(standing.get("message", ""))
            sys.exit(EXIT_OK)
        message = standing.get("message", "")
        if message != last:
            print(message, file=sys.stderr)
            last = message
        if time.monotonic() + args.every > deadline:
            print(f"Stopped waiting after {args.timeout} minutes.", file=sys.stderr)
            sys.exit(EXIT_COMMAND_FAILED)
        time.sleep(args.every)


def cmd_slot_change(args: argparse.Namespace) -> None:
    """Change a slot the key's owner booked, in place (PATCH /api/v1/deploy-slots/{id}). Scope: deploy:slots."""
    change: Dict[str, Any] = {}
    for key, value in (("title", args.title), ("startsAt", args.at), ("minutes", args.minutes), ("repository", args.repository), ("ref", args.ref), ("note", args.note)):
        if value is not None:
            change[key] = value
    if not change:
        print("Nothing to change. Pass --title, --at, --minutes, --repository, --ref or --note.", file=sys.stderr)
        sys.exit(EXIT_COMMAND_FAILED)
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.change_deploy_slot(args.id, **change))
    if args.json:
        emit_json(data)
        return
    slot = (data.get("data") or {}).get("slot") or {}
    print(f"Changed {args.id}: {slot.get('startsAt')} to {slot.get('endsAt')}.")
    for warning in (data.get("data") or {}).get("warnings") or []:
        print(f"  Note: {warning}")


def cmd_slot_done(args: argparse.Namespace) -> None:
    """The deploy is done: end the open slot now (PATCH /api/v1/deploy-slots/{id} {"end": "now"}). Scope: deploy:slots."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.end_deploy_slot(args.id))
    if args.json:
        emit_json(data)
        return
    freed = (data.get("data") or {}).get("freedMinutes")
    print(f"Ended {args.id}." + (f" {freed} minutes given back." if freed else ""))


def cmd_slot_cancel(args: argparse.Namespace) -> None:
    """Cancel a slot the key's owner booked, before it ends (DELETE /api/v1/deploy-slots/{id}). Scope: deploy:slots."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.cancel_deploy_slot(args.id))
    if args.json:
        emit_json(data)
        return
    print(f"Cancelled {args.id}.")


def cmd_lane_wait(args: argparse.Namespace) -> None:
    """Take this run's turn on an environment that runs one deploy at a time (POST /api/v1/lanes), asking
    again every --every seconds to keep its place, for at most --timeout minutes. Exits 0 once the lane is
    this run's (or the lane is off), 1 on timeout. Deploy, then run ``vxl lane done``. Scope: deploy:lanes.
    """
    client = make_client(args.api_key, args.base_url)
    deadline = time.monotonic() + args.timeout * 60
    last = ""
    while True:
        view = handle_api_call(lambda: client.claim_deploy_lane(args.env, args.run, args.repository, ref=args.ref, commit=args.commit, rollback=args.rollback)).get("data") or {}
        if view.get("status") == "go":
            if args.json:
                emit_json(view)
            else:
                print(view.get("message", ""))
            sys.exit(EXIT_OK)
        message = view.get("message", "")
        if message != last:
            print(message, file=sys.stderr)
            last = message
        if time.monotonic() + args.every > deadline:
            print(f"Stopped waiting after {args.timeout} minutes. Run vxl lane done to give the place back.", file=sys.stderr)
            sys.exit(EXIT_COMMAND_FAILED)
        time.sleep(args.every)


def cmd_lane_done(args: argparse.Namespace) -> None:
    """This run is done: its hold ends (or it leaves the line) and the next deploy goes
    (POST /api/v1/lanes/finished). Run it whether the deploy passed or failed. Scope: deploy:lanes."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.finish_deploy_lane(args.env, args.run, result=args.result))
    if args.json:
        emit_json(data)
        return
    ended = (data.get("data") or {}).get("ended", 0)
    print(f"{args.env} is free for the next deploy." if ended else f"Run {args.run} held no place on {args.env}.")


def cmd_lane_status(args: argparse.Namespace) -> None:
    """Who holds an environment now and who waits, in order (GET /api/v1/lanes). Scope: deploy:lanes."""
    client = make_client(args.api_key, args.base_url)
    view = handle_api_call(lambda: client.get_deploy_lane(args.env)).get("data") or {}
    if args.json:
        emit_json(view)
        return
    print(view.get("sentence", ""))
    for i, w in enumerate(view.get("waiting") or [], start=1):
        print(f"  {i}. {w.get('actor')}  {w.get('repository')}{'@' + w['ref'] if w.get('ref') else ''}  waiting {w.get('minutes')} min{'  (yours)' if w.get('yours') else ''}")


def cmd_deploy_token(args: argparse.Namespace) -> None:
    """Print a 10-minute OIDC token for cloud credential exchange (POST /api/v1/deploy-credentials/token).

    Only the token goes to stdout, so it can be captured, e.g.
    ``aws sts assume-role-with-web-identity --web-identity-token "$(vxl deploy-token --env production)" ...``.
    V19 refuses (exit 2, the gate's code on stderr) during a freeze, outside the change window, for an
    archived tenant or a spent production error budget. Scope: deploy:request.
    """
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.get_deploy_credentials(args.env, audience=args.audience, deployment_id=args.deployment_id, workflow_run_id=args.workflow_run_id))
    if args.json:
        emit_json(data)
    else:
        print((data.get("data") or {}).get("token", ""))
    sys.exit(EXIT_OK)


def cmd_config(args: argparse.Namespace) -> None:
    """Print the workspace configuration as code (GET /api/v1/config). Scope: config:read."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(client.workspace_config)
    if args.json or args.output:
        doc = {k: data.get(k) for k in ("environments", "variableSets", "variables", "checks")}
        text = json.dumps(doc, indent=2, sort_keys=True) + "\n"
        if args.output:
            with open(args.output, "w", encoding="utf-8") as fh:
                fh.write(text)
            print(f"Wrote {args.output}")
            return
        sys.stdout.write(text)
        return
    envs = data.get("environments") or []
    print(color("Environments", ANSI_BOLD))
    for e in envs:
        tags = " ".join(e.get("tags") or [])
        window = "change window set" if e.get("changeWindow") else "no change window"
        print(f"  {e.get('slug')}  ({e.get('tier')})  {tags}  · {window}")
    print()
    print(f"{len(data.get('variableSets') or [])} variable sets · {len(data.get('variables') or [])} variables · {len((data.get('checks') or {}).get('checks') or [])} checks")


def cmd_outcome(args: argparse.Namespace) -> None:
    """Report what happened after an allowed or approved action."""
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.record_agent_outcome(args.request_id, args.outcome, args.detail))
    if args.json:
        emit_json(data)
    else:
        print(color("✓ Outcome recorded", ANSI_GREEN) if data.get("ok") else color(f"✗ {data.get('error', 'not recorded')}", ANSI_RED))
    sys.exit(EXIT_OK if data.get("ok") else EXIT_COMMAND_FAILED)


def cmd_runs_list(args: argparse.Namespace) -> None:
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.list_pipeline_runs(
        limit=args.limit,
        cursor=args.cursor,
        status=args.status,
    ))
    if args.json:
        emit_json(data)
        return
    runs = data.get("runs", [])
    if not runs:
        print(color("(no runs)", ANSI_DIM))
        return
    # 6-col table.
    rows = [("RUN ID", "PIPELINE", "STATUS", "STAGES", "STARTED", "TRIGGERED BY")]
    for r in runs:
        rows.append((
            str(r.get("id", ""))[:18] + "…",
            str(r.get("pipelineId", "")),
            str(r.get("status", "")),
            str(r.get("stageCount", 0)),
            str(r.get("startedAt", ""))[:19],
            str(r.get("triggeredBy", ""))[:24],
        ))
    widths = [max(len(row[i]) for row in rows) for i in range(len(rows[0]))]
    for i, row in enumerate(rows):
        line = "  ".join(cell.ljust(widths[idx]) for idx, cell in enumerate(row))
        if i == 0:
            print(color(line, ANSI_BOLD))
        else:
            status = row[2]
            if status == "succeeded":
                print(color(line, ANSI_GREEN))
            elif status == "failed":
                print(color(line, ANSI_RED))
            elif status == "running":
                print(color(line, ANSI_CYAN))
            else:
                print(line)
    nxt = data.get("nextCursor")
    if nxt:
        print()
        print(color(f"next cursor: {nxt}", ANSI_DIM))


def cmd_runs_get(args: argparse.Namespace) -> None:
    if not args.run_id:
        die("run id is required.")
    client = make_client(args.api_key, args.base_url)
    data = handle_api_call(lambda: client.pipeline_run(args.run_id))
    if args.json:
        emit_json(data)
        return
    run = data.get("run", {})
    print(color(f"Run {run.get('id', '?')}", ANSI_BOLD))
    print(f"  status:      {run.get('status', '?')}")
    print(f"  pipelineId:  {run.get('pipelineId', '?')}")
    print(f"  startedAt:   {run.get('startedAt', '?')}")
    print(f"  completedAt: {run.get('completedAt', '—')}")
    if run.get("errorSummary"):
        print(f"  {color('error:', ANSI_RED)}     {run.get('errorSummary')}")
    print()
    print(color("Stages", ANSI_BOLD))
    for s in run.get("stages", []):
        status = s.get("status", "?")
        ord_str = str(s.get("ordering", 0)).rjust(2, "0")
        status_colored = (
            color(status, ANSI_GREEN) if status == "succeeded" else
            color(status, ANSI_RED)   if status == "failed" else
            color(status, ANSI_CYAN)  if status == "running" else
            status
        )
        print(f"  {ord_str}  {s.get('stageKind', '?'):20}  {status_colored}")
        if s.get("errorMessage"):
            print(color(f"      {s.get('errorMessage')}", ANSI_RED))


# ============================ webhook listener ============================


def cmd_connectors(args: argparse.Namespace) -> None:
    """`vxl connectors` — Phase 410. Print per-connector health.

    Exit codes:
      0  every connector healthy
      1  one or more connectors in any non-healthy status
    """
    client = make_client(args.api_key, args.base_url)
    # The SDK doesn't have a typed connectorsHealth() helper yet on the
    # Python side; call the raw endpoint via the private _get hook.
    data = handle_api_call(lambda: client._get("/api/v1/connectors/health"))  # noqa: SLF001
    if args.json:
        emit_json(data)
    else:
        summary = data.get("summary", {})
        connectors = data.get("connectors", [])
        print(color("Connector health", ANSI_BOLD))
        print(
            "  "
            + color(f"healthy={summary.get('healthy', 0)}", ANSI_GREEN) + "  "
            + color(f"degraded={summary.get('degraded', 0)}", ANSI_AMBER) + "  "
            + color(f"stale={summary.get('stale', 0)}", ANSI_AMBER) + "  "
            + color(f"auth_failed={summary.get('auth_failed', 0)}", ANSI_RED) + "  "
            + color(f"rate_limited={summary.get('rate_limited', 0)}", ANSI_AMBER),
        )
        print()
        for c in connectors:
            status = c.get("status", "?")
            tone = (
                ANSI_GREEN if status == "healthy"
                else ANSI_RED if status == "auth_failed"
                else ANSI_AMBER
            )
            print(f"  {color(status.ljust(13), tone)} {c.get('name', '?')}  {color(c.get('category', '?'), ANSI_DIM)}")
            print(f"    {color(c.get('reason', ''), ANSI_DIM)}")
        print()
    alerts = sum(
        int(data.get("summary", {}).get(k, 0))
        for k in ("degraded", "stale", "auth_failed", "rate_limited")
    )
    sys.exit(EXIT_COMMAND_FAILED if alerts > 0 else EXIT_OK)


def cmd_events_tail(args: argparse.Namespace) -> None:
    """`vxl events tail` — Phase 410. Stream live SSE frames to stdout.

    Subscribes to /api/v1/events/stream using stdlib http.client so we
    don't take a `requests` dependency. Exits cleanly on Ctrl-C; otherwise
    runs forever, reconnecting on connection drop.
    """
    import http.client
    import urllib.parse

    base = (args.base_url or os.environ.get("VXL_API_BASE", "https://visionxixlabs.com"))
    parsed = urllib.parse.urlparse(base)
    if parsed.scheme not in ("http", "https"):
        die(f"bad base URL: {base}")
    host = parsed.hostname or "visionxixlabs.com"
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    path = "/api/v1/events/stream"
    if args.subscribe:
        path += f"?subscribe={urllib.parse.quote(args.subscribe)}"

    api_key = resolve_api_key(args.api_key)

    def stream_once() -> None:
        conn = (
            http.client.HTTPSConnection(host, port, timeout=300)
            if parsed.scheme == "https"
            else http.client.HTTPConnection(host, port, timeout=300)
        )
        try:
            conn.request("GET", path, headers={
                "Authorization": f"Bearer {api_key}",
                "Accept": "text/event-stream",
            })
            res = conn.getresponse()
            if res.status != 200:
                sys.stderr.write(color(f"vxl: stream open failed: HTTP {res.status}\n", ANSI_RED))
                sys.exit(EXIT_API_ERROR)

            buffer = ""
            while True:
                chunk = res.read1(4096) if hasattr(res, "read1") else res.read(4096)
                if not chunk:
                    break
                buffer += chunk.decode("utf-8", errors="replace")
                while "\n\n" in buffer:
                    frame, _, buffer = buffer.partition("\n\n")
                    event = "message"
                    data_lines: list = []
                    for line in frame.split("\n"):
                        if line.startswith("event: "):
                            event = line[7:]
                        elif line.startswith("data: "):
                            data_lines.append(line[6:])
                    if not data_lines:
                        continue
                    raw = "\n".join(data_lines)
                    if args.json:
                        print(json.dumps({"event": event, "data": json.loads(raw)}))
                    else:
                        tone = ANSI_GREEN if event == "stream.ready" else (
                            ANSI_CYAN if event == "heartbeat" else ANSI_AMBER
                        )
                        ts = time.strftime("%H:%M:%S")
                        print(f"[{color(ts, ANSI_DIM)}] {color(event.ljust(28), tone)}{raw}")
                    sys.stdout.flush()
        finally:
            conn.close()

    backoff = 1
    while True:
        try:
            stream_once()
            backoff = 1  # clean close — reset backoff
        except KeyboardInterrupt:
            sys.exit(EXIT_OK)
        except OSError as e:
            sys.stderr.write(color(f"vxl: stream dropped ({e}); reconnecting in {backoff}s\n", ANSI_AMBER))
            time.sleep(backoff)
            backoff = min(30, backoff * 2)


def cmd_listen(args: argparse.Namespace) -> None:
    """
    Run a local HTTP server that receives webhook deliveries from the
    platform and verifies each one's HMAC-SHA256 signature.

    Useful in dev to confirm webhooks arrive with valid signatures
    before wiring up your real receiver. Press Ctrl-C to stop.
    """
    if not args.secret:
        die("--secret is required. Pass the secret minted with the endpoint.")

    secret = args.secret
    port = args.port

    class WebhookHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:  # silence default logging
            return

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or 0)
            raw_body = self.rfile.read(length).decode("utf-8", errors="replace")
            sig_hex = self.headers.get("X-VXL-Signature") or ""
            ts_str = self.headers.get("X-VXL-Timestamp") or "0"
            event_id = self.headers.get("X-VXL-Event-Id") or ""
            event_kind = self.headers.get("X-VXL-Event-Type") or ""
            attempt = self.headers.get("X-VXL-Attempt") or "?"

            try:
                ts_sec = int(ts_str)
            except ValueError:
                ts_sec = 0

            valid = verify_webhook_signature(
                raw_body=raw_body,
                signature_hex=sig_hex,
                timestamp_sec=ts_sec,
                secret=secret,
            )

            ts_local = time.strftime("%H:%M:%S", time.localtime())
            badge = color(" VALID ", ANSI_GREEN) if valid else color(" INVALID ", ANSI_RED)
            print(f"[{ts_local}] {badge}  {event_kind}  attempt={attempt}  event_id={event_id}")

            if args.verbose or not valid:
                try:
                    parsed = json.loads(raw_body) if raw_body else {}
                    if args.json:
                        print(json.dumps(parsed, indent=2, sort_keys=True))
                    else:
                        # Compact: just the event type + data summary
                        data = parsed.get("data", {})
                        if isinstance(data, dict):
                            for k, v in list(data.items())[:6]:
                                print(f"    {color(str(k), ANSI_DIM)}: {v}")
                except Exception:  # noqa: BLE001
                    print(color(f"    (body unparseable, {len(raw_body)} bytes)", ANSI_DIM))

            if valid:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":true}')
            else:
                self.send_response(401)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":false,"error":"bad_signature"}')

    server = http.server.HTTPServer(("0.0.0.0", port), WebhookHandler)
    print(color(
        f"vxl listen  ·  port {port}  ·  verifying signatures with secret prefix {secret[:8]}…",
        ANSI_CYAN,
    ))
    print(color(
        "register this URL on the web admin panel as the endpoint, then trigger any event:",
        ANSI_DIM,
    ))
    print(color(
        f"  http://<your-tunnel-or-public-host>:{port}/",
        ANSI_DIM,
    ))
    print(color("Ctrl-C to stop.", ANSI_DIM))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
        print(color("stopped.", ANSI_DIM))
        sys.exit(EXIT_OK)



# ============================ agent guard hook ============================
#
# `vxl guard` runs as a Claude Code PreToolUse hook, a Cursor beforeShellExecution hook or a GitHub
# Copilot preToolUse hook (Copilot CLI, and Copilot agent sessions in VS Code, which share its runtime).
# Harmless commands pass straight through to the agent's own permission rules. Commands that
# change infrastructure, deploy, migrate data, read secrets or delete resources are sent to the
# V19 agent gateway first: they run only when V19 allows them or a person has approved that
# exact command. V19 can only add refusals here; it never approves a command the agent's own
# rules would block.

import re as _re
import shlex as _shlex

_SEGMENT_SPLIT = _re.compile(r"\s*(?:&&|\|\||;|\||\n)\s*")
_ENV_WORDS = (
    ("production", _re.compile(r"(?<![a-z0-9])(prod|production|prd|live)(?![a-z0-9])", _re.I)),
    ("staging", _re.compile(r"(?<![a-z0-9])(staging|stage|stg|uat|preprod)(?![a-z0-9])", _re.I)),
    ("development", _re.compile(r"(?<![a-z0-9])(dev|development|sandbox|local)(?![a-z0-9])", _re.I)),
)
_SQL_WRITE = _re.compile(r"\b(drop|truncate|delete\s+from|alter\s+table|update\s+\w+\s+set|insert\s+into|grant|revoke)\b", _re.I)
_REDACTIONS = (
    (_re.compile(r"(://[^:/\s@]+:)[^@\s]+@"), r"\1***@"),
    (_re.compile(r"((?:password|passwd|pwd|token|secret|api[_-]?key)\s*[=:]\s*)\S+", _re.I), r"\1***"),
    (_re.compile(r"(--(?:password|token|secret|api-key)[= ])\S+", _re.I), r"\1***"),
    (_re.compile(r"\b(AKIA|ASIA)[A-Z0-9]{16}\b"), "***"),
    (_re.compile(r"\b(vxlk_live_|ghp_|github_pat_|sk-)[A-Za-z0-9_\-]{8,}"), "***"),
)


def redact_command(command: str) -> str:
    """Hide passwords, tokens and keys before a command is shown to approvers."""
    for pattern, replacement in _REDACTIONS:
        command = pattern.sub(replacement, command)
    return command


def guess_environment(command: str) -> str:
    for name, pattern in _ENV_WORDS:
        if pattern.search(command):
            return name
    return "unknown"


def _words(segment: str) -> list:
    try:
        words = _shlex.split(segment)
    except ValueError:
        words = segment.split()
    # Skip leading VAR=value assignments and wrappers such as sudo, env or time.
    while words and (_re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]) or words[0] in ("sudo", "env", "time", "nohup", "exec", "command")):
        words = words[1:]
    if words:
        words[0] = words[0].rsplit("/", 1)[-1]
    return words


_KUBECTL_SUBCOMMANDS = frozenset("get describe logs explain top diff exec port-forward proxy cp auth api-resources api-versions config version cluster-info events wait apply create replace patch scale rollout set edit drain cordon uncordon label annotate autoscale delete expose run debug attach taint certificate kustomize".split())
_HELM_SUBCOMMANDS = frozenset("install upgrade rollback uninstall delete list ls status get history template lint show search repo dependency pull push package test version env plugin registry diff".split())


_PROTECTED_BRANCHES = frozenset(("main", "master", "production", "prod", "release"))


def _branch_name(refspec: str) -> str:
    """The destination branch of a git push refspec: +HEAD:refs/heads/main -> main."""
    name = refspec.split(":")[-1].lstrip("+")
    return name[len("refs/heads/"):] if name.startswith("refs/heads/") else name


def _classify_segment(segment: str) -> Optional[str]:
    w = _words(segment)
    if not w:
        return None
    tool, rest = w[0], w[1:]
    verbs = [x for x in rest if not x.startswith("-")]
    first = verbs[0] if verbs else ""
    lowered = segment.lower()

    if tool in ("terraform", "tofu", "terragrunt"):
        if first == "destroy" or ("apply" in verbs and "-destroy" in rest):
            return "delete_resource"
        if first in ("apply", "import", "taint", "untaint") or verbs[:2] in (["state", "rm"], ["state", "mv"], ["state", "push"]):
            return "infra_change"
        return None
    if tool == "pulumi":
        return "delete_resource" if first == "destroy" else "infra_change" if first in ("up", "update", "import", "refresh") else None
    if tool in ("kubectl", "oc", "helm"):
        # Flag values such as --context prod-eu come before the subcommand; skip to the first real one.
        known = _KUBECTL_SUBCOMMANDS if tool != "helm" else _HELM_SUBCOMMANDS
        sub = [v for v in verbs if v in known]
        if sub:
            verbs = verbs[verbs.index(sub[0]):]
            first = sub[0]
    if tool in ("kubectl", "oc"):
        if first == "delete":
            return "delete_resource"
        if first in ("apply", "create", "replace", "patch", "scale", "rollout", "set", "edit", "drain", "cordon", "label", "annotate", "autoscale"):
            return "deploy"
        if first == "get" and len(verbs) > 1 and verbs[1].startswith("secret") and ("-o" in rest or any(x.startswith("-o") or x.startswith("--output") for x in rest)):
            return "secret_access"
        return None
    if tool == "helm":
        return "delete_resource" if first in ("uninstall", "delete") else "deploy" if first in ("install", "upgrade", "rollback") else None
    if tool == "aws" and len(verbs) >= 2:
        service, op = verbs[0], verbs[1]
        if (service == "secretsmanager" and op == "get-secret-value") or (service == "ssm" and op.startswith("get-parameter") and "--with-decryption" in rest):
            return "secret_access"
        if op.startswith(("delete-", "terminate-", "remove-", "deregister-", "purge-")) or (service == "s3" and op in ("rm", "rb")):
            return "delete_resource"
        if service == "s3" and op in ("cp", "mv", "sync") and len(verbs) > 3 and verbs[-1].startswith("s3://"):
            return "deploy"
        if service in ("cloudformation", "ecs", "lambda", "elasticbeanstalk") and op.startswith(("deploy", "update-", "create-", "execute-change-set")):
            return "deploy"
        if op.startswith(("create-", "put-", "update-", "modify-", "attach-", "detach-", "run-", "start-", "stop-", "reboot-", "set-", "associate-", "disassociate-", "authorize-", "revoke-", "replace-", "restore-", "import-", "add-")) or op == "deploy":
            return "infra_change"
        return None
    if tool == "gcloud":
        if "secrets" in verbs and "access" in verbs:
            return "secret_access"
        if "delete" in verbs:
            return "delete_resource"
        if "deploy" in verbs:
            return "deploy"
        if any(v in verbs for v in ("create", "update", "set-iam-policy", "add-iam-policy-binding", "remove-iam-policy-binding", "resize", "patch")):
            return "infra_change"
        return None
    if tool == "az":
        if "secret" in verbs and "show" in verbs:
            return "secret_access"
        if "delete" in verbs:
            return "delete_resource"
        if any(v in verbs for v in ("create", "update", "set", "deploy", "restart", "start", "stop", "scale", "swap")):
            return "deploy" if "deploy" in verbs or "swap" in verbs else "infra_change"
        return None
    if tool == "git" and first == "push":
        forced = any(x in ("-f", "--force", "--force-with-lease", "--mirror", "--delete", "-d") or x.startswith("--force") for x in rest) or any(x.startswith("+") or x.startswith(":") for x in verbs[1:])
        default_branch = any(_branch_name(x) in _PROTECTED_BRANCHES for x in verbs[1:])
        if forced and default_branch:
            # Rewriting or deleting the default branch can destroy its history: the riskiest kind.
            return "delete_resource"
        if forced:
            return "run_command"
        return "merge" if default_branch else None
    if tool in ("npm", "pnpm", "yarn", "bun") and first == "publish":
        return "deploy"
    if (tool in ("twine",) and first == "upload") or (tool == "cargo" and first == "publish") or (tool == "gem" and first == "push") or (tool in ("docker", "podman") and first == "push"):
        return "deploy"
    if tool == "gh" and verbs[:2] in (["pr", "merge"], ["release", "create"], ["workflow", "run"], ["repo", "delete"]):
        return "delete_resource" if verbs[:2] == ["repo", "delete"] else "merge" if verbs[:2] == ["pr", "merge"] else "deploy"
    if tool in ("vercel", "netlify", "flyctl", "fly", "railway", "wrangler", "firebase", "serverless", "sls", "cdk", "sam", "eb", "heroku", "ansible-playbook"):
        if tool == "vercel" and (not verbs or first in ("deploy", "promote", "rollback", "alias")) and ("--prod" in rest or first in ("promote", "rollback", "alias")):
            return "deploy"
        if tool in ("cdk",) and first == "destroy":
            return "delete_resource"
        if first in ("deploy", "up", "publish", "release", "promote", "rollback") or tool == "ansible-playbook" or (tool == "heroku" and first.startswith(("releases:", "config:set", "ps:scale"))):
            return "deploy"
        return None
    if (tool in ("prisma",) or (tool in ("npx", "pnpx", "bunx") and first == "prisma")) and ("migrate" in verbs and any(v in verbs for v in ("deploy", "reset", "resolve")) or verbs[-2:] == ["db", "push"] or ("db" in verbs and "push" in verbs)):
        return "data_migration"
    if tool in ("flyway", "liquibase") and first in ("migrate", "update", "clean", "repair", "rollback"):
        return "data_migration"
    if tool == "alembic" and first in ("upgrade", "downgrade"):
        return "data_migration"
    if tool in ("rails", "rake", "bin/rails") and any(v.startswith("db:") and v not in ("db:version",) for v in verbs):
        return "data_migration"
    if tool in ("psql", "mysql", "mariadb", "sqlcmd", "sqlite3", "mongosh", "cqlsh", "clickhouse-client") and _SQL_WRITE.search(lowered):
        return "data_migration"
    if tool in ("dropdb", "dropuser"):
        return "delete_resource"
    return None


_RISK_ORDER = ("delete_resource", "secret_access", "data_migration", "infra_change", "deploy", "merge", "run_command")


def classify_shell_command(command: str) -> Optional[Dict[str, str]]:
    """Return the gateway action for a risky shell command, or None for a harmless one.

    A compound command (a && b; c | d) takes its riskiest part. Pure: no I/O.
    """
    if not command or not command.strip():
        return None
    kinds = [k for k in (_classify_segment(s) for s in _SEGMENT_SPLIT.split(command) if s.strip()) if k]
    if not kinds:
        return None
    kind = min(kinds, key=_RISK_ORDER.index)
    return {"actionKind": kind, "environment": guess_environment(command)}


def _read_hook_input() -> Dict[str, Any]:
    raw = sys.stdin.read()
    try:
        data = json.loads(raw) if raw.strip() else {}
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _hook_command(data: Dict[str, Any]) -> str:
    """The shell command from a hook payload: Claude Code `tool_input`, Copilot `toolArgs` or Cursor `command`."""
    for field in ("tool_input", "toolArgs"):
        args = data.get(field)
        if isinstance(args, str):
            # Copilot may pass the tool arguments as a JSON string; a plain string is the command itself.
            try:
                parsed = json.loads(args)
            except ValueError:
                return args
            args = parsed if isinstance(parsed, dict) else args
        if isinstance(args, dict) and isinstance(args.get("command"), str):
            return args["command"]
    return data["command"] if isinstance(data.get("command"), str) else ""


# Copilot and Claude Code let a command through when a hook times out, so the guard answers itself
# before the hook's 30-second limit: each call to V19 has 10 seconds, the whole check 20.
GUARD_REQUEST_TIMEOUT_SECONDS = 10.0
GUARD_DEADLINE_SECONDS = 20


def _guard_reply(target: str, decision: str, message: str = "") -> None:
    """decision: pass (let the agent's own rules decide) or deny."""
    if target == "cursor":
        if decision == "deny":
            print(json.dumps({"continue": True, "permission": "deny", "userMessage": message, "agentMessage": message, "user_message": message, "agent_message": message}))
        else:
            print(json.dumps({"continue": True}))
        return
    if target == "copilot":
        # Copilot reads one JSON object; no output means "no decision", so its own permission rules apply.
        if decision == "deny":
            print(json.dumps({"permissionDecision": "deny", "permissionDecisionReason": message}))
        return
    if decision == "deny":
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": message}}))


class _GuardState:
    """Remembers which gateway request belongs to which exact command, on this computer only.

    Stored in VXL_GUARD_STATE or ~/.cache/v19/guard-requests.json. Holds request IDs and hashes, never
    commands or keys. Entries older than a day are dropped, matching the gateway's approval lifetime.
    """

    def __init__(self) -> None:
        self.path = os.environ.get("VXL_GUARD_STATE") or os.path.join(os.path.expanduser("~"), ".cache", "v19", "guard-requests.json")
        try:
            with open(self.path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            self.entries = {k: v for k, v in data.items() if isinstance(v, dict) and time.time() - float(v.get("at", 0)) < 86400} if isinstance(data, dict) else {}
        except (OSError, ValueError, TypeError):
            self.entries = {}

    def get(self, key: str) -> Optional[str]:
        entry = self.entries.get(key)
        return str(entry["id"]) if entry and entry.get("id") else None

    def remember(self, key: str, request_id: str) -> None:
        self.entries[key] = {"id": request_id, "at": time.time()}
        self._save()

    def forget(self, key: str) -> None:
        if self.entries.pop(key, None) is not None:
            self._save()

    def _save(self) -> None:
        try:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self.entries, fh)
            os.replace(tmp, self.path)
        except OSError:
            pass  # Best-effort: without the file the guard just asks again.


def _guard_key(api_key: str, action: Dict[str, str], target: str, summary: str) -> str:
    material = "\x00".join([hashlib.sha256(api_key.encode()).hexdigest(), action["actionKind"], action["environment"], target, summary])
    return hashlib.sha256(material.encode()).hexdigest()


def _arm_guard_deadline(target: str, on_error: str) -> None:
    """Answer before the agent's hook timeout, which would otherwise let the command through."""
    import signal
    if not hasattr(signal, "SIGALRM"):
        return  # Windows: no alarm; each request still has its own timeout.

    def expired(_signum: int, _frame: Any) -> None:
        if on_error == "open":
            _guard_reply(target, "pass")
        else:
            _guard_reply(target, "deny", f"V19 did not answer within {GUARD_DEADLINE_SECONDS} seconds, so this command was blocked. Try again in a moment.")
        sys.stdout.flush()
        os._exit(EXIT_OK)

    signal.signal(signal.SIGALRM, expired)
    signal.alarm(GUARD_DEADLINE_SECONDS)


GUARD_UNREACHABLE = "V19 could not be reached, so this command was blocked."
GUARD_KEY_REFUSED = ("V19 refused the API key (it may be revoked or mistyped). Check VXL_API_KEY: it needs the "
                     "governance:read and governance:request scopes. This command was blocked.")
GUARD_NO_KEY = ("No V19 API key is set, so this command was blocked. Set VXL_API_KEY to a key with the "
                "governance:read and governance:request scopes.")
GUARD_UNEXPECTED = "V19 could not check this command because of an unexpected error, so it was blocked."


def _guard_fail(args: argparse.Namespace, message: str, may_open: bool) -> NoReturn:
    """Answer when V19 gave no decision: block, unless --on-error open is set AND V19 was only unreachable."""
    if may_open and args.on_error == "open":
        sys.stderr.write("vxl guard: V19 could not check this command; letting it through because --on-error open is set.\n")
        _guard_reply(args.target, "pass")
    else:
        _guard_reply(args.target, "deny", message)
    sys.exit(EXIT_OK)


def _guard_api_error(args: argparse.Namespace, e: VXLApiError) -> NoReturn:
    # Only "can't reach V19" (something else answered, or a 5xx) may be let through by --on-error open.
    # A refused key or any other 4xx is V19 answering, so it always blocks.
    if e.status in (401, 403):
        _guard_fail(args, GUARD_KEY_REFUSED, may_open=False)
    if e.code == "invalid_response" or e.status >= 500:
        _guard_fail(args, GUARD_UNREACHABLE, may_open=True)
    _guard_fail(args, f"V19 could not check this command (HTTP {e.status}), so it was blocked.", may_open=False)


def cmd_guard(args: argparse.Namespace) -> None:
    """Hook entry point: always exits 0 and answers in the hook's own JSON."""
    try:
        _run_guard(args)
    except VXLApiError as e:
        _guard_api_error(args, e)
    except OSError:
        _guard_fail(args, GUARD_UNREACHABLE, may_open=True)
    except Exception:  # noqa: BLE001 - a crash must never let a risky command through by default
        _guard_fail(args, GUARD_UNEXPECTED, may_open=True)
    finally:
        import signal
        if hasattr(signal, "SIGALRM"):
            signal.alarm(0)


def _run_guard(args: argparse.Namespace) -> None:
    target = args.target
    data = _read_hook_input()
    command = _hook_command(data)
    if target == "claude-code" and data.get("tool_name") not in (None, "Bash"):
        sys.exit(EXIT_OK)
    if target == "copilot" and (data.get("toolName") or data.get("tool_name")) not in (None, "bash", "powershell", "Bash"):
        sys.exit(EXIT_OK)
    action = classify_shell_command(command)
    if action is None:
        _guard_reply(target, "pass")
        sys.exit(EXIT_OK)

    _arm_guard_deadline(target, args.on_error)
    api_key = args.api_key or os.environ.get("VXL_API_KEY")
    if not api_key:
        _guard_fail(args, GUARD_NO_KEY, may_open=True)
    cwd = data.get("cwd") if isinstance(data.get("cwd"), str) else os.getcwd()
    target_name = args.repo or os.path.basename(os.path.normpath(cwd)) or "local"
    shown = redact_command(command.strip())
    summary = f"Shell command: {shown[:400]}"
    state = _GuardState()
    key = _guard_key(api_key, action, target_name, summary)
    try:
        client = VisionXIXLabs(api_key=api_key, base_url=args.base_url or os.environ.get("VXL_API_BASE", "https://visionxixlabs.com"), timeout_seconds=GUARD_REQUEST_TIMEOUT_SECONDS)
        # The gateway returns a waiting request when asked again, but not an approved one, so the guard
        # remembers its own request for this exact command and reads that one back.
        known = state.get(key)
        request: Any = None
        if known:
            try:
                request = (client.get_agent_approval(known) or {}).get("request")
            except VXLApiError as e:
                if e.status != 404:
                    raise
                state.forget(key)
        if isinstance(request, dict) and request.get("status") == "rejected":
            state.forget(key)
            _guard_reply(target, "deny", f"A person rejected request {request.get('id', '?')} for this command in V19. It won't run; ask them before trying another way.")
            sys.exit(EXIT_OK)
        if not (isinstance(request, dict) and (request.get("mayProceed") is True or request.get("reason") in ("awaiting_approval", "deployment_freeze_active"))):
            state.forget(key)
            result = client.request_agent_approval(action_kind=action["actionKind"], target=target_name, summary=summary, environment=action["environment"], agent_name=args.agent or GUARD_AGENT_NAMES.get(args.target, "coding-agent"))
            request = result.get("request") if isinstance(result, dict) else None
    except VXLApiError as e:
        _guard_api_error(args, e)
    except OSError:
        _guard_fail(args, GUARD_UNREACHABLE, may_open=True)
    if not isinstance(request, dict):
        _guard_fail(args, GUARD_UNEXPECTED, may_open=True)
    if request.get("mayProceed") is True:
        # One approval lets this exact command through once; running it again asks again.
        state.forget(key)
        _guard_reply(target, "pass")
        sys.exit(EXIT_OK)
    if request.get("reason") in ("awaiting_approval", "deployment_freeze_active") and request.get("id"):
        state.remember(key, str(request["id"]))
    reasons = "; ".join(str(r) for r in (request.get("policyReasons") or [])[:3])
    rid = request.get("id", "?")
    if request.get("reason") == "awaiting_approval":
        message = (f"V19 needs a person to approve this {action['actionKind'].replace('_', ' ')} ({request.get('riskLevel', '?')} risk). "
                   f"Request {rid} is waiting in Control → Agent gateway. Run the same command again after it is approved; the approval lets this exact command run once, within 24 hours.")
    elif request.get("reason") == "deployment_freeze_active":
        message = f"Request {rid} is approved, but a deployment freeze is active in V19. Run the same command again after the freeze ends."
    else:
        message = f"V19 policy refuses this command (request {rid}: {request.get('reason', 'denied')})."
    if reasons:
        message += f" Why: {reasons}."
    _guard_reply(target, "deny", message)
    sys.exit(EXIT_OK)


GUARD_TARGETS = ["claude-code", "cursor", "copilot"]
GUARD_AGENT_NAMES = {"claude-code": "Claude Code", "cursor": "Cursor", "copilot": "GitHub Copilot"}


def guard_hook_config(target: str, on_error: str, program: Optional[str] = None) -> Dict[str, Any]:
    # The full path to this script, so the hook works even when the agent's shell has a different PATH.
    program = program or _shlex.quote(os.path.realpath(__file__))
    command = program + " guard --for " + target + ("" if on_error == "closed" else " --on-error open")
    closed = on_error == "closed"
    if target == "cursor":
        return {"version": 1, "hooks": {"beforeShellExecution": [{"command": command, "timeout": 30000, **({"failClosed": True} if closed else {})}]}}
    if target == "copilot":
        # Copilot blocks the tool call when a preToolUse command hook crashes or exits non-zero, so a
        # missing vxl fails closed on its own. Only the `bash` field: the guard runs on macOS and Linux.
        return {"version": 1, "hooks": {"preToolUse": [{"type": "command", "matcher": "bash", "bash": command, "timeoutSec": 30}]}}
    # onFailure "block" also blocks the command if the hook itself can't start (vxl missing, crash).
    return {"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": command, "timeout": 30, **({"onFailure": "block"} if closed else {})}]}]}}


def cmd_guard_config(args: argparse.Namespace) -> None:
    script = os.path.realpath(__file__)
    if not os.access(script, os.X_OK):
        sys.stderr.write(f"vxl guard config: {script} is not executable, so the hook can't start it. Run: chmod +x {_shlex.quote(script)}\n")
    print(json.dumps(guard_hook_config(args.target, args.on_error), indent=2))
    sys.exit(EXIT_OK)


# ============================ argparse wiring ============================


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="vxl",
        description="VisionXIXLabs command-line interface (Python).",
    )
    parser.add_argument("--api-key", help="Override VXL_API_KEY for this call.")
    parser.add_argument("--base-url", help="Override VXL_API_BASE (default visionxixlabs.com).")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("whoami", help="Confirm auth + show workspace/quota.")

    sub.add_parser("gate", help="Print release-gate verdict. Exits 1 on blocked.")

    p_trig = sub.add_parser("trigger", help="Trigger an ai_coding pipeline run.")
    p_trig.add_argument("--repo", required=True, help="Repository, e.g. owner/name.")
    p_trig.add_argument("--branch", default=None, help="Branch hint (default main).")
    p_trig.add_argument("--idempotency-key", default=None, help="Override the auto-generated UUID.")
    p_trig.add_argument("instruction", nargs="+", help="Free-form instruction text.")

    p_runs = sub.add_parser("runs", help="Pipeline runs surface.")
    p_runs_sub = p_runs.add_subparsers(dest="runs_cmd", required=True)
    p_runs_list = p_runs_sub.add_parser("list", help="List recent pipeline runs.")
    p_runs_list.add_argument("--limit", type=int, default=10)
    p_runs_list.add_argument("--cursor", default=None)
    p_runs_list.add_argument(
        "--status",
        choices=["running", "succeeded", "failed", "awaiting_approval"],
        default=None,
    )
    p_runs_get = p_runs_sub.add_parser("get", help="Show one run + its stages.")
    p_runs_get.add_argument("run_id", help="Run id (vxl runs list to find one).")

    sub.add_parser(
        "connectors",
        help="Phase 410 — per-connector health. Exits 1 if any non-healthy.",
    )

    p_events = sub.add_parser("events", help="Live event stream commands.")
    p_events_sub = p_events.add_subparsers(dest="events_cmd", required=True)
    p_events_tail = p_events_sub.add_parser(
        "tail",
        help="Subscribe to the SSE stream (Phase 409) and print frames to stdout.",
    )
    p_events_tail.add_argument(
        "--subscribe",
        default=None,
        help="Comma-separated StreamEventKind filter, e.g. 'approvals.snapshot,heartbeat'.",
    )

    p_ask = sub.add_parser("ask", help="Ask the agent gateway before acting. Exits 0 only when allowed or approved.")
    p_ask.add_argument("action_kind", choices=["read", "code_change", "open_pull_request", "merge", "dependency_change", "infra_change", "deploy", "data_migration", "secret_access", "delete_resource", "run_command", "flag_change"])
    p_ask.add_argument("--target", required=True, help="Repository, service or resource.")
    p_ask.add_argument("--summary", required=True, help="One or two sentences describing the exact change.")
    p_ask.add_argument("--env", default="unknown", choices=["development", "staging", "production", "unknown"])
    p_ask.add_argument("--agent", default="vxl-cli", help="Agent name shown to approvers.")
    p_ask.add_argument("--file", action="append", help="Changed file path (repeatable); sensitive or wide changes need approval.")
    p_ask.add_argument("--wait", type=int, default=0, help="Seconds to wait for a human approval (default 0).")
    p_ask.add_argument("--poll", type=int, default=5, help="Seconds between status checks while waiting.")

    p_guard = sub.add_parser("guard", help="Agent hook: send risky shell commands to V19 before they run (Claude Code, Cursor, GitHub Copilot).")
    p_guard.add_argument("--for", dest="target", choices=GUARD_TARGETS, default="claude-code", help="Which agent calls the hook.")
    p_guard.add_argument("--on-error", choices=["closed", "open"], default="closed", help="When V19 can't be reached: block risky commands (closed, default) or let them through (open).")
    p_guard.add_argument("--agent", default=None, help="Agent name shown to approvers (default: the agent named by --for, e.g. Claude Code).")
    p_guard.add_argument("--repo", help="Target shown to approvers (default: the working folder's name).")
    p_guard_sub = p_guard.add_subparsers(dest="guard_cmd")
    p_guard_cfg = p_guard_sub.add_parser("config", help="Print the hook settings to paste into the agent's config.")
    p_guard_cfg.add_argument("--for", dest="target", choices=GUARD_TARGETS, default="claude-code")
    p_guard_cfg.add_argument("--on-error", choices=["closed", "open"], default="closed")

    p_outcome = sub.add_parser("outcome", help="Report the outcome of an approved action.")
    p_outcome.add_argument("request_id")
    p_outcome.add_argument("outcome", choices=["succeeded", "failed", "abandoned"])
    p_outcome.add_argument("--detail", default=None)

    p_config = sub.add_parser("config", help="Show the workspace configuration as code (needs config:read).")
    p_config.add_argument("--output", "-o", default=None, help="Write the configuration as sorted JSON to this file.")

    p_deploy = sub.add_parser("deploy", help="Start a governed deployment from CI (needs deploy:request). Exits 3 when a gate refuses.")
    p_deploy.add_argument("--repo", required=True, help="owner/repo on the connected GitHub App installation.")
    p_deploy.add_argument("--env", required=True, help="Environment slug, e.g. production.")
    p_deploy.add_argument("--ref", default="main", help="Branch or tag to deploy (default main).")
    p_deploy.add_argument("--ref-kind", choices=["branch", "tag"], default="branch")
    p_deploy.add_argument("--change-ticket", default=None, help="Approved Jira or ServiceNow ticket, when the environment requires one.")
    p_deploy.add_argument("--promoted-from", default=None, help="Deployment id this promotes (from a deployment.succeeded event); the next stage's gates still apply.")
    p_deploy.add_argument("--idempotency-key", required=True, help="Stable per pipeline run, e.g. ci-$RUN_ID. Retry with the same key.")
    p_deploy.add_argument("--wait", action="store_true", help="Wait for the deployment to finish.")
    p_deploy.add_argument("--timeout", type=int, default=1800, help="Seconds to wait with --wait (default 1800).")
    p_deploy.add_argument("--poll-seconds", type=int, default=10, help=argparse.SUPPRESS)

    p_host = sub.add_parser("host", help="V19 Hosting commands.")
    p_host_sub = p_host.add_subparsers(dest="host_cmd", required=True)
    p_host_deploy = p_host_sub.add_parser("deploy", help="Deploy a folder to its own HTTPS address on the app's preview server (needs deploy:request). Exits 1 if it fails.")
    p_host_deploy.add_argument("folder", nargs="?", default=".", help="Folder to deploy (default: the current folder). .v19ignore or .gitignore lines are left out, and so are .git, node_modules and .env files.")
    p_host_deploy.add_argument("--app", required=True, help="The hosted app's slug (or id).")
    p_host_deploy.add_argument("--message", "-m", default=None, help="A label for this deployment (at most 120 characters).")
    p_host_deploy.add_argument("--no-wait", action="store_true", help="Return after the upload instead of following the build.")
    p_host_deploy.add_argument("--timeout", type=int, default=1800, help="Seconds to follow the build (default 1800).")
    p_host_deploy.add_argument("--poll-seconds", type=float, default=2, help=argparse.SUPPRESS)
    p_host_canary = p_host_sub.add_parser("canary", help="Show gradual rollouts, or advance / promote / roll back one (needs deploy:request).")
    p_host_canary.add_argument("action", nargs="?", choices=["advance", "promote", "rollback"], help="Leave out to show status.")
    p_host_canary.add_argument("--app", required=True, help="The hosted app's slug (or id).")
    p_host_canary.add_argument("--env", default=None, help="Environment slug (or id); required with an action.")
    for name, help_text in (
        ("promote", "Run the release live in one environment in another, e.g. staging to production, through every gate; waits for approval, then follows it to live (needs deploy:request). Exits 3 when V19 refuses."),
        ("redeploy", "Deploy the branch live in an environment again (or --ref), e.g. so changed variables apply; waits for approval, then follows it to live (needs deploy:request). Exits 3 when V19 refuses."),
    ):
        p_rel = p_host_sub.add_parser(name, help=help_text)
        p_rel.add_argument("app", help="The hosted app's slug (or id).")
        if name == "promote":
            p_rel.add_argument("--to", required=True, help="Environment to promote into (slug, name or id).")
            p_rel.add_argument("--from", dest="source", default=None, help="Environment whose live release to promote; default: the nearest one below --to that has one.")
        else:
            p_rel.add_argument("--env", required=True, help="Environment to deploy again (slug, name or id).")
            p_rel.add_argument("--ref", default=None, help="Branch to deploy instead of the one live there.")
        p_rel.add_argument("--change-ticket", default=None, help="Approved change ticket, when the environment needs one.")
        p_rel.add_argument("--no-wait", action="store_true", help="Return as soon as V19 answers: don't wait for approval or follow the release.")
        p_rel.add_argument("--timeout", type=int, default=1800, help="Seconds to wait for approval and the release together (default 1800).")
        p_rel.add_argument("--poll-seconds", type=int, default=10, help="Seconds between checks (default 10).")
        p_rel.add_argument("--idempotency-key", default=None, help="Reuse to pick up an earlier request after it is approved (8–200 characters).")
    p_host_cancel = p_host_sub.add_parser("cancel", help="Cancel a release still queued, building or starting; the version serving now keeps serving (needs deploy:request). Exits 3 when V19 refuses.")
    p_host_cancel.add_argument("app", help="The hosted app's slug (or id).")
    p_host_cancel.add_argument("release", help="The release id (from vxl host ls).")
    p_host_cancel.add_argument("--note", default=None, help="Why, shown on the deployment (at most 200 characters).")
    p_host_sub.add_parser("apps", help="List hosted apps, their environments, addresses and what is live (needs hosting:read).")
    p_host_ls = p_host_sub.add_parser("ls", help="List an app's releases, newest first, with state, commit and health (needs hosting:read).")
    p_host_ls.add_argument("app", help="The hosted app's slug (or id).")
    p_host_ls.add_argument("--env", default=None, help="Only this environment (slug or id).")
    p_host_ls.add_argument("--limit", type=int, default=20, help="How many releases (1-50, default 20).")
    p_host_inspect = p_host_sub.add_parser("inspect", help="Show one release: state, address, health, what changed, why it failed (needs hosting:read).")
    p_host_inspect.add_argument("app", help="The hosted app's slug (or id).")
    p_host_inspect.add_argument("release", help="The release id (from vxl host ls).")
    p_host_logs = p_host_sub.add_parser("logs", help="Print an app's runtime output or requests; --follow keeps printing new lines (needs hosting:read).")
    p_host_logs.add_argument("app", help="The hosted app's slug (or id).")
    p_host_logs.add_argument("--env", default=None, help="Only this environment (slug or id), or previews.")
    p_host_logs.add_argument("--requests", action="store_true", help="Logged requests instead of what the app printed.")
    p_host_logs.add_argument("--errors", action="store_true", help="Errors only (runtime errors, or 5xx answers with --requests).")
    p_host_logs.add_argument("--find", default=None, help="Words that must all appear (in the line, or the request path).")
    p_host_logs.add_argument("--lines", type=int, default=100, help="How many lines to start with (1-200, default 100).")
    p_host_logs.add_argument("--follow", "-f", action="store_true", help="Keep printing new lines until Ctrl+C.")
    p_host_logs.add_argument("--poll-seconds", type=float, default=5, help=argparse.SUPPRESS)
    p_host_domains = p_host_sub.add_parser("domains", help="Where each custom domain stands and the exact DNS records to add, change or remove (needs hosting:read).")
    p_host_domains.add_argument("app", help="The hosted app's slug (or id).")
    p_host_domains.add_argument("--env", default=None, help="Only this environment (slug, name or id).")
    p_host_domains.add_argument("--wait", type=float, default=0, metavar="MINUTES", help="Keep checking until every domain is ready (exit 2 if the minutes run out).")
    p_host_domains.add_argument("--poll-seconds", type=float, default=15, help=argparse.SUPPRESS)
    p_host_env = p_host_sub.add_parser("env", help="Read an app's variables per environment or pull them into a local .env file (hosting:read); add or remove one (hosting:variables).")
    p_host_env_sub = p_host_env.add_subparsers(dest="host_env_cmd", required=True)
    p_host_env_ls = p_host_env_sub.add_parser("ls", help="List each environment's variables: plain values and where they come from; secrets by name only.")
    p_host_env_ls.add_argument("app", help="The hosted app's slug (or id).")
    p_host_env_ls.add_argument("--env", default=None, help="Only this environment (slug, name or id).")
    p_host_env_pull = p_host_env_sub.add_parser("pull", help="Write an environment's plain variables to a .env file; secrets are named, never downloaded.")
    p_host_env_pull.add_argument("app", help="The hosted app's slug (or id).")
    p_host_env_pull.add_argument("--env", default=None, help="Which environment (default: the first, development before production).")
    p_host_env_pull.add_argument("--file", default=".env.local", help="Where to write (default .env.local; - prints instead).")
    p_host_env_pull.add_argument("--yes", action="store_true", help="Replace the file if it already exists.")
    p_host_env_pull.add_argument("--preview", action="store_true", help="What a preview starts with instead: the first environment's plain values plus the app's preview variables.")
    p_host_env_pull.add_argument("--branch", default=None, help="With --preview: what a pull-request preview from this branch starts with.")
    p_host_env_add = p_host_env_sub.add_parser("add", help="Add or change one app variable (needs hosting:variables, key of an owner or admin). Applies from the next deploy.")
    p_host_env_add.add_argument("app", help="The hosted app's slug (or id).")
    p_host_env_add.add_argument("key", help="The variable's name, like FEATURE_X.")
    p_host_env_add.add_argument("value", nargs="?", default=None, help="Its value. Leave it out to type it or pipe it in, so it stays out of shell history.")
    p_host_env_add.add_argument("--env", default=None, help="One environment (slug, name or id).")
    p_host_env_add.add_argument("--all", action="store_true", help="Every environment of the app.")
    p_host_env_add.add_argument("--preview", action="store_true", help="Every preview (pull requests, folder deploys, release addresses) instead of an environment.")
    p_host_env_add.add_argument("--branch", default=None, help="Only pull-request previews from this branch (implies --preview).")
    p_host_env_add.add_argument("--plain", action="store_true", help="Save it even though it looks like a credential (credentials belong in V19 Secrets).")
    p_host_env_rm = p_host_env_sub.add_parser("rm", help="Remove one app variable (needs hosting:variables, key of an owner or admin).")
    p_host_env_rm.add_argument("app", help="The hosted app's slug (or id).")
    p_host_env_rm.add_argument("key", help="The variable's name.")
    p_host_env_rm.add_argument("--env", default=None, help="One environment (slug, name or id).")
    p_host_env_rm.add_argument("--all", action="store_true", help="The value set for every environment.")
    p_host_env_rm.add_argument("--preview", action="store_true", help="The value set for every preview.")
    p_host_env_rm.add_argument("--branch", default=None, help="The value set for previews of this branch (implies --preview).")
    p_host_shared = p_host_sub.add_parser("shared", help="Shared variables: one value linked to many apps (ls needs hosting:read; add/rm need hosting:variables).")
    p_host_shared_sub = p_host_shared.add_subparsers(dest="host_shared_cmd", required=True)
    p_host_shared_sub.add_parser("ls", help="List shared variables, where each applies and the apps that get it.")
    p_host_shared_add = p_host_shared_sub.add_parser("add", help="Add or replace one shared variable (key of an owner or admin). Reaches each app on its next deploy.")
    p_host_shared_add.add_argument("key", help="The variable's name, like ANALYTICS_ID.")
    p_host_shared_add.add_argument("value", nargs="?", default=None, help="Its value. Leave it out to type it or pipe it in.")
    p_host_shared_add.add_argument("--apps", required=True, help="Comma-separated app slugs that get it.")
    p_host_shared_add.add_argument("--env", default=None, help="Only this environment (slug, name or id); default every environment.")
    p_host_shared_add.add_argument("--preview", action="store_true", help="Every preview instead of an environment.")
    p_host_shared_add.add_argument("--plain", action="store_true", help="Save it even though it looks like a credential (credentials belong in V19 Secrets).")
    p_host_shared_rm = p_host_shared_sub.add_parser("rm", help="Remove one shared variable (key of an owner or admin).")
    p_host_shared_rm.add_argument("key", help="The variable's name.")
    p_host_shared_rm.add_argument("--env", default=None, help="The one set for this environment; default the one for every environment.")
    p_host_shared_rm.add_argument("--preview", action="store_true", help="The one set for every preview.")

    p_audit = sub.add_parser("audit", help="Audit log commands (needs audit:read).")
    p_audit_sub = p_audit.add_subparsers(dest="audit_cmd", required=True)
    p_audit_export = p_audit_sub.add_parser("export", help="Export the audit log as CSV or NDJSON, oldest first.")
    p_audit_export.add_argument("--format", choices=["csv", "ndjson"], default="csv")
    p_audit_export.add_argument("--since", default=None, help="Only events at or after this ISO 8601 date/time.")
    p_audit_export.add_argument("--out", default=None, help="Write to this file instead of stdout.")

    p_verify = sub.add_parser("verify", help="Print the release evidence V19 recorded for an environment (needs audit:read). Exits 1 if the digest is missing or provenance failed.")
    p_verify.add_argument("--env", required=True, help="Environment slug, e.g. production.")
    p_verify.add_argument("--commit", default=None, help="Full commit SHA (default: the latest deployment).")

    p_token = sub.add_parser("deploy-token", help="Print a 10-minute OIDC token to exchange for cloud credentials; refused while deployments are frozen (needs deploy:request).")
    p_token.add_argument("--env", required=True, help="Environment slug, e.g. production.")
    p_token.add_argument("--audience", default=None, help="Token audience (default sts.amazonaws.com; api://AzureADTokenExchange for Azure).")
    p_token.add_argument("--deployment-id", default=None, help="The running V19 deployment (required, or --workflow-run-id, in a credentials:governed environment).")
    p_token.add_argument("--workflow-run-id", default=os.environ.get("GITHUB_RUN_ID"), help="The workflow run deploying (defaults to $GITHUB_RUN_ID).")

    p_freeze = sub.add_parser("freeze", help="Stop deployments now, e.g. from an incident (needs freeze:start).")
    p_freeze.add_argument("--scope", choices=["production", "all"], default="production", help="prod-tier environments (default) or all.")
    p_freeze.add_argument("--hours", type=int, default=4, help="1 to 24 hours from now (default 4).")
    p_freeze.add_argument("--reason", required=True, help="Shown to everyone who tries to deploy, e.g. 'Incident 42'.")
    p_freeze.add_argument("--idempotency-key", default=None, help="Retries with the same key within 24 hours do not freeze again.")

    p_watch = sub.add_parser("watch", help="V19 Watch: verdicts, run a check, mute alerts, status page incidents (watch:read / watch:manage).")
    p_watch_sub = p_watch.add_subparsers(dest="watch_cmd", required=True)
    p_watch_sub.add_parser("status", help="Each watched service and its verdict now. Exits 1 when any is failing.")
    p_watch_run = p_watch_sub.add_parser("run", help="Run one check now. Exits 1 when it fails.")
    p_watch_run.add_argument("check", help="The check id (vxl watch status lists them).")
    p_watch_mute = p_watch_sub.add_parser("mute", help="Quiet a service's outage alerts for planned work.")
    p_watch_mute.add_argument("service", help="The service id.")
    p_watch_mute.add_argument("--minutes", type=int, choices=[0, 60, 240, 1440], default=60, help="60, 240 or 1440; 0 unmutes.")
    p_watch_inc = p_watch_sub.add_parser("incident", help="Post a status page incident, or update one with --update.")
    p_watch_inc.add_argument("--page", help="Status page id (new incident).")
    p_watch_inc.add_argument("--title", help="Incident title (new incident).")
    p_watch_inc.add_argument("--impact", choices=["minor", "major"], default="minor")
    p_watch_inc.add_argument("--service", action="append", help="Service id it affects; repeat for more.")
    p_watch_inc.add_argument("--state", choices=["investigating", "identified", "monitoring", "resolved"], default=None)
    p_watch_inc.add_argument("--update", help="Incident id to add an update to.")
    p_watch_inc.add_argument("--message", required=True, help="What people should know.")
    p_slot = sub.add_parser("slot", help="Book and wait for a deploy calendar slot as this key's owner (needs deploy:slots).")
    p_slot_sub = p_slot.add_subparsers(dest="slot_cmd", required=True)
    p_slot_book = p_slot_sub.add_parser("book", help="Book a slot. Exits 3 when the calendar refuses (window closed, frozen, overlap).")
    p_slot_book.add_argument("--env", required=True, help="Environment slug, e.g. production.")
    p_slot_book.add_argument("--title", required=True, help="What is deploying, e.g. api@3f2a91c. The same title again returns the slot already booked.")
    p_slot_book.add_argument("--at", default="now", help='"now" (default), "next" for the first clear time, or an ISO 8601 time.')
    p_slot_book.add_argument("--minutes", type=int, default=None, help="Length, 5 to 720 (default 30).")
    p_slot_book.add_argument("--repository", default=None, help="owner/name, shown on the calendar.")
    p_slot_book.add_argument("--ref", default=None, help="Branch or tag, shown on the calendar.")
    p_slot_book.add_argument("--note", default=None, help="A note for the team.")
    p_slot_book.add_argument("--id-only", action="store_true", help="Print only the slot id.")
    p_slot_status = p_slot_sub.add_parser("status", help="Where this key's owner stands now. Exits 0 when the slot rule lets a deploy through.")
    p_slot_status.add_argument("--env", required=True, help="Environment slug.")
    p_slot_status.add_argument("--minutes", type=int, default=None, help="Length of the clear times to list (default 30).")
    p_slot_wait = p_slot_sub.add_parser("wait", help="Wait for this key's owner's slot to open. Exits 1 on timeout.")
    p_slot_wait.add_argument("--env", required=True, help="Environment slug.")
    p_slot_wait.add_argument("--timeout", type=int, default=30, help="Minutes to wait at most (default 30).")
    p_slot_wait.add_argument("--every", type=int, default=30, help="Seconds between checks (default 30).")
    p_slot_change = p_slot_sub.add_parser("change", help="Change a slot this key's owner booked, in place. A new time is checked like a booking. Exits 3 when V19 refuses.")
    p_slot_change.add_argument("id", help="The slot id from vxl slot book.")
    p_slot_change.add_argument("--title", help="New title.")
    p_slot_change.add_argument("--at", help="New start, an ISO time. Not after the slot has started.")
    p_slot_change.add_argument("--minutes", type=int, help="New length in minutes, counted from the start.")
    p_slot_change.add_argument("--repository", help="Repository the slot is for, owner/name.")
    p_slot_change.add_argument("--ref", help="Branch, tag or commit.")
    p_slot_change.add_argument("--note", help="A note for the team.")
    p_slot_done = p_slot_sub.add_parser("done", help="The deploy is done: end the open slot now and give the rest of the time back.")
    p_slot_done.add_argument("id", help="The slot id from vxl slot book.")
    p_slot_cancel = p_slot_sub.add_parser("cancel", help="Cancel a slot this key's owner booked.")
    p_slot_cancel.add_argument("id", help="The slot id from vxl slot book.")

    p_lane = sub.add_parser("lane", help="Wait this run's turn on an environment that runs one deploy at a time (needs deploy:lanes).")
    p_lane_sub = p_lane.add_subparsers(dest="lane_cmd", required=True)
    p_lane_wait = p_lane_sub.add_parser("wait", help="Take this run's turn, waiting in line. Exits 0 when it may deploy, 1 on timeout.")
    p_lane_wait.add_argument("--env", required=True, help="Environment slug, e.g. production.")
    p_lane_wait.add_argument("--run", required=True, help="This run's key, the same on every retry, e.g. $CI_PIPELINE_ID or $BUILD_TAG.")
    p_lane_wait.add_argument("--repository", required=True, help="What is deploying, e.g. acme/api.")
    p_lane_wait.add_argument("--ref", default=None, help="Branch, tag or version.")
    p_lane_wait.add_argument("--commit", default=None, help="Commit id.")
    p_lane_wait.add_argument("--rollback", action="store_true", help="A rollback: waits only behind other rollbacks.")
    p_lane_wait.add_argument("--timeout", type=int, default=60, help="Minutes to wait at most (default 60).")
    p_lane_wait.add_argument("--every", type=int, default=15, help="Seconds between asks (default 15).")
    p_lane_done = p_lane_sub.add_parser("done", help="This run is done; the next deploy goes.")
    p_lane_done.add_argument("--env", required=True, help="Environment slug.")
    p_lane_done.add_argument("--run", required=True, help="The same run key as vxl lane wait.")
    p_lane_done.add_argument("--result", choices=["succeeded", "failed", "cancelled"], default=None, help="Shown in the timeline.")
    p_lane_status = p_lane_sub.add_parser("status", help="Who holds an environment now and who waits.")
    p_lane_status.add_argument("--env", required=True, help="Environment slug.")

    p_runbook = sub.add_parser("runbook", help="Ask to run a runbook, e.g. from an alert (needs runbook:request). A person always approves.")
    p_runbook_sub = p_runbook.add_subparsers(dest="runbook_cmd", required=True)
    p_runbook_run = p_runbook_sub.add_parser("run", help="Ask to run a runbook in one environment. Exits 3 when a gate refuses.")
    p_runbook_run.add_argument("--key", required=True, help="Runbook key, e.g. db-failover.")
    p_runbook_run.add_argument("--env", required=True, help="Environment slug the runbook allows, e.g. production.")
    p_runbook_run.add_argument("--reason", required=True, help="10 to 500 characters, shown to approvers.")
    p_runbook_run.add_argument("--change-ticket", default=None, help="Approved change ticket, when the environment requires one.")
    p_runbook_run.add_argument("--source", default=None, help="What asked, e.g. pagerduty:INC-42; written to the audit log.")
    p_runbook_sub.add_parser("list", help="List the latest 50 runbook runs.")

    p_listen = sub.add_parser(
        "listen",
        help="Run a local HTTP server that verifies inbound webhook signatures.",
    )
    p_listen.add_argument("--port", type=int, default=8080)
    p_listen.add_argument("--secret", required=True, help="Endpoint secret (minted with the endpoint).")
    p_listen.add_argument("--verbose", "-v", action="store_true", help="Print body of every delivery.")

    # The docs promise that every subcommand accepts --json (vxl config --json). Accept it after the
    # subcommand as well as before it; SUPPRESS keeps the global value when it isn't repeated.
    def accept_json(p: argparse.ArgumentParser) -> None:
        for action in p._actions:
            if isinstance(action, argparse._SubParsersAction):
                for child in action.choices.values():
                    if not any("--json" in a.option_strings for a in child._actions):
                        child.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="Emit machine-readable JSON.")
                    accept_json(child)
    accept_json(parser)
    return parser


def dispatch(args: argparse.Namespace) -> None:
    if args.cmd == "whoami":
        return cmd_whoami(args)
    if args.cmd == "gate":
        return cmd_gate(args)
    if args.cmd == "trigger":
        return cmd_trigger(args)
    if args.cmd == "runs":
        if args.runs_cmd == "list":
            return cmd_runs_list(args)
        if args.runs_cmd == "get":
            return cmd_runs_get(args)
    if args.cmd == "connectors":
        return cmd_connectors(args)
    if args.cmd == "events":
        if args.events_cmd == "tail":
            return cmd_events_tail(args)
    if args.cmd == "listen":
        return cmd_listen(args)
    if args.cmd == "ask":
        return cmd_ask(args)
    if args.cmd == "outcome":
        return cmd_outcome(args)
    if args.cmd == "config":
        return cmd_config(args)
    if args.cmd == "freeze":
        return cmd_freeze(args)
    if args.cmd == "deploy":
        return cmd_deploy(args)
    if args.cmd == "audit":
        if args.audit_cmd == "export":
            return cmd_audit_export(args)
    if args.cmd == "verify":
        return cmd_verify(args)
    if args.cmd == "guard":
        return cmd_guard_config(args) if getattr(args, "guard_cmd", None) == "config" else cmd_guard(args)
    if args.cmd == "host":
        if args.host_cmd == "deploy":
            return cmd_host_deploy(args)
        if args.host_cmd == "canary":
            return cmd_host_canary(args)
        if args.host_cmd == "promote":
            return cmd_host_promote(args)
        if args.host_cmd == "redeploy":
            return cmd_host_redeploy(args)
        if args.host_cmd == "cancel":
            return cmd_host_cancel(args)
        if args.host_cmd == "apps":
            return cmd_host_apps(args)
        if args.host_cmd == "ls":
            return cmd_host_ls(args)
        if args.host_cmd == "inspect":
            return cmd_host_inspect(args)
        if args.host_cmd == "logs":
            return cmd_host_logs(args)
        if args.host_cmd == "domains":
            return cmd_host_domains(args)
        if args.host_cmd == "env":
            return {"pull": cmd_host_env_pull, "add": cmd_host_env_add, "rm": cmd_host_env_rm}.get(args.host_env_cmd, cmd_host_env_ls)(args)
        if args.host_cmd == "shared":
            return {"add": cmd_host_shared_add, "rm": cmd_host_shared_rm}.get(args.host_shared_cmd, cmd_host_shared_ls)(args)
    if args.cmd == "deploy-token":
        return cmd_deploy_token(args)
    if args.cmd == "lane":
        return {"wait": cmd_lane_wait, "done": cmd_lane_done, "status": cmd_lane_status}[args.lane_cmd](args)
    if args.cmd == "watch":
        return {"status": cmd_watch_status, "run": cmd_watch_run, "mute": cmd_watch_mute, "incident": cmd_watch_incident}[args.watch_cmd](args)
    if args.cmd == "slot":
        return {"book": cmd_slot_book, "status": cmd_slot_status, "wait": cmd_slot_wait, "cancel": cmd_slot_cancel, "change": cmd_slot_change, "done": cmd_slot_done}[args.slot_cmd](args)
    if args.cmd == "runbook":
        if args.runbook_cmd == "run":
            return cmd_runbook_run(args)
        if args.runbook_cmd == "list":
            return cmd_runbook_list(args)
    die(f"unknown command: {args.cmd}")


def main(argv: Optional[list] = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    dispatch(args)


# Internal helpers for the test suite to import without invoking argparse.
__all__ = [
    "build_parser",
    "classify_shell_command",
    "redact_command",
    "guard_hook_config",
    "dispatch",
    "resolve_api_key",
    "color",
    "_color_enabled",
    "EXIT_OK",
    "EXIT_COMMAND_FAILED",
    "EXIT_API_ERROR",
    "EXIT_NETWORK_ERROR",
    "EXIT_SIGNATURE_FAILED",
    "EXIT_BAD_INVOCATION",
]


# Silence unused-import warning for hmac/hashlib — kept available for
# scripts that import this module's surface area.
_ = hmac, hashlib


if __name__ == "__main__":
    main()
