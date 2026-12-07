"""Starts V19's test runner on AWS only when there is work, and keeps its monthly hours under a hard cap.

Runs as a Lambda function once a minute (deploy/aws/ci-runner.yaml). Each run:
  1. adds the time any runner machine was on since the last run to this month's meter (kept in Parameter Store);
  2. terminates a machine that is older than MAX_AGE_MINUTES, or any machine once the month's cap is used;
  3. if no machine is on, the cap and the day's pace allow it, and V19 says jobs are waiting, starts one machine.
The machine shuts itself down (and so terminates) after a few idle minutes; see the launch template's user data.

The meter is this function's own count, in seconds, because AWS's billing data arrives up to a day late.
`decide` is pure so it can be tested without AWS: python3 -m unittest deploy/aws/test_ci_runner_starter.py
"""
import calendar
import json
import os
import time
import urllib.request

TAG = "v19-ci-runner"


def month_of(now):
    t = time.gmtime(now)
    return "%04d-%02d" % (t.tm_year, t.tm_mon)


def pace_allowance(now, cap_seconds, burst_seconds):
    """Seconds usable so far this month: an even share per day, plus a burst, never above the cap."""
    t = time.gmtime(now)
    days = calendar.monthrange(t.tm_year, t.tm_mon)[1]
    return min(cap_seconds, cap_seconds * t.tm_mday // days + burst_seconds)


def decide(now, meter, machines, cap_seconds, burst_seconds, max_age_seconds):
    """Pure step. meter: {month, seconds, last}. machines: [{id, launched}] that are pending or running.

    Returns (meter, terminate_ids, may_start, reason). `may_start` only says the budget allows a start;
    the caller still asks V19 whether work is waiting.
    """
    month = month_of(now)
    if meter.get("month") != month:
        meter = {"month": month, "seconds": 0, "last": now}
    last = min(now, meter.get("last", now))
    seconds = meter.get("seconds", 0)
    for machine in machines:
        seconds += max(0, now - max(last, machine["launched"]))
    meter = {"month": month, "seconds": int(seconds), "last": now}
    if seconds >= cap_seconds:
        return meter, [m["id"] for m in machines], False, "monthly_cap_reached"
    old = [m["id"] for m in machines if now - m["launched"] > max_age_seconds]
    if len(old) < len(machines):
        return meter, old, False, "already_running"
    if seconds >= pace_allowance(now, cap_seconds, burst_seconds):
        return meter, old, False, "ahead_of_daily_pace"
    return meter, old, True, "budget_allows"


def _waiting(url, credential):
    request = urllib.request.Request(url.rstrip("/") + "/api/hosting/agent/ci/waiting", headers={"Authorization": "Bearer " + credential, "User-Agent": "v19-ci-runner-starter"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return int(json.load(response)["data"]["waiting"])


def handler(event, context):  # pragma: no cover - AWS glue, exercised on AWS
    import boto3
    ec2, ssm = boto3.client("ec2"), boto3.client("ssm")
    prefix = os.environ["PARAM_PREFIX"]
    cap = int(float(os.environ["CAP_HOURS"]) * 3600)
    now = int(time.time())

    def param(name, decrypt=False):
        try:
            return ssm.get_parameter(Name=prefix + "/" + name, WithDecryption=decrypt)["Parameter"]["Value"]
        except ssm.exceptions.ParameterNotFound:
            return None

    meter = json.loads(param("meter") or "{}")
    enrolled_at = meter.get("enrolledAt", 0)
    found = ec2.describe_instances(Filters=[{"Name": "tag:Project", "Values": [TAG]}, {"Name": "instance-state-name", "Values": ["pending", "running"]}])
    machines = [{"id": i["InstanceId"], "launched": int(i["LaunchTime"].timestamp())} for r in found["Reservations"] for i in r["Instances"]]
    meter, terminate, may_start, reason = decide(now, meter, machines, cap, int(float(os.environ["BURST_HOURS"]) * 3600), int(os.environ["MAX_AGE_MINUTES"]) * 60)
    if enrolled_at:
        meter["enrolledAt"] = enrolled_at
    if terminate:
        ec2.terminate_instances(InstanceIds=terminate)
    started = None
    if may_start:
        credential = param("credential", True)
        # First run: no credential yet, so start one machine to enroll with the one-time token (at most every 30 min).
        enrolling = credential is None and param("enrollment-token", True) is not None and now - enrolled_at > 1800
        waiting = 0
        if credential:
            try:
                waiting = _waiting(os.environ["V19_URL"], credential)
            except Exception as error:  # V19 unreachable: start nothing, try again next minute
                reason = "v19_unreachable: %s" % type(error).__name__
        if waiting > 0 or enrolling:
            for subnet in os.environ["SUBNETS"].split(","):
                try:
                    started = ec2.run_instances(LaunchTemplate={"LaunchTemplateId": os.environ["LAUNCH_TEMPLATE"], "Version": "$Latest"}, SubnetId=subnet, MinCount=1, MaxCount=1)["Instances"][0]["InstanceId"]
                    break
                except Exception as error:  # no capacity or price above our maximum in this zone: try the next
                    # 600, not 200: an organization rule's refusal names itself only near the end of the message.
                    reason = "start_failed: %s" % str(error)[:600]
            if started:
                reason = "enrolling" if enrolling else "started_for_%d_waiting" % waiting
                if enrolling:
                    meter["enrolledAt"] = now
        elif credential:
            reason = "nothing_waiting"
    ssm.put_parameter(Name=prefix + "/meter", Value=json.dumps(meter), Type="String", Overwrite=True)
    result = {"reason": reason, "usedHours": round(meter["seconds"] / 3600, 2), "capHours": round(cap / 3600, 2), "machines": len(machines), "terminated": terminate, "started": started}
    print(json.dumps(result))
    return result
