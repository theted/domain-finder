#!/usr/bin/env bash
# Drives the AWS lab. See aws/README.md for what each step teaches.
set -euo pipefail

export AWS_REGION="${AWS_REGION:-eu-west-1}" AWS_PAGER=""
export AWS_DEFAULT_REGION="$AWS_REGION"
readonly LAB=domain-finder-lab BASE=domain-finder-lab-base RUNTIME=domain-finder-lab-runtime
readonly ZONE=sundbergsolutions.se CONNECTION=theted-github
readonly URL="https://domains-lab.$ZONE"
here=$(cd "$(dirname "$0")" && pwd)

die() { echo "$*" >&2; exit 1; }
found() { [[ -n "$1" && "$1" != None ]]; }

base() {
  local email="${1:-}" zone connection
  [[ "$email" == *@* ]] || die "Usage: lab.sh base you@example.com"
  zone=$(aws route53 list-hosted-zones-by-name --dns-name "$ZONE" \
    --query "HostedZones[?Name=='$ZONE.' && !(Config.PrivateZone)]|[0].Id" --output text)
  connection=$(aws codeconnections list-connections \
    --query "Connections[?ConnectionName=='$CONNECTION' && ConnectionStatus=='AVAILABLE']|[0].ConnectionArn" --output text)
  found "$zone" || die "No hosted zone for $ZONE."
  found "$connection" || die "No available GitHub connection called $CONNECTION."
  aws cloudformation deploy --stack-name "$BASE" --template-file "$here/base.yaml" \
    --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
    --parameter-overrides HostedZoneId="${zone##*/}" ConnectionArn="$connection" AlertEmail="$email"
}

up() {
  local tag vpc subnets
  if aws cloudformation describe-stacks --stack-name "$RUNTIME" >/dev/null 2>&1; then
    die "$RUNTIME already exists. Run 'lab.sh status', or 'lab.sh down' to start over."
  fi
  tag=$(aws ecr describe-images --repository-name "$LAB" --filter tagStatus=TAGGED \
    --query 'sort_by(imageDetails,&imagePushedAt)[-1].imageTags[0]' --output text)
  found "$tag" || die "No image in ECR yet. Wait for the pipeline's Build stage to finish."
  vpc=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
  found "$vpc" || die "No default VPC in $AWS_REGION."
  subnets=$(aws ec2 describe-subnets --filters Name=vpc-id,Values="$vpc" Name=default-for-az,Values=true \
    --query 'sort_by(Subnets,&AvailabilityZone)[:2].SubnetId' --output text | tr '\t' ',')
  echo "Starting from image $tag. Hourly billing begins now."
  aws cloudformation deploy --stack-name "$RUNTIME" --template-file "$here/runtime.yaml" \
    --parameter-overrides ImageTag="$tag" VpcId="$vpc" SubnetIds="$subnets"
  aws codepipeline enable-stage-transition --pipeline-name "$LAB" --stage-name Deploy --transition-type Inbound
  echo "Up at $URL. Run 'lab.sh down' when you're done."
}

down() {
  local active
  aws codepipeline disable-stage-transition --pipeline-name "$LAB" --stage-name Deploy \
    --transition-type Inbound --reason "The runtime stack is down. Run lab.sh up"
  # Fails when the group doesn't exist, which only means there is nothing in progress.
  active=$(aws deploy list-deployments --application-name "$LAB" --deployment-group-name "$LAB" \
    --include-only-statuses Created Queued InProgress Ready --query 'deployments[0]' --output text 2>/dev/null || true)
  if found "$active"; then
    die "Deployment $active is still running. Let it finish, or stop it with:
  aws deploy stop-deployment --auto-rollback-enabled --deployment-id $active
Then run 'lab.sh down' again. The runtime is still up and still billed."
  fi
  aws cloudformation delete-stack --stack-name "$RUNTIME"
  echo "Deleting $RUNTIME. This takes a few minutes."
  aws cloudformation wait stack-delete-complete --stack-name "$RUNTIME"
  echo "Gone. Hourly billing has stopped."
}

status() {
  aws cloudformation describe-stacks \
    --query "Stacks[?starts_with(StackName,'$LAB')].[StackName,StackStatus]" --output table
  aws codepipeline get-pipeline-state --name "$LAB" \
    --query 'stageStates[].[stageName,latestExecution.status,inboundTransitionState.enabled]' --output table
}

# The "|| true" keeps it going when requests time out, which is when it is most worth watching.
# Alarms only see errors that somebody runs into, so a canary needs visitors.
# /api/health reports OPENAI_MODEL, which the lab sets to the image tag: that shows the traffic split.
traffic() {
  echo "20 page loads and 20 version checks per round. Ctrl-C stops."
  while true; do
    printf '%s  pages:' "$(date +%T)"
    seq 20 | xargs -P 10 -I{} curl -s -m 5 -o /dev/null -w '%{http_code}\n' "$URL/?{}" | sort | uniq -c | awk '{printf " %s x%s", $2, $1}' || true
    printf '  versions:'
    seq 20 | xargs -P 10 -I{} curl -s -m 5 -w '\n' "$URL/api/health?{}" | grep -o '"model":"[^"]*"' | cut -d'"' -f4 | sort | uniq -c | awk '{printf " %s x%s", $2, $1}' || true
    echo
    sleep 1
  done
}

case "${1:-}" in
  base | up | down | status | traffic) "$@" ;;
  *) die "Usage: lab.sh base EMAIL | up | down | status | traffic" ;;
esac
