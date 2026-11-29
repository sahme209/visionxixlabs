"""Governance gate 1 on Amazon Linux 2023: native build plus protected install checks.

One exact owner-approved PR transition on a FREE, disposable GitHub-hosted runner using an
amazonlinux:2023 container. It reuses the joined compile plan and the symbol/import/ELF checks
from governance_operational_compile.py, the unmodified original-attempt journal check from
governance_linux_host_check.py, and the bootstrap's own validators. It never enables
Governance, never runs a Governance output as a service, never starts a time-steering service
and never touches the host clock.

This is CI-container evidence on AL2023, NOT the target AMI, NOT a production host, NOT
time/key-custody qualification and NOT activation. Import is inert; pure parts are tested in
scripts/tests/test_governance_al2023_native.py without any host action.
"""
from pathlib import Path
import hashlib, json, os, re, shutil, stat, subprocess, sys

sys.dont_write_bytecode = True
SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

REPOSITORY = 'sahme209/visionxixlabs'
BRANCH = 'claude/governance-al2023-native'
# Exact source-bound approval. None keeps the controller closed.
APPROVED_PR = 447
APPROVED_BEFORE = '321559e22d8c8b949be09feac1cc577486abfba3'
OWNER_DECISION = 'cmsg_01AEPcPS9zLShcLbEomVANbi1TWwzTtq4rXh4hHuoViEsW'
TARGET = 'x86_64-unknown-linux-gnu'
IMAGE = 'amazonlinux:2023.12.20261117.0@sha256:9cf762f5099b606bcd851391317af7cd75b11363c4816ebcb5e91292dd5736a7'
# The pinned image locks its dnf release version; observed and recorded, not overridden.
RELEASEVER = '2023.12.20261117'
# Installed by the workflow from that locked AL2023 repository; exact versions are recorded.
PACKAGES = ('coreutils', 'git', 'tar', 'xz', 'gcc', 'binutils', 'glibc-devel', 'kernel-headers', 'acl',
            'util-linux', 'findutils', 'python3.11', 'libstdc++')
NODE = {'version': '24.22.2', 'url': 'https://nodejs.org/dist/v24.22.2/node-v24.22.2-linux-x64.tar.xz',
        'sha256': '48cc0e21e048790e54c0cf5749c2725005313d652651c40b7a21feb9697aaf75', 'directory': 'node-v24.22.2-linux-x64'}
RUSTUP = {'version': '1.29.3', 'url': 'https://static.rust-lang.org/rustup/archive/1.29.3/x86_64-unknown-linux-gnu/rustup-init',
          'sha256': 'b1c8cb14e30889e7e2999e6b69e62d9e9b9ffc0f4df8180564d306d9680e6c55'}
RUST = {'toolchain': '1.99.1', 'rustcCommit': '58cf8f9c35b355199727627d07ae34a4e2846d67', 'cargoCommit': '5f94df478'}
# Additional host-evaluation package inputs not covered by the operational compiler packet.
PINNED_INPUTS = {
    'packages/verified-issuer-runtime/linux/time_host_evaluation_binding.c': '3c6dd52dd5dcdf2a3cbd0befa9109f1d9b7a252803d168edb6ef98234bc15571',
    'packages/verified-issuer-runtime/linux/host_reader_launcher.c': '9c8df9f2cf6f26801b7702f46bdd2eb07eb4b018cc239847ec0104cd328d3c74',
    'packages/verified-issuer-runtime/linux/host-evaluation-package.json': 'c16deacf0a5fba98117b5b17e10a7570c202c5152e5545b4cb233614c45c16b7',
    'scripts/linux-compile/host_evaluation_reader.mjs': '0de4778ed72f219f6120b02be705a5eccc52de2356c11c196ba08f263a1ab42b',
    'scripts/governance_host_evaluation_bootstrap.py': 'a526438fb7db965bb3ef6971dfed3e44e4d2f3dbedaf80764af30ac7e27bfa36',
    'scripts/governance_host_evaluation_inputs.py': '6e013e95c027c2f2c45a277d3ebb60c0a24f4ddccd83833cab4804757941c741',
    'scripts/governance_linux_host_check.py': '4c9359ba0ad4fef1a4a1bb192b0e9e7311c4d0031512e9167ea677eec870079d',
    'scripts/governance_original_attempt.py': '3bee1bd4b8cbf2e44cc3ab6c6f21fd6b04fb028280606603b5888ae719fc480f',
    'scripts/governance_operational_compile.py': '8f835a537748b296efadfad9cc3d9ea2867e3662047edab22eb3afc93f350eb6',
}
# Numeric identities only. Nothing is added to /etc/passwd or /etc/group.
JOURNAL_UID = 64001
# The reviewed network launcher refuses ruid 0 (as on the passing Ubuntu batch, compile runs
# as an ordinary user). Compile phases therefore run as this numeric non-root UID/GID.
BUILDER_UID = BUILDER_GID = 64002
READER_UID = READER_GID = 64010
PHASES = ('toolchain', 'joined-compile', 'symbol-checks', 'package-compile', 'journal-user', 'journal-root',
          'protected-install', 'upgrade', 'removal-cleanup', 'runtime-evaluation')
RECEIPT_LIMIT = 4 * 1024 * 1024
SCOPE = ('CI-container evidence on amazonlinux:2023 (free disposable GitHub-hosted runner). Not the target AMI, '
         'not a production host, not time/key custody, not activation. Governance stays disabled.')


def need(ok, reason='al2023_native_refused'):
    if not ok:
        raise ValueError(reason)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


# ---------------------------------------------------------------- pure checks
def validate_event(event, name, attempt):
    """Exact source-bound approval; neither environment nor event data grants approval."""
    need(isinstance(APPROVED_PR, int) and not isinstance(APPROVED_PR, bool) and APPROVED_PR > 0 and
         isinstance(APPROVED_BEFORE, str) and re.fullmatch('[0-9a-f]{40}', APPROVED_BEFORE) is not None and
         isinstance(OWNER_DECISION, str) and OWNER_DECISION.startswith('cmsg_'), 'native_run_not_approved')
    need(name == 'pull_request' and attempt == '1' and isinstance(event, dict) and event.get('action') == 'synchronize', 'wrong_event')
    pr = event.get('pull_request'); repo = event.get('repository')
    need(isinstance(pr, dict) and isinstance(repo, dict), 'malformed_event')
    head = pr.get('head'); base = pr.get('base')
    need(isinstance(head, dict) and isinstance(base, dict) and isinstance(head.get('repo'), dict) and isinstance(base.get('repo'), dict), 'malformed_event_ref')
    need(repo.get('full_name') == REPOSITORY and repo.get('private') is False and event.get('number') == APPROVED_PR and
         pr.get('number') == APPROVED_PR and event.get('before') == APPROVED_BEFORE, 'wrong_pull_request')
    need(base.get('ref') == 'main' and base['repo'].get('full_name') == REPOSITORY and head.get('ref') == BRANCH and
         head['repo'].get('full_name') == REPOSITORY, 'wrong_branch')
    sha = head.get('sha')
    need(isinstance(sha, str) and re.fullmatch('[0-9a-f]{40}', sha) is not None and sha != APPROVED_BEFORE and event.get('after') == sha, 'wrong_head')
    return sha


def os_release(text):
    rows = {}
    for line in text.splitlines():
        m = re.fullmatch(r'([A-Z_]+)=(.*)', line.strip())
        if m:
            rows[m[1]] = m[2].strip('"')
    need(rows.get('ID') == 'amzn' and rows.get('VERSION_ID') == '2023', 'not_amazon_linux_2023')
    return {'id': rows['ID'], 'versionId': rows['VERSION_ID'], 'prettyName': rows.get('PRETTY_NAME')}


def parse_rustc_version(text):
    rows = dict(re.findall(r'^([a-z-]+): (\S+)$', text, re.M))
    need(rows.get('release') == RUST['toolchain'] and rows.get('commit-hash') == RUST['rustcCommit'] and rows.get('host') == TARGET, 'rustc_version_changed')
    llvm = re.findall(r'^LLVM version: (\S+)$', text, re.M)
    return {'release': rows['release'], 'commit': rows['commit-hash'], 'host': rows['host'], 'llvm': llvm[0] if llvm else None}


def parse_cargo_version(text):
    m = re.fullmatch(r'cargo (\S+) \(([0-9a-f]+) (\d{4}-\d\d-\d\d)\)\n?', text)
    need(m is not None and m[1] == RUST['toolchain'] and m[2] == RUST['cargoCommit'], 'cargo_version_changed')
    return {'release': m[1], 'commit': m[2], 'date': m[3]}


