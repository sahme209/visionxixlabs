"""
Unit tests for the vxl Python CLI.

Run with:  python3 -m pytest sdk/python/__tests__/test_vxl_cli.py -v
Or with the stdlib unittest runner:  python3 -m unittest sdk.python.__tests__.test_vxl_cli

Tests cover the pure helpers (arg parsing, color, key resolution,
exit-code constants) + the webhook listener's signature handling via
the shared verify_webhook_signature function. Network-touching CLI
subcommands aren't exercised here — they're covered by integration
testing against a live workspace.
"""

from __future__ import annotations

import os
import sys
import time
import unittest
from io import StringIO
from typing import Any, Dict, List, Optional
from unittest.mock import patch

# Make the sibling modules importable.
_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(_HERE, ".."))

import vxl_cli  # noqa: E402
from visionxixlabs import verify_webhook_signature, VXLApiError  # noqa: E402


# ============================ exit-code stability ============================


class ExitCodeStabilityTests(unittest.TestCase):
    """The CLI's exit codes are part of its public contract (CI scripts
    branch on them); these tests pin them so they never silently drift."""

    def test_ok_is_zero(self) -> None:
        self.assertEqual(vxl_cli.EXIT_OK, 0)

    def test_command_failed_is_one(self) -> None:
        self.assertEqual(vxl_cli.EXIT_COMMAND_FAILED, 1)

    def test_bad_invocation_is_two(self) -> None:
        self.assertEqual(vxl_cli.EXIT_BAD_INVOCATION, 2)

    def test_api_error_is_three(self) -> None:
        self.assertEqual(vxl_cli.EXIT_API_ERROR, 3)

    def test_network_error_is_four(self) -> None:
        self.assertEqual(vxl_cli.EXIT_NETWORK_ERROR, 4)

    def test_signature_failed_is_five(self) -> None:
        self.assertEqual(vxl_cli.EXIT_SIGNATURE_FAILED, 5)


# ============================ argparse wiring ============================


class ParserTests(unittest.TestCase):
    def test_json_is_accepted_before_or_after_the_subcommand(self) -> None:
        parser = vxl_cli.build_parser()
        self.assertTrue(parser.parse_args(["--json", "config"]).json)
        self.assertTrue(parser.parse_args(["config", "--json"]).json)
        self.assertTrue(parser.parse_args(["runs", "list", "--json"]).json)
        self.assertFalse(parser.parse_args(["config"]).json)

    def test_parser_requires_subcommand(self) -> None:
        parser = vxl_cli.build_parser()
        with self.assertRaises(SystemExit):
            parser.parse_args([])

    def test_whoami_parses(self) -> None:
        parser = vxl_cli.build_parser()
        args = parser.parse_args(["whoami"])
        self.assertEqual(args.cmd, "whoami")

    def test_gate_parses(self) -> None:
        parser = vxl_cli.build_parser()
        args = parser.parse_args(["gate"])
        self.assertEqual(args.cmd, "gate")

    def test_trigger_requires_repo(self) -> None:
        parser = vxl_cli.build_parser()
        with self.assertRaises(SystemExit):
            parser.parse_args(["trigger", "do a thing"])

    def test_trigger_parses_full(self) -> None:
        parser = vxl_cli.build_parser()
        args = parser.parse_args([
            "trigger",
            "--repo", "acme/example",
            "--branch", "develop",
            "Add",
            "a",
            "/healthz",
            "route",
        ])
        self.assertEqual(args.cmd, "trigger")
        self.assertEqual(args.repo, "acme/example")
        self.assertEqual(args.branch, "develop")
        self.assertEqual(args.instruction, ["Add", "a", "/healthz", "route"])

    def test_runs_list_filter_status(self) -> None:
        parser = vxl_cli.build_parser()
        args = parser.parse_args(["runs", "list", "--status", "running"])
        self.assertEqual(args.runs_cmd, "list")
        self.assertEqual(args.status, "running")

    def test_runs_list_rejects_bad_status(self) -> None:
        parser = vxl_cli.build_parser()
        with self.assertRaises(SystemExit):
            parser.parse_args(["runs", "list", "--status", "garbage"])

    def test_runs_get_requires_id(self) -> None:
        parser = vxl_cli.build_parser()
        with self.assertRaises(SystemExit):
            parser.parse_args(["runs", "get"])

    def test_listen_requires_secret(self) -> None:
        parser = vxl_cli.build_parser()
        with self.assertRaises(SystemExit):
            parser.parse_args(["listen", "--port", "9000"])

    def test_global_json_flag_recognized(self) -> None:
        parser = vxl_cli.build_parser()
        args = parser.parse_args(["--json", "whoami"])
        self.assertTrue(args.json)

    def test_api_key_override(self) -> None:
        parser = vxl_cli.build_parser()
        args = parser.parse_args(["--api-key", "vxlk_test_FAKE_KEY_FAKE", "whoami"])
        self.assertEqual(args.api_key, "vxlk_test_FAKE_KEY_FAKE")


# ============================ API key resolution ============================


class ResolveApiKeyTests(unittest.TestCase):
    def test_explicit_arg_wins(self) -> None:
        # Explicit arg should override even when env var is also set.
        with patch.dict(os.environ, {"VXL_API_KEY": "env_key"}):
            self.assertEqual(vxl_cli.resolve_api_key("explicit_key"), "explicit_key")

    def test_falls_back_to_env(self) -> None:
        with patch.dict(os.environ, {"VXL_API_KEY": "env_key"}):
            self.assertEqual(vxl_cli.resolve_api_key(None), "env_key")

    def test_missing_dies_cleanly(self) -> None:
        # Clear the env var if set, then resolve should sys.exit.
        env = {k: v for k, v in os.environ.items() if k != "VXL_API_KEY"}
        with patch.dict(os.environ, env, clear=True):
            with self.assertRaises(SystemExit) as ctx:
                vxl_cli.resolve_api_key(None)
            self.assertEqual(ctx.exception.code, vxl_cli.EXIT_BAD_INVOCATION)


# ============================ color helper ============================


class ColorTests(unittest.TestCase):
    def test_color_no_op_when_disabled(self) -> None:
        # Force NO_COLOR + non-tty to keep tests deterministic.
        with patch.dict(os.environ, {"NO_COLOR": "1"}):
            self.assertEqual(vxl_cli.color("hello", "\033[32m"), "hello")

    def test_color_wraps_when_enabled(self) -> None:
        env = {k: v for k, v in os.environ.items() if k != "NO_COLOR"}
        with patch.dict(os.environ, env, clear=True):
            with patch("sys.stdout.isatty", return_value=True):
                wrapped = vxl_cli.color("hello", "\033[32m")
                self.assertIn("hello", wrapped)
                self.assertIn("\033[", wrapped)
                self.assertTrue(wrapped.endswith("\033[0m"))


# ============================ webhook signature verification ============================


class WebhookSignatureTests(unittest.TestCase):
    """The listen subcommand depends on verify_webhook_signature from the
    SDK. These tests pin its contract so a future SDK refactor can't
    silently break the CLI's signature check."""

    SECRET = "test_secret_abcdef0123456789"

    def _sign(self, body: str, ts: int) -> str:
        import hmac
        import hashlib
        payload = f"{ts}.{body}".encode("utf-8")
        return hmac.new(self.SECRET.encode("utf-8"), payload, hashlib.sha256).hexdigest()

    def test_valid_signature_passes(self) -> None:
        now = int(time.time())
        body = '{"hello":"world"}'
        sig = self._sign(body, now)
        self.assertTrue(verify_webhook_signature(
            raw_body=body, signature_hex=sig, timestamp_sec=now, secret=self.SECRET,
        ))

    def test_tampered_body_fails(self) -> None:
        now = int(time.time())
        sig = self._sign('{"hello":"world"}', now)
        self.assertFalse(verify_webhook_signature(
            raw_body='{"hello":"WORLD"}',  # uppercase — changed
            signature_hex=sig, timestamp_sec=now, secret=self.SECRET,
        ))

    def test_wrong_secret_fails(self) -> None:
        now = int(time.time())
        body = '{"hello":"world"}'
        sig = self._sign(body, now)
        self.assertFalse(verify_webhook_signature(
            raw_body=body, signature_hex=sig, timestamp_sec=now,
            secret="different_secret",
        ))

    def test_stale_timestamp_fails(self) -> None:
        old = int(time.time()) - 3600  # 1 hour ago, well outside default 5-min tolerance
        body = '{"hello":"world"}'
        sig = self._sign(body, old)
        self.assertFalse(verify_webhook_signature(
            raw_body=body, signature_hex=sig, timestamp_sec=old, secret=self.SECRET,
        ))

    def test_uppercase_signature_still_validates(self) -> None:
        """The SDK lowercases the candidate before constant-time compare,
        so callers passing an uppercase hex still work."""
        now = int(time.time())
        body = '{"hello":"world"}'
        sig = self._sign(body, now)
        self.assertTrue(verify_webhook_signature(
            raw_body=body, signature_hex=sig.upper(),
            timestamp_sec=now, secret=self.SECRET,
        ))


# ============================ handle_api_call exit behavior ============================


class HandleApiCallTests(unittest.TestCase):
    def test_returns_value_on_success(self) -> None:
        out = vxl_cli.handle_api_call(lambda: {"ok": True})
        self.assertEqual(out, {"ok": True})

    def test_api_error_exits_with_3(self) -> None:
        def boom() -> Dict[str, Any]:
            raise VXLApiError(429, "quota_exhausted", "Monthly v1 API quota exhausted.", 100)

        with patch("sys.stderr", new_callable=StringIO):
            with self.assertRaises(SystemExit) as ctx:
                vxl_cli.handle_api_call(boom)
        self.assertEqual(ctx.exception.code, vxl_cli.EXIT_API_ERROR)

    def test_network_error_exits_with_4(self) -> None:
        def boom() -> Dict[str, Any]:
            raise OSError("connection refused")

        with patch("sys.stderr", new_callable=StringIO):
            with self.assertRaises(SystemExit) as ctx:
                vxl_cli.handle_api_call(boom)
        self.assertEqual(ctx.exception.code, vxl_cli.EXIT_NETWORK_ERROR)


if __name__ == "__main__":
    unittest.main()


# ============================ agent gateway: vxl ask / outcome ============================


class _FakeGatewayClient:
    def __init__(self, first: Dict[str, Any], polls: list) -> None:
        self.first = first
        self.polls = list(polls)
        self.requested: Dict[str, Any] = {}
        self.outcomes: list = []

    def request_agent_approval(self, **kwargs: Any) -> Dict[str, Any]:
        self.requested = kwargs
        return self.first

    def get_agent_approval(self, request_id: str) -> Dict[str, Any]:
        return self.polls.pop(0) if self.polls else self.first

    def record_agent_outcome(self, request_id: str, outcome: str, detail: Any = None) -> Dict[str, Any]:
        self.outcomes.append((request_id, outcome, detail))
        return {"ok": True}


def _req(reason: str, may: bool) -> Dict[str, Any]:
    return {"ok": True, "request": {"id": "r1", "reason": reason, "mayProceed": may, "riskLevel": "high", "policyReasons": ["x"]}}


