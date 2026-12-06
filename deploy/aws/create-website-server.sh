#!/usr/bin/env bash
# Creates V19's website server on AWS (account Future Startup, us-east-2) in one go.
# Run it once in AWS CloudShell (us-east-2):
#   curl -fsSL https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/aws/create-website-server.sh | bash
#
# What it makes, all tagged Project=v19-website:
#   - t4g.small, Ubuntu 24.04 arm64, 30 GB encrypted gp3, CPU credits "standard" (no surprise
#     burst charges), IMDSv2 only, set up by deploy/server/cloud-init.yaml (deploy user, Docker,
#     4 GB swap, log rotation, automatic security updates)
#   - security group: SSH 22, HTTP 80, HTTPS 443 (TCP) and 443 (UDP, HTTP/3)
#   - one Elastic IP, so the address survives reboots and DNS can point at it
#   - an account budget of $20/month that emails at 50%, 80% and 100% (actual) and 100% (forecast)
# Expected cost: about $12.26 server + $2.40 disk + $3.65 IP ≈ $18.30 a month.
# No stop action on the budget: AWS budget data lags up to a day and a stop would take the site down.
#
# Safe to run again: it reuses anything that already exists. At the end it prints the two values
# for the GitHub secrets V19_SERVER_HOST and V19_SERVER_KNOWN_HOSTS. No secret is printed.
set -euo pipefail

REGION=us-east-2
NAME=v19-server
TAG_SPEC="{Key=Name,Value=$NAME},{Key=Project,Value=v19-website}"
BUDGET_NAME=v19-monthly-20usd
BUDGET_EMAIL=support@visionxixlabs.com
DEPLOY_PUBLIC_KEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINsGUO1N1H2b+3oHeqwAllEWFrD6exzntE/sD1XMLg4n v19-server-deploy'
INIT_URL=https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/server/cloud-init.yaml
export AWS_DEFAULT_REGION=$REGION AWS_PAGER=""

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
if [ "$ACCOUNT" != "895544788479" ]; then
  echo "This is account $ACCOUNT, not Future Startup (895544788479). Stopping without changes." >&2
  exit 1
fi
echo "Account $ACCOUNT, region $REGION"

# Instance already there? Reuse it.
INSTANCE=$(aws ec2 describe-instances \
  --filters "Name=tag:Name,Values=$NAME" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text)

if [ -z "$INSTANCE" ]; then
  VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
  if [ "$VPC" = "None" ] || [ -z "$VPC" ]; then
    echo "No default VPC in $REGION. Create one with: aws ec2 create-default-vpc" >&2
    exit 1
  fi

  SG=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$NAME" "Name=vpc-id,Values=$VPC" \
    --query 'SecurityGroups[0].GroupId' --output text)
  if [ "$SG" = "None" ] || [ -z "$SG" ]; then
    SG=$(aws ec2 create-security-group --group-name "$NAME" --vpc-id "$VPC" \
      --description "V19 website: SSH, HTTP, HTTPS" \
      --tag-specifications "ResourceType=security-group,Tags=[$TAG_SPEC]" --query GroupId --output text)
    aws ec2 authorize-security-group-ingress --group-id "$SG" --ip-permissions \
      'IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=0.0.0.0/0}]' \
      'IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}]' \
      'IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}]' \
      'IpProtocol=udp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}]' >/dev/null
  fi
  echo "Security group $SG"

  AMI=$(aws ssm get-parameter \
    --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id \
    --query Parameter.Value --output text)
  ROOT_DEV=$(aws ec2 describe-images --image-ids "$AMI" --query 'Images[0].RootDeviceName' --output text)
  echo "Ubuntu 24.04 arm64 image $AMI"

  # Same cloud-init as the Oracle server, with two AWS changes: AWS's Ubuntu image has no restrictive
  # iptables rules (the security group does the filtering), so the Oracle-only iptables lines are
  # dropped; and t4g.small has 2 GB of memory, so swap is 4 GB instead of 2 GB to keep staging and
  # production both up during the parallel-run phase.
  USER_DATA=$(mktemp)
  curl -fsSL "$INIT_URL" \
    | sed "s|REPLACE_WITH_THE_DEPLOY_PUBLIC_KEY|${DEPLOY_PUBLIC_KEY}|" \
    | sed 's|fallocate -l 2G /swapfile|fallocate -l 4G /swapfile|' \
    | grep -vE 'iptables|netfilter-persistent' > "$USER_DATA"
  grep -q 'fallocate -l 4G' "$USER_DATA" || { echo "cloud-init swap line not found" >&2; exit 1; }
  grep -q 'v19-server-deploy' "$USER_DATA" || { echo "cloud-init did not get the deploy key" >&2; exit 1; }

  INSTANCE=$(aws ec2 run-instances \
    --image-id "$AMI" --instance-type t4g.small --count 1 \
    --security-group-ids "$SG" \
    --credit-specification CpuCredits=standard \
    --metadata-options HttpTokens=required,HttpEndpoint=enabled \
    --block-device-mappings "DeviceName=$ROOT_DEV,Ebs={VolumeSize=30,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}" \
    --user-data "file://$USER_DATA" \
    --tag-specifications "ResourceType=instance,Tags=[$TAG_SPEC]" "ResourceType=volume,Tags=[$TAG_SPEC]" \
    --query 'Instances[0].InstanceId' --output text)
  rm -f "$USER_DATA"
  echo "Created instance $INSTANCE"