def parse_rpm_versions(text, names=PACKAGES):
    """`rpm -q --whatprovides --qf '%{NAME} %{VERSION}-%{RELEASE}.%{ARCH}\\n' NAME...` output:
    one providing package row per requested name (a provider's NAME may differ)."""
    rows = []
    for line in text.splitlines():
        m = re.fullmatch(r'([A-Za-z0-9_.+-]+) (\S+)', line)
        need(m is not None, 'rpm_row_unknown')
        rows.append((m[1], m[2]))
    need(len(rows) == len(names), 'rpm_packages_incomplete')
    return {name: {'package': row[0], 'version': row[1]} for name, row in zip(names, rows)}


def validate_eval_features(text):
    need(isinstance(text, str) and 0 < len(text.encode()) <= 256 * 1024 and '\x00' not in text, 'feature_output_unavailable')
    m = re.fullmatch(r'clock-bound v3\.0\.0-rc\.0 \([^\r\n]+\) ([a-z0-9_,-]+)', text.splitlines()[0])
    need(m is not None and set(m[1].split(',')) == {'axiom-host-evaluation', 'daemon', 'tracing-subscriber'}, 'unexpected_host_evaluation_features')


def source_node_api_names(sources):
    names = set()
    for data in sources:
        names |= set(re.findall(r'\b(napi_[a-z_0-9]+)\s*\(', data.decode('utf-8')))
    return names


def validate_reader_imports(text, allowed):
    """Same row grammar as the operational addon check; imports must be a subset of the
    Node-API functions named in the exact pinned C sources (no undefined native contract)."""
    need(isinstance(text, str) and 0 < len(text.encode()) <= 256 * 1024 and text.endswith('\n'), 'reader_import_output_unavailable')
    found = set(); seen = set()
    for row in text.splitlines():
        m = re.fullmatch(r'\s*([Uw])\s+([A-Za-z_][A-Za-z0-9_]*(?:@GLIBC_[0-9]+(?:\.[0-9]+)*)?)', row)
        need(m is not None, 'unknown_reader_import_row')
        kind, name = m.groups(); need(name not in seen, 'duplicate_reader_import'); seen.add(name)
        if name.startswith('napi_'):
            need(kind == 'U' and name in allowed, 'unknown_node_api_import'); found.add(name)
        elif '@GLIBC_' in name:
            need(not name.startswith(('axiom_', 'node_api_')), 'unresolved_native_contract')
        else:
            need(kind == 'w' and name in {'_ITM_deregisterTMCloneTable', '_ITM_registerTMCloneTable', '__gmon_start__'}, 'unknown_reader_import')
    need(bool(found), 'node_api_imports_missing')
    return sorted(found)


def _version_key(text):
    return tuple(int(x) for x in text.split('.'))


def elf_linkage(objdump_text, program_text):
    """Observed interpreter, DT_NEEDED and GLIBC/GLIBCXX version references (objdump -p, readelf -l)."""
    need(isinstance(objdump_text, str) and isinstance(program_text, str) and len(objdump_text) <= 256 * 1024, 'linkage_output_unavailable')
    interp = re.findall(r'\[Requesting program interpreter: ([^\]\n]+)\]', program_text)
    needed = re.findall(r'^\s*NEEDED\s+(\S+)\s*$', objdump_text, re.M)
    need(len(set(needed)) == len(needed), 'duplicate_needed')
    overrides = re.findall(r'^\s*(RPATH|RUNPATH|AUDIT|DEPAUDIT|FILTER|AUXILIARY)\s', objdump_text, re.M)
    refs = {}
    for family, version in re.findall(r'\b(GLIBC|GLIBCXX|CXXABI|GCC)_([0-9]+(?:\.[0-9]+)*)\b', objdump_text):
        if family not in refs or _version_key(version) > _version_key(refs[family]):
            refs[family] = version
    need(len(interp) <= 1, 'ambiguous_interpreter')
    return {'interpreter': interp[0] if interp else None, 'needed': needed, 'maximumVersionReferences': refs, 'loaderOverrides': overrides}


PIDFD_DEFINE = '-DP_PIDFD=3'
# The package metadata step runs in its own CompileContext. Reusing the exact name the
# unchanged CompileContext.run already grants its 16 MiB stream limit to (attempt 3 used
# 'eval-locked-metadata', which fell back to 256 KiB). No limit is widened or added.
PACKAGE_METADATA_PHASE = 'locked-metadata'


def glibc_lacks_p_pidfd(version_text):
    """glibc < 2.36 <sys/wait.h> has no P_PIDFD (AL2023 ships 2.34; Ubuntu 24.04 ships 2.39)."""
    m = re.fullmatch(r'glibc (\d+)\.(\d+)', version_text or '')
    need(m is not None, 'glibc_version_unknown')
    return (int(m[1]), int(m[2])) < (2, 36)


def al2023_adjust_plan(plan, version_text):
    """The ONLY AL2023 recipe deviation: the frozen time_operational_owner.c uses P_PIDFD without
    the #ifndef fallback that the reviewed time_parent_binding.c carries. On glibc < 2.36 define it
    to the Linux uapi value 3 (identical to that fallback) for the owner compile only. Every other
    phase stays byte-identical to the passing Ubuntu plan."""
    adjusted = [dict(p, argv=list(p['argv'])) for p in plan]
    if not glibc_lacks_p_pidfd(version_text):
        return adjusted, []
    owner = [p for p in adjusted if p['name'] == 'operational-owner']
    need(len(owner) == 1 and owner[0]['argv'][4:6] == ['-I', owner[0]['argv'][5]] and PIDFD_DEFINE not in owner[0]['argv'], 'owner_phase_shape_changed')
    owner[0]['argv'].insert(6, PIDFD_DEFINE)
    return adjusted, [{'phase': 'operational-owner', 'added': PIDFD_DEFINE, 'reason': 'glibc %s <sys/wait.h> lacks P_PIDFD' % version_text}]


def package_plan(cc, cargo, source, native, out, sdk):
    """Host-evaluation package components (packages/verified-issuer-runtime/linux/host-evaluation-package.json)."""
    for p in (cc, cargo, source, native, out, sdk):
        need(isinstance(p, Path) and p.is_absolute() and '..' not in p.parts, 'fixed_absolute_compile_paths_required')
    c = [str(cc), '-std=c11', '-Wall', '-Wextra', '-I', str(native)]

    def phase(name, argv, output, seconds):
        return {'name': name, 'argv': argv, 'output': str(output), 'maximumSeconds': seconds, 'runtimeQualified': False, 'installed': False}
    publisher = out / 'time_publication.o'
    binary = out / 'rust' / TARGET / 'release/axiom-host-evaluation'
    addon = out / 'host_reader.node'
    launcher = out / 'host_reader_launcher'
    return [
        phase('eval-publisher-object', c + ['-O2', '-fPIC', '-c', str(native / 'time_publication.c'), '-o', str(publisher)], publisher, 30),
        phase('host-evaluation', [str(cargo), 'rustc', '--locked', '--offline', '--target', TARGET, '--no-default-features', '--features', 'axiom-host-evaluation',
                                  '--package', 'clock-bound', '--bin', 'axiom-host-evaluation', '--release', '--', '-C', 'link-arg=' + str(publisher),
                                  '-C', 'link-arg=-Wl,--no-undefined', '-C', 'link-arg=-lrt', '-C', 'link-arg=-lc'], binary, 1500),
        phase('host-reader-addon', c + ['-O2', '-DNAPI_VERSION=8', '-DNODE_GYP_MODULE_NAME=axiom_host_reader', '-I', str(sdk), '-fPIC', '-shared', '-pthread',
                                        *[str(native / n) for n in ('time_host_evaluation_binding.c', 'time_parent_binding.c', 'time_worker_protocol.c', 'time_publication.c')],
                                        '-lrt', '-o', str(addon)], addon, 30),
        phase('host-reader-launcher', c + ['-O2', '-fPIE', '-pie', str(native / 'host_reader_launcher.c'), '-o', str(launcher)], launcher, 30),
    ]


