#!/bin/sh
# Writes the files the CodeDeployToECS action reads into the directory given as $1.
# Account-specific values are filled in here because this repository is public.
set -eu
: "$REPOSITORY_URI" "$IMAGE_TAG" "$EXECUTION_ROLE_ARN" "$LOG_GROUP" "$AWS_REGION"

here=$(dirname "$0")
mkdir -p "$1"
cp "$here/appspec.yaml" "$1/"
sed -e "s|\${EXECUTION_ROLE_ARN}|$EXECUTION_ROLE_ARN|" \
    -e "s|\${IMAGE_TAG}|$IMAGE_TAG|" \
    -e "s|\${LOG_GROUP}|$LOG_GROUP|" \
    -e "s|\${AWS_REGION}|$AWS_REGION|" "$here/taskdef.json" > "$1/taskdef.json"
printf '{"ImageURI": "%s:%s"}\n' "$REPOSITORY_URI" "$IMAGE_TAG" > "$1/imageDetail.json"
