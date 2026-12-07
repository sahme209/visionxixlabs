#!/usr/bin/env bash
# Sets up V19's on-demand test runner on AWS (account Future Startup, us-east-2).
# Run it in AWS CloudShell (us-east-2):
#   curl -fsSL https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/aws/create-ci-runner.sh -o create-ci-runner.sh && bash create-ci-runner.sh
#
# What it makes (one CloudFormation stack, "v19-ci-runner"; delete the stack to remove it all):
#   - a launch template for ONE Arm machine (4 CPUs and 16 GB unless V19_RUNNER_SIZE asks for more; the cheapest of m6g/m7g/m6gd/m8g
#     today), 30 GB disk, no inbound ports. Spot where the account allows it; an AWS Free plan account refuses
#     every spot request, and there the script uses the on-demand price and gives the month fewer hours. Not a burstable t4g: tests use every CPU fully, which t4g either
#     throttles or bills extra for.
#   - a scheduler (Lambda, once a minute) that asks V19 whether tests wait, starts the machine, and counts its
#     hours itself. Nothing starts once the month's hours are used; the machine turns itself off when idle.
#   - Parameter Store entries under /v19/ci-runner: the runner's V19 credential (encrypted) and the hour meter
# Nothing runs, and nothing is billed, while no tests wait.
#
# Cost, worst case: $1.68 a month either way. Spot: (our maximum $0.068 + public address $0.005 + disk $0.0033)
# x 22 hours. On-demand: the hours are whatever $1.68 buys at today's list price (about 10). The scheduler, Parameter Store and logs stay inside AWS's always-free allowances.
#
# Before running it: in V19 open Hosting, add a server named "aws-ci-runner" and copy its one-time
# token (v19he_...). The script asks for it without showing it. Safe to run again (it updates the stack; press
# Enter at the token question to keep the saved credential).
set -euo pipefail

REGION=us-east-2
STACK=v19-ci-runner
PREFIX=/v19/ci-runner
REPO=sahme209/visionxixlabs
SPOT_MAX=0.068
CAP_HOURS=22
BUDGET=1.68        # worst case per month, in USD; on-demand hours are derived from it
EXTRAS=0.0083      # public address + disk, per hour
export AWS_DEFAULT_REGION=$REGION AWS_PAGER=""

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
if [ "$ACCOUNT" != "895544788479" ]; then
  echo "This is account $ACCOUNT, not Future Startup (895544788479). Stopping without changes." >&2
  exit 1
fi
echo "Account $ACCOUNT, region $REGION"

# Machine size. A machine with twice the CPUs costs twice as much per hour, so if the tests finish in about half
# the time a run costs about the same and the result is there sooner. V19_RUNNER_SIZE=xlarge (4 CPUs, 16 GB,
# the default), 2xlarge (8 CPUs, 32 GB) or 4xlarge (16 CPUs, 64 GB). The month's budget does not change: a bigger
# machine gets fewer hours.
SIZE=${V19_RUNNER_SIZE:-xlarge}
case "$SIZE" in
  xlarge) MULT=1 ;;
  2xlarge) MULT=2 ;;
  4xlarge) MULT=4 ;;
  *) echo "V19_RUNNER_SIZE must be xlarge, 2xlarge or 4xlarge. Nothing was changed." >&2; exit 1 ;;
esac
SPOT_MAX=$(awk "BEGIN{print $SPOT_MAX * $MULT}")
CAP_HOURS=$(awk "BEGIN{print int($CAP_HOURS / $MULT)}")
CANDIDATES="m6g.$SIZE m7g.$SIZE m6gd.$SIZE m8g.$SIZE"

# Is spot allowed here? A dry run asks AWS for the decision and starts nothing.
MARKET=spot
if ! aws ec2 run-instances --dry-run --instance-type "m6g.$SIZE" --instance-market-options MarketType=spot \
    --image-id resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 2>&1 | grep -q DryRunOperation; then
  MARKET=on-demand
  echo "This account does not allow spot machines (AWS Free plan accounts don't). Using on-demand, with fewer hours."
fi

# Pick the cheapest suitable type at today's price, so what we pay is checked and not a guess.
TYPE=""; PRICE=""
for candidate in $CANDIDATES; do
  if [ "$MARKET" = spot ]; then
    p=$(aws ec2 describe-spot-price-history --instance-types "$candidate" --product-descriptions "Linux/UNIX" \
      --start-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --query 'min(SpotPriceHistory[].SpotPrice)' --output text 2>/dev/null || true)
  else
    p=$(aws pricing get-products --region us-east-1 --service-code AmazonEC2 --max-results 1 --filters \
      "Type=TERM_MATCH,Field=instanceType,Value=$candidate" "Type=TERM_MATCH,Field=regionCode,Value=$REGION" \
      "Type=TERM_MATCH,Field=operatingSystem,Value=Linux" "Type=TERM_MATCH,Field=tenancy,Value=Shared" \
      "Type=TERM_MATCH,Field=preInstalledSw,Value=NA" "Type=TERM_MATCH,Field=capacitystatus,Value=Used" \
      --query 'PriceList[0]' --output text 2>/dev/null | python3 -c '
import json, sys
try:
    terms = json.loads(sys.stdin.read())["terms"]["OnDemand"]
    prices = [float(d["pricePerUnit"]["USD"]) for t in terms.values() for d in t["priceDimensions"].values()]
    print(max(prices) if prices and max(prices) > 0 else "")
except Exception:
    print("")' || true)
  fi
  case "$p" in ''|None) continue ;; esac
  echo "  $candidate: \$$p per hour ($MARKET)"
  if [ -z "$PRICE" ] || awk "BEGIN{exit !($p < $PRICE)}"; then TYPE=$candidate; PRICE=$p; fi
