"""Pure/mocked AL2023 gate-1 controller checks; no compiler, install, container or host action."""
from pathlib import Path
import hashlib, importlib.util, json, os, stat, sys, tempfile, unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('al2023_native', ROOT / 'scripts/governance_al2023_native.py')
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
import governance_host_evaluation_bootstrap as boot

HEAD = 'a' * 40
BEFORE = 'b' * 40


def event(**changes):
    value = {'action': 'synchronize', 'number': 7, 'before': BEFORE, 'after': HEAD,
             'repository': {'full_name': m.REPOSITORY, 'private': False},
             'pull_request': {'number': 7, 'head': {'sha': HEAD, 'ref': m.BRANCH, 'repo': {'full_name': m.REPOSITORY}},
                              'base': {'ref': 'main', 'repo': {'full_name': m.REPOSITORY}}}}
    for path, item in changes.items():
        target = value; keys = path.split('.')
        for key in keys[:-1]:
            target = target[key]
        target[keys[-1]] = item
    return value


def fake_files(generation=1):
    artifacts = {'host-evaluation': b'\x7fELF-eval', 'worker': b'\x7fELF-worker', 'node': b'\x7fELF-node',
                 'host-reader-launcher': b'\x7fELF-launcher', 'host-reader-addon': b'\x7fELF-addon', 'host-reader-mjs': b'// reader\n'}
    return m.package_files(artifacts, m.compatibility_document(generation, {}, '24.22.2'), b'notices\n')


class Approval(unittest.TestCase):
    def test_controller_is_closed_without_bound_constants(self):
        if m.APPROVED_PR is None:
            with self.assertRaisesRegex(ValueError, 'native_run_not_approved'):
                m.validate_event(event(), 'pull_request', '1')
        self.assertTrue(m.OWNER_DECISION.startswith('cmsg_'))

    def test_exact_transition_only(self):
        with patch.object(m, 'APPROVED_PR', 7), patch.object(m, 'APPROVED_BEFORE', BEFORE):
            self.assertEqual(m.validate_event(event(), 'pull_request', '1'), HEAD)
            bad = [(event(), 'pull_request_target', '1'), (event(), 'pull_request', '2'), (event(action='opened'), 'pull_request', '1'),
                   (event(number=8), 'pull_request', '1'), (event(before='c' * 40), 'pull_request', '1'),
                   (event(after='c' * 40), 'pull_request', '1'), (event(**{'repository.private': True}), 'pull_request', '1'),
                   (event(**{'pull_request.head.ref': 'other'}), 'pull_request', '1'),
                   (event(**{'pull_request.head.repo': {'full_name': 'fork/visionxixlabs'}}), 'pull_request', '1'),
                   (event(**{'pull_request.base.ref': 'release'}), 'pull_request', '1'),
                   (event(**{'pull_request.number': 8}), 'pull_request', '1')]
            for value, name, attempt in bad:
                with self.subTest(name=name, attempt=attempt):
                    with self.assertRaises(ValueError):
                        m.validate_event(value, name, attempt)

    def test_workflow_binding_matches_controller_constants(self):
        text = (ROOT / '.github/workflows/governance-al2023-native.yml').read_text()
        self.assertIn('permissions:\n  contents: read', text)
        self.assertIn('persist-credentials: false', text)
        self.assertIn('runs-on: ubuntu-24.04', text)
        self.assertIn('image: ' + m.IMAGE, text)
        self.assertIn('--approved-ci-once', text)
        self.assertNotIn('secrets.', text); self.assertNotIn('workflow_dispatch', text); self.assertNotIn('aws-actions', text)
        self.assertIn("- 'scripts/governance_al2023_native.py'", text)
        self.assertIn('@sha256:', m.IMAGE); self.assertIn('--allowerasing install coreutils', text)
        for name in m.PACKAGES:
            self.assertIn(' ' + name, text)
        if m.APPROVED_PR is None:
            self.assertIn('if: ${{ false }}', text)
        else:
            for row in ['github.event.number == %d' % m.APPROVED_PR, 'github.event.pull_request.number == %d' % m.APPROVED_PR,
                        "github.event.before == '%s'" % m.APPROVED_BEFORE, "github.event.pull_request.head.ref == '%s'" % m.BRANCH,
                        'github.run_attempt == 1', 'github.event.after == github.event.pull_request.head.sha',
                        'github.event.repository.private == false', "github.event.action == 'synchronize'"]:
                self.assertIn(row, text)


