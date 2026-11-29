"""Governance gate 2: the same native build and protected install, then ONE bootstrap evaluate(),
on a fresh disposable EC2 instance launched from the exact target AMI.

Owner approval: Samir typed "Ok aws test server" in the project thread (message
cmsg_01AEPcPS9zLShcLbEomVANbi6LKci8NgfyFTNuqeG3Pard, 2026-11-29T18:58Z), for a paid AWS test
server in account 895544788479, us-east-2, run only as long as needed and then terminated.

The controller refuses to run unless the EC2 instance identity document (IMDSv2) shows exactly
that account, region, the target AMI ami-001cbfee94278a792 and x86_64, and the repository HEAD
equals the commit the launcher pinned. It reuses governance_al2023_native.py for the toolchain,
joined compile, symbol checks, host-evaluation package build, journal checks and the protected
installer. Because the package is built and ELF/symbol/import-checked on the target AMI in this
run, COMPATIBILITY.json binds to that AMI; the unmodified bootstrap then runs its own evaluate():
it masks the host time services for the rest of the instance's life, starts the producer against
Amazon Time Sync, takes one reader observation and stops the producer. The instance is disposable
and is terminated by its launcher afterwards (hostTerminationVerified is established outside).
Governance is never enabled. Nothing here runs on a production host. Import is inert.
"""
from pathlib import Path
import json, os, re, subprocess, sys, time

sys.dont_write_bytecode = True
SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
import governance_al2023_native as native  # noqa: E402  (inert on import)

OWNER_DECISION = 'cmsg_01AEPcPS9zLShcLbEomVANbi6LKci8NgfyFTNuqeG3Pard'
ACCOUNT = '895544788479'
REGION = 'us-east-2'
AMI = 'ami-001cbfee94278a792'
PHASES = ('identity', 'toolchain', 'joined-compile', 'symbol-checks', 'package-compile', 'journal-user', 'journal-root',
          'protected-install', 'runtime-evaluation')
SCOPE = ('Disposable EC2 instance from the target AMI in the owner-approved test account. Not a production host, '
         'not time/key custody, not fleet/people/provider acceptance, not activation. Governance stays disabled.')
RESULT_MARKER = 'AXIOM-GATE2-RESULT '
need = native.need


# ---------------------------------------------------------------- pure checks
def validate_identity(document):
    """The instance identity document must name exactly the approved account, region, AMI and arch."""
    need(isinstance(document, dict), 'identity_unavailable')
    need(document.get('accountId') == ACCOUNT and document.get('region') == REGION, 'wrong_account_or_region')
    need(document.get('imageId') == AMI, 'not_target_ami')
    need(document.get('architecture') == 'x86_64', 'wrong_architecture')
    instance = document.get('instanceId')
    need(isinstance(instance, str) and re.fullmatch(r'i-[0-9a-f]{8,17}', instance) is not None, 'identity_unavailable')
    return {'accountId': ACCOUNT, 'region': REGION, 'imageId': AMI, 'instanceId': instance,
            'instanceType': document.get('instanceType'), 'availabilityZone': document.get('availabilityZone'),
            'pendingTime': document.get('pendingTime')}


def target_compatibility(generation, observations, node_version, identity):
    """Binds to the target AMI ONLY because this run built and checked the artifacts on that AMI."""
    return {'format': 1, 'packageGeneration': generation, 'targetAmi': AMI, 'architecture': 'x86_64', 'nodeVersion': node_version,
            'evidenceKind': 'reviewed-target-elf-linkage',
            'bindingBasis': 'Built, ELF/symbol/Node-API-import checked and dynamically-linked on the target AMI in this owner-approved run',
            'ownerDecision': OWNER_DECISION, 'instanceId': identity['instanceId'], 'observations': observations}


def parse_evaluation(stdout, returncode):
    """The bootstrap prints exactly one JSON result line."""
    lines = [line for line in stdout.decode('utf-8', 'replace').splitlines() if line.strip()]
    need(len(lines) == 1, 'evaluation_output_invalid')
    result = json.loads(lines[0])
    need(isinstance(result, dict) and result.get('event') == 'host_evaluation' and result.get('strictTimeAuthority') is False, 'evaluation_output_invalid')
    observed = result.get('observed') is True and result.get('cleanupKnown') is True and returncode == 0
    return observed, result