done
if [ -z "$TYPE" ]; then
  echo "Could not read today's $MARKET price for any $SIZE Arm type. Nothing was changed." >&2
  exit 1
fi
if [ "$MARKET" = spot ]; then
  if awk "BEGIN{exit !($PRICE > $SPOT_MAX)}"; then
    echo "No $SIZE Arm type is at or below our maximum of \$$SPOT_MAX per hour today (cheapest: $TYPE $PRICE). Nothing was changed." >&2
    exit 1
  fi
  echo "Using $TYPE at \$$PRICE per hour now; we never pay more than \$$SPOT_MAX."
else
  # Whole hours that the month's budget buys at the list price. The price is fixed, so this is the cap.
  CAP_HOURS=$(awk "BEGIN{print int($BUDGET / ($PRICE + $EXTRAS))}")
  if [ "$CAP_HOURS" -lt 1 ]; then
    echo "On-demand $TYPE at \$$PRICE per hour does not fit \$$BUDGET a month. Nothing was changed." >&2
    exit 1
  fi
  echo "Using $TYPE on demand at \$$PRICE per hour: $CAP_HOURS hours a month, at most \$$BUDGET."
fi

VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
if [ "$VPC" = "None" ] || [ -z "$VPC" ]; then echo "No default VPC in $REGION." >&2; exit 1; fi
SUBNETS=$(aws ec2 describe-subnets --filters "Name=vpc-id,Values=$VPC" "Name=default-for-az,Values=true" \
  --query 'Subnets[].SubnetId' --output text | tr '\t' ',')
[ -n "$SUBNETS" ] || { echo "No default subnets in $VPC." >&2; exit 1; }

# Pin the agent to the commit that is on main now: every machine runs exactly this file.
COMMIT=$(curl -fsSL "https://api.github.com/repos/$REPO/commits/main" | python3 -c 'import json,sys; print(json.load(sys.stdin)["sha"])')
WORK=$(mktemp -d)
RAW="https://raw.githubusercontent.com/$REPO/$COMMIT"
curl -fsSL "$RAW/deploy/hosting/agent.mjs" -o "$WORK/agent.mjs"
curl -fsSL "$RAW/deploy/aws/ci-runner.yaml" -o "$WORK/ci-runner.yaml"
curl -fsSL "$RAW/deploy/aws/ci-runner-starter.py" -o "$WORK/index.py"
AGENT_SHA=$(sha256sum "$WORK/agent.mjs" | cut -d' ' -f1)
echo "Agent pinned to commit ${COMMIT:0:12} (sha256 ${AGENT_SHA:0:16}...)"

# The one-time token goes straight into Parameter Store (encrypted). It is never printed.
HAVE_CRED=$(aws ssm get-parameter --name "$PREFIX/credential" --query Parameter.Name --output text 2>/dev/null || true)
if [ -n "$HAVE_CRED" ]; then
  echo "A runner credential is already saved. Press Enter to keep it, or paste a new one-time token to enroll again."
else
  echo "Paste the one-time token from V19 (Hosting, add server \"aws-ci-runner\"). It will not be shown."
fi
read -rs -p "Token: " TOKEN; echo
if [ -n "$TOKEN" ]; then
  [[ "$TOKEN" =~ ^v19he_[A-Za-z0-9_-]{32}$ ]] || { echo "That is not a V19 one-time token (v19he_...). Nothing was changed." >&2; exit 64; }
  aws ssm put-parameter --name "$PREFIX/enrollment-token" --type SecureString --overwrite --value "$TOKEN" >/dev/null
  [ -z "$HAVE_CRED" ] || aws ssm delete-parameter --name "$PREFIX/credential" >/dev/null
  echo "Token saved."
elif [ -z "$HAVE_CRED" ]; then
  echo "No token and no saved credential: the runner could not connect to V19. Nothing was changed." >&2; exit 64
fi
unset TOKEN

aws cloudformation deploy --stack-name "$STACK" --template-file "$WORK/ci-runner.yaml" \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  --parameter-overrides "VpcId=$VPC" "Subnets=$SUBNETS" "AgentCommit=$COMMIT" "AgentSha256=$AGENT_SHA" \
    "Market=$MARKET" "SpotMaxPrice=$SPOT_MAX" "CapHours=$CAP_HOURS" "InstanceType=$TYPE" \
  --tags Project=v19-ci-runner

( cd "$WORK" && zip -q starter.zip index.py )
aws lambda update-function-code --function-name v19-ci-runner-starter --zip-file "fileb://$WORK/starter.zip" >/dev/null
aws lambda wait function-updated --function-name v19-ci-runner-starter

echo "Running the scheduler once..."
aws lambda invoke --function-name v19-ci-runner-starter "$WORK/out.json" >/dev/null
cat "$WORK/out.json"; echo
rm -rf "$WORK"

cat <<'DONE'

================================ Next ================================
1. The first machine starts now, connects to V19 (about 3 minutes) and turns itself off again.
2. In V19 open Runners. When "aws-ci-runner" shows Online (or Offline after it turned off), choose
   Tests: "Newest commit on the main branch only", set 4 CPUs and 14336 MB, and press "Run test jobs here".
3. From then on, each merge to main starts the machine by itself and the result shows under Runners.
Hours used this month:  aws ssm get-parameter --name /v19/ci-runner/meter --query Parameter.Value --output text
Pause it:               aws events disable-rule --name v19-ci-runner-every-minute
Remove everything:      aws cloudformation delete-stack --stack-name v19-ci-runner
======================================================================
DONE
