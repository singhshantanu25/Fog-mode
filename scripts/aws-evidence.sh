#!/usr/bin/env bash
# Read-only evidence from the deployed Fog Mode stack. Every AWS call is a
# Describe/List/Get call: nothing is created, changed, deleted or sent.
# Prints no parameter values, keys, email addresses or phone numbers.
#
#   export AWS_PROFILE=<your profile> AWS_REGION=ap-south-1
#   bash scripts/aws-evidence.sh > aws-evidence.txt
#
# Exits 1 if any check could not run or found a mismatch, so a partial run
# is never reported as a success.
set -u

R="${AWS_REGION:-ap-south-1}"
STACK="${FOG_MODE_STACK:-FogMode}"
NOTIFY_FN="fog-mode-send-notification"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CDK_JSON="$REPO_ROOT/infrastructure/cdk/cdk.json"
CDK_CONFIG="$REPO_ROOT/infrastructure/cdk/lib/config.ts"

NOW_S=$(date +%s)
DAY_AGO_S=$((NOW_S - 86400))
DAY_AGO_MS=$((DAY_AGO_S * 1000))
# ISO time for CloudWatch metrics, on both GNU (Linux) and BSD (macOS) date.
iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ; }
START_ISO=$(iso "$DAY_AGO_S")
END_ISO=$(iso "$NOW_S")

UNAVAILABLE=0
PROBLEMS=0
unavailable() { echo "UNAVAILABLE: $1"; UNAVAILABLE=$((UNAVAILABLE + 1)); }
problem() { echo "PROBLEM: $1"; PROBLEMS=$((PROBLEMS + 1)); }
ok() { echo "OK: $1"; }
# Hide the 12-digit account number inside ARNs.
mask() { sed -E 's/:[0-9]{12}:/:<account>:/g'; }

# q TITLE CMD...  Runs one read-only AWS call. Sets OUT and returns its status;
# on failure the check is counted as unavailable, never as passed.
OUT=""
q() {
  local title="$1"; shift
  local rc
  OUT=$("$@" --region "$R" --output text 2>&1); rc=$?
  if [ "$rc" -ne 0 ]; then
    unavailable "$title: $(printf '%s\n' "$OUT" | grep -v '^$' | head -1)"
    OUT=""
    return 1
  fi
  return 0
}
run() {
  echo; echo "### $1"
  if q "$@"; then
    if [ -z "$OUT" ] || [ "$OUT" = "None" ]; then echo "(none)"; else printf '%s\n' "$OUT" | head -40; fi
  fi
}
# Log searches come back one number per page of results; add them up.
# Sets CNT (empty if unavailable).
CNT=""
count() {
  echo; echo "### $1"
  CNT=""
  if q "$@"; then
    CNT=$(printf '%s\n' "$OUT" | awk '/^[0-9]+$/ {n += $1} END {print n + 0}')
    echo "$CNT"
  fi
}
# Sum of a CloudWatch metric over the last 24 h. Sets SUM (empty if unavailable).
SUM=""
metric_sum() {
  local title="$1" ns="$2" name="$3" dim="$4"
  SUM=""
  if q "$title" aws cloudwatch get-metric-statistics --namespace "$ns" --metric-name "$name" \
      --dimensions "$dim" --start-time "$START_ISO" --end-time "$END_ISO" --period 3600 \
      --statistics Sum --query 'sum(Datapoints[].Sum)'; then
    SUM=$(printf '%s' "$OUT" | awk '{printf "%d", $1 + 0}')
    echo "$name: $SUM"
  fi
}

if ! command -v aws >/dev/null 2>&1; then
  echo "UNAVAILABLE: the aws CLI is not installed, so no evidence was collected."
  exit 1
fi

run "1. Who is signed in (account and identity type)" \
  aws sts get-caller-identity --query '[Account,Arn]'
if [ -z "$OUT" ]; then
  echo
  echo "Not signed in to AWS (or no access), so no evidence was collected. Nothing was changed."
  exit 1
fi

run "2. Stack status" \
  aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].[StackStatus,LastUpdatedTime]'

run "3. Lambda functions (name, runtime, arch, last modified)" \
  aws lambda list-functions --query "Functions[?starts_with(FunctionName,'fog-mode')].[FunctionName,Runtime,Architectures[0],LastModified]"

