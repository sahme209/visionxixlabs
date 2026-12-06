"""python3 -m unittest deploy/aws/test_ci_runner_starter.py"""
import calendar
import importlib.util
import os
import unittest

spec = importlib.util.spec_from_file_location("starter", os.path.join(os.path.dirname(__file__), "ci-runner-starter.py"))
starter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(starter)

HOUR = 3600
CAP, BURST, MAX_AGE = 22 * HOUR, 2 * HOUR, 75 * 60
DEC15 = calendar.timegm((2026, 12, 15, 12, 0, 0))


def run(now=DEC15, meter=None, machines=()):
    return starter.decide(now, meter if meter is not None else {"month": "2026-12", "seconds": 0, "last": now - 60}, list(machines), CAP, BURST, MAX_AGE)


class Decide(unittest.TestCase):
    def test_idle_month_allows_a_start(self):
        meter, terminate, may_start, reason = run()
        self.assertEqual((terminate, may_start, reason, meter["seconds"]), ([], True, "budget_allows", 0))

    def test_counts_time_since_last_run_per_machine(self):
        meter, terminate, may_start, reason = run(machines=[{"id": "i-1", "launched": DEC15 - 600}])
        self.assertEqual((meter["seconds"], terminate, may_start, reason), (60, [], False, "already_running"))

    def test_counts_from_launch_when_the_machine_is_newer_than_the_last_run(self):
        meter, _, _, _ = run(machines=[{"id": "i-1", "launched": DEC15 - 20}])
        self.assertEqual(meter["seconds"], 20)

    def test_a_missed_run_is_still_counted(self):
        meter, _, _, _ = run(meter={"month": "2026-12", "seconds": 100, "last": DEC15 - 900}, machines=[{"id": "i-1", "launched": DEC15 - 3000}])
        self.assertEqual(meter["seconds"], 1000)

    def test_cap_terminates_everything_and_blocks_starts(self):
        meter, terminate, may_start, reason = run(meter={"month": "2026-12", "seconds": CAP - 30, "last": DEC15 - 60}, machines=[{"id": "i-1", "launched": DEC15 - 600}])
        self.assertEqual((terminate, may_start, reason), (["i-1"], False, "monthly_cap_reached"))
        self.assertGreaterEqual(meter["seconds"], CAP)
        _, terminate, may_start, _ = run(meter={"month": "2026-12", "seconds": CAP, "last": DEC15 - 60})
        self.assertEqual((terminate, may_start), ([], False))

    def test_an_old_machine_is_terminated_and_a_new_one_may_start(self):
        _, terminate, may_start, _ = run(machines=[{"id": "i-old", "launched": DEC15 - MAX_AGE - 61}])
        self.assertEqual((terminate, may_start), (["i-old"], True))

    def test_pace_spreads_the_hours_over_the_month(self):
        # Dec 15 of 31: 22 h * 15 // 31 + 2 h burst.
        allowance = starter.pace_allowance(DEC15, CAP, BURST)
        self.assertEqual(allowance, CAP * 15 // 31 + BURST)
        _, _, may_start, reason = run(meter={"month": "2026-12", "seconds": allowance, "last": DEC15 - 60})
        self.assertEqual((may_start, reason), (False, "ahead_of_daily_pace"))
        _, _, may_start, _ = run(meter={"month": "2026-12", "seconds": allowance - 1, "last": DEC15 - 60})
        self.assertTrue(may_start)
        self.assertEqual(starter.pace_allowance(calendar.timegm((2026, 12, 31, 0, 0, 0)), CAP, BURST), CAP)

    def test_a_new_month_resets_the_meter(self):
        jan = calendar.timegm((2027, 1, 1, 0, 0, 30))
        meter, _, may_start, _ = run(now=jan, meter={"month": "2026-12", "seconds": CAP, "last": jan - 60})
        self.assertEqual((meter["month"], meter["seconds"], may_start), ("2027-01", 0, True))


if __name__ == "__main__":
    unittest.main()