else
  echo "Reusing instance $INSTANCE"
fi

aws ec2 wait instance-running --instance-ids "$INSTANCE"

# Elastic IP: reuse ours if it exists, otherwise allocate one, then attach it.
ALLOC=$(aws ec2 describe-addresses --filters "Name=tag:Name,Values=$NAME" \
  --query 'Addresses[0].AllocationId' --output text)
if [ "$ALLOC" = "None" ] || [ -z "$ALLOC" ]; then
  ALLOC=$(aws ec2 allocate-address --domain vpc \
    --tag-specifications "ResourceType=elastic-ip,Tags=[$TAG_SPEC]" --query AllocationId --output text)
fi
aws ec2 associate-address --instance-id "$INSTANCE" --allocation-id "$ALLOC" >/dev/null
IP=$(aws ec2 describe-addresses --allocation-ids "$ALLOC" --query 'Addresses[0].PublicIp' --output text)
echo "Elastic IP $IP"

# Budget: $20/month for the whole account, emails only.
if ! aws budgets describe-budget --account-id "$ACCOUNT" --budget-name "$BUDGET_NAME" >/dev/null 2>&1; then
  notify() { # $1 type, $2 percent
    printf '{"Notification":{"NotificationType":"%s","ComparisonOperator":"GREATER_THAN","Threshold":%s,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"%s"}]}' "$1" "$2" "$BUDGET_EMAIL"
  }
  aws budgets create-budget --account-id "$ACCOUNT" \
    --budget "{\"BudgetName\":\"$BUDGET_NAME\",\"BudgetLimit\":{\"Amount\":\"20\",\"Unit\":\"USD\"},\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\"}" \
    --notifications-with-subscribers "[$(notify ACTUAL 50),$(notify ACTUAL 80),$(notify ACTUAL 100),$(notify FORECASTED 100)]"
  echo "Budget $BUDGET_NAME created (emails $BUDGET_EMAIL)"
else
  echo "Budget $BUDGET_NAME already exists"
fi

# Host keys come from the instance's own boot log, so the known_hosts line is not a guess.
echo "Waiting for the server's host keys in its boot log (can take a few minutes)..."
KEYS=""
for _ in $(seq 1 40); do
  OUT=$(aws ec2 get-console-output --instance-id "$INSTANCE" --latest --output text --query Output 2>/dev/null || true)
  KEYS=$(printf '%s\n' "$OUT" | sed -n '/BEGIN SSH HOST KEY KEYS/,/END SSH HOST KEY KEYS/p' | grep -E '^ssh-ed25519 ' | head -1 || true)
  [ -n "$KEYS" ] && break
  sleep 15
done

echo
echo "================ Add these two GitHub secrets ================"
echo "V19_SERVER_HOST:"
echo "$IP"
echo
echo "V19_SERVER_KNOWN_HOSTS:"
if [ -n "$KEYS" ]; then
  echo "$IP $(printf '%s' "$KEYS" | awk '{print $1" "$2}')"
else
  echo "(boot log not ready yet; run this script again in a few minutes)"
fi
echo "=============================================================="
