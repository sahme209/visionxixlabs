#!/bin/bash
# Governance gate 2 (owner-approved disposable test server). Runs once, then the instance shuts down
# (launched with shutdown behavior = terminate). Full log stays on the instance; results go to the console.
set -u
HEAD=7672b09230a788ca86afca29f1c08502b7678f25
LOG=/var/log/axiom-gate2.jsonl
say() { echo "AXIOM-GATE2 $*" > /dev/console; }
say "start $(date -u +%FT%TZ)"
dnf -y --setopt=install_weak_deps=False install coreutils git tar xz gcc binutils glibc-devel kernel-headers acl util-linux findutils python3.11 libstdc++ > /var/log/axiom-gate2-dnf.log 2>&1 || say "dnf_failed"
mkdir -p /root/repo && cd /root/repo && git init -q && git remote add origin https://github.com/sahme209/visionxixlabs.git \
  && git fetch -q --depth 1 origin "$HEAD" && git checkout -q --detach FETCH_HEAD || say "checkout_failed"
say "checked out $(git -C /root/repo rev-parse HEAD 2>/dev/null)"
python3.11 /root/repo/scripts/governance_ec2_gate2.py --approved-ec2-once "$HEAD" > "$LOG" 2>/var/log/axiom-gate2.stderr
say "exit $?"
grep -a '"evidenceKind": "al2023-gate1-receipt/1"' "$LOG" | python3.11 -c '
import json,sys
for line in sys.stdin:
    r=json.loads(line)["record"]
    keep={k:r.get(k) for k in ("phase","status","reason","instanceId","imageId","bootstrapHostOpsValidate","compatibilityBindingHolds","result","returncode","elapsedSeconds","scenarios")}
    print("AXIOM-GATE2-PHASE "+json.dumps({k:v for k,v in keep.items() if v is not None},sort_keys=True))
' > /dev/console 2>&1
grep -a 'AXIOM-GATE2-RESULT' "$LOG" > /dev/console
tail -c 2000 /var/log/axiom-gate2.stderr | sed 's/^/AXIOM-GATE2-STDERR /' > /dev/console
say "done $(date -u +%FT%TZ); shutting down"
sleep 30
shutdown -h now