class PureParsers(unittest.TestCase):
    def test_amazon_linux_2023_only(self):
        self.assertEqual(m.os_release('NAME="Amazon Linux"\nVERSION_ID="2023"\nID="amzn"\nPRETTY_NAME="Amazon Linux 2023.12.20261117"\n')['versionId'], '2023')
        for text in ['ID=ubuntu\nVERSION_ID="24.04"\n', 'ID="amzn"\nVERSION_ID="2"\n', '']:
            with self.assertRaises(ValueError):
                m.os_release(text)

    def test_pinned_rust_versions(self):
        text = 'rustc 1.99.1 (58cf8f9c3 2026-10-13)\nbinary: rustc\ncommit-hash: 58cf8f9c35b355199727627d07ae34a4e2846d67\ncommit-date: 2026-10-13\nhost: x86_64-unknown-linux-gnu\nrelease: 1.99.1\nLLVM version: 21.1.2\n'
        self.assertEqual(m.parse_rustc_version(text)['llvm'], '21.1.2')
        with self.assertRaises(ValueError):
            m.parse_rustc_version(text.replace('release: 1.99.1', 'release: 1.100.0'))
        self.assertEqual(m.parse_cargo_version('cargo 1.99.1 (5f94df478 2026-08-27)\n')['commit'], '5f94df478')
        with self.assertRaises(ValueError):
            m.parse_cargo_version('cargo 1.99.1 (0000000 2026-08-27)\n')

    def test_rpm_rows_complete_one_provider_per_name(self):
        text = ''.join('%s 1.0-1.amzn2023.x86_64\n' % n for n in m.PACKAGES).replace('kernel-headers 1.0', 'kernel6.1-headers 6.1')
        rows = m.parse_rpm_versions(text); self.assertEqual(len(rows), len(m.PACKAGES))
        self.assertEqual(rows['kernel-headers'], {'package': 'kernel6.1-headers', 'version': '6.1-1.amzn2023.x86_64'})
        for bad in [text + 'gcc 2-1\n', text.replace('gcc 1.0', 'gcc'), 'package is not installed\n' + text]:
            with self.assertRaises(ValueError):
                m.parse_rpm_versions(bad)

    def test_host_evaluation_features_exact(self):
        m.validate_eval_features('clock-bound v3.0.0-rc.0 (/owned/source/clock-bound) axiom-host-evaluation,daemon,tracing-subscriber\nnext\n')
        for bad in ['clock-bound v3.0.0-rc.0 (/x) axiom-host-evaluation,daemon,test-utils,tracing-subscriber\n', 'clock-bound v3.0.0-rc.0 (/x) axiom-operational-time,daemon,tracing-subscriber\n']:
            with self.assertRaises(ValueError):
                m.validate_eval_features(bad)

    def test_reader_imports_are_subset_of_source_named_node_api(self):
        allowed = m.source_node_api_names([b'napi_get_cb_info(env, info);\nif (napi_throw_error (env, 0, "x")) {}\nnapi_value v;'])
        self.assertEqual(allowed, {'napi_get_cb_info', 'napi_throw_error'})
        text = '                 U napi_get_cb_info\n                 U close@GLIBC_2.2.5\n                 w __gmon_start__\n'
        self.assertEqual(m.validate_reader_imports(text, allowed), ['napi_get_cb_info'])
        for bad in [text + '                 U napi_create_function\n', text + '                 U axiom_time_parent_create_private\n',
                    text + '                 U napi_get_cb_info\n', '                 w __gmon_start__\n', text + 'T defined\n']:
            with self.assertRaises(ValueError):
                m.validate_reader_imports(bad, allowed)

    def test_elf_linkage_records_versions_and_overrides(self):
        objdump = ('Dynamic Section:\n  NEEDED               libc.so.6\n  NEEDED               libgcc_s.so.1\n'
                   'Version References:\n  required from libc.so.6:\n    0x09691a75 0x00 03 GLIBC_2.2.5\n    0x069691b4 0x00 04 GLIBC_2.34\n    0x0 0x00 05 GLIBC_2.17\n'
                   '  required from libgcc_s.so.1:\n    0x0 0x00 06 GCC_3.0\n')
        program = '      [Requesting program interpreter: /lib64/ld-linux-x86-64.so.2]\n'
        row = m.elf_linkage(objdump, program)
        self.assertEqual(row['interpreter'], '/lib64/ld-linux-x86-64.so.2'); self.assertEqual(row['needed'], ['libc.so.6', 'libgcc_s.so.1'])
        self.assertEqual(row['maximumVersionReferences'], {'GLIBC': '2.34', 'GCC': '3.0'}); self.assertEqual(row['loaderOverrides'], [])
        self.assertEqual(m.elf_linkage(objdump + '  RUNPATH              $ORIGIN\n', '')['loaderOverrides'], ['RUNPATH'])
        with self.assertRaises(ValueError):
            m.elf_linkage(objdump + '  NEEDED               libc.so.6\n', program)