for t in FogMode-Journeys FogMode-TrainObservations FogMode-AlertLedger FogMode-StationTransfers; do
  # shellcheck disable=SC2016 # backticks are JMESPath literals, not shell
  run "4. Table $t (status, items, read/write units, indexes)" \
    aws dynamodb describe-table --table-name "$t" \
    --query 'Table.[TableStatus,ItemCount,ProvisionedThroughput.ReadCapacityUnits,ProvisionedThroughput.WriteCapacityUnits,join(`,`,GlobalSecondaryIndexes[].IndexName || `[]`)]'
done

run "5. Event rules on FogModeEventBus" \
  aws events list-rules --event-bus-name FogModeEventBus --query 'Rules[].[Name,State]'

run "6. Dispatcher schedule" \
  aws scheduler get-schedule --name fog-mode-dispatch --query '[State,ScheduleExpression]'

echo; echo "### 7. Dead-letter queue: messages waiting (should be 0)"
if q "7. Dead-letter queue URL" aws sqs get-queue-url --queue-name FogMode-DeadLetters --query QueueUrl; then
  DLQ_URL="$OUT"
  if q "7. Dead-letter queue depth" aws sqs get-queue-attributes --queue-url "$DLQ_URL" \
      --attribute-names ApproximateNumberOfMessages --query 'Attributes.ApproximateNumberOfMessages'; then
    echo "$OUT"
  fi
fi

run "8. Parameter Store entries (names and types only, never values)" \
  aws ssm describe-parameters --parameter-filters Key=Name,Option=BeginsWith,Values=/fog-mode/ --query 'Parameters[].[Name,Type,LastModifiedDate]'

run "9. Alarms and their state" \
  aws cloudwatch describe-alarms --alarm-name-prefix fog-mode --query 'MetricAlarms[].[AlarmName,StateValue]'

# ------------------------------------------------------------- 10. Email alerts
echo; echo "### 10a. Email alert settings in the repo (cdk.json, then defaults in config.ts)"
cfg_ctx() {
  # Prints one context value from cdk.json, or nothing if unset.
  if command -v jq >/dev/null 2>&1; then
    jq -r --arg k "$1" '.context[$k] // empty' "$CDK_JSON"
  elif command -v node >/dev/null 2>&1; then
    node -e 'const c=require(process.argv[1]).context||{};const v=c[process.argv[2]];if(v!==undefined&&v!==null&&v!=="")console.log(String(v))' "$CDK_JSON" "$1"
  else
    return 2
  fi
}
cfg_default() { sed -n "s/.*str(\"$1\", \"\([^\"]*\)\").*/\1/p" "$CDK_CONFIG" | head -1; }
EXPECTED_MODE=""; EXPECTED_TOPIC=""
if [ ! -f "$CDK_JSON" ] || [ ! -f "$CDK_CONFIG" ]; then
  unavailable "10a. cdk.json or config.ts not found under $REPO_ROOT/infrastructure/cdk"
elif ! EXPECTED_MODE=$(cfg_ctx notificationsMode); then
  unavailable "10a. neither jq nor node is installed, so cdk.json could not be read"
  EXPECTED_MODE=""
else
  [ -n "$EXPECTED_MODE" ] || EXPECTED_MODE=$(cfg_default notificationsMode)
  EXPECTED_TOPIC=$(cfg_ctx userAlertsTopicName)
  [ -n "$EXPECTED_TOPIC" ] || EXPECTED_TOPIC=$(cfg_default userAlertsTopicName)
  echo "notificationsMode: ${EXPECTED_MODE:-<not found>}"
  echo "per-user alerts topic name: ${EXPECTED_TOPIC:-<not found>}"
  LEGACY=$(cfg_ctx alertsTopicName)
  [ -z "$LEGACY" ] || echo "note: alertsTopicName ($LEGACY) is the old shared topic setting; the stack does not create or use it"
  [ -n "$EXPECTED_MODE" ] || unavailable "10a. notificationsMode not found in cdk.json or config.ts"
  if [ "$EXPECTED_MODE" = "sns" ] && [ -z "$EXPECTED_TOPIC" ]; then
    unavailable "10a. userAlertsTopicName not found in cdk.json or config.ts"
  fi
fi
echo "(Values passed with 'cdk deploy -c key=value' override cdk.json; the deployed checks below are what count.)"