# -------------------------------------------------------------- package layout
def package_files(artifacts, compatibility, licenses):
    """Map built bytes into the bootstrap's FIXED_FILES layout with modes. artifacts: name->bytes."""
    import governance_host_evaluation_bootstrap as boot
    rows = {
        'bin/axiom-host-evaluation': (artifacts['host-evaluation'], 0o555),
        'bin/time_worker': (artifacts['worker'], 0o555),
        'bin/node': (artifacts['node'], 0o555),
        'bin/host_reader_launcher': (artifacts['host-reader-launcher'], 0o555),
        'reader/host_reader.node': (artifacts['host-reader-addon'], 0o555),
        'reader/host_reader.mjs': (artifacts['host-reader-mjs'], 0o444),
        'COMPATIBILITY.json': ((json.dumps(compatibility, indent=2, sort_keys=True) + '\n').encode(), 0o444),
        'LICENSES.txt': (licenses, 0o444),
    }
    need(set(rows) == boot.FIXED_FILES, 'fixed_file_set_changed')
    for name, (data, mode) in rows.items():
        need(isinstance(data, bytes) and 0 < len(data) <= 1024 * 1024 * 1024 and mode & 0o7022 == 0, 'package_member_invalid')
    return rows


def compatibility_document(generation, observations, node_version):
    """Honest observation. Deliberately does NOT name the target AMI or claim reviewed linkage:
    the bootstrap's compatibility binding is therefore expected to refuse in this container."""
    return {'format': 1, 'packageGeneration': generation, 'targetAmi': None, 'architecture': 'x86_64', 'nodeVersion': node_version,
            'evidenceKind': 'ci-container-elf-linkage-observation', 'observedImage': IMAGE, 'reviewed': False,
            'targetCompatibilityQualified': False, 'observations': observations}


def build_packet(files, reader_uid=READER_UID, reader_gid=READER_GID):
    import governance_host_evaluation_bootstrap as boot
    packet = {'format': 1, 'assurance': 'trusted-operational-host-evaluation-only', 'ami': 'ami-001cbfee94278a792',
              'readerUid': reader_uid, 'readerGid': reader_gid,
              'files': {name: {'sha256': sha256(data), 'bytes': len(data)} for name, (data, _) in sorted(files.items())}}
    return boot.validate_packet(packet)


def licenses_text(node_license, crate_rows, upstream):
    lines = ['Axiom host-evaluation package (CI container evidence build). This file is an observed notice',
             'collection, NOT a reviewed complete license package.', '', '== Rust dependencies (name version license) ==']
    for row in sorted(crate_rows, key=lambda r: (r['name'], r['version'])):
        lines.append('%s %s %s' % (row['name'], row['version'], row.get('license') or 'UNKNOWN'))
    for name, data in sorted(upstream.items()):
        lines += ['', '== clock-bound upstream: %s ==' % name, data.decode('utf-8', 'replace').rstrip()]
    lines += ['', '== Node.js %s LICENSE ==' % NODE['version'], node_license.decode('utf-8', 'replace').rstrip(), '']
    return '\n'.join(lines).encode()


# -------------------------------------------------------- protected installer
def _no_acl(path):
    names = os.listxattr(path, follow_symlinks=False) if hasattr(os, 'listxattr') else []
    need(not any(n in ('system.posix_acl_access', 'system.posix_acl_default', 'security.capability') for n in names), 'acl_or_capability_present')


def _write_exclusive(path, data, mode, owner):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        view = memoryview(data); written = 0
        while written < len(view):
            written += os.write(fd, view[written:])
        os.fsync(fd)
        if owner is not None:
            os.fchown(fd, owner[0], owner[1])
        os.fchmod(fd, mode)
    finally:
        os.close(fd)


def _fsync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def stage_tree(staging, files, owner):
    """Write a fresh tree; refuses if it exists. owner=(uid,gid) or None (tests)."""
    need(staging.is_absolute() and not os.path.lexists(staging), 'staging_exists')
    os.mkdir(staging, 0o700)
    dirs = sorted({str(Path(n).parent) for n in files if str(Path(n).parent) != '.'})
    for d in dirs:
        os.mkdir(staging / d, 0o700)
    for name, (data, mode) in sorted(files.items()):
        need(re.fullmatch(r'[A-Za-z0-9_.+-]+(/[A-Za-z0-9_.+-]+)?', name) is not None, 'unsafe_member')
        _write_exclusive(staging / name, data, mode, owner)
    for d in [*dirs, '.']:
        p = staging / d
        if owner is not None:
            os.chown(p, owner[0], owner[1])
        os.chmod(p, 0o755); _fsync_dir(p)