class PackagePlan(unittest.TestCase):
    def plan(self):
        return m.package_plan(Path('/usr/bin/gcc'), Path('/tools/cargo'), Path('/owned/source'), Path('/owned/native'), Path('/owned/out'), Path('/sdk/include/node'))

    def test_recipe_matches_reviewed_host_evaluation_package_description(self):
        plan = self.plan(); self.assertEqual([p['name'] for p in plan], ['eval-publisher-object', 'host-evaluation', 'host-reader-addon', 'host-reader-launcher'])
        recipe = json.loads((ROOT / 'packages/verified-issuer-runtime/linux/host-evaluation-package.json').read_text())['components']['bin/axiom-host-evaluation']['recipe']
        expected = [a.replace('<TARGET_BUILD>', '/owned/out') for a in recipe[1:]]
        self.assertEqual(plan[1]['argv'][1:], expected); self.assertEqual(plan[1]['argv'][0], '/tools/cargo')
        self.assertIn('-fPIC', plan[0]['argv']); self.assertIn('-O2', plan[0]['argv'])
        addon_sources = [Path(a).name for a in plan[2]['argv'] if a.endswith('.c')]
        self.assertEqual(addon_sources, recipe and ['time_host_evaluation_binding.c', 'time_parent_binding.c', 'time_worker_protocol.c', 'time_publication.c'])
        self.assertNotIn('-DAXIOM_TIME_BEHAVIOR_TEST', ' '.join(plan[2]['argv'])); self.assertIn('-DNAPI_VERSION=8', plan[2]['argv'])
        for phase in plan:
            self.assertFalse(phase['runtimeQualified']); self.assertFalse(phase['installed'])
            self.assertIn(phase['argv'][0], ('/usr/bin/gcc', '/tools/cargo'))

    def test_relative_paths_refused(self):
        with self.assertRaises(ValueError):
            m.package_plan(Path('gcc'), Path('/c'), Path('/s'), Path('/n'), Path('/o'), Path('/k'))