echo; echo "### 10b. Topic the deployed stack created (stack output UserAlertsTopicArn)"
STACK_TOPIC_ARN=""
if q "10b. stack outputs" aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='UserAlertsTopicArn'].OutputValue | [0]"; then
  if [ -z "$OUT" ] || [ "$OUT" = "None" ]; then
    echo "(no UserAlertsTopicArn output: the deployed stack has no alerts topic)"
  else
    STACK_TOPIC_ARN="$OUT"
    echo "$STACK_TOPIC_ARN" | mask
  fi
fi

echo; echo "### 10c. Notification settings inside the deployed Lambdas (only these two variables are read)"
NOTIFY_MODE=""; NOTIFY_ARN=""
for f in "$NOTIFY_FN" fog-mode-api; do
  if q "10c. $f environment" aws lambda get-function-configuration --function-name "$f" \
      --query 'Environment.Variables.[NOTIFICATIONS_MODE,ALERTS_TOPIC_ARN]'; then
    mode=$(printf '%s' "$OUT" | awk '{print $1}')
    arn=$(printf '%s' "$OUT" | awk '{print $2}')
    [ "$mode" = "None" ] && mode=""
    [ "$arn" = "None" ] && arn=""
    echo "$f: NOTIFICATIONS_MODE=${mode:-<not set>} ALERTS_TOPIC_ARN=$(printf '%s' "${arn:-<not set>}" | mask)"
    if [ "$f" = "$NOTIFY_FN" ]; then NOTIFY_MODE="$mode"; NOTIFY_ARN="$arn"; fi
    if [ -n "$EXPECTED_MODE" ] && [ "$mode" != "$EXPECTED_MODE" ]; then
      problem "$f has NOTIFICATIONS_MODE=${mode:-<not set>}, repo config says $EXPECTED_MODE"
    fi
    if [ "$mode" = "sns" ] && [ -z "$arn" ]; then
      problem "$f is in sns mode but has no ALERTS_TOPIC_ARN"
    fi
    if [ -n "$arn" ] && [ -n "$STACK_TOPIC_ARN" ] && [ "$arn" != "$STACK_TOPIC_ARN" ]; then
      problem "$f points at a different topic than the stack output"
    fi
    if [ -n "$arn" ] && [ -n "$EXPECTED_TOPIC" ] && [ "${arn##*:}" != "$EXPECTED_TOPIC" ]; then
      problem "$f topic is named ${arn##*:}, repo config says $EXPECTED_TOPIC"
    fi
  fi
done
[ "$NOTIFY_MODE" = "disabled" ] && echo "Email alerts are switched off in the deployed notification Lambda."

TOPIC_ARN="${NOTIFY_ARN:-$STACK_TOPIC_ARN}"
TOPIC_NAME="${TOPIC_ARN##*:}"
TOPIC_OK=0
echo; echo "### 10d. Does the topic exist, and its subscription counts (from SNS)"
if [ -z "$TOPIC_ARN" ]; then
  if [ "$NOTIFY_MODE" = "sns" ] || [ "$EXPECTED_MODE" = "sns" ]; then
    unavailable "10d. no deployed topic ARN was found, so the topic could not be checked"
  else
    echo "(skipped: no topic is deployed and email alerts are not enabled)"
  fi
elif q "10d. topic $TOPIC_NAME" aws sns get-topic-attributes --topic-arn "$TOPIC_ARN" \
    --query 'Attributes.[SubscriptionsConfirmed,SubscriptionsPending,SubscriptionsDeleted]'; then
  TOPIC_OK=1
  ok "topic $TOPIC_NAME exists"
  printf '%s\n' "$OUT" | awk '{print "confirmed: " $1 "  pending confirmation: " $2 "  deleted: " $3}'
  echo "(SNS refreshes these counts every few minutes.)"
fi

echo; echo "### 10e. Subscriptions by protocol and state (endpoints are never read)"
if [ "$TOPIC_OK" -eq 1 ]; then
  if q "10e. list subscriptions" aws sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" \
      --query 'Subscriptions[].[Protocol,SubscriptionArn]'; then
    if [ -z "$OUT" ] || [ "$OUT" = "None" ]; then
      echo "(no subscriptions)"
    else
      printf '%s\n' "$OUT" | awk '
        { state = ($2 == "PendingConfirmation") ? "pending confirmation" : ($2 == "Deleted") ? "deleted" : "confirmed"
          n[$1 " " state]++ }
        END { for (k in n) print k ": " n[k] }' | sort
    fi
  fi
