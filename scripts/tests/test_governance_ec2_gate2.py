"""Pure checks for the EC2 gate-2 controller; no network, compiler, install or host action."""
from pathlib import Path
import json, sys, unittest

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import governance_ec2_gate2 as g  # noqa: E402

DOC = {'accountId': '895544788479', 'region': 'us-east-2', 'imageId': 'ami-001cbfee94278a792', 'architecture': 'x86_64',
       'instanceId': 'i-0123456789abcdef0', 'instanceType': 't3.medium', 'availabilityZone': 'us-east-2a', 'pendingTime': '2026-11-29T19:30:00Z'}


class Identity(unittest.TestCase):
    def test_exact_account_region_ami_and_arch(self):
        self.assertEqual(g.validate_identity(DOC)['instanceId'], 'i-0123456789abcdef0')

    def test_refuses_anything_else(self):
        for key, value, reason in (('accountId', '111111111111', 'wrong_account_or_region'), ('region', 'us-east-1', 'wrong_account_or_region'),
                                   ('imageId', 'ami-0000000000000000', 'not_target_ami'), ('architecture', 'arm64', 'wrong_architecture'),
                                   ('instanceId', 'not-an-instance', 'identity_unavailable')):
            with self.assertRaisesRegex(ValueError, reason):
                g.validate_identity({**DOC, key: value})
        with self.assertRaisesRegex(ValueError, 'identity_unavailable'):
            g.validate_identity(None)


class Compatibility(unittest.TestCase):
    def test_binds_to_target_ami_with_the_fields_the_bootstrap_requires(self):
        c = g.target_compatibility(1, {}, '24.22.2', g.validate_identity(DOC))
        self.assertEqual((c['targetAmi'], c['architecture'], c['nodeVersion'], c['evidenceKind']),
                         ('ami-001cbfee94278a792', 'x86_64', '24.22.2', 'reviewed-target-elf-linkage'))
        self.assertEqual(c['ownerDecision'], g.OWNER_DECISION)
        self.assertIn('on the target AMI in this owner-approved run', c['bindingBasis'])


class Evaluation(unittest.TestCase):
    def ok(self, **changes):
        value = {'format': 1, 'event': 'host_evaluation', 'observed': True, 'strictTimeAuthority': False, 'cleanupKnown': True,
                 'sourceFailures': [], 'hostTerminationVerified': False, **changes}
        return (json.dumps(value) + '\n').encode()

    def test_observed_and_clean(self):
        observed, result = g.parse_evaluation(self.ok(), 0)
        self.assertTrue(observed); self.assertFalse(result['hostTerminationVerified'])

    def test_not_observed_or_unclean_or_nonzero_fails(self):
        self.assertFalse(g.parse_evaluation(self.ok(observed=False, reason='source_unavailable'), 1)[0])
        self.assertFalse(g.parse_evaluation(self.ok(cleanupKnown=False), 0)[0])
        self.assertFalse(g.parse_evaluation(self.ok(), 1)[0])

    def test_refuses_malformed_output(self):
        for data in (b'', b'{}\n', self.ok() + self.ok(), self.ok(strictTimeAuthority=True)):
            with self.assertRaises(ValueError):
                g.parse_evaluation(data, 0)


class Summary(unittest.TestCase):
    def test_accepted_only_when_every_phase_passed(self):
        all_passed = {p: {'status': 'passed'} for p in g.PHASES}
        self.assertTrue(g.summarize(all_passed)['accepted'])
        self.assertFalse(g.summarize({**all_passed, 'runtime-evaluation': {'status': 'failed'}})['accepted'])
        s = g.summarize({})
        self.assertFalse(s['accepted']); self.assertFalse(s['governanceEnabled']); self.assertFalse(s['hostTerminationVerified'])


class Invocation(unittest.TestCase):
    def test_wrong_invocation_refuses_before_any_host_action(self):
        import io, contextlib
        out = io.StringIO()
        old = sys.argv
        try:
            sys.argv = ['x', '--approved-ec2-once', 'not-a-sha']
            with contextlib.redirect_stdout(out):
                self.assertEqual(g.main(), 1)
        finally:
            sys.argv = old
        self.assertIn('fixed_invocation_required', out.getvalue())
        self.assertIn(g.RESULT_MARKER, out.getvalue())


if __name__ == '__main__':
    unittest.main()