def summarize(receipts):
    statuses = {name: receipts.get(name, {}).get('status', 'not_run') for name in PHASES}
    return {'phases': statuses, 'accepted': all(s == 'passed' for s in statuses.values()), 'governanceEnabled': False, 'scope': SCOPE,
            'hostTerminationVerified': False,
            'notEstablished': ['host termination (verified by the launcher, not this process)', 'production host installation',
                               'time/key custody', 'fleet/people/provider acceptance', 'Governance activation']}


# ------------------------------------------------------------- host actions
def imds_identity():
    import urllib.request
    token_request = urllib.request.Request('http://169.254.169.254/latest/api/token', method='PUT',
                                           headers={'X-aws-ec2-metadata-token-ttl-seconds': '60'})
    with urllib.request.urlopen(token_request, timeout=3) as response:
        token = response.read(4096).decode()
    request = urllib.request.Request('http://169.254.169.254/latest/dynamic/instance-identity/document',
                                     headers={'X-aws-ec2-metadata-token': token})
    with urllib.request.urlopen(request, timeout=3) as response:
        return json.loads(response.read(65536))


def _install(host, files, identity):
    import governance_host_evaluation_bootstrap as boot
    opt = boot.PACKAGE.parent; etc = boot.PACKET.parent
    need(os.geteuid() == 0 and not os.path.lexists(boot.PACKAGE) and not os.path.lexists(etc) and not os.path.lexists(boot.ROOT), 'fixed_paths_preexist')
    boot.HostOps._root_path(opt, True)
    packet = native.build_packet(files)
    staging = opt / '.axiom-host-evaluation-stage-1'
    native.stage_tree(staging, files, (0, 0)); native.verify_tree(staging, packet, 0)
    os.rename(staging, boot.PACKAGE); native._fsync_dir(opt)
    os.mkdir(etc, 0o755); os.chown(etc, 0, 0); os.chmod(etc, 0o755)
    packet_sha = native.write_packet(etc, packet, (0, 0))
    modes = native.verify_tree(boot.PACKAGE, packet, 0)
    result = native._bootstrap_validate(packet)
    need(result == 'passed', 'bootstrap_validate_refused:' + result)
    host.record('protected-install', 'passed', package=str(boot.PACKAGE), packet=str(boot.PACKET), packetSha256=packet_sha,
                packetFiles=packet['files'], fixedFileModes=modes, bootstrapHostOpsValidate=result, compatibilityBindingHolds=True,
                instanceId=identity['instanceId'])
    return packet