else
  echo "(skipped: topic not checked)"
fi

echo; echo "### 10f. SNS activity on the topic, last 24 h (CloudWatch AWS/SNS)"
if [ "$TOPIC_OK" -eq 1 ]; then
  for m in NumberOfMessagesPublished NumberOfNotificationsDelivered NumberOfNotificationsFailed NumberOfNotificationsFilteredOut; do
    metric_sum "10f. $m" AWS/SNS "$m" "Name=TopicName,Value=$TOPIC_NAME"
    if [ "$m" = NumberOfNotificationsFailed ] && [ -n "$SUM" ] && [ "$SUM" -gt 0 ]; then
      problem "SNS could not deliver $SUM notification(s) on $TOPIC_NAME in the last 24 h"
    fi
  done
else
  echo "(skipped: topic not checked)"
fi

echo; echo "### 10g. Notification Lambda errors, last 24 h"
metric_sum "10g. Lambda Errors" AWS/Lambda Errors "Name=FunctionName,Value=$NOTIFY_FN"
if [ -n "$SUM" ] && [ "$SUM" -gt 0 ]; then problem "$NOTIFY_FN reported $SUM invocation error(s)"; fi
for p in "SNS publish failed" "Test email publish failed" "Notification not retried: attempt limit reached"; do
  count "10g. Log lines: \"$p\" (should be 0)" \
    aws logs filter-log-events --log-group-name "/aws/lambda/$NOTIFY_FN" --start-time "$DAY_AGO_MS" \
    --filter-pattern "\"$p\"" --query 'length(events)'
  if [ -n "$CNT" ] && [ "$CNT" -gt 0 ]; then problem "$CNT \"$p\" log line(s) in $NOTIFY_FN"; fi
done

echo; echo "### 10h. Notification outcomes in the logs, last 24 h"
for p in "Notification published to SNS" "Test email published to SNS" "Notification not sent" "NOTIFICATIONS_MODE is disabled"; do
  count "10h. Log lines: \"$p\"" \
    aws logs filter-log-events --log-group-name "/aws/lambda/$NOTIFY_FN" --start-time "$DAY_AGO_MS" \
    --filter-pattern "\"$p\"" --query 'length(events)'
done

cat <<'EOF'

### 10i. What the email evidence above does and does not prove
- "Published to SNS" log lines and NumberOfMessagesPublished show that SNS
  accepted a publish and returned a message id. That is not delivery.
- NumberOfNotificationsDelivered counts copies SNS handed to a subscribed
  endpoint. For email, that means SNS passed it to its mail sender, not that
  it reached an inbox. NumberOfNotificationsFailed counts copies SNS gave up on.
- SNS keeps no per-message delivery log for email subscriptions, so arrival in
  an inbox is confirmed only by the recipient seeing the email (spam included).
EOF

for f in dispatch fetch-train-status evaluate-connection send-notification api ai-chat; do
  count "11. Last 24 h log lines in fog-mode-$f (count)" \
    aws logs filter-log-events --log-group-name "/aws/lambda/fog-mode-$f" --start-time "$DAY_AGO_MS" --query 'length(events)'
done

count "12. Last 24 h evaluations that ran (count of 'Connection evaluated')" \
  aws logs filter-log-events --log-group-name /aws/lambda/fog-mode-evaluate-connection --start-time "$DAY_AGO_MS" \
  --filter-pattern '"Connection evaluated"' --query 'length(events)'

for f in dispatch fetch-train-status evaluate-connection send-notification api ai-chat; do
  count "13. Last 24 h error lines in fog-mode-$f (count, should be 0)" \
    aws logs filter-log-events --log-group-name "/aws/lambda/fog-mode-$f" --start-time "$DAY_AGO_MS" \
    --filter-pattern '{ $.level = "error" }' --query 'length(events)'
done

echo
if [ "$UNAVAILABLE" -gt 0 ] || [ "$PROBLEMS" -gt 0 ]; then
  echo "Evidence incomplete: $UNAVAILABLE check(s) could not run and $PROBLEMS problem(s) were found (see UNAVAILABLE and PROBLEM lines). Nothing was changed."
  exit 1
fi
echo "All checks ran with no problems found. Nothing was changed."