class GatewayCliTests(unittest.TestCase):
    def _run(self, argv: list, client: _FakeGatewayClient) -> int:
        args = vxl_cli.build_parser().parse_args(argv)
        with patch.object(vxl_cli, "make_client", return_value=client), patch.object(vxl_cli.time, "sleep"), patch("sys.stdout", new_callable=StringIO):
            with self.assertRaises(SystemExit) as cm:
                vxl_cli.dispatch(args)
        return int(cm.exception.code or 0)

    def test_allowed_action_exits_zero_and_sends_fields(self) -> None:
        client = _FakeGatewayClient(_req("allowed_by_policy", True), [])
        code = self._run(["ask", "code_change", "--target", "acme/web", "--summary", "Edit", "--env", "development", "--file", "a.ts", "--file", "b.ts"], client)
        self.assertEqual(code, vxl_cli.EXIT_OK)
        self.assertEqual(client.requested["changed_files"], ["a.ts", "b.ts"])
        self.assertEqual(client.requested["environment"], "development")

    def test_pending_without_wait_holds(self) -> None:
        client = _FakeGatewayClient(_req("awaiting_approval", False), [])
        self.assertEqual(self._run(["ask", "deploy", "--target", "acme/web", "--summary", "Ship"], client), vxl_cli.EXIT_COMMAND_FAILED)

    def test_waits_until_a_person_approves(self) -> None:
        client = _FakeGatewayClient(_req("awaiting_approval", False), [_req("awaiting_approval", False), _req("approved", True)])
        self.assertEqual(self._run(["ask", "deploy", "--target", "acme/web", "--summary", "Ship", "--wait", "600"], client), vxl_cli.EXIT_OK)

    def test_denied_never_proceeds_even_when_waiting(self) -> None:
        client = _FakeGatewayClient(_req("denied_by_policy", False), [])
        self.assertEqual(self._run(["ask", "secret_access", "--target", "vault", "--summary", "Read", "--env", "production", "--wait", "600"], client), vxl_cli.EXIT_COMMAND_FAILED)

    def test_rejects_unknown_action_kind(self) -> None:
        with patch("sys.stderr", new_callable=StringIO), self.assertRaises(SystemExit):
            vxl_cli.build_parser().parse_args(["ask", "nuke", "--target", "x", "--summary", "y"])

    def test_outcome_reports(self) -> None:
        client = _FakeGatewayClient(_req("approved", True), [])
        self.assertEqual(self._run(["outcome", "r1", "succeeded", "--detail", "ok"], client), vxl_cli.EXIT_OK)
        self.assertEqual(client.outcomes, [("r1", "succeeded", "ok")])


# ============================ vxl config ============================


class _FakeConfigClient:
    def workspace_config(self) -> Dict[str, Any]:
        return {"ok": True, "environments": [{"slug": "prod", "tier": "prod", "tags": ["region:eu"], "changeWindow": {"utcWindows": []}}], "variableSets": [], "variables": [{"key": "A", "value": "1", "scope": "workspace", "version": 1}], "checks": {"kind": "v19.checks", "version": 1, "checks": []}}