def verify_tree(root, packet, uid):
    """Exact fixed set, regular files, owner, no group/world write or set-id, no ACL, exact bytes."""
    st = os.lstat(root)
    need(stat.S_ISDIR(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o7022, 'package_root_unsafe'); _no_acl(root)
    seen = set(); dirs = set()
    for current, subdirs, names in os.walk(root, followlinks=False):
        for d in subdirs:
            p = Path(current) / d; s = os.lstat(p)
            need(stat.S_ISDIR(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o7022, 'package_directory_unsafe'); _no_acl(p)
            dirs.add(p.relative_to(root).as_posix())
        for n in names:
            seen.add((Path(current) / n).relative_to(root).as_posix())
    need(seen == set(packet['files']), 'package_member_set_changed')
    need(dirs == {str(Path(n).parent) for n in packet['files'] if '/' in n}, 'package_directory_set_changed')
    modes = {}
    for name, want in packet['files'].items():
        p = root / name; s = os.lstat(p)
        need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and s.st_nlink == 1 and not s.st_mode & 0o7222, 'package_file_unsafe'); _no_acl(p)
        fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        try:
            digest = hashlib.sha256()
            while True:
                chunk = os.read(fd, 1 << 20)
                if not chunk:
                    break
                digest.update(chunk)
        finally:
            os.close(fd)
        need(s.st_size == want['bytes'] and digest.hexdigest() == want['sha256'], 'package_file_changed')
        modes[name] = oct(stat.S_IMODE(s.st_mode))
    return modes


def write_packet(directory, packet, owner):
    """Atomic packet replacement: exclusive 0400 temporary then rename over packet.json."""
    data = (json.dumps(packet, indent=2, sort_keys=True) + '\n').encode()
    need(len(data) <= 256 * 1024, 'packet_too_large')
    temporary = directory / ('.packet.json.tmp-' + sha256(data)[:16])
    _write_exclusive(temporary, data, 0o400, owner)
    os.rename(temporary, directory / 'packet.json'); _fsync_dir(directory)
    return sha256(data)


def exchange(a, b):
    """renameat2(RENAME_EXCHANGE): both names always exist; no partial package is ever visible."""
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    function = getattr(libc, 'renameat2', None)
    need(function is not None, 'renameat2_unavailable')
    if function(-100, os.fsencode(str(a)), -100, os.fsencode(str(b)), 2) != 0:
        raise OSError(ctypes.get_errno(), 'renameat2 exchange failed')


def remove_tree(path, parent):
    need(path.parent == parent and not path.is_symlink(), 'remove_outside_owned_parent')
    if os.path.lexists(path):
        shutil.rmtree(path)
    need(not os.path.lexists(path), 'remove_incomplete')


def snapshot(paths):
    """Names and identity of fixed host locations, used to prove cleanup left nothing behind."""
    result = {}
    for p in paths:
        p = Path(p)
        if p.is_dir():
            result[str(p)] = sorted(os.listdir(p))
        elif p.is_file():
            result[str(p)] = sha256(p.read_bytes())
        else:
            result[str(p)] = None
    return result


def bounded(record):
    text = json.dumps(record, sort_keys=True, ensure_ascii=True)
    if len(text.encode()) > RECEIPT_LIMIT:
        return {'phase': record.get('phase'), 'status': 'failed', 'reason': 'receipt_limit', 'governanceEnabled': False}
    return record


def summarize(receipts):
    statuses = {name: receipts.get(name, {}).get('status', 'not_run') for name in PHASES}
    required = [p for p in PHASES if p != 'runtime-evaluation']
    return {'phases': statuses, 'accepted': all(statuses[p] == 'passed' for p in required), 'governanceEnabled': False,
            'scope': SCOPE, 'notEstablished': ['target AMI ami-001cbfee94278a792 compatibility', 'production host installation',
                                               'runtime time-source behaviour (bootstrap evaluate)', 'time/key custody', 'fleet/people/provider acceptance',
                                               'Governance activation']}


# ------------------------------------------------------------- hosted actions
class Host:
    """Actual CI actions. NEVER constructed by the unit tests."""

    def __init__(self, repo, root, emit):
        self.repo = repo; self.root = root; self.emit = emit
        self.receipts = {}

    def record(self, phase, status, **facts):
        record = bounded({'phase': phase, 'status': status, 'governanceEnabled': False, **facts})
        self.receipts[phase] = record
        path = self.root / 'receipts' / (phase + '.json'); n = 2
        while os.path.lexists(path):
            path = self.root / 'receipts' / ('%s-%d.json' % (phase, n)); n += 1
        _write_exclusive(path, (json.dumps(record, indent=2, sort_keys=True) + '\n').encode(), 0o644, None)
        self.emit({'evidenceKind': 'al2023-gate1-receipt/1', 'record': record})
        return record

    @staticmethod
    def run(argv, timeout, env=None, cwd='/', limit=256 * 1024):
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, cwd=cwd,
                                env=env or {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'})
        need(len(result.stdout) <= limit and len(result.stderr) <= limit, 'command_output_limit')
        return result

    def download(self, url, digest, target):
        import urllib.request
        with urllib.request.urlopen(url, timeout=120) as response:
            data = response.read(256 * 1024 * 1024 + 1)
        need(len(data) <= 256 * 1024 * 1024 and sha256(data) == digest, 'download_digest_mismatch')
        _write_exclusive(target, data, 0o500, None)
        return {'url': url, 'sha256': digest, 'bytes': len(data)}

    # -- toolchain
    def toolchain(self):
        tools_root = self.root / 'tools'; os.mkdir(tools_root, 0o755)  # root-owned, read-only to the builder
        rpm = self.run(['/usr/bin/rpm', '-q', '--whatprovides', '--qf', '%{NAME} %{VERSION}-%{RELEASE}.%{ARCH}\\n', *PACKAGES], 30)
        need(rpm.returncode == 0, 'rpm_query_failed')
        packages = parse_rpm_versions(rpm.stdout.decode())
        node_archive = tools_root / 'node.tar.xz'
        node_download = self.download(NODE['url'], NODE['sha256'], node_archive)
        import tarfile
        with tarfile.open(node_archive, 'r:xz') as archive:
            need(hasattr(tarfile, 'data_filter'), 'tar_data_filter_unavailable')
            archive.extractall(tools_root, filter='data')
        node_root = tools_root / NODE['directory']
        rustup = tools_root / 'rustup-init'
        rustup_download = self.download(RUSTUP['url'], RUSTUP['sha256'], rustup)
        env = {'PATH': '/usr/bin:/bin', 'HOME': str(tools_root), 'RUSTUP_HOME': str(tools_root / 'rustup'), 'CARGO_HOME': str(tools_root / 'cargo'),
               'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8', 'RUSTUP_INIT_SKIP_PATH_CHECK': 'yes'}
        installed = self.run([str(rustup), '-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', RUST['toolchain'],
                              '--default-host', TARGET], 600, env=env, limit=4 * 1024 * 1024)
        need(installed.returncode == 0, 'rustup_install_failed')
        bindir = tools_root / 'rustup/toolchains' / (RUST['toolchain'] + '-' + TARGET) / 'bin'
        rustc = self.run([str(bindir / 'rustc'), '-vV'], 30); cargo = self.run([str(bindir / 'cargo'), '-V'], 30, env={'PATH': '/usr/bin:/bin', 'RUSTC': str(bindir / 'rustc')})
        rust = {'rustc': parse_rustc_version(rustc.stdout.decode()), 'cargo': parse_cargo_version(cargo.stdout.decode())}
        tools = {'cargo': bindir / 'cargo', 'rustc': bindir / 'rustc', 'rustdoc': bindir / 'rustdoc', 'cc': Path('/usr/bin/gcc').resolve(strict=True),
                 'git': Path('/usr/bin/git').resolve(strict=True), 'nm': Path('/usr/bin/nm').resolve(strict=True), 'readelf': Path('/usr/bin/readelf').resolve(strict=True),
                 'objdump': Path('/usr/bin/objdump').resolve(strict=True), 'true': Path('/usr/bin/true').resolve(strict=True), 'node': node_root / 'bin/node'}
        versions = {}
        for name in ('cc', 'git', 'nm', 'readelf', 'objdump'):
            out = self.run([str(tools[name]), '--version'], 30); need(out.returncode == 0, 'tool_version_failed')
            versions[name] = out.stdout.decode().splitlines()[0]
        node_version = self.run([str(tools['node']), '--version'], 30).stdout.decode().strip()
        need(node_version == 'v' + NODE['version'], 'node_version_changed')
        from governance_operational_compile import TOOL_PROOF, _read_regular
        proof = json.loads(_read_regular(self.repo / TOOL_PROOF))
        identities = {}
        for name, path in tools.items():
            need(path.is_absolute() and path.is_file() and not path.is_symlink(), 'tool_path_unavailable')
            digest = sha256(path.read_bytes()); identities[name] = {'path': str(path), 'sha256': digest}
            if name in ('cargo', 'rustc', 'rustdoc'):
                identities[name]['matchesUbuntuPassingBatchBytes'] = digest == proof['tools'][name]['sha256']
        sysroot = bindir.parent
        stdlib = {}
        for name, pattern in (('std', 'libstd-*.rlib'), ('core', 'libcore-*.rlib')):
            paths = list((sysroot / 'lib/rustlib' / TARGET / 'lib').glob(pattern)); need(len(paths) == 1, 'stdlib_missing')
            digest = sha256(paths[0].read_bytes())
            stdlib[name] = {'sha256': digest, 'matchesUbuntuPassingBatchBytes': digest == proof['standardLibrarySha256'][name]}
        glibc = os.confstr('CS_GNU_LIBC_VERSION')
        osr = os_release(Path('/etc/os-release').read_text())
        observed = Path('/etc/dnf/vars/releasever').read_text().strip() if Path('/etc/dnf/vars/releasever').is_file() else None
        facts = {'image': IMAGE, 'releasever': {'expected': RELEASEVER, 'observed': observed, 'matches': observed == RELEASEVER}, 'osRelease': osr, 'kernel': os.uname().release, 'glibc': glibc, 'python': sys.version.split()[0],
                 'rpmPackages': packages, 'node': {**node_download, 'version': node_version}, 'rustupInit': {**rustup_download, 'version': RUSTUP['version']},
                 'rust': rust, 'toolVersions': versions, 'toolIdentities': identities, 'standardLibrary': stdlib}
        self.record('toolchain', 'passed', **facts)
        return tools, node_root


def _compile(host, tools, node_root, head):
    """Joined compile (same plan/checks as the passing Ubuntu batch) then host-evaluation package
    components, each in its own owned CompileContext. Never raises: failures are recorded."""
    result = {'joined': {'accepted': False, 'records': []}, 'package': None}
    try:
        return _compile_inner(host, tools, node_root, head, result)
    except BaseException as error:
        result['joined'].setdefault('error', _reason(error)); result['joined']['accepted'] = False
        return result


def _reason(error):
    return str(error) if isinstance(error, ValueError) else type(error).__name__ + ': ' + str(error)[:300]


def _compile_inner(host, tools, node_root, head, result):
    import time
    import governance_operational_compile as op
    from governance_linux_compile_supervisor import supervise
    from governance_build_ipc_compile import header_dependencies, validate_filter_description, validate_fixture_result
    from governance_native_worker_compile import validate_sdk
    from governance_rust_spawn_diagnostic import prepare_crate, assert_no_cargo_config
    from governance_host_evaluation_inputs import evaluation_files
    from governance_linux_compile_inputs import safe_path
    repo = host.repo; root = host.root / 'joined'; os.mkdir(root, 0o700)
    for name in ('home', 'cargo-home'):
        (root / name).mkdir(mode=0o700)
    raw = op._read_regular(repo / op.PACKET); op.verify_packet(repo, raw)
    for name, digest in PINNED_INPUTS.items():
        need(sha256(op._read_regular(repo / name)) == digest, 'pinned_input_changed:' + name)
    proof = json.loads(op._read_regular(repo / op.TOOL_PROOF)); sdk_proof = json.loads(op._read_regular(repo / op.SDK_PROOF))
    sdk = node_root / 'include/node'
    frozen = {}; trees = {}

    def freeze(path, expected=None):
        path = Path(path); digest = sha256(op._read_regular(path, 256 * 1024 * 1024))
        need(expected is None or digest == expected, 'compiler_input_identity_changed')
        need(str(path) not in frozen or frozen[str(path)] == digest, 'compiler_input_rebound'); frozen[str(path)] = digest

    for name in ('cargo', 'cc', 'git', 'nm', 'readelf', 'objdump', 'rustc', 'rustdoc', 'true', 'node'):
        freeze(tools[name])
    sdk_observed = validate_sdk(sdk)
    for name, digest in sdk_observed['headers'].items():
        freeze(sdk / name, digest)
    sysroot = tools['rustc'].parent.parent
    for pattern in ('libstd-*.rlib', 'libcore-*.rlib'):
        freeze(list((sysroot / 'lib/rustlib' / TARGET / 'lib').glob(pattern))[0])

    def seal_tree(path):
        path = Path(path); key = str(path); snap = op.source_topology(path)
        need(key not in trees or trees[key] == snap, 'source_topology_rebound'); trees[key] = snap

    def verify():
        op.verify_packet(repo, raw)
        for name, digest in PINNED_INPUTS.items():
            need(sha256(op._read_regular(repo / name)) == digest, 'pinned_input_changed')
        for name, snap in trees.items():
            op.verify_topology(Path(name), snap)
        for name, digest in frozen.items():
            need(sha256(op._read_regular(Path(name), 256 * 1024 * 1024)) == digest, 'frozen_compiler_input_changed')

    tool_paths = {str(tools[n]) for n in ('cargo', 'cc', 'git', 'nm', 'readelf', 'objdump', 'rustc', 'rustdoc', 'true', 'node')}
    joined = result['joined']; joined['sdkMatchesUbuntuPassingBatchHeaders'] = sdk_observed == sdk_proof['sdk']
    context = op.CompileContext(root, set(tool_paths), verify, supervise, time.monotonic)
    context.emit = lambda record: host.emit({'evidenceKind': 'al2023-compile-phase/1', 'record': record})
    launcher = root / 'network_launcher'; env = op.compiler_environment(root, root / 'outputs', tools['rustc'], tools['rustdoc']); native = None
    try:
        with context:
            observed = context.run('source-head', [str(tools['git']), '-c', 'safe.directory=' + str(repo), 'rev-parse', 'HEAD'], 10, cwd=repo, env=env)
            need(observed.strip() == head, 'checkout_head_changed')
            assembly = op.prepare_sources(repo, root / 'inputs'); source = Path(assembly['sourceRoot']); native = Path(assembly['nativeRoot'])
            for path in source.rglob('*'):
                need(not path.is_symlink(), 'source_symlink')
                if path.is_file():
                    freeze(path)
            for path in native.iterdir():
                freeze(path)
            seal_tree(source)
            for parent in [source, *source.parents]:
                need(not (parent / '.cargo/config').exists() and not (parent / '.cargo/config.toml').exists(), 'inherited_cargo_config')
            for name in ('network_launcher.c', 'compiler_profile.h', 'benign_fixture.c'):
                data = op._read_regular(repo / 'scripts/linux-compile' / name); target = native / name
                target.write_bytes(data); target.chmod(0o600); freeze(target, sha256(data))
            seal_tree(native)
            for name in ('network_launcher', 'benign_fixture'):
                target = root / name
                deps = context.run(name.replace('_', '-') + '-headers', [str(tools['cc']), '-std=c11', '-I', str(native), '-M', str(native / (name + '.c'))], 15, cwd=repo, env=env)
                for path, digest in header_dependencies(deps).items():
                    freeze(path, digest)
                context.run(name.replace('_', '-') + '-compile', [str(tools['cc']), '-std=c11', '-Wall', '-Wextra', '-Werror', '-I', str(native), str(native / (name + '.c')), '-o', str(target)], 30, cwd=repo, env=env)
                freeze(target)
            context.tools = frozenset([*context.tools, str(launcher), str(root / 'benign_fixture')])
            description = context.run('filter-description', [str(launcher), '--describe'], 10, env=env)
            profile = validate_filter_description(description, op._read_regular(native / 'compiler_profile.h').decode())
            need(profile['programSha256'] == proof['filterProgramSha256'], 'compiler_filter_changed')
            checked = context.run('restriction-preflight', [str(root / 'benign_fixture'), str(root / 'fixture-owned-file'), str(tools['true'])], 10, env=env, launcher=launcher)
            validate_fixture_result(checked)
            crate = root / 'tiny-crate'
            for path, digest in prepare_crate(crate).items():
                freeze(path, digest)
            seal_tree(crate); assert_no_cargo_config(crate, root / 'cargo-home')
            tiny_env = dict(env); tiny_env['CARGO_TARGET_DIR'] = str(root / 'tiny-target')
            context.run('tiny-offline-cargo', [str(tools['cargo']), 'rustc', '--offline', '--locked', '--target', TARGET, '--lib', '--no-default-features'], 30, cwd=crate, env=tiny_env, launcher=launcher)
            original_plan = op.compile_plan
            deviations = []

            def adjusted_plan(*args):
                plan, rows = al2023_adjust_plan(original_plan(*args), os.confstr('CS_GNU_LIBC_VERSION')); deviations.extend(rows); return plan
            op.compile_plan = adjusted_plan
            try:
                joined.update(op.compile_joined(context, repo, assembly, tools, sdk, env, launcher, freeze, seal_tree))
            finally:
                op.compile_plan = original_plan; joined['recipeDeviations'] = deviations
            verify(); joined['accepted'] = True
    except BaseException as error:
        joined['accepted'] = False; joined['error'] = _reason(error)
    finally:
        joined['records'] = context.records; joined['retired'] = context.retired or context.cancelled
        try:
            verify(); joined['finalFrozenInputsMatched'] = True
        except BaseException:
            joined['finalFrozenInputsMatched'] = False; joined['accepted'] = False
        manifest = json.dumps(frozen, sort_keys=True, separators=(',', ':'), ensure_ascii=True)
        joined['frozenInputManifestSha256'] = sha256(manifest.encode()); joined['frozenInputCount'] = len(frozen)
    if joined.get('accepted') is not True:
        return result

    # ---- host-evaluation package components, separate owned context
    package = result['package'] = {'accepted': False, 'records': []}
    try:
        _package(host, result, tools, sdk, repo, root, native, env, launcher, tool_paths, freeze, seal_tree, verify, context.emit)
    except BaseException as error:
        package['accepted'] = False; package['error'] = _reason(error)
    return result


def _package(host, result, tools, sdk, repo, root, native, env, launcher, tool_paths, freeze, seal_tree, verify, emit):
    import time
    import governance_operational_compile as op
    from governance_linux_compile_supervisor import supervise
    from governance_build_ipc_compile import header_dependencies
    from governance_host_evaluation_inputs import evaluation_files
    from governance_linux_compile_inputs import safe_path
    package = result['package']
    proot = host.root / 'package'; os.mkdir(proot, 0o700)
    source_files = evaluation_files(repo)
    need(len(source_files) == 325, 'evaluation_source_members_changed')
    esource = proot / 'source'; enative = proot / 'native'; os.mkdir(esource, 0o700); os.mkdir(enative, 0o700)
    for name, data in source_files.items():
        path = esource / safe_path(name); path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        _write_exclusive(path, data, 0o600, None); freeze(path)
    seal_tree(esource)
    for name in ('time_publication.c', 'time_publication.h', 'time_parent_binding.c', 'time_parent_binding.h', 'time_worker_protocol.c', 'time_worker_protocol.h', 'runtime_profile.h'):
        data = op._read_regular(native / name); _write_exclusive(enative / name, data, 0o600, None); freeze(enative / name, sha256(data))
    for name in ('time_host_evaluation_binding.c', 'host_reader_launcher.c'):
        rel = 'packages/verified-issuer-runtime/linux/' + name
        data = op._read_regular(repo / rel); need(sha256(data) == PINNED_INPUTS[rel], 'pinned_input_changed')
        _write_exclusive(enative / name, data, 0o600, None); freeze(enative / name, sha256(data))
    seal_tree(enative)
    pcontext = op.CompileContext(proot, set(tool_paths) | {str(launcher)}, verify, supervise, time.monotonic)
    pcontext.emit = emit
    out = proot / 'outputs'; os.mkdir(out, 0o700)
    try:
        with pcontext:
            penv = dict(env); penv['CARGO_TARGET_DIR'] = str(out / 'rust')
            raw_meta = pcontext.run(PACKAGE_METADATA_PHASE, [str(tools['cargo']), 'metadata', '--locked', '--offline', '--format-version', '1', '--filter-platform', TARGET,
                                                             '--no-default-features', '--features', 'clock-bound/axiom-host-evaluation'], 60, cwd=esource, env=penv, launcher=launcher)
            lock = op._read_regular(esource / 'Cargo.lock', 1024 * 1024)
            crates = op.freeze_registry_sources(json.loads(raw_meta), lock, Path(env['CARGO_HOME']), freeze, esource, seal_tree)
            features = pcontext.run('eval-features', [str(tools['cargo']), 'tree', '--locked', '--offline', '--target', TARGET, '--package', 'clock-bound', '--no-default-features',
                                                      '--features', 'axiom-host-evaluation', '--edges', 'normal,build', '--prefix', 'none', '--format', '{p} {f}'], 30, cwd=esource, env=penv, launcher=launcher)
            validate_eval_features(features)
            plan = package_plan(tools['cc'], tools['cargo'], esource, enative, out, sdk)
            for phase in plan:
                argv = phase['argv']
                if argv[0] == str(tools['cc']):
                    sources = [n for n in argv if n.endswith('.c')]
                    options = [v for v in argv[1:next(i for i, n in enumerate(argv) if n.endswith('.c'))] if v not in ('-c', '-shared', '-pie')]
                    for index, path in enumerate(sources):
                        deps = pcontext.run(phase['name'] + '-headers-' + str(index), [str(tools['cc']), *options, '-M', path], 15, env=penv, launcher=launcher)
                        for header, digest in header_dependencies(deps).items():
                            freeze(header, digest)
                pcontext.run(phase['name'], argv, phase['maximumSeconds'], cwd=esource, env=penv, launcher=launcher); freeze(Path(phase['output']))
            artifacts = {p['name']: Path(p['output']) for p in plan if p['name'] != 'eval-publisher-object'}
            artifacts['worker'] = root / 'outputs/time_worker'; artifacts['node'] = tools['node']
            allowed = source_node_api_names([op._read_regular(enative / n) for n in ('time_host_evaluation_binding.c', 'time_parent_binding.c')])
            inspected = {}
            kinds = {'host-evaluation': 'owner', 'host-reader-launcher': 'owner', 'worker': 'worker', 'host-reader-addon': 'addon'}
            for name, path in artifacts.items():
                freeze(path); proof_row = op.artifact_identity(path)
                if name in kinds:
                    elf = pcontext.run(name + '-pkg-elf', [str(tools['readelf']), '-h', str(path)], 10, env=penv, launcher=launcher); op.validate_operational_elf(elf, kinds[name])
                    proof_row['elf'] = elf
                    dynamic = pcontext.run(name + '-pkg-dynamic', [str(tools['readelf']), '-d', '--wide', str(path)], 10, env=penv, launcher=launcher)
                    proof_row['neededLibraries'] = op.validate_dynamic_libraries(dynamic)
                    required = {'host-reader-launcher': ('main',), 'worker': ('main', 'axiom_time_capture_v2', 'axiom_worker_capture_encode'),
                                'host-reader-addon': ('napi_register_module_v1', 'axiom_time_parent_create_private')}.get(name)
                    if required:
                        symbols = pcontext.run(name + '-pkg-symbols', [str(tools['nm']), '--extern-only', '--defined-only', str(path)], 20, env=penv, launcher=launcher)
                        proof_row['requiredSymbols'] = op.verify_operational_symbols(symbols, required, 'worker')
                    else:
                        proof_row['requiredSymbols'] = 'not_checked: release profile strip=true removes the static symbol table (recipe unchanged)'
                    if name == 'host-reader-addon':
                        imports = pcontext.run('host-reader-imports', [str(tools['nm']), '--dynamic', '--undefined-only', str(path)], 10, env=penv, launcher=launcher)
                        proof_row['nodeApiImports'] = validate_reader_imports(imports, allowed)
                private = pcontext.run(name + '-pkg-linkage', [str(tools['objdump']), '-p', str(path)], 20, env=penv, launcher=launcher)
                program = pcontext.run(name + '-pkg-program', [str(tools['readelf']), '-l', '--wide', str(path)], 10, env=penv, launcher=launcher)
                proof_row['linkage'] = elf_linkage(private, program); proof_row['governanceOutputExecuted'] = False
                if name == 'node':
                    proof_row['note'] = 'upstream Node.js toolchain binary; executed only as `node --version` during toolchain setup'
                need(name == 'node' or not proof_row['linkage']['loaderOverrides'], 'dynamic_loader_override')
                inspected[name] = proof_row
            verify()
            package.update({'accepted': True, 'artifacts': inspected, 'artifactPaths': {k: str(v) for k, v in artifacts.items()}, 'crates': crates})
    finally:
        package['records'] = pcontext.records; package['retired'] = pcontext.retired or pcontext.cancelled


def _journal(host, as_root):
    """Unmodified governance_linux_host_check.py on AL2023; the non-root run uses a numeric UID."""
    import tempfile
    base = Path(tempfile.mkdtemp(prefix='axiom-journal-src-')); os.chmod(base, 0o755)
    try:
        (base / 'scripts').mkdir(mode=0o755)
        copied = {}
        for name in ('governance_linux_host_check.py', 'governance_original_attempt.py'):
            data = (host.repo / 'scripts' / name).read_bytes()
            need(sha256(data) == PINNED_INPUTS['scripts/' + name], 'journal_source_changed')
            _write_exclusive(base / 'scripts' / name, data, 0o644, None); copied[name] = sha256(data)
        python = sys.executable
        argv = [python, '-I', str(base / 'scripts/governance_linux_host_check.py')]
        if as_root:
            argv.append('--root')
        else:
            argv = ['/usr/bin/setpriv', '--reuid', str(JOURNAL_UID), '--regid', str(JOURNAL_UID), '--clear-groups', '--', *argv]
        result = host.run(argv, 600, env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'})
        try:
            data = json.loads(result.stdout.decode())
        except ValueError:
            data = None
        ok = result.returncode == 0 and isinstance(data, dict) and data.get('passed') is True and data.get('governanceEnabled') is False
        if data is not None:
            need(data.get('source', {}).get('scripts/governance_linux_host_check.py') == copied['governance_linux_host_check.py'], 'journal_source_mismatch')
        facts = {'asRoot': as_root, 'uid': 0 if as_root else JOURNAL_UID, 'returncode': result.returncode, 'sources': copied,
                 'receipt': data, 'stderrTail': result.stderr.decode('utf-8', 'replace')[-4096:]}
        if data is not None:
            facts['scenarios'] = {'total': len(data.get('results', [])), 'passed': sum(r.get('passed') is True for r in data.get('results', []))}
        return ok, facts
    finally:
        shutil.rmtree(base, ignore_errors=True)


def _bootstrap_validate(packet):
    """Run the bootstrap's own HostOps.validate; report the fixed refusal category."""
    import governance_host_evaluation_bootstrap as boot
    try:
        boot.HostOps().validate(packet)
        return 'passed'
    except ValueError as error:
        return str(error)


def _compatibility_predicate(packet):
    import governance_host_evaluation_bootstrap as boot
    c = json.loads((boot.PACKAGE / 'COMPATIBILITY.json').read_text())
    return c.get('targetAmi') == packet['ami'] and c.get('architecture') == 'x86_64' and c.get('nodeVersion') == '24.22.2' and c.get('evidenceKind') == 'reviewed-target-elf-linkage'


def _install_checks(host, packet):
    """Validators after an install/upgrade. 'packet_refused' from HostOps.validate after every
    file passed _root_path + exact hash is the compatibility binding (expected in a container)."""
    import governance_host_evaluation_bootstrap as boot
    boot.validate_packet(packet)
    boot.HostOps._root_path(boot.PACKET.parent, True); before = boot.HostOps._root_path(boot.PACKET)
    need(stat.S_IMODE(before.st_mode) == 0o400 and before.st_size <= 256 * 1024, 'packet_file_unsafe')
    on_disk = json.loads(boot.PACKET.read_text()); need(on_disk == packet and boot.validate_packet(on_disk) == packet, 'packet_file_changed')
    modes = verify_tree(boot.PACKAGE, packet, 0)
    outcome = _compatibility_predicate(packet)
    result = _bootstrap_validate(packet)
    need(result == 'packet_refused' and outcome is False, 'unexpected_bootstrap_validate:' + result)
    return {'fixedFileModes': modes, 'bootstrapValidatePacket': 'passed', 'bootstrapPacketFileChecks': 'passed', 'exactTreeVerified': True,
            'bootstrapHostOpsValidate': result, 'compatibilityBindingHolds': outcome,
            'interpretation': 'All fixed files passed the bootstrap root-owner/mode/ACL/identity/hash checks; HostOps.validate then refused at the '
                              'COMPATIBILITY.json target binding because this container is not the target AMI and no reviewed linkage evidence exists.'}


def _negative_checks(host, packet):
    import governance_host_evaluation_bootstrap as boot
    rows = {}
    target = boot.PACKAGE / 'bin/time_worker'
    os.chmod(target, 0o575); rows['groupWritableFile'] = _bootstrap_validate(packet); os.chmod(target, 0o555)
    lic = boot.PACKAGE / 'LICENSES.txt'
    r = host.run(['/usr/bin/setfacl', '-m', 'u:nobody:r', str(lic)], 30)
    if r.returncode == 0:
        rows['fileAcl'] = _bootstrap_validate(packet)
        need(host.run(['/usr/bin/setfacl', '-b', str(lic)], 30).returncode == 0, 'acl_cleanup_failed'); os.chmod(lic, 0o444)
    else:
        rows['fileAcl'] = 'not_run: setfacl failed ' + r.stderr.decode('utf-8', 'replace')[:200]
    tampered = json.loads(json.dumps(packet)); tampered['files']['bin/node']['sha256'] = '0' * 64
    rows['packetHashMismatch'] = _bootstrap_validate(tampered)
    rows['restored'] = _bootstrap_validate(packet)
    need(rows['groupWritableFile'] == 'permission_refused' and rows['packetHashMismatch'] == 'resource_refused' and rows['restored'] == 'packet_refused' and
         (rows['fileAcl'] == 'permission_refused' or rows['fileAcl'].startswith('not_run')), 'negative_checks_failed')
    return rows


def _install_upgrade_remove(host, built):
    import governance_host_evaluation_bootstrap as boot
    opt = boot.PACKAGE.parent; etc = boot.PACKET.parent
    fixed = [opt, Path('/etc'), Path('/run'), Path('/etc/passwd'), Path('/etc/group'), Path('/etc/shadow'), Path('/etc/gshadow')]
    need(os.geteuid() == 0 and not os.path.lexists(boot.PACKAGE) and not os.path.lexists(etc) and not os.path.lexists(boot.ROOT), 'fixed_paths_preexist')
    import pwd, grp
    for lookup in (lambda: pwd.getpwuid(READER_UID), lambda: grp.getgrgid(READER_GID)):
        try:
            lookup(); need(False, 'reader_identity_allocated')
        except KeyError:
            pass
    before = snapshot(fixed)
    boot.HostOps._root_path(opt, True)
    files1 = built(1); packet1 = build_packet(files1)
    # ---- protected install
    try:
        staging = opt / '.axiom-host-evaluation-stage-1'
        stage_tree(staging, files1, (0, 0)); verify_tree(staging, packet1, 0)
        os.rename(staging, boot.PACKAGE); _fsync_dir(opt)
        os.mkdir(etc, 0o755); os.chown(etc, 0, 0); os.chmod(etc, 0o755)
        packet1_sha = write_packet(etc, packet1, (0, 0))
        checks = _install_checks(host, packet1)
        negative = _negative_checks(host, packet1)
        after_negative = _install_checks(host, packet1)
        need(after_negative['bootstrapHostOpsValidate'] == 'packet_refused', 'restore_failed')
        host.record('protected-install', 'passed', package=str(boot.PACKAGE), packet=str(boot.PACKET), packetSha256=packet1_sha, packetFiles=packet1['files'],
                    readerUid=READER_UID, readerGid=READER_GID, readerIdentityAllocated=False, checks=checks, negativeChecks=negative,
                    immutability='root:root, files 0555/0444, dirs 0755, no ACL/capability xattrs, exact fixed set; chattr +i not used (overlayfs)',
                    runDirectoryCreated=os.path.lexists(boot.ROOT))
    except BaseException as error:
        host.record('protected-install', 'failed', reason=_reason(error))
        host.record('upgrade', 'not_run', reason='dependency_failed:protected-install')
        _cleanup(host, before, fixed, opt, etc, failed_phase='protected-install')
        return
    # ---- upgrade (same build, generation-2 package metadata, new packet)
    try:
        files2 = built(2); packet2 = build_packet(files2)
        need(packet2 != packet1 and packet2['files']['bin/node'] == packet1['files']['bin/node'], 'upgrade_packet_not_distinct')
        # (a) interrupted upgrade: staged but never exchanged -> installed generation 1 untouched
        aborted = opt / '.axiom-host-evaluation-stage-2a'
        stage_tree(aborted, files2, (0, 0)); remove_tree(aborted, opt)
        interrupted = _install_checks(host, packet1)
        # (b) real upgrade: stage, verify, exchange, then atomic packet rename
        staging = opt / '.axiom-host-evaluation-stage-2'
        stage_tree(staging, files2, (0, 0)); verify_tree(staging, packet2, 0)
        old_identity = os.lstat(boot.PACKAGE)[1:3]; new_identity = os.lstat(staging)[1:3]
        exchange(staging, boot.PACKAGE); _fsync_dir(opt)
        need(os.lstat(boot.PACKAGE)[1:3] == new_identity and os.lstat(staging)[1:3] == old_identity, 'exchange_not_observed')
        mixed = _bootstrap_validate(packet1)   # old packet against new package must fail closed
        need(mixed == 'resource_refused', 'mixed_state_not_refused:' + mixed)
        packet2_sha = write_packet(etc, packet2, (0, 0))
        remove_tree(staging, opt)
        upgraded = _install_checks(host, packet2)
        leftovers = sorted(n for n in os.listdir(opt) if n.startswith('.axiom-host-evaluation')) + sorted(n for n in os.listdir(etc) if n != 'packet.json')
        need(not leftovers, 'upgrade_leftovers')
        stale = _bootstrap_validate(packet1)
        need(stale == 'resource_refused', 'stale_packet_not_refused')
        host.record('upgrade', 'passed', fromPacket=packet1_sha, toPacket=packet2_sha, interruptedUpgradeLeftInstalledIntact=interrupted['bootstrapHostOpsValidate'] == 'packet_refused',
                    atomicExchange='renameat2(RENAME_EXCHANGE)', oldPacketAgainstNewPackageDuringSwitch=mixed, stalePacketAfterUpgrade=stale,
                    checks=upgraded, leftovers=leftovers, changedMembers=sorted(n for n in packet2['files'] if packet2['files'][n] != packet1['files'][n]))
    except BaseException as error:
        host.record('upgrade', 'failed', reason=_reason(error))
    _cleanup(host, before, fixed, opt, etc)


def _cleanup(host, before, fixed, opt, etc, failed_phase=None):
    import governance_host_evaluation_bootstrap as boot
    try:
        if os.path.lexists(boot.PACKET):
            os.unlink(boot.PACKET)
        for name in (os.listdir(etc) if os.path.isdir(etc) else []):
            need(name.startswith('.packet.json.tmp-'), 'unexpected_etc_member'); os.unlink(etc / name)
        if os.path.lexists(etc):
            os.rmdir(etc)
        for name in os.listdir(opt):
            if name.startswith('.axiom-host-evaluation'):
                remove_tree(opt / name, opt)
        remove_tree(boot.PACKAGE, opt)
        after = snapshot(fixed)
        gone = {str(p): not os.path.lexists(p) for p in (boot.PACKAGE, etc, boot.PACKET, boot.ROOT)}
        ok = after == before and all(gone.values())
        host.record('removal-cleanup', 'passed' if ok else 'failed', fixedPathsAbsent=gone, hostSnapshotUnchanged=after == before,
                    usersOrGroupsCreated=False, processesStarted=0, afterFailedPhase=failed_phase,
                    differences={k: [before.get(k), after.get(k)] for k in set(before) | set(after) if before.get(k) != after.get(k)})
    except BaseException as error:
        host.record('removal-cleanup', 'failed', reason=_reason(error))


def child_argv(python, script, build, head):
    """Fixed non-root compile child invocation (setpriv numeric UID/GID, no supplementary groups)."""
    need(Path(python).is_absolute() and Path(script).is_absolute() and Path(build).is_absolute() and re.fullmatch('[0-9a-f]{40}', head) is not None, 'child_argv_invalid')
    return ['/usr/bin/setpriv', '--reuid', str(BUILDER_UID), '--regid', str(BUILDER_GID), '--clear-groups', '--',
            str(python), '-I', str(script), '--compile-child', str(build), head]


def _compile_as_builder(host, tools, node_root, head):
    """Root parent: create the builder-owned directory, run the compile child, read its bounded result."""
    build = host.root / 'build'; os.mkdir(build, 0o700); os.chown(build, BUILDER_UID, BUILDER_GID)
    request = {'tools': {k: str(v) for k, v in tools.items()}, 'nodeRoot': str(node_root)}
    _write_exclusive(build / 'request.json', json.dumps(request).encode(), 0o444, (0, 0))
    try:
        completed = subprocess.run(child_argv(sys.executable, Path(__file__).resolve(), build, head), stdin=subprocess.DEVNULL, timeout=3300,
                                   env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8', 'PYTHONDONTWRITEBYTECODE': '1'}, cwd='/')
        code = completed.returncode
    except subprocess.TimeoutExpired:
        code = 'timeout'
    path = build / 'compile-result.json'
    st = os.lstat(path) if os.path.lexists(path) else None
    if st is None or not stat.S_ISREG(st.st_mode) or st.st_uid != BUILDER_UID or st.st_size > 64 * 1024 * 1024:
        return {'joined': {'accepted': False, 'error': 'compile_child_result_unavailable:%s' % code, 'records': []}, 'package': None}
    result = json.loads(path.read_bytes())
    result['joined']['builder'] = {'uid': BUILDER_UID, 'gid': BUILDER_GID, 'childExit': code}
    return result


def compile_child(argv):
    """Non-root child. Not an approval path: it only works inside the parent's builder directory."""
    need(len(argv) == 3 and argv[0] == '--compile-child', 'fixed_child_invocation_required')
    need(os.getuid() == BUILDER_UID and os.geteuid() == BUILDER_UID and os.getgid() == BUILDER_GID and os.getgroups() in ([], [BUILDER_GID]), 'builder_identity_required')
    build = Path(argv[1]); head = argv[2]
    st = os.lstat(build)
    need(stat.S_ISDIR(st.st_mode) and st.st_uid == BUILDER_UID and stat.S_IMODE(st.st_mode) == 0o700, 'builder_directory_required')
    request = json.loads((build / 'request.json').read_bytes())
    tools = {k: Path(v) for k, v in request['tools'].items()}
    emit = lambda value: print(json.dumps(value, sort_keys=True, ensure_ascii=True), flush=True)
    result = _compile(Host(SCRIPTS.parent, build, emit), tools, Path(request['nodeRoot']), head)
    _write_exclusive(build / 'compile-result.json', json.dumps(result, sort_keys=True).encode(), 0o644, None)
    return 0


def main():
    import time
    if sys.argv[1:2] == ['--compile-child']:
        return compile_child(sys.argv[1:])
    emit = lambda value: print(json.dumps(value, sort_keys=True, ensure_ascii=True), flush=True)
    receipts = {}
    try:
        need(sys.argv[1:] == ['--approved-ci-once'], 'fixed_invocation_required')
        need(APPROVED_PR is not None and APPROVED_BEFORE is not None, 'native_run_not_approved')
        repo = SCRIPTS.parent
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_bytes())
        head = validate_event(event, os.environ.get('GITHUB_EVENT_NAME'), os.environ.get('GITHUB_RUN_ATTEMPT'))
        need(os.environ.get('AXIOM_PR_HEAD_SHA') == head and os.environ.get('RUNNER_OS') == 'Linux' and os.environ.get('RUNNER_ARCH') == 'X64', 'wrong_host_or_head')
        need(os.geteuid() == 0 and os.uname().machine == 'x86_64', 'root_x86_64_container_required')
        os_release(Path('/etc/os-release').read_text())
        temporary = Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
        root = temporary / 'axiom-al2023-native-once'; root.mkdir(mode=0o755); (root / 'receipts').mkdir(mode=0o755)
    except BaseException as error:
        emit({'evidenceKind': 'al2023-gate1-summary/1', 'accepted': False, 'errorCategory': str(error) if isinstance(error, ValueError) else type(error).__name__, 'governanceEnabled': False})
        return 1
    host = Host(repo, root, emit); started = time.monotonic()
    host.record('run', 'passed', head=head, pr=APPROVED_PR, before=APPROVED_BEFORE, ownerDecision=OWNER_DECISION,
                controllerSha256=sha256(Path(__file__).read_bytes()), runId=os.environ.get('GITHUB_RUN_ID'), scope=SCOPE)
    try:
        tools, node_root = host.toolchain()
    except BaseException as error:
        host.record('toolchain', 'failed', reason=_reason(error))
        tools = node_root = None
    if tools is not None:
        compiled = _compile_as_builder(host, tools, node_root, head)
    else:
        compiled = None
    _record_compile(host, compiled)
    package = compiled['package'] if compiled else None
    for as_root, phase in ((False, 'journal-user'), (True, 'journal-root')):
        try:
            ok, facts = _journal(host, as_root); host.record(phase, 'passed' if ok else 'failed', **facts)
        except BaseException as error:
            host.record(phase, 'failed', reason=_reason(error))
    if package and package.get('accepted'):
        paths = {k: Path(v) for k, v in package['artifactPaths'].items()}
        data = {k: p.read_bytes() for k, p in paths.items()}
        data['host-reader-mjs'] = (repo / 'scripts/linux-compile/host_evaluation_reader.mjs').read_bytes()
        node_root_path = paths['node'].parent.parent
        upstream = {}
        for current, _, names in os.walk(root / 'build/package/source'):
            for n in names:
                if n.upper().startswith(('LICENSE', 'NOTICE')):
                    p = Path(current) / n; upstream[p.relative_to(root / 'build/package/source').as_posix()] = p.read_bytes()
        lic = licenses_text((node_root_path / 'LICENSE').read_bytes(), package.get('crates', []), upstream)
        observations = {k: {'sha256': v['sha256'], 'bytes': v['bytes'], **v.get('linkage', {})} for k, v in package['artifacts'].items()}
        built = lambda generation: package_files(data, compatibility_document(generation, observations, NODE['version']), lic)
        try:
            _install_upgrade_remove(host, built)
        except BaseException as error:
            host.record('protected-install', 'failed', reason=_reason(error))
    else:
        for phase in ('protected-install', 'upgrade', 'removal-cleanup'):
            host.record(phase, 'not_run', reason='dependency_failed:package-compile')
    host.record('runtime-evaluation', 'not_run',
                reason='The bootstrap evaluate() path masks chronyd/ntpd/systemd-timesyncd/ecs via systemctl and starts the host-evaluation producer, '
                       'which needs a live NTP source and the target host. This container has no systemd, and the owner rule forbids starting a '
                       'time-steering service or touching the host clock. Not run; nothing faked.')
    summary = summarize(host.receipts); summary['elapsedSeconds'] = round(time.monotonic() - started, 1)
    emit({'evidenceKind': 'al2023-gate1-summary/1', **summary})
    _write_exclusive(root / 'receipts/SUMMARY.json', (json.dumps(summary, indent=2, sort_keys=True) + '\n').encode(), 0o644, None)
    out = os.environ.get('GITHUB_WORKSPACE')
    if out:
        target = Path(out) / 'al2023-receipts'
        shutil.copytree(root / 'receipts', target)
    return 0 if summary['accepted'] else 1


def _record_compile(host, compiled):
    if compiled is None:
        for phase in ('joined-compile', 'symbol-checks', 'package-compile'):
            host.record(phase, 'not_run', reason='dependency_failed:toolchain')
        return
    joined = compiled['joined']; package = compiled['package']
    outputs = joined.get('outputs', {})
    host.record('joined-compile', 'passed' if joined.get('accepted') else 'failed', **{k: v for k, v in joined.items() if k != 'outputs'})
    if joined.get('accepted'):
        symbol_ok = set(outputs) == {'operational-daemon', 'worker', 'operational-addon', 'operational-owner'}
        host.record('symbol-checks', 'passed' if symbol_ok else 'failed', outputs=outputs, registryPackages=len(joined.get('packages', [])),
                    checks='validate_operational_elf, verify_operational_symbols, validate_addon_imports (31 Node-API), validate_dynamic_libraries')
    else:
        host.record('symbol-checks', 'not_run' if not outputs else 'failed', outputs=outputs, reason='dependency_failed:joined-compile')
    if package is None:
        host.record('package-compile', 'not_run', reason='dependency_failed:joined-compile')
    else:
        host.record('package-compile', 'passed' if package.get('accepted') else 'failed',
                    **{k: v for k, v in package.items() if k not in ('artifactPaths', 'crates')}, crateCount=len(package.get('crates', [])))


if __name__ == '__main__':
    raise SystemExit(main())