class OwnerPidfdDeviation(unittest.TestCase):
    def plan(self):
        import governance_operational_compile as op
        return op.compile_plan(Path('/usr/bin/gcc'), Path('/tools/cargo'), Path('/owned/source'), Path('/owned/native'), Path('/owned/outputs'), Path('/sdk/include/node'))

    def test_only_owner_gets_uapi_define_on_old_glibc(self):
        original = self.plan(); adjusted, rows = m.al2023_adjust_plan(original, 'glibc 2.34')
        self.assertEqual(rows[0]['phase'], 'operational-owner'); self.assertEqual(len(rows), 1)
        for before, after in zip(original, adjusted):
            if before['name'] == 'operational-owner':
                self.assertEqual(after['argv'], before['argv'][:6] + ['-DP_PIDFD=3'] + before['argv'][6:])
            else:
                self.assertEqual(after, before)
        self.assertEqual(self.plan(), original)  # input plan not mutated

    def test_no_deviation_on_glibc_with_p_pidfd(self):
        original = self.plan()
        for version in ('glibc 2.36', 'glibc 2.39'):
            adjusted, rows = m.al2023_adjust_plan(original, version)
            self.assertEqual(adjusted, original); self.assertEqual(rows, [])
        with self.assertRaises(ValueError):
            m.al2023_adjust_plan(original, None)

    def test_define_value_matches_reviewed_fallback(self):
        text = (ROOT / 'packages/verified-issuer-runtime/linux/time_parent_binding.c').read_text()
        self.assertIn('#ifndef P_PIDFD\n#define P_PIDFD 3\n#endif', text); self.assertEqual(m.PIDFD_DEFINE, '-DP_PIDFD=3')


class PackageMetadataLimit(unittest.TestCase):
    """Uses the unchanged operational CompileContext with a fake supervisor: no process runs."""
    def limits(self, names):
        import time
        import governance_operational_compile as op
        seen = {}
        root = Path(tempfile.mkdtemp()); self.addCleanup(lambda: __import__('shutil').rmtree(root, ignore_errors=True))

        def supervisor(command, *, cwd, env, stdout_path, stderr_path, timeout_seconds, max_output_bytes, cleanup_seconds):
            seen[stdout_path.name[:-len('.stdout')]] = max_output_bytes
            stdout_path.write_bytes(b'{}\n'); stderr_path.write_bytes(b'')
            return {'status': 'success', 'returncode': 0, 'cleanup_confirmed': True}
        context = op.CompileContext(root, {'/tools/cargo'}, lambda: None, supervisor, time.monotonic)
        for name in names:
            context.run(name, ['/tools/cargo', 'metadata'], 60)
        return seen

    def test_package_metadata_gets_existing_16mib_allowance_and_nothing_else_widens(self):
        seen = self.limits([m.PACKAGE_METADATA_PHASE, 'eval-features', 'host-evaluation', 'host-reader-imports', 'eval-locked-metadata'])
        self.assertEqual(seen[m.PACKAGE_METADATA_PHASE], 16 * 1024 * 1024)
        for name in ('eval-features', 'host-evaluation', 'host-reader-imports', 'eval-locked-metadata'):
            self.assertEqual(seen[name], 256 * 1024, name)

    def test_controller_uses_the_constant_for_package_metadata(self):
        text = (ROOT / 'scripts/governance_al2023_native.py').read_text()
        self.assertIn('pcontext.run(PACKAGE_METADATA_PHASE,', text); self.assertNotIn("pcontext.run('eval-locked-metadata'", text)
        self.assertEqual(m.PACKAGE_METADATA_PHASE, 'locked-metadata')


class Layout(unittest.TestCase):
    def test_fixed_layout_packet_and_honest_compatibility(self):
        files = fake_files(); self.assertEqual(set(files), boot.FIXED_FILES)
        packet = m.build_packet(files); self.assertEqual(boot.validate_packet(packet), packet)
        compat = json.loads(files['COMPATIBILITY.json'][0])
        self.assertIsNone(compat['targetAmi']); self.assertNotEqual(compat['evidenceKind'], 'reviewed-target-elf-linkage'); self.assertFalse(compat['targetCompatibilityQualified'])
        self.assertEqual(files['bin/node'][1], 0o555); self.assertEqual(files['LICENSES.txt'][1], 0o444)
        second = m.build_packet(fake_files(2)); self.assertNotEqual(second, packet)
        self.assertEqual([n for n in packet['files'] if packet['files'][n] != second['files'][n]], ['COMPATIBILITY.json'])

    def test_licenses_are_labelled_unreviewed(self):
        text = m.licenses_text(b'MIT', [{'name': 'b', 'version': '1', 'license': 'MIT'}, {'name': 'a', 'version': '2', 'license': None}], {'clock-bound/LICENSE.MIT': b'MIT'}).decode()
        self.assertIn('NOT a reviewed complete license package', text); self.assertLess(text.index('a 2 UNKNOWN'), text.index('b 1 MIT'))