class ConfigCliTests(unittest.TestCase):
    def test_prints_a_summary(self) -> None:
        args = vxl_cli.build_parser().parse_args(["config"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=_FakeConfigClient()), patch("sys.stdout", out):
            vxl_cli.dispatch(args)
        self.assertIn("prod  (prod)  region:eu  · change window set", out.getvalue())
        self.assertIn("0 variable sets · 1 variables · 0 checks", out.getvalue())

    def test_writes_sorted_json_without_the_ok_flag(self) -> None:
        import json, tempfile, os as _os
        with tempfile.TemporaryDirectory() as d:
            path = _os.path.join(d, "v19-config.json")
            args = vxl_cli.build_parser().parse_args(["config", "--output", path])
            with patch.object(vxl_cli, "make_client", return_value=_FakeConfigClient()), patch("sys.stdout", new_callable=StringIO):
                vxl_cli.dispatch(args)
            with open(path, encoding="utf-8") as fh:
                doc = json.loads(fh.read())
            self.assertEqual(sorted(doc.keys()), ["checks", "environments", "variableSets", "variables"])


# ============================ vxl freeze ============================


class _FakeFreezeClient:
    def __init__(self, response: Dict[str, Any]) -> None:
        self.response = response
        self.calls: List[Any] = []

    def freeze_deployments(self, scope: str, hours: int, reason: str, idempotency_key: Any = None) -> Dict[str, Any]:
        self.calls.append((scope, hours, reason, idempotency_key))
        return self.response


class FreezeCliTests(unittest.TestCase):
    def test_freezes_production_by_default(self) -> None:
        client = _FakeFreezeClient({"ok": True, "environments": ["Prod"], "skipped": [], "endsAt": "2026-11-27T16:00:00.000Z"})
        args = vxl_cli.build_parser().parse_args(["freeze", "--reason", "Incident 42", "--idempotency-key", "pd-42-trigger"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", out):
            vxl_cli.dispatch(args)
        self.assertEqual(client.calls, [("production", 4, "Incident 42", "pd-42-trigger")])
        self.assertIn("Frozen until 2026-11-27T16:00:00.000Z: Prod", out.getvalue())

    def test_reports_a_duplicate(self) -> None:
        client = _FakeFreezeClient({"ok": True, "duplicate": True, "summary": "x"})
        args = vxl_cli.build_parser().parse_args(["freeze", "--scope", "all", "--hours", "2", "--reason", "Incident 42"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", out):
            vxl_cli.dispatch(args)
        self.assertIn("nothing changed", out.getvalue())
        self.assertEqual(client.calls[0][:2], ("all", 2))



class _FakeRunbookClient:
    def __init__(self) -> None:
        self.calls: List[Any] = []

    def request_runbook_run(self, key: str, environment: str, reason: str, change_ticket: Optional[str] = None, source: Optional[str] = None) -> Dict[str, Any]:
        self.calls.append((key, environment, reason, change_ticket, source))
        return {"ok": True, "data": {"id": "run1", "status": "awaiting_approval", "requiredApprovals": 1}}

    def list_runbook_runs(self) -> Dict[str, Any]:
        return {"ok": True, "data": [{"id": "run1", "runbookKey": "db-failover", "environment": "production", "status": "awaiting_approval", "approvals": 0, "requiredApprovals": 1, "conclusion": None}]}


class TestRunbookCommand(unittest.TestCase):
    def test_asks_to_run_a_runbook_with_its_source(self) -> None:
        client = _FakeRunbookClient()
        args = vxl_cli.build_parser().parse_args(["runbook", "run", "--key", "db-failover", "--env", "production", "--reason", "Primary database unreachable", "--source", "pagerduty:INC-42"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", out):
            vxl_cli.dispatch(args)
        self.assertEqual(client.calls, [("db-failover", "production", "Primary database unreachable", None, "pagerduty:INC-42")])
        self.assertIn("needs 1 approval(s) from someone other than this key's owner", out.getvalue())

    def test_lists_runs(self) -> None:
        args = vxl_cli.build_parser().parse_args(["runbook", "list"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=_FakeRunbookClient()), patch("sys.stdout", out):
            vxl_cli.dispatch(args)
        self.assertIn("db-failover → production  awaiting_approval  0/1 approvals", out.getvalue())

    def test_needs_a_subcommand(self) -> None:
        with patch("sys.stderr", StringIO()), self.assertRaises(SystemExit):
            vxl_cli.build_parser().parse_args(["runbook"])


class _FakeSlotClient:
    def __init__(self, standings: Optional[List[Dict[str, Any]]] = None) -> None:
        self.calls: List[Any] = []
        self.standings = standings or []

    def book_deploy_slot(self, environment: str, title: str, **options: Any) -> Dict[str, Any]:
        self.calls.append(("book", environment, title, options))
        return {"ok": True, "data": {"slot": {"id": "slot1", "title": title, "startsAt": "2026-12-09T10:30:00Z", "endsAt": "2026-12-09T11:00:00Z", "opensAt": "2026-12-09T10:15:00Z"}, "verdict": "warn", "warnings": ["It overlaps Sam's slot on this environment."], "reused": False}}

    def get_deploy_slots(self, environment: str, minutes: Optional[int] = None) -> Dict[str, Any]:
        self.calls.append(("get", environment, minutes))
        standing = self.standings.pop(0) if self.standings else {"mayDeployNow": True, "message": "open"}
        return {"ok": True, "data": {"standing": standing, "slots": [], "openings": [{"startsAt": "2026-12-09T12:00:00Z"}]}}

    def change_deploy_slot(self, slot_id: str, **change: Any) -> Dict[str, Any]:
        self.calls.append(("change", slot_id, change))
        return {"ok": True, "data": {"slot": {"id": slot_id, "startsAt": "2026-12-09T10:30:00Z", "endsAt": "2026-12-09T11:15:00Z"}, "changed": sorted(change), "verdict": "warn", "warnings": ["It overlaps Sam's slot on this environment."]}}

    def end_deploy_slot(self, slot_id: str) -> Dict[str, Any]:
        self.calls.append(("end", slot_id))
        return {"ok": True, "data": {"slot": {"id": slot_id}, "ended": True, "freedMinutes": 12}}

    def cancel_deploy_slot(self, slot_id: str) -> Dict[str, Any]:
        self.calls.append(("cancel", slot_id))
        return {"ok": True, "data": {"id": slot_id, "cancelled": True}}


class TestSlotCommand(unittest.TestCase):
    def run_cli(self, argv: List[str], client: _FakeSlotClient) -> str:
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", out), patch("sys.stderr", StringIO()):
            try:
                vxl_cli.dispatch(vxl_cli.build_parser().parse_args(argv))
            except SystemExit as e:
                self.last_exit = e.code
        return out.getvalue()

    def test_books_the_next_clear_time_and_prints_warnings(self) -> None:
        client = _FakeSlotClient()
        out = self.run_cli(["slot", "book", "--env", "production", "--title", "api@3f2a91c", "--at", "next", "--minutes", "20"], client)
        self.assertEqual(client.calls[0], ("book", "production", "api@3f2a91c", {"starts_at": "next", "minutes": 20, "repository": None, "ref": None, "note": None}))
        self.assertIn("Booked production", out)
        self.assertIn("It overlaps Sam's slot", out)

    def test_prints_only_the_id_for_a_later_step(self) -> None:
        self.assertEqual(self.run_cli(["slot", "book", "--env", "production", "--title", "x", "--id-only"], _FakeSlotClient()).strip(), "slot1")

    def test_status_exits_by_the_slot_rule(self) -> None:
        self.last_exit = None
        self.run_cli(["slot", "status", "--env", "production"], _FakeSlotClient([{"mayDeployNow": False, "message": "no slot"}]))
        self.assertEqual(self.last_exit, vxl_cli.EXIT_COMMAND_FAILED)
        self.run_cli(["slot", "status", "--env", "production"], _FakeSlotClient([{"mayDeployNow": True, "message": "open"}]))
        self.assertEqual(self.last_exit, vxl_cli.EXIT_OK)

    def test_waits_until_the_slot_opens_and_gives_up_at_the_timeout(self) -> None:
        client = _FakeSlotClient([{"mayDeployNow": False, "message": "opens at 10:15"}, {"mayDeployNow": True, "message": "Your slot is open"}])
        with patch.object(vxl_cli.time, "sleep") as sleep:
            out = self.run_cli(["slot", "wait", "--env", "production", "--every", "5"], client)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_OK)
        self.assertIn("Your slot is open", out)
        sleep.assert_called_once_with(5)
        never = _FakeSlotClient([{"mayDeployNow": False, "message": "no"}] * 3)
        with patch.object(vxl_cli.time, "sleep"), patch.object(vxl_cli.time, "monotonic", side_effect=[0, 0, 100]):
            self.run_cli(["slot", "wait", "--env", "production", "--timeout", "1", "--every", "30"], never)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_COMMAND_FAILED)

    def test_changes_a_slot_in_place(self) -> None:
        client = _FakeSlotClient()
        out = self.run_cli(["slot", "change", "slot1", "--minutes", "45", "--title", "api@def"], client)
        self.assertIn("Changed slot1: 2026-12-09T10:30:00Z to 2026-12-09T11:15:00Z.", out)
        self.assertIn("Note: It overlaps Sam's slot", out)
        self.assertEqual(client.calls, [("change", "slot1", {"title": "api@def", "minutes": 45})])

    def test_change_with_nothing_to_change_calls_nothing(self) -> None:
        client = _FakeSlotClient()
        self.run_cli(["slot", "change", "slot1"], client)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_COMMAND_FAILED)
        self.assertEqual(client.calls, [])

    def test_done_ends_the_slot(self) -> None:
        client = _FakeSlotClient()
        self.assertIn("Ended slot1. 12 minutes given back.", self.run_cli(["slot", "done", "slot1"], client))
        self.assertEqual(client.calls, [("end", "slot1")])

    def test_cancels_by_id(self) -> None:
        client = _FakeSlotClient()
        self.assertIn("Cancelled slot1", self.run_cli(["slot", "cancel", "slot1"], client))
        self.assertEqual(client.calls, [("cancel", "slot1")])


class _FakeLaneClient:
    def __init__(self, answers: Optional[List[Dict[str, Any]]] = None) -> None:
        self.calls: List[Any] = []
        self.answers = answers or []

    def claim_deploy_lane(self, environment: str, run_key: str, repository: str, **options: Any) -> Dict[str, Any]:
        self.calls.append(("claim", environment, run_key, repository, options))
        return {"ok": True, "data": self.answers.pop(0) if self.answers else {"status": "go", "message": "Production is yours."}}

    def finish_deploy_lane(self, environment: str, run_key: str, result: Optional[str] = None) -> Dict[str, Any]:
        self.calls.append(("finish", environment, run_key, result))
        return {"ok": True, "data": {"ended": 1}}

    def get_deploy_lane(self, environment: str) -> Dict[str, Any]:
        return {"ok": True, "data": {"sentence": "Dana is deploying acme/web@main (4 min).", "waiting": [{"actor": "Sam", "repository": "acme/api", "ref": "main", "minutes": 2, "yours": True}]}}


class TestLaneCommand(unittest.TestCase):
    def run_cli(self, argv: List[str], client: _FakeLaneClient) -> str:
        self.last_exit = None
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", out), patch("sys.stderr", StringIO()):
            try:
                vxl_cli.dispatch(vxl_cli.build_parser().parse_args(argv))
            except SystemExit as e:
                self.last_exit = e.code
        return out.getvalue()

    def test_waits_in_line_with_the_same_run_key_until_its_turn(self) -> None:
        client = _FakeLaneClient([{"status": "wait", "message": "You're 2nd in line."}, {"status": "go", "message": "Production is yours."}])
        with patch.object(vxl_cli.time, "sleep") as sleep:
            out = self.run_cli(["lane", "wait", "--env", "production", "--run", "jenkins-442", "--repository", "acme/api", "--rollback", "--every", "10"], client)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_OK)
        self.assertIn("Production is yours.", out)
        sleep.assert_called_once_with(10)
        self.assertEqual(client.calls[0], ("claim", "production", "jenkins-442", "acme/api", {"ref": None, "commit": None, "rollback": True}))
        self.assertEqual(client.calls[1][2], "jenkins-442")

    def test_gives_up_at_the_timeout(self) -> None:
        client = _FakeLaneClient([{"status": "wait", "message": "1st in line"}] * 3)
        with patch.object(vxl_cli.time, "sleep"), patch.object(vxl_cli.time, "monotonic", side_effect=[0, 0, 100]):
            self.run_cli(["lane", "wait", "--env", "production", "--run", "r", "--repository", "a", "--timeout", "1", "--every", "30"], client)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_COMMAND_FAILED)

    def test_done_frees_the_lane_and_status_lists_the_line(self) -> None:
        client = _FakeLaneClient()
        self.assertIn("production is free", self.run_cli(["lane", "done", "--env", "production", "--run", "r", "--result", "failed"], client))
        self.assertEqual(client.calls, [("finish", "production", "r", "failed")])
        out = self.run_cli(["lane", "status", "--env", "production"], client)
        self.assertIn("Dana is deploying", out)
        self.assertIn("1. Sam  acme/api@main  waiting 2 min  (yours)", out)


class _FakeDeployClient:
    def __init__(self, statuses: List[Dict[str, Any]]) -> None:
        self.statuses = statuses
        self.calls: List[Any] = []

    def create_deployment(self, repository: str, environment: str, idempotency_key: str, **options: Any) -> Dict[str, Any]:
        self.calls.append((repository, environment, idempotency_key, options))
        return {"ok": True, "data": {"dispatched": True, "execution": {"id": "x1", "status": "queued"}}}

    def get_deployment(self, deployment_id: str) -> Dict[str, Any]:
        return {"ok": True, "data": self.statuses.pop(0)}


class DeployCliTests(unittest.TestCase):
    def _run(self, argv: list, client: _FakeDeployClient) -> int:
        args = vxl_cli.build_parser().parse_args(argv)
        with patch.object(vxl_cli, "make_client", return_value=client), patch.object(vxl_cli.time, "sleep"), patch("sys.stdout", new_callable=StringIO):
            with self.assertRaises(SystemExit) as cm:
                vxl_cli.dispatch(args)
        return int(cm.exception.code or 0)

    def test_dispatches_with_idempotency_key(self) -> None:
        client = _FakeDeployClient([])
        code = self._run(["deploy", "--repo", "acme/api", "--env", "production", "--ref", "v1.2.3", "--ref-kind", "tag", "--idempotency-key", "ci-run-42"], client)
        self.assertEqual(code, vxl_cli.EXIT_OK)
        self.assertEqual(client.calls, [("acme/api", "production", "ci-run-42", {"ref": "v1.2.3", "refKind": "tag"})])

    def test_promotes_from_an_earlier_deployment(self) -> None:
        client = _FakeDeployClient([])
        self._run(["deploy", "--repo", "acme/api", "--env", "production", "--idempotency-key", "ci-run-43", "--promoted-from", "dep_1"], client)
        self.assertEqual(client.calls[0][3], {"ref": "main", "refKind": "branch", "promotedFromExecutionId": "dep_1"})

    def test_deploy_token_prints_only_the_token(self) -> None:
        class _TokenClient:
            calls: list = []
            def get_deploy_credentials(self, environment: str, **kw: Any) -> Dict[str, Any]:
                self.calls.append((environment, kw))
                return {"ok": True, "data": {"token": "h.p.s", "subject": "org:o:env:production"}}
        client = _TokenClient()
        args = vxl_cli.build_parser().parse_args(["deploy-token", "--env", "production", "--workflow-run-id", "77"])
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", new_callable=StringIO) as out:
            with self.assertRaises(SystemExit):
                vxl_cli.dispatch(args)
        self.assertEqual(out.getvalue().strip(), "h.p.s")
        self.assertEqual(client.calls, [("production", {"audience": None, "deployment_id": None, "workflow_run_id": "77"})])

    def test_wait_exits_one_on_failed_deploy_and_zero_on_success(self) -> None:
        failed = _FakeDeployClient([{"status": "in_progress"}, {"status": "completed", "conclusion": "failure"}])
        self.assertEqual(self._run(["deploy", "--repo", "acme/api", "--env", "production", "--idempotency-key", "ci-run-42", "--wait"], failed), vxl_cli.EXIT_COMMAND_FAILED)
        ok = _FakeDeployClient([{"status": "completed", "conclusion": "success"}])
        self.assertEqual(self._run(["deploy", "--repo", "acme/api", "--env", "production", "--idempotency-key", "ci-run-42", "--wait"], ok), vxl_cli.EXIT_OK)


# ============================ RS04 / SC03 ============================


class DeployIdempotencyKeyTests(unittest.TestCase):
    def test_short_key_is_refused_locally_with_a_clear_message(self) -> None:
        client = _FakeDeployClient([])
        args = vxl_cli.build_parser().parse_args(["deploy", "--repo", "acme/api", "--env", "production", "--idempotency-key", "ci-1"])
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stderr", new_callable=StringIO) as err:
            with self.assertRaises(SystemExit) as cm:
                vxl_cli.dispatch(args)
        self.assertEqual(cm.exception.code, vxl_cli.EXIT_BAD_INVOCATION)
        self.assertIn("8 to 200 characters (got 4)", err.getvalue())
        self.assertEqual(client.calls, [])


class _FakeAuditClient:
    def __init__(self, pages: List[Dict[str, Any]]) -> None:
        self.pages = pages
        self.calls: List[Any] = []

    def list_audit_events(self, cursor: Optional[str] = None, since: Optional[str] = None, limit: int = 1000) -> Dict[str, Any]:
        self.calls.append((cursor, since))
        return self.pages.pop(0)


_EVENT = {"id": "e1", "occurredAt": "2026-11-02T10:00:00.000Z", "action": "members.invite", "outcome": "success", "actorKind": "user", "actorUserId": "u1", "entityRef": "=cmd|' /C calc'!A0", "correlationId": "c1", "source": "live", "errorCode": None}


class AuditExportTests(unittest.TestCase):
    def _run(self, argv: list, client: Any) -> tuple:
        args = vxl_cli.build_parser().parse_args(argv)
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", new_callable=StringIO) as out, patch("sys.stderr", new_callable=StringIO) as err:
            with self.assertRaises(SystemExit) as cm:
                vxl_cli.dispatch(args)
        return int(cm.exception.code or 0), out.getvalue(), err.getvalue()

    def test_pages_through_the_cursor_and_writes_csv_with_formula_cells_escaped(self) -> None:
        client = _FakeAuditClient([
            {"ok": True, "events": [_EVENT], "nextCursor": "cur1", "hasMore": True},
            {"ok": True, "events": [{**_EVENT, "id": "e2", "entityRef": "release:r1"}], "nextCursor": "cur2", "hasMore": False},
        ])
        code, out, _ = self._run(["audit", "export", "--format", "csv", "--since", "2026-11-01"], client)
        self.assertEqual(code, vxl_cli.EXIT_OK)
        self.assertEqual(client.calls, [(None, "2026-11-01"), ("cur1", None)])
        lines = out.split("\r\n")
        self.assertEqual(lines[0], ",".join(vxl_cli.AUDIT_EXPORT_COLUMNS))
        self.assertIn("'=cmd|' /C calc'!A0", lines[1])
        self.assertTrue(lines[2].endswith(",e2"))

    def test_ndjson_to_a_file(self) -> None:
        import json as _json
        import tempfile
        client = _FakeAuditClient([{"ok": True, "events": [_EVENT], "nextCursor": "c", "hasMore": False}])
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "audit.ndjson")
            code, out, err = self._run(["audit", "export", "--format", "ndjson", "--out", path], client)
            with open(path, encoding="utf-8") as f:
                rows = [_json.loads(line) for line in f if line.strip()]
        self.assertEqual(code, vxl_cli.EXIT_OK)
        self.assertEqual(out, "")
        self.assertIn("Wrote 1 audit events", err)
        self.assertEqual(rows[0]["action"], "members.invite")
        self.assertEqual(list(rows[0].keys()), vxl_cli.AUDIT_EXPORT_COLUMNS)

    def test_rejects_a_bad_since(self) -> None:
        code, _, err = self._run(["audit", "export", "--since", "last tuesday"], _FakeAuditClient([]))
        self.assertEqual(code, vxl_cli.EXIT_BAD_INVOCATION)
        self.assertIn("ISO 8601", err)


class _FakeEvidenceClient:
    def __init__(self, data: Dict[str, Any]) -> None:
        self.data = data
        self.calls: List[Any] = []

    def get_release_evidence(self, environment: str, commit: Optional[str] = None) -> Dict[str, Any]:
        self.calls.append((environment, commit))
        return {"ok": True, "data": self.data}


_GOOD = {
    "environment": "production", "commit": "a" * 40,
    "deployment": {"repository": "acme/api", "ref": "main", "status": "completed", "conclusion": "success"},
    "buildOnce": {"status": "recorded", "digest": "sha256:" + "b" * 64, "signed": True},
    "sbom": {"status": "ready", "added": 2, "removed": 1, "changed": 0},
    "provenance": {"status": "verified", "signer": "acme/api/.github/workflows/build.yml", "slsa": True},
    "branchPolicy": {"status": "enforced"},
}


class VerifyTests(unittest.TestCase):
    _run = AuditExportTests._run

    def test_prints_evidence_and_exits_zero_when_recorded(self) -> None:
        client = _FakeEvidenceClient(_GOOD)
        code, out, _ = self._run(["verify", "--env", "production", "--commit", "A" * 40], client)
        self.assertEqual(code, vxl_cli.EXIT_OK)
        self.assertEqual(client.calls, [("production", "a" * 40)])
        for text in ("sha256:" + "b" * 64, "2 added, 1 removed", "verified", "SLSA", "Branch policy:  enforced"):
            self.assertIn(text, out)

    def test_exits_one_when_digest_missing_or_provenance_failed(self) -> None:
        missing = {**_GOOD, "buildOnce": {"status": "missing", "digest": None}}
        code, out, _ = self._run(["verify", "--env", "production"], _FakeEvidenceClient(missing))
        self.assertEqual(code, vxl_cli.EXIT_COMMAND_FAILED)
        self.assertIn("no build-once image digest", out)
        failed = {**_GOOD, "provenance": {"status": "failed", "reason": "artifact_signature_required"}}
        code, out, _ = self._run(["--json", "verify", "--env", "production"], _FakeEvidenceClient(failed))
        self.assertEqual(code, vxl_cli.EXIT_COMMAND_FAILED)
        self.assertIn('"verified": false', out)

    def test_rejects_a_short_commit(self) -> None:
        code, _, err = self._run(["verify", "--env", "production", "--commit", "abc123"], _FakeEvidenceClient(_GOOD))
        self.assertEqual(code, vxl_cli.EXIT_BAD_INVOCATION)
        self.assertIn("40-character", err)



# ============================ agent guard hook ============================


class GuardClassificationTests(unittest.TestCase):
    def kind(self, command: str) -> Optional[str]:
        result = vxl_cli.classify_shell_command(command)
        return result["actionKind"] if result else None

    def test_harmless_commands_pass(self) -> None:
        for command in ["ls -la", "git status", "npm test", "terraform plan", "kubectl get pods -n prod",
                        "aws s3 ls", "aws ec2 describe-instances", "git push origin feature/x", "helm list", "psql -c 'select 1'", ""]:
            self.assertIsNone(vxl_cli.classify_shell_command(command), command)

    def test_risky_commands_are_classified(self) -> None:
        cases = {
            "terraform apply -auto-approve": "infra_change",
            "terraform destroy": "delete_resource",
            "kubectl apply -f deploy.yaml": "deploy",
            "kubectl delete ns payments": "delete_resource",
            "helm upgrade web ./chart": "deploy",
            "aws ec2 terminate-instances --instance-ids i-1": "delete_resource",
            "aws secretsmanager " + "get-secret-value --secret-id db": "secret_access",
            "aws iam attach-role-policy --role-name x --policy-arn y": "infra_change",
            "gcloud run deploy api --region us-central1": "deploy",
            "az group delete -n rg-prod": "delete_resource",
            "git push --force origin main": "delete_resource",
            "git push origin main": "merge",
            "npm publish": "deploy",
            "docker push ghcr.io/acme/web:1": "deploy",
            "npx prisma migrate deploy": "data_migration",
            "psql $DATABASE_URL -c 'DROP TABLE users'": "data_migration",
            "vercel --prod": "deploy",
            "sudo AWS_PROFILE=prod /usr/local/bin/terraform apply": "infra_change",
        }
        for command, expected in cases.items():
            self.assertEqual(self.kind(command), expected, command)

    def test_compound_command_takes_the_riskiest_part(self) -> None:
        self.assertEqual(self.kind("npm run build && kubectl delete deploy web && echo done"), "delete_resource")

    def test_environment_is_guessed_from_the_command(self) -> None:
        self.assertEqual(vxl_cli.classify_shell_command("kubectl --context prod-eu apply -f x.yaml")["environment"], "production")
        self.assertEqual(vxl_cli.classify_shell_command("helm upgrade web ./chart -n staging")["environment"], "staging")
        self.assertEqual(vxl_cli.classify_shell_command("terraform apply")["environment"], "unknown")

    def test_secrets_are_redacted_before_they_are_shown(self) -> None:
        shown = vxl_cli.redact_command("psql postgres://app:hunter2@db/prod -c 'DROP TABLE x' PGPASSWORD=abc --token ghp_abcdefghijklmnop AKIAABCDEFGHIJKLMNOP")
        for secret in ("hunter2", "=abc", "ghp_abcdefghijklmnop", "AKIAABCDEFGHIJKLMNOP"):
            self.assertNotIn(secret, shown)

    def test_hook_config_shapes(self) -> None:
        claude = vxl_cli.guard_hook_config("claude-code", "closed", program="vxl")
        self.assertEqual(claude["hooks"]["PreToolUse"][0]["matcher"], "Bash")
        self.assertEqual(claude["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "vxl guard --for claude-code")
        cursor = vxl_cli.guard_hook_config("cursor", "open", program="vxl")
        self.assertEqual(cursor["hooks"]["beforeShellExecution"][0]["command"], "vxl guard --for cursor --on-error open")
        self.assertNotIn("failClosed", cursor["hooks"]["beforeShellExecution"][0])
        self.assertEqual(claude["hooks"]["PreToolUse"][0]["hooks"][0]["onFailure"], "block")
        self.assertTrue(vxl_cli.guard_hook_config("claude-code", "closed")["hooks"]["PreToolUse"][0]["hooks"][0]["command"].endswith("vxl_cli.py guard --for claude-code"))


class GuardHookTests(unittest.TestCase):
    def setUp(self) -> None:
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.state_path = os.path.join(self.tmp.name, "guard.json")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_guard(self, payload: Dict[str, Any], argv: List[str], client: Any = None, env: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
        import json
        out = StringIO()
        with patch.object(sys, "stdin", StringIO(json.dumps(payload))), patch.object(sys, "stdout", out), \
             patch.object(sys, "stderr", StringIO()), patch.dict(os.environ, {"VXL_GUARD_STATE": self.state_path, **(env or {})}, clear=True), \
             patch.object(vxl_cli, "VisionXIXLabs", lambda **_: client):
            with self.assertRaises(SystemExit) as exit_info:
                vxl_cli.main(argv)
        self.assertEqual(exit_info.exception.code, 0)
        text = out.getvalue().strip()
        return json.loads(text) if text else {}

    def fake(self, request: Dict[str, Any]) -> Any:
        class Fake:
            calls: List[Dict[str, Any]] = []

            reads: List[str] = []

            def request_agent_approval(self, **kwargs: Any) -> Dict[str, Any]:
                Fake.calls.append(kwargs)
                return {"request": request}

            def get_agent_approval(self, request_id: str) -> Dict[str, Any]:
                Fake.reads.append(request_id)
                return {"request": request}
        return Fake()

    def test_requests_name_the_agent_that_sent_them(self) -> None:
        waiting = {"id": "req_n", "status": "pending", "mayProceed": False, "reason": "awaiting_approval", "riskLevel": "high"}
        for target, name, payload in [
            ("claude-code", "Claude Code", {"tool_name": "Bash", "tool_input": {"command": "terraform apply"}, "cwd": "/w/infra"}),
            ("cursor", "Cursor", {"hook_event_name": "beforeShellExecution", "command": "terraform apply", "cwd": "/w/infra-c"}),
            ("copilot", "GitHub Copilot", {"toolName": "bash", "toolArgs": {"command": "terraform apply"}, "cwd": "/w/infra-p"}),
        ]:
            client = self.fake(waiting)
            type(client).calls = []
            self.run_guard(payload, ["guard", "--for", target], client=client, env={"VXL_API_KEY": "vxlk_live_test"})
            self.assertEqual(type(client).calls[-1]["agent_name"], name)
        client = self.fake(waiting)
        type(client).calls = []
        self.run_guard({"tool_name": "Bash", "tool_input": {"command": "terraform apply"}, "cwd": "/w/bot"}, ["guard", "--agent", "infra-bot"], client=client, env={"VXL_API_KEY": "vxlk_live_test"})
        self.assertEqual(type(client).calls[-1]["agent_name"], "infra-bot")

    def test_the_approved_request_is_read_back_and_used_once(self) -> None:
        payload = {"tool_name": "Bash", "tool_input": {"command": "terraform apply"}, "cwd": "/w/infra"}
        waiting = {"id": "req_9", "status": "pending", "mayProceed": False, "reason": "awaiting_approval", "riskLevel": "high"}
        client = self.fake(waiting)
        self.assertEqual(self.run_guard(payload, ["guard"], client, {"VXL_API_KEY": "k"})["hookSpecificOutput"]["permissionDecision"], "deny")
        waiting.update(status="approved", mayProceed=True, reason="approved")
        self.assertEqual(self.run_guard(payload, ["guard"], client, {"VXL_API_KEY": "k"}), {})
        self.assertEqual(type(client).reads, ["req_9"])
        self.assertEqual(len(type(client).calls), 1)
        # Used once: the next run asks V19 again instead of reusing the approval.
        self.run_guard(payload, ["guard"], client, {"VXL_API_KEY": "k"})
        self.assertEqual(len(type(client).calls), 2)

    def test_harmless_command_passes_without_calling_v19(self) -> None:
        self.assertEqual(self.run_guard({"tool_name": "Bash", "tool_input": {"command": "ls"}}, ["guard"]), {})

    def test_waiting_approval_denies_with_the_request_id(self) -> None:
        client = self.fake({"id": "req_1", "mayProceed": False, "reason": "awaiting_approval", "riskLevel": "high"})
        reply = self.run_guard({"tool_name": "Bash", "tool_input": {"command": "terraform apply"}, "cwd": "/w/infra"}, ["guard"], client, {"VXL_API_KEY": "k"})
        output = reply["hookSpecificOutput"]
        self.assertEqual(output["permissionDecision"], "deny")
        self.assertIn("req_1", output["permissionDecisionReason"])
        self.assertEqual(type(client).calls[-1]["target"], "infra")

    def test_approved_command_passes(self) -> None:
        client = self.fake({"id": "req_1", "mayProceed": True, "reason": "approved"})
        self.assertEqual(self.run_guard({"tool_name": "Bash", "tool_input": {"command": "terraform apply"}}, ["guard"], client, {"VXL_API_KEY": "k"}), {})

    def test_missing_key_fails_closed_by_default_and_open_when_asked(self) -> None:
        closed = self.run_guard({"tool_name": "Bash", "tool_input": {"command": "kubectl delete ns x"}}, ["guard"])
        self.assertEqual(closed["hookSpecificOutput"]["permissionDecision"], "deny")
        self.assertEqual(self.run_guard({"tool_name": "Bash", "tool_input": {"command": "kubectl delete ns x"}}, ["guard", "--on-error", "open"]), {})

    def test_network_error_fails_closed(self) -> None:
        class Down:
            def request_agent_approval(self, **_: Any) -> Dict[str, Any]:
                raise OSError("connection refused")
        reply = self.run_guard({"tool_name": "Bash", "tool_input": {"command": "helm upgrade web ."}}, ["guard"], Down(), {"VXL_API_KEY": "k"})
        self.assertEqual(reply["hookSpecificOutput"]["permissionDecision"], "deny")

    def test_cursor_answers_in_its_own_format(self) -> None:
        client = self.fake({"id": "req_2", "mayProceed": False, "reason": "denied_by_policy", "policyReasons": ["Deleting production resources is never approvable"]})
        reply = self.run_guard({"command": "kubectl delete ns payments --context prod", "cwd": "/w/app"}, ["guard", "--for", "cursor"], client, {"VXL_API_KEY": "k"})
        self.assertEqual(reply["permission"], "deny")
        self.assertIn("never approvable", reply["agentMessage"])
        self.assertEqual(self.run_guard({"command": "ls"}, ["guard", "--for", "cursor"]), {"continue": True})

    def test_copilot_reads_tool_args_and_answers_in_its_own_format(self) -> None:
        client = self.fake({"id": "req_3", "mayProceed": False, "reason": "awaiting_approval", "riskLevel": "high"})
        # Copilot CLI's documented preToolUse payload; toolArgs may be an object or a JSON string.
        for args in ({"command": "terraform apply -auto-approve"}, '{"command": "terraform apply -auto-approve"}'):
            payload = {"sessionId": "s1", "timestamp": 1764777600000, "cwd": "/w/infra", "toolName": "bash", "toolArgs": args}
            reply = self.run_guard(payload, ["guard", "--for", "copilot"], client, {"VXL_API_KEY": "k"})
            self.assertEqual(reply["permissionDecision"], "deny")
            self.assertIn("req_3", reply["permissionDecisionReason"])
            self.assertEqual(type(client).calls[-1]["target"], "infra")
            self.assertEqual(type(client).calls[-1]["action_kind"], "infra_change")

    def test_copilot_passes_harmless_commands_and_other_tools_silently(self) -> None:
        # No output means no decision: Copilot's own permission rules apply.
        self.assertEqual(self.run_guard({"toolName": "bash", "toolArgs": {"command": "npm test"}}, ["guard", "--for", "copilot"]), {})
        self.assertEqual(self.run_guard({"toolName": "edit", "toolArgs": {"path": "main.tf"}}, ["guard", "--for", "copilot"]), {})

    def test_copilot_approved_command_passes_and_missing_key_blocks(self) -> None:
        client = self.fake({"id": "req_4", "mayProceed": True, "reason": "approved"})
        payload = {"toolName": "bash", "toolArgs": {"command": "helm upgrade web ./chart --kube-context prod"}}
        self.assertEqual(self.run_guard(payload, ["guard", "--for", "copilot"], client, {"VXL_API_KEY": "k"}), {})
        self.assertEqual(self.run_guard(payload, ["guard", "--for", "copilot"])["permissionDecision"], "deny")

    def test_copilot_config_is_a_preToolUse_command_hook_for_bash(self) -> None:
        config = vxl_cli.guard_hook_config("copilot", "closed", program="vxl")
        self.assertEqual(config["version"], 1)
        entry = config["hooks"]["preToolUse"][0]
        self.assertEqual(entry, {"type": "command", "matcher": "bash", "bash": "vxl guard --for copilot", "timeoutSec": 30})
        self.assertEqual(vxl_cli.guard_hook_config("copilot", "open", program="vxl")["hooks"]["preToolUse"][0]["bash"], "vxl guard --for copilot --on-error open")

    def test_guard_answers_before_the_hook_timeout(self) -> None:
        # Hook timeouts let the command through, so the guard's own deadline must be shorter.
        self.assertLess(vxl_cli.GUARD_DEADLINE_SECONDS, vxl_cli.guard_hook_config("copilot", "closed", program="vxl")["hooks"]["preToolUse"][0]["timeoutSec"])
        self.assertLessEqual(2 * vxl_cli.GUARD_REQUEST_TIMEOUT_SECONDS, vxl_cli.GUARD_DEADLINE_SECONDS)


# ============================ guard failure handling (AG07, AG04, EN03, AG01) ============================


class _Raises:
    """A fake V19 client whose every call raises the given error."""

    def __init__(self, error: BaseException) -> None:
        self.error = error

    def request_agent_approval(self, **_: Any) -> Dict[str, Any]:
        raise self.error

    def get_agent_approval(self, _request_id: str) -> Dict[str, Any]:
        raise self.error


class _FakeResponse:
    def __init__(self, body: bytes, status: int = 200) -> None:
        self.body, self.status = body, status

    def read(self) -> bytes:
        return self.body

    def __enter__(self) -> "_FakeResponse":
        return self

    def __exit__(self, *_: Any) -> None:
        return None


class SdkResponseTests(unittest.TestCase):
    def client(self) -> Any:
        import visionxixlabs
        return visionxixlabs.VisionXIXLabs(api_key="k", base_url="https://v19.invalid")

    def test_non_json_200_raises_api_error(self) -> None:
        # AG07: a captive portal or proxy page answering 200 must not crash with JSONDecodeError.
        with patch("urllib.request.urlopen", return_value=_FakeResponse(b"<html>Sign in to Wi-Fi</html>")):
            with self.assertRaises(VXLApiError) as ctx:
                self.client().whoami()
        self.assertEqual(ctx.exception.status, 200)
        self.assertEqual(ctx.exception.code, "invalid_response")

    def test_json_error_keeps_the_server_message(self) -> None:
        import io
        import urllib.error
        from email.message import Message
        body = b'{"ok":false,"error":"malformed_token","message":"The API key is not valid."}'
        err = urllib.error.HTTPError("https://v19.invalid/x", 401, "Unauthorized", Message(), io.BytesIO(body))
        with patch("urllib.request.urlopen", side_effect=err):
            with self.assertRaises(VXLApiError) as ctx:
                self.client().whoami()
        self.assertEqual(ctx.exception.code, "malformed_token")
        self.assertEqual(ctx.exception.server_message, "The API key is not valid.")


class GuardFailureTests(unittest.TestCase):
    setUp = GuardHookTests.setUp
    tearDown = GuardHookTests.tearDown
    run_guard = GuardHookTests.run_guard
    payload = {"tool_name": "Bash", "tool_input": {"command": "terraform destroy"}}

    def reason(self, client: Any, argv: Optional[List[str]] = None) -> Optional[str]:
        reply = self.run_guard(self.payload, argv or ["guard"], client, {"VXL_API_KEY": "k"})
        if not reply:
            return None
        output = reply["hookSpecificOutput"]
        self.assertEqual(output["permissionDecision"], "deny")
        return str(output["permissionDecisionReason"])

    def assert_plain(self, text: str) -> None:
        for leak in ("malformed_token", "invalid_response", "Errno", "<urlopen", "Traceback", "<html", "Fix the connection"):
            self.assertNotIn(leak, text)

    def test_non_json_answer_blocks_instead_of_crashing(self) -> None:
        # AG07: exit 0 with a deny, not exit 1 with a traceback. Uses the real SDK client.
        import json as _json
        out = StringIO()
        with patch("urllib.request.urlopen", return_value=_FakeResponse(b"<html>captive portal</html>")), \
             patch.object(sys, "stdin", StringIO(_json.dumps(self.payload))), patch.object(sys, "stdout", out), \
             patch.object(sys, "stderr", StringIO()), \
             patch.dict(os.environ, {"VXL_GUARD_STATE": self.state_path, "VXL_API_KEY": "k"}, clear=True):
            with self.assertRaises(SystemExit) as ctx:
                vxl_cli.main(["guard"])
        self.assertEqual(ctx.exception.code, 0)
        reason = _json.loads(out.getvalue())["hookSpecificOutput"]["permissionDecisionReason"]
        self.assertEqual(reason, vxl_cli.GUARD_UNREACHABLE)

    def test_unexpected_error_fails_closed_unless_open(self) -> None:
        self.assertEqual(self.reason(_Raises(ValueError("boom"))), vxl_cli.GUARD_UNEXPECTED)
        self.assertIsNone(self.reason(_Raises(ValueError("boom")), ["guard", "--on-error", "open"]))

    def test_refused_key_blocks_even_with_on_error_open(self) -> None:
        # AG04: a bad or revoked key is not "unreachable".
        for status in (401, 403):
            error = VXLApiError(status, "malformed_token", '{"ok":false,"error":"malformed_token"}')
            for argv in (["guard"], ["guard", "--on-error", "open"]):
                reason = self.reason(_Raises(error), argv) or ""
                self.assertIn("V19 refused the API key (it may be revoked or mistyped). Check VXL_API_KEY", reason)
                self.assert_plain(reason)

    def test_other_client_errors_block_even_with_on_error_open(self) -> None:
        reason = self.reason(_Raises(VXLApiError(429, "quota_exhausted", "x")), ["guard", "--on-error", "open"]) or ""
        self.assertIn("HTTP 429", reason)
        self.assert_plain(reason)

    def test_unreachable_is_plain_and_open_lets_it_through(self) -> None:
        # EN03: no Python reprs or codes in the reason.
        for error in (OSError("<urlopen error [Errno 61] Connection refused>"), VXLApiError(503, "unavailable", "down")):
            self.assertEqual(self.reason(_Raises(error)), vxl_cli.GUARD_UNREACHABLE)
            self.assertIsNone(self.reason(_Raises(error), ["guard", "--on-error", "open"]))

    def test_missing_key_message_is_plain(self) -> None:
        reply = self.run_guard(self.payload, ["guard"])
        self.assertEqual(reply["hookSpecificOutput"]["permissionDecisionReason"], vxl_cli.GUARD_NO_KEY)


class GuardForcePushTests(unittest.TestCase):
    def kind(self, command: str) -> Optional[str]:
        result = vxl_cli.classify_shell_command(command)
        return result["actionKind"] if result else None

    def test_force_push_to_a_default_branch_is_the_riskiest_kind(self) -> None:
        # AG01: was run_command, the lowest risk.
        for command in ("git push --force origin main", "git push -f origin master", "git push origin +main",
                        "git push --force-with-lease origin HEAD:refs/heads/main", "git push origin --delete main",
                        "git push origin :production"):
            self.assertEqual(self.kind(command), "delete_resource", command)
        self.assertEqual(vxl_cli._RISK_ORDER[0], "delete_resource")

    def test_other_pushes_keep_their_kinds(self) -> None:
        self.assertEqual(self.kind("git push --force origin feature/x"), "run_command")
        self.assertEqual(self.kind("git push origin main"), "merge")
        self.assertEqual(self.kind("git push origin HEAD:refs/heads/main"), "merge")
        self.assertIsNone(self.kind("git push origin feature/x"))


class ApiErrorMessageTests(unittest.TestCase):
    def stderr_for(self, error: BaseException) -> str:
        def boom() -> Dict[str, Any]:
            raise error
        err = StringIO()
        with patch("sys.stderr", err), self.assertRaises(SystemExit):
            vxl_cli.handle_api_call(boom)
        return err.getvalue()

    def test_html_body_is_never_printed(self) -> None:
        html = "<!DOCTYPE html><html>" + "x" * 95000 + "</html>"
        text = self.stderr_for(VXLApiError(404, "http_error", html))
        self.assertNotIn("<html", text)
        self.assertLess(len(text), 200)
        self.assertIn("HTTP 404", text)

    def test_401_is_a_plain_sentence(self) -> None:
        text = self.stderr_for(VXLApiError(401, "malformed_token", '{"ok":false,"error":"malformed_token"}'))
        self.assertIn(vxl_cli.API_KEY_REFUSED, text)
        self.assertNotIn("malformed_token", text)
        self.assertNotIn('{"ok"', text)

    def test_json_message_is_a_short_snippet(self) -> None:
        text = self.stderr_for(VXLApiError(400, "bad", "m", server_message="Environment must be one of production, staging. " * 10))
        self.assertIn("V19 said: Environment must be", text)
        self.assertLess(len(text), 300)

    def test_network_error_has_no_python_repr(self) -> None:
        text = self.stderr_for(OSError("<urlopen error [Errno 61] Connection refused>"))
        self.assertNotIn("Errno", text)
        self.assertIn("could not be reached", text)


class GuardConfigExecutableTests(unittest.TestCase):
    def run_config(self, executable: bool) -> str:
        err = StringIO()
        with patch.object(sys, "stdout", StringIO()), patch.object(sys, "stderr", err), \
             patch.object(vxl_cli.os, "access", lambda *_: executable), self.assertRaises(SystemExit):
            vxl_cli.main(["guard", "config", "--for", "claude-code"])
        return err.getvalue()

    def test_warns_with_the_chmod_command_when_not_executable(self) -> None:
        text = self.run_config(False)
        self.assertIn("chmod +x", text)
        self.assertEqual(len(text.strip().splitlines()), 1)
        self.assertEqual(self.run_config(True), "")

    def test_script_is_executable_in_the_checkout(self) -> None:
        self.assertTrue(os.access(os.path.join(_HERE, "..", "vxl_cli.py"), os.X_OK))


# ============================ host deploy packing ============================


class HostDeployPackTests(unittest.TestCase):
    def test_pack_leaves_out_secrets_dependencies_and_ignored_files(self) -> None:
        import gzip
        import io
        import tarfile
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            def write(rel: str, text: str = "x") -> None:
                path = os.path.join(d, rel)
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "w") as f:
                    f.write(text)

            write("Dockerfile", "FROM scratch")
            write("src/app.js")
            write(".env")
            write(".env.local")
            write(".env.example")
            write("certs/server.key")
            write("node_modules/pkg/index.js")
            write("dist/out.js")
            write("notes.log")
            write(".gitignore", "dist/\n*.log\n")
            archive, included, skipped = vxl_cli.pack_folder(d)
            with tarfile.open(fileobj=io.BytesIO(gzip.decompress(archive))) as tar:
                names = sorted(tar.getnames())
            self.assertEqual(names, [".env.example", ".gitignore", "Dockerfile", "src/app.js"])
            self.assertEqual(included, 4)
            self.assertGreaterEqual(skipped, 5)
            # Deterministic: the same folder gives the same bytes.
            self.assertEqual(vxl_cli.pack_folder(d)[0], archive)

    def test_host_deploy_parses(self) -> None:
        args = vxl_cli.build_parser().parse_args(["host", "deploy", "site", "--app", "web", "-m", "try"])
        self.assertEqual((args.folder, args.app, args.message), ("site", "web", "try"))

    def test_host_canary_parses(self) -> None:
        status = vxl_cli.build_parser().parse_args(["host", "canary", "--app", "web"])
        self.assertEqual((status.action, status.app, status.env), (None, "web", None))
        act = vxl_cli.build_parser().parse_args(["host", "canary", "promote", "--app", "web", "--env", "production"])
        self.assertEqual((act.action, act.env), ("promote", "production"))
        with self.assertRaises(SystemExit):
            vxl_cli.build_parser().parse_args(["host", "canary", "skip", "--app", "web"])

    def test_host_canary_action_needs_env(self) -> None:
        args = vxl_cli.build_parser().parse_args(["host", "canary", "rollback", "--app", "web"])
        with self.assertRaises(SystemExit) as raised:
            vxl_cli.cmd_host_canary(args)
        self.assertNotEqual(raised.exception.code, 0)

    def test_host_read_commands_parse(self) -> None:
        parse = vxl_cli.build_parser().parse_args
        self.assertEqual(parse(["host", "apps"]).host_cmd, "apps")
        ls = parse(["host", "ls", "web", "--env", "production", "--limit", "5"])
        self.assertEqual((ls.app, ls.env, ls.limit), ("web", "production", 5))
        ins = parse(["host", "inspect", "web", "rel_1"])
        self.assertEqual((ins.app, ins.release), ("web", "rel_1"))
        logs = parse(["host", "logs", "web", "-f", "--requests", "--errors", "--find", "checkout"])
        self.assertEqual((logs.app, logs.follow, logs.requests, logs.errors, logs.find, logs.lines), ("web", True, True, True, "checkout", 100))

    def test_ago(self) -> None:
        now = 1_800_000_000.0
        iso = lambda secs: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now - secs))  # noqa: E731
        self.assertEqual(vxl_cli._ago(iso(30), now), "30s ago")
        self.assertEqual(vxl_cli._ago(iso(600), now), "10m ago")
        self.assertEqual(vxl_cli._ago(iso(7200), now), "2h ago")
        self.assertEqual(vxl_cli._ago(iso(3 * 86400), now), "3d ago")
        self.assertEqual(vxl_cli._ago(None, now), "-")
        self.assertEqual(vxl_cli._ago("not a time", now), "-")

    def test_log_line_formats(self) -> None:
        with patch.object(vxl_cli, "_color_enabled", return_value=False):
            runtime = vxl_cli._log_line("runtime", {"at": "2026-12-08T10:00:01.000Z", "environment": "Production", "level": "error", "text": "boom", "copy": 1})
            self.assertEqual(runtime, "2026-12-08 10:00:01  Production  ERROR  boom")
            req = vxl_cli._log_line("requests", {"at": "2026-12-08T10:00:01.000Z", "environment": "Staging", "method": "GET", "path": "/cart", "status": 502, "ms": 31})
            self.assertEqual(req, "2026-12-08 10:00:01  Staging  GET /cart  502  31 ms")

    def test_host_logs_follow_asks_after_the_cursor(self) -> None:
        calls: List[Optional[str]] = []
        answers = [
            {"data": {"lines": [{"id": "5", "at": "2026-12-08T10:00:00Z", "environment": "Production", "level": "info", "text": "started"}], "cursor": "9"}},
            {"data": {"lines": [{"id": "10", "at": "2026-12-08T09:59:00Z", "environment": "Production", "level": "error", "text": "late minute"}], "cursor": "10"}},
            {"data": {"lines": [], "cursor": "10"}},
        ]

        class FakeClient:
            def read_hosting_logs(self, app: str, kind: str, environment: Any, level: Any, status: Any, find: Any, after: Any, lines: Any) -> Dict[str, Any]:
                calls.append(after)
                return answers[len(calls) - 1]

        sleeps = {"n": 0}

        def fake_sleep(_secs: float) -> None:
            sleeps["n"] += 1
            if sleeps["n"] > 2:
                raise KeyboardInterrupt

        args = vxl_cli.build_parser().parse_args(["host", "logs", "web", "--follow"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli.time, "sleep", fake_sleep), \
                patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out), patch("sys.stderr", StringIO()):
            with self.assertRaises(SystemExit) as raised:
                vxl_cli.cmd_host_logs(args)
        self.assertEqual(raised.exception.code, 0)
        self.assertEqual(calls, [None, "9", "10"])
        self.assertIn("started", out.getvalue())
        self.assertIn("late minute", out.getvalue())

    def test_host_ls_prints_state_and_health(self) -> None:
        class FakeClient:
            def list_hosting_releases(self, app: str, env: Any, limit: Any) -> Dict[str, Any]:
                return {"data": {"releases": [
                    {"id": "r2", "environment": {"name": "Production"}, "state": "rolling_out", "canaryPercent": 10, "commitSha": "abcdef1234", "commitTitle": "Faster cart", "createdAt": None, "health": {"pill": "2 new errors"}},
                    {"id": "r1", "environment": {"name": "Production"}, "state": "live", "commitSha": "1234567890", "commitTitle": None, "createdAt": None, "rollback": True, "startedBy": "Dana", "health": None},
                ]}}

        args = vxl_cli.build_parser().parse_args(["host", "ls", "web"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_ls(args)
        lines = out.getvalue().splitlines()
        self.assertIn("rolling out 10%", lines[0])
        self.assertIn("abcdef1", lines[0])
        self.assertIn("Faster cart", lines[0])
        self.assertIn("[2 new errors]", lines[0])
        self.assertIn("live", lines[1])
        self.assertIn("rollback · Dana", lines[1])

    _ENV_DATA = {"data": {
        "app": {"id": "a1", "name": "Web", "slug": "web"},
        "environments": [{"id": "e-dev", "name": "Development", "slug": "development", "tier": "dev"}, {"id": "e-prod", "name": "Production", "slug": "production", "tier": "prod"}],
        "variables": [
            {"key": "API_URL", "missingIn": [], "values": {"e-dev": {"source": "environment", "secret": False, "value": "http://localhost:4000"}, "e-prod": {"source": "environment", "secret": False, "value": "https://api.acme.test"}}},
            {"key": "GREETING", "missingIn": ["e-prod"], "values": {"e-dev": {"source": "app_env", "secret": False, "value": 'say "hi"\nthere'}, "e-prod": None}},
            {"key": "V19_SECRET_STRIPE", "missingIn": [], "values": {"e-dev": {"source": "secret", "secret": True, "value": None}, "e-prod": {"source": "secret", "secret": True, "value": None}}},
        ],
    }}

    def test_host_env_parse_and_pick(self) -> None:
        p = vxl_cli.build_parser()
        a = p.parse_args(["host", "env", "pull", "web", "--env", "production", "--file", "-"])
        self.assertEqual((a.host_cmd, a.host_env_cmd, a.app, a.env, a.file, a.yes), ("env", "pull", "web", "production", "-", False))
        self.assertEqual(p.parse_args(["host", "env", "pull", "web"]).file, ".env.local")
        envs = self._ENV_DATA["data"]["environments"]
        self.assertEqual(vxl_cli._pick_env(envs, None)["slug"], "development")
        self.assertEqual(vxl_cli._pick_env(envs, "PRODUCTION")["id"], "e-prod")
        self.assertIsNone(vxl_cli._pick_env(envs, "staging"))

    def test_env_file_text_never_writes_secret_values(self) -> None:
        d = self._ENV_DATA["data"]
        text = vxl_cli.env_file_text(d["app"], d["environments"][0], d["variables"])
        self.assertIn("API_URL=http://localhost:4000\n", text)
        self.assertIn('GREETING="say \\"hi\\"\\nthere"\n', text)
        self.assertIn("# V19_SECRET_STRIPE=\n", text)
        self.assertNotIn("\nV19_SECRET_STRIPE=", text)
        prod = vxl_cli.env_file_text(d["app"], d["environments"][1], d["variables"])
        self.assertIn("API_URL=https://api.acme.test", prod)
        self.assertNotIn("GREETING", prod)

    def test_host_env_pull_refuses_to_overwrite(self) -> None:
        import tempfile
        data = self._ENV_DATA

        class FakeClient:
            def list_hosting_env(self, app: str) -> Dict[str, Any]:
                return data

        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, ".env.local")
            args = vxl_cli.build_parser().parse_args(["host", "env", "pull", "web", "--file", path])
            out = StringIO()
            with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stdout", out):
                vxl_cli.cmd_host_env_pull(args)
            self.assertIn("Wrote 2 variables from Development", out.getvalue())
            with open(path, encoding="utf-8") as fh:
                self.assertIn("API_URL=http://localhost:4000", fh.read())
            with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stderr", StringIO()), self.assertRaises(SystemExit):
                vxl_cli.cmd_host_env_pull(args)

    def test_host_env_ls_hides_secrets_and_flags_gaps(self) -> None:
        data = self._ENV_DATA

        class FakeClient:
            def list_hosting_env(self, app: str) -> Dict[str, Any]:
                return data

        args = vxl_cli.build_parser().parse_args(["host", "env", "ls", "web", "--env", "production"])
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_env_ls(args)
        text = out.getvalue()
        self.assertIn("Production", text)
        self.assertIn("https://api.acme.test", text)
        self.assertIn("missing here", text)
        self.assertIn("(secret, not shown)", text)
        self.assertNotIn("Development", text)

    def test_host_promote_waits_for_approval_then_follows_to_live(self) -> None:
        calls: list = []
        states = iter(["building", "live"])

        class FakeClient:
            def __init__(self) -> None:
                self.attempts = 0

            def promote_hosting_release(self, app: str, to: str, key: str, from_environment: Any = None, change_ticket: Any = None) -> Dict[str, Any]:
                calls.append(("promote", app, to, key, from_environment))
                self.attempts += 1
                if self.attempts == 1:
                    raise VXLApiError(409, "deploy_approval_required", "refused", server_message="Production needs 1 approval for bbbbbbb.")
                return {"ok": True, "data": {"kind": "promote", "environment": "Production", "releaseId": "rel_new", "message": "Promoting main (bbbbbbb) from Staging to Production."}}

            def get_hosting_release(self, app: str, release_id: str) -> Dict[str, Any]:
                return {"ok": True, "data": {"release": {"id": release_id, "state": next(states), "url": "https://web.example.com"}}}

        client = FakeClient()
        parse = vxl_cli.build_parser().parse_args
        out, err = StringIO(), StringIO()
        with patch.object(vxl_cli, "make_client", return_value=client), patch.object(vxl_cli, "_color_enabled", return_value=False), \
                patch.object(vxl_cli.time, "sleep", lambda _s: None), patch("sys.stdout", out), patch("sys.stderr", err), self.assertRaises(SystemExit) as done:
            vxl_cli.dispatch(parse(["host", "promote", "web", "--to", "production", "--idempotency-key", "vxl-host-key-1"]))
        self.assertEqual(done.exception.code, vxl_cli.EXIT_OK)
        # The same key is sent again after approval, so V19 picks up the same request.
        self.assertEqual([c[3] for c in calls], ["vxl-host-key-1", "vxl-host-key-1"])
        self.assertIn("Production needs 1 approval", err.getvalue())
        self.assertIn("Live in Production at https://web.example.com", out.getvalue())

    def test_host_redeploy_refusal_exits_3_and_no_wait_returns(self) -> None:
        class FakeClient:
            def redeploy_hosting_app(self, app: str, environment: str, key: str, ref: Any = None, change_ticket: Any = None) -> Dict[str, Any]:
                if environment == "production":
                    raise VXLApiError(409, "deployment_freeze_active", "refused", server_message="Deploys to Production are frozen right now.")
                return {"ok": True, "data": {"kind": "redeploy", "environment": "Staging", "releaseId": "rel_1", "message": "Deploying main to Staging."}}

        parse = vxl_cli.build_parser().parse_args
        err = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stderr", err), patch("sys.stdout", StringIO()), self.assertRaises(SystemExit) as refused:
            vxl_cli.dispatch(parse(["host", "redeploy", "web", "--env", "production"]))
        self.assertEqual(refused.exception.code, vxl_cli.EXIT_API_ERROR)
        self.assertIn("frozen", err.getvalue())
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out), self.assertRaises(SystemExit) as done:
            vxl_cli.dispatch(parse(["host", "redeploy", "web", "--env", "staging", "--no-wait"]))
        self.assertEqual(done.exception.code, vxl_cli.EXIT_OK)
        self.assertIn("Deploying main to Staging.", out.getvalue())

    def test_host_cancel_sends_note_and_refusal_exits_3(self) -> None:
        calls: List[Any] = []

        class FakeClient:
            def cancel_hosting_release(self, app: str, release_id: str, note: Any = None) -> Dict[str, Any]:
                calls.append((app, release_id, note))
                if release_id == "rel_done":
                    raise VXLApiError(409, "not_in_progress", "refused", server_message="That release already finished, so there is nothing to cancel.")
                return {"ok": True, "data": {"releaseId": release_id, "state": "cancelled", "effect": "It stops before its next step."}}

        parse = vxl_cli.build_parser().parse_args
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.dispatch(parse(["host", "cancel", "web", "rel_1", "--note", "  wrong branch "]))
        self.assertEqual(calls[-1], ("web", "rel_1", "wrong branch"))
        self.assertIn("Cancelled rel_1. The previous version keeps serving.", out.getvalue())
        self.assertIn("It stops before its next step.", out.getvalue())
        err = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stderr", err), patch("sys.stdout", StringIO()), self.assertRaises(SystemExit) as refused:
            vxl_cli.dispatch(parse(["host", "cancel", "web", "rel_done"]))
        self.assertEqual(refused.exception.code, vxl_cli.EXIT_API_ERROR)
        self.assertEqual(calls[-1], ("web", "rel_done", None))
        self.assertIn("nothing to cancel", err.getvalue())

    def test_host_domains_prints_records_and_waits_until_ready(self) -> None:
        def page(step: str) -> Dict[str, Any]:
            dom = {"domain": "app.acme.test", "kind": "custom", "step": step, "zone": "acme.test", "partner": None,
                   "headline": "Add an A record at your DNS provider" if step == "add_record" else "Ready",
                   "detail": "app.acme.test has no address yet.", "https": {"ok": True, "validTo": "2027-03-01T00:00:00Z", "error": None} if step == "ready" else None,
                   "records": [{"type": "A", "name": "app", "value": "203.0.113.7", "action": "add", "now": []}] if step == "add_record" else []}
            return {"ok": True, "data": {"app": {"id": "a1", "name": "Web", "slug": "web"}, "environments": [
                {"id": "env-prod", "name": "Production", "slug": "production", "serverAddress": "203.0.113.7", "defaultAddress": "https://web.203-0-113-7.sslip.io", "domains": [dom]}],
                "count": {"total": 1, "ready": int(step == "ready"), "needsYou": int(step == "add_record")}, "sentence": "1 of 1 custom domain ready." if step == "ready" else "0 of 1 custom domain ready."}}

        steps = iter(["add_record", "ready"])

        class FakeClient:
            def list_hosting_domains(self, app: str) -> Dict[str, Any]:
                return page(next(steps))

        parse = vxl_cli.build_parser().parse_args
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_domains(parse(["host", "domains", "web"]))
        text = out.getvalue()
        self.assertIn("In the DNS settings for acme.test:", text)
        self.assertIn("Add  A  app  203.0.113.7", text)
        self.assertIn("needs you", text)
        self.assertNotIn("Sends every visit on to", text)

        class Redirecting:
            def list_hosting_domains(self, app: str) -> Dict[str, Any]:
                data = page("ready")
                data["data"]["environments"][0]["domains"][0]["redirectsTo"] = "acme.test"
                return data

        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=Redirecting()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_domains(parse(["host", "domains", "web"]))
        self.assertIn("Sends every visit on to https://acme.test (domain redirect).", out.getvalue())

        steps = iter(["add_record", "ready"])
        out, err = StringIO(), StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), \
                patch.object(vxl_cli.time, "sleep", lambda _s: None), patch("sys.stdout", out), patch("sys.stderr", err):
            vxl_cli.cmd_host_domains(parse(["host", "domains", "web", "--wait", "5"]))
        self.assertIn("Not ready yet", err.getvalue())
        self.assertIn("HTTPS valid until 2027-03-01", out.getvalue())

        class NeverReady:
            def list_hosting_domains(self, app: str) -> Dict[str, Any]:
                return page("add_record")

        with patch.object(vxl_cli, "make_client", return_value=NeverReady()), patch("sys.stdout", StringIO()), patch("sys.stderr", StringIO()), self.assertRaises(SystemExit) as late:
            vxl_cli.cmd_host_domains(parse(["host", "domains", "web", "--wait", "0.0001", "--poll-seconds", "0"]))
        self.assertEqual(late.exception.code, 2)
        with patch.object(vxl_cli, "make_client", return_value=NeverReady()), patch("sys.stdout", StringIO()), patch("sys.stderr", StringIO()), self.assertRaises(SystemExit) as bad:
            vxl_cli.cmd_host_domains(parse(["host", "domains", "web", "--env", "nope"]))
        self.assertEqual(bad.exception.code, 1)

    def test_host_env_preview_variables(self) -> None:
        calls: list = []
        data = {"ok": True, "data": dict(self._ENV_DATA["data"], previews={"all": {"API_URL": "https://preview-api.acme.test"}, "branches": [{"branch": "feature/checkout", "variables": {"FEATURE_CHECKOUT_V2": "on"}}]})}

        class FakeClient:
            def list_hosting_env(self, app: str) -> Dict[str, Any]:
                return data

            def set_hosting_preview_variable(self, app: str, key: str, value: str, branch: Any = None, plain: bool = False) -> Dict[str, Any]:
                calls.append(("set", app, key, value, branch, plain))
                return {"ok": True, "data": {"change": "added", "preview": {"branch": branch}, "message": f"Added {key} in previews of {branch}. It applies from the next deploy."}}

            def remove_hosting_preview_variable(self, app: str, key: str, branch: Any = None) -> Dict[str, Any]:
                calls.append(("rm", app, key, branch))
                return {"ok": True, "data": {"change": "removed", "message": f"Removed {key} in every preview. It applies from the next deploy."}}

        parse = vxl_cli.build_parser().parse_args
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_env_add(parse(["host", "env", "add", "web", "FEATURE_CHECKOUT_V2", "on", "--branch", "feature/checkout"]))
            vxl_cli.cmd_host_env_rm(parse(["host", "env", "rm", "web", "API_URL", "--preview"]))
            vxl_cli.cmd_host_env_ls(parse(["host", "env", "ls", "web"]))
        self.assertEqual(calls, [("set", "web", "FEATURE_CHECKOUT_V2", "on", "feature/checkout", False), ("rm", "web", "API_URL", None)])
        text = out.getvalue()
        self.assertIn("Added FEATURE_CHECKOUT_V2 in previews of feature/checkout", text)
        self.assertIn("Previews", text)
        self.assertIn("https://preview-api.acme.test", text)
        self.assertIn("previews of feature/checkout", text)

        # A preview of the branch starts from the first environment's plain values, then all previews, then the branch.
        d = data["data"]
        preview = vxl_cli.preview_env_file_text(d["app"], d["environments"][0], d["variables"], d["previews"], "feature/checkout")
        self.assertIn("API_URL=https://preview-api.acme.test\n", preview)
        self.assertIn("FEATURE_CHECKOUT_V2=on\n", preview)
        self.assertIn('GREETING="say \\"hi\\"\\nthere"\n', preview)
        self.assertNotIn("V19_SECRET_STRIPE", preview)
        other = vxl_cli.preview_env_file_text(d["app"], d["environments"][0], d["variables"], d["previews"], "main")
        self.assertNotIn("FEATURE_CHECKOUT_V2", other)

        # --env and --preview together are refused.
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stderr", StringIO()), self.assertRaises(SystemExit):
            vxl_cli.cmd_host_env_add(parse(["host", "env", "add", "web", "A", "1", "--env", "dev", "--preview"]))
        self.assertEqual(len(calls), 2)

    def test_host_shared_variables(self) -> None:
        calls: list = []

        class FakeClient:
            def list_hosting_shared_variables(self) -> Dict[str, Any]:
                return {"ok": True, "data": {"variables": [{"key": "ANALYTICS_ID", "value": "UA-1", "environment": "*", "environmentName": "all environments", "apps": ["web", "api"], "overriddenIn": ["api"]}]}}

            def set_hosting_shared_variable(self, key: str, value: str, apps: Any, environment: str = "*", plain: bool = False) -> Dict[str, Any]:
                calls.append(("set", key, value, apps, environment, plain))
                return {"ok": True, "data": {"message": f"Added shared variable {key} (all environments) to 2 apps; it reaches them on their next deploy", "overriddenIn": []}}

            def remove_hosting_shared_variable(self, key: str, environment: str = "*") -> Dict[str, Any]:
                calls.append(("rm", key, environment))
                return {"ok": True, "data": {"message": f"Removed shared variable {key}"}}

        parse = vxl_cli.build_parser().parse_args
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_shared_add(parse(["host", "shared", "add", "ANALYTICS_ID", "UA-1", "--apps", "web, api"]))
            vxl_cli.cmd_host_shared_rm(parse(["host", "shared", "rm", "API_URL", "--preview"]))
            vxl_cli.cmd_host_shared_ls(parse(["host", "shared", "ls"]))
        self.assertEqual(calls, [("set", "ANALYTICS_ID", "UA-1", ["web", "api"], "*", False), ("rm", "API_URL", "preview")])
        text = out.getvalue()
        self.assertIn("Added shared variable ANALYTICS_ID", text)
        self.assertIn("apps: web, api", text)
        self.assertIn("its own value wins in: api", text)
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stderr", StringIO()), self.assertRaises(SystemExit):
            vxl_cli.cmd_host_shared_add(parse(["host", "shared", "add", "A", "1", "--apps", "web", "--env", "dev", "--preview"]))
        self.assertEqual(len(calls), 2)

    def test_host_env_add_and_rm(self) -> None:
        calls: list = []

        class FakeClient:
            def set_hosting_variable(self, app: str, key: str, value: str, environment: str, plain: bool = False) -> Dict[str, Any]:
                calls.append(("set", app, key, value, environment, plain))
                return {"ok": True, "data": {"change": "added", "message": f"Added {key} in Production. It applies from the next deploy."}}

            def remove_hosting_variable(self, app: str, key: str, environment: str) -> Dict[str, Any]:
                calls.append(("rm", app, key, environment))
                return {"ok": True, "data": {"change": "removed", "message": f"Removed {key} in every environment. It applies from the next deploy."}}

        parse = vxl_cli.build_parser().parse_args
        out = StringIO()
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch.object(vxl_cli, "_color_enabled", return_value=False), patch("sys.stdout", out):
            vxl_cli.cmd_host_env_add(parse(["host", "env", "add", "web", "FEATURE_X", "on", "--env", "production"]))
            vxl_cli.cmd_host_env_rm(parse(["host", "env", "rm", "web", "FEATURE_X", "--all"]))
        self.assertEqual(calls[0], ("set", "web", "FEATURE_X", "on", "production", False))
        self.assertEqual(calls[1], ("rm", "web", "FEATURE_X", "*"))
        self.assertIn("Added FEATURE_X in Production", out.getvalue())
        self.assertNotIn(" on", out.getvalue().replace("in Production", ""))

        # No value on the command line: read from a pipe, so it stays out of shell history.
        stdin = StringIO("from-pipe\n")
        with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stdin", stdin), patch("sys.stdout", StringIO()):
            vxl_cli.cmd_host_env_add(parse(["host", "env", "add", "web", "TOKEN_NAME", "--all", "--plain"]))
        self.assertEqual(calls[2], ("set", "web", "TOKEN_NAME", "from-pipe", "*", True))

        # Where is required, and only one of --env and --all.
        for argv in (["host", "env", "add", "web", "A", "1"], ["host", "env", "rm", "web", "A", "--env", "dev", "--all"]):
            with patch.object(vxl_cli, "make_client", return_value=FakeClient()), patch("sys.stderr", StringIO()), self.assertRaises(SystemExit):
                fn = vxl_cli.cmd_host_env_add if argv[2] == "add" else vxl_cli.cmd_host_env_rm
                fn(parse(argv))
        self.assertEqual(len(calls), 3)


class _FakeWatchClient:
    def __init__(self, services: Any = None, run_ok: bool = True) -> None:
        self.services = services if services is not None else []
        self.run_ok = run_ok
        self.calls: List[Any] = []

    def get_watch(self) -> Dict[str, Any]:
        return {"ok": True, "data": {"services": self.services}}

    def manage_watch(self, action: str, **fields: Any) -> Dict[str, Any]:
        self.calls.append((action, fields))
        if action == "run_check":
            return {"ok": True, "result": {"ok": self.run_ok, "failure": None if self.run_ok else "status 500"}}
        return {"ok": True, "id": "inc1"}


class TestWatchCommand(unittest.TestCase):
    def run_cli(self, argv: List[str], client: _FakeWatchClient) -> str:
        out = StringIO()
        self.last_exit = None
        with patch.object(vxl_cli, "make_client", return_value=client), patch("sys.stdout", out), patch("sys.stderr", StringIO()):
            try:
                vxl_cli.dispatch(vxl_cli.build_parser().parse_args(argv))
            except SystemExit as e:
                self.last_exit = e.code
        return out.getvalue()

    def test_status_fails_only_when_a_service_is_failing(self) -> None:
        healthy = _FakeWatchClient([{"id": "s1", "name": "api", "signal": {"verdict": "unknown", "reasons": ["Too few runs"]}, "checks": [{"id": "c1", "name": "home"}]}])
        out = self.run_cli(["watch", "status"], healthy)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_OK)
        self.assertIn("UNKNOWN", out)
        self.assertIn("check c1", out)
        self.run_cli(["watch", "status"], _FakeWatchClient([{"id": "s1", "name": "api", "signal": {"verdict": "failing"}}]))
        self.assertEqual(self.last_exit, vxl_cli.EXIT_COMMAND_FAILED)

    def test_run_exits_by_the_check_result(self) -> None:
        client = _FakeWatchClient(run_ok=False)
        out = self.run_cli(["watch", "run", "c1"], client)
        self.assertEqual(client.calls, [("run_check", {"id": "c1"})])
        self.assertIn("FAILED", out)
        self.assertEqual(self.last_exit, vxl_cli.EXIT_COMMAND_FAILED)

    def test_mute_and_incident_send_the_cockpit_fields(self) -> None:
        client = _FakeWatchClient()
        self.run_cli(["watch", "mute", "s1", "--minutes", "240"], client)
        self.run_cli(["watch", "incident", "--page", "p1", "--title", "Slow checkout", "--impact", "major", "--service", "s1", "--message", "Looking into it"], client)
        self.run_cli(["watch", "incident", "--update", "inc1", "--state", "resolved", "--message", "Fixed"], client)
        self.assertEqual(client.calls[0], ("mute_service", {"serviceId": "s1", "minutes": 240}))
        self.assertEqual(client.calls[1], ("post_incident", {"pageId": "p1", "title": "Slow checkout", "impact": "major", "serviceIds": ["s1"], "message": "Looking into it"}))
        self.assertEqual(client.calls[2], ("update_incident", {"id": "inc1", "state": "resolved", "message": "Fixed"}))