def _evaluate(host):
    started = time.monotonic()
    completed = subprocess.run([sys.executable, '-I', str(SCRIPTS / 'governance_host_evaluation_bootstrap.py')], stdin=subprocess.DEVNULL,
                               capture_output=True, timeout=300, cwd='/', close_fds=True,
                               env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8', 'PYTHONDONTWRITEBYTECODE': '1'})
    observed, result = parse_evaluation(completed.stdout, completed.returncode)
    host.record('runtime-evaluation', 'passed' if observed else 'failed', result=result, returncode=completed.returncode,
                elapsedSeconds=round(time.monotonic() - started, 1), stderrTail=completed.stderr.decode('utf-8', 'replace')[-4096:],
                note='Time services stay masked on this disposable instance until it is terminated.')


def main():
    emit = lambda value: print(json.dumps(value, sort_keys=True, ensure_ascii=True), flush=True)
    started = time.monotonic()
    try:
        need(len(sys.argv) == 3 and sys.argv[1] == '--approved-ec2-once' and re.fullmatch('[0-9a-f]{40}', sys.argv[2]) is not None, 'fixed_invocation_required')
        head = sys.argv[2]; repo = SCRIPTS.parent
        actual = subprocess.run(['/usr/bin/git', '-C', str(repo), 'rev-parse', 'HEAD'], capture_output=True, timeout=30).stdout.decode().strip()
        need(actual == head, 'wrong_head')
        need(os.geteuid() == 0 and os.uname().machine == 'x86_64', 'root_x86_64_required')
        identity = validate_identity(imds_identity())
        native.os_release(Path('/etc/os-release').read_text())
        root = Path('/var/tmp/axiom-ec2-gate2'); root.mkdir(mode=0o755); (root / 'receipts').mkdir(mode=0o755)
    except BaseException as error:
        emit({'evidenceKind': 'ec2-gate2-summary/1', 'accepted': False, 'errorCategory': str(error) if isinstance(error, ValueError) else type(error).__name__, 'governanceEnabled': False})
        print(RESULT_MARKER + json.dumps({'accepted': False, 'phase': 'identity'}), flush=True)
        return 1
    host = native.Host(repo, root, emit)
    host.record('identity', 'passed', head=head, ownerDecision=OWNER_DECISION, controllerSha256=native.sha256(Path(__file__).read_bytes()),
                nativeControllerSha256=native.sha256((SCRIPTS / 'governance_al2023_native.py').read_bytes()), scope=SCOPE, **identity)
    try:
        tools, node_root = host.toolchain()
    except BaseException as error:
        host.record('toolchain', 'failed', reason=native._reason(error)); tools = node_root = None
    compiled = native._compile_as_builder(host, tools, node_root, head) if tools is not None else None
    native._record_compile(host, compiled)
    package = compiled['package'] if compiled else None
    for as_root, phase in ((False, 'journal-user'), (True, 'journal-root')):
        try:
            ok, facts = native._journal(host, as_root); host.record(phase, 'passed' if ok else 'failed', **facts)
        except BaseException as error:
            host.record(phase, 'failed', reason=native._reason(error))
    if package and package.get('accepted') and host.receipts.get('symbol-checks', {}).get('status') == 'passed':
        try:
            paths = {k: Path(v) for k, v in package['artifactPaths'].items()}
            data = {k: p.read_bytes() for k, p in paths.items()}
            data['host-reader-mjs'] = (repo / 'scripts/linux-compile/host_evaluation_reader.mjs').read_bytes()
            node_root_path = paths['node'].parent.parent
            upstream = {}
            source = root / 'build/package/source'
            for current, _, names in os.walk(source):
                for n in names:
                    if n.upper().startswith(('LICENSE', 'NOTICE')):
                        p = Path(current) / n; upstream[p.relative_to(source).as_posix()] = p.read_bytes()
            lic = native.licenses_text((node_root_path / 'LICENSE').read_bytes(), package.get('crates', []), upstream)
            observations = {k: {'sha256': v['sha256'], 'bytes': v['bytes'], **v.get('linkage', {})} for k, v in package['artifacts'].items()}
            files = native.package_files(data, target_compatibility(1, observations, native.NODE['version'], identity), lic)
            _install(host, files, identity)
        except BaseException as error:
            host.record('protected-install', 'failed', reason=native._reason(error))
    else:
        host.record('protected-install', 'not_run', reason='dependency_failed:package-compile-or-symbol-checks')
    if host.receipts.get('protected-install', {}).get('status') == 'passed':
        try:
            _evaluate(host)
        except BaseException as error:
            host.record('runtime-evaluation', 'failed', reason=native._reason(error))
    else:
        host.record('runtime-evaluation', 'not_run', reason='dependency_failed:protected-install')
    summary = summarize(host.receipts); summary['elapsedSeconds'] = round(time.monotonic() - started, 1)
    summary['instanceId'] = identity['instanceId']; summary['head'] = head
    evaluation = host.receipts.get('runtime-evaluation', {}).get('result')
    if evaluation is not None:
        summary['evaluation'] = {k: evaluation.get(k) for k in ('observed', 'cleanupKnown', 'reason', 'sourceFailures', 'hostTerminationVerified')}
    native._write_exclusive(root / 'receipts/SUMMARY.json', (json.dumps(summary, indent=2, sort_keys=True) + '\n').encode(), 0o644, None)
    print(RESULT_MARKER + json.dumps(summary, sort_keys=True), flush=True)
    return 0 if summary['accepted'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