class Installer(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()); self.addCleanup(lambda: __import__('shutil').rmtree(self.tmp, ignore_errors=True))
        self.files = fake_files(); self.packet = m.build_packet(self.files); self.uid = os.getuid()

    def stage(self, name='pkg'):
        path = self.tmp / name; m.stage_tree(path, self.files, None); return path

    def test_staged_tree_is_exact_read_only_and_verified(self):
        path = self.stage(); modes = m.verify_tree(path, self.packet, self.uid)
        self.assertEqual(modes['bin/node'], '0o555'); self.assertEqual(modes['COMPATIBILITY.json'], '0o444')
        self.assertEqual(stat.S_IMODE(os.lstat(path).st_mode), 0o755)
        with self.assertRaises(ValueError):
            m.stage_tree(path, self.files, None)

    def test_tampering_is_refused(self):
        cases = {
            'extra': lambda p: (p / 'bin/extra').write_bytes(b'x'),
            'mode': lambda p: os.chmod(p / 'bin/node', 0o775),
            'content': lambda p: (os.chmod(p / 'LICENSES.txt', 0o644), (p / 'LICENSES.txt').write_bytes(b'changed\n'), os.chmod(p / 'LICENSES.txt', 0o444)),
            'symlink': lambda p: (os.unlink(p / 'reader/host_reader.mjs'), os.symlink('/etc/passwd', p / 'reader/host_reader.mjs')),
            'missing': lambda p: os.unlink(p / 'bin/time_worker'),
            'hardlink': lambda p: os.link(p / 'bin/node', self.tmp / ('link-' + p.name)),
            'dirmode': lambda p: os.chmod(p / 'bin', 0o775),
            'owner': None,
        }
        for name, mutate in cases.items():
            with self.subTest(name=name):
                path = self.stage(name)
                if mutate is None:
                    with self.assertRaises(ValueError):
                        m.verify_tree(path, self.packet, self.uid + 1)
                    continue
                mutate(path)
                with self.assertRaises(ValueError):
                    m.verify_tree(path, self.packet, self.uid)

    def test_packet_written_atomically_0400(self):
        directory = self.tmp / 'etc'; directory.mkdir()
        m.write_packet(directory, self.packet, None)
        p = directory / 'packet.json'; self.assertEqual(stat.S_IMODE(p.stat().st_mode), 0o400)
        self.assertEqual(json.loads(p.read_text()), self.packet); self.assertEqual(os.listdir(directory), ['packet.json'])
        second = m.build_packet(fake_files(2)); m.write_packet(directory, second, None)
        self.assertEqual(json.loads(p.read_text()), second); self.assertEqual(os.listdir(directory), ['packet.json'])

    @unittest.skipUnless(sys.platform.startswith('linux'), 'renameat2 is Linux-only')
    def test_exchange_swaps_whole_trees(self):
        a = self.stage('a'); b = self.tmp / 'b'; m.stage_tree(b, fake_files(2), None)
        ia = os.lstat(a).st_ino; ib = os.lstat(b).st_ino
        m.exchange(b, a); self.assertEqual(os.lstat(a).st_ino, ib); self.assertEqual(os.lstat(b).st_ino, ia)
        m.verify_tree(a, m.build_packet(fake_files(2)), self.uid); m.verify_tree(b, self.packet, self.uid)

    def test_remove_tree_is_confined(self):
        path = self.stage()
        with self.assertRaises(ValueError):
            m.remove_tree(path, self.tmp / 'other')
        m.remove_tree(path, self.tmp); self.assertFalse(path.exists())

    def test_snapshot_detects_leftovers(self):
        before = m.snapshot([self.tmp]); self.stage('left'); self.assertNotEqual(before, m.snapshot([self.tmp]))


class BuilderChild(unittest.TestCase):
    def test_compile_child_is_fixed_non_root_setpriv(self):
        argv = m.child_argv('/usr/bin/python3.11', '/repo/scripts/governance_al2023_native.py', '/run-root/build', HEAD)
        self.assertEqual(argv[:7], ['/usr/bin/setpriv', '--reuid', '64002', '--regid', '64002', '--clear-groups', '--'])
        self.assertEqual(argv[-3:], ['--compile-child', '/run-root/build', HEAD]); self.assertNotEqual(m.BUILDER_UID, 0)
        for bad in [('python3', '/s', '/b', HEAD), ('/p', '/s', 'b', HEAD), ('/p', '/s', '/b', 'main')]:
            with self.assertRaises(ValueError):
                m.child_argv(*bad)

    def test_child_refuses_wrong_identity_or_arguments(self):
        with self.assertRaisesRegex(ValueError, 'fixed_child_invocation_required'):
            m.compile_child(['--compile-child', '/b'])
        if os.getuid() != m.BUILDER_UID:
            with self.assertRaisesRegex(ValueError, 'builder_identity_required'):
                m.compile_child(['--compile-child', '/b', HEAD])


class Receipts(unittest.TestCase):
    def test_summary_requires_every_phase_but_runtime(self):
        receipts = {p: {'status': 'passed'} for p in m.PHASES}; receipts['runtime-evaluation'] = {'status': 'not_run'}
        self.assertTrue(m.summarize(receipts)['accepted'])
        for phase in m.PHASES[:-1]:
            changed = dict(receipts); changed[phase] = {'status': 'not_run'}
            self.assertFalse(m.summarize(changed)['accepted'])
        self.assertFalse(m.summarize({})['accepted']); self.assertFalse(m.summarize(receipts)['governanceEnabled'])
        self.assertIn('Governance activation', m.summarize(receipts)['notEstablished'])

    def test_receipt_bounded(self):
        self.assertEqual(m.bounded({'phase': 'x', 'blob': 'y' * (m.RECEIPT_LIMIT + 1)})['reason'], 'receipt_limit')


class SourceContracts(unittest.TestCase):
    def test_pinned_inputs_match_repository(self):
        for name, digest in m.PINNED_INPUTS.items():
            with self.subTest(name=name):
                self.assertEqual(hashlib.sha256((ROOT / name).read_bytes()).hexdigest(), digest)

    def test_never_steers_time_starts_services_or_runs_bootstrap_evaluation(self):
        text = (ROOT / 'scripts/governance_al2023_native.py').read_text()
        code = '\n'.join(line for line in text.splitlines() if not line.strip().startswith('#'))
        for bad in ['shell=True', "'systemctl'", '/usr/bin/systemctl', 'settimeofday', 'clock_settime', 'adjtimex', 'hwclock', 'date -s',
                    'boot.evaluate(', 'evaluate(HostOps', '.start_producer(', '.read_once(', '.isolate_services(', 'secrets', 'AWS_', 'useradd', 'userdel']:
            self.assertNotIn(bad, code, bad)
        self.assertIn("host.record('runtime-evaluation', 'not_run'", text)

    def test_reuses_existing_checks_by_import(self):
        text = (ROOT / 'scripts/governance_al2023_native.py').read_text()
        for name in ['op.compile_joined(', 'op.prepare_sources(', 'op.verify_packet(', 'op.validate_operational_elf(', 'op.verify_operational_symbols(',
                     'op.validate_dynamic_libraries(', 'op.freeze_registry_sources(', 'op.CompileContext(', 'boot.validate_packet(', 'boot.HostOps().validate(',
                     'boot.HostOps._root_path(', 'governance_linux_host_check.py']:
            self.assertIn(name, text)


if __name__ == '__main__':
    unittest.main()
