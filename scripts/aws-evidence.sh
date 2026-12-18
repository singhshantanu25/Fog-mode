#!/usr/bin/env bash
# Read-only evidence for the readiness report. Lists what is deployed and
# whether events have flowed. It creates, changes and deletes nothing, sends
# nothing, makes no RailRadar or Gemini call, and never prints a parameter
# value. Every command here is a Describe/List/Get call on the AWS free tier.
#
#   export AWS_PROFILE=fog-mode-tools AWS_REGION=ap-south-1
#   bash scripts/aws-evidence.sh > aws-evidence.txt
#
# Then share aws-evidence.txt. It contains your account number and resource
# names, but no keys, emails or phone numbers.
set -u
R="${AWS_REGION:-ap-south-1}"
DAY_AGO_MS=$(( ($(date +%s) - 86400) * 1000 ))
run() { echo; echo "### $1"; shift; "$@" --region "$R" --output text 2>&1 | head -40; }
# Log searches come back one number per page of results; add them up.
count() { echo; echo "### $1"; shift; "$@" --region "$R" --output text 2>&1 | awk '/^[0-9]+$/ {n += $1; next} {print} END {print n + 0}'; }

run "1. Who is signed in (account and identity type)" \
  aws sts get-caller-identity --query '[Account,Arn]'

run "2. Stack status" \
  aws cloudformation describe-stacks --stack-name FogMode --query 'Stacks[0].[StackStatus,LastUpdatedTime]'

run "3. Lambda functions (name, runtime, arch, last modified)" \
  aws lambda list-functions --query "Functions[?starts_with(FunctionName,'fog-mode')].[FunctionName,Runtime,Architectures[0],LastModified]"

for t in FogMode-Journeys FogMode-TrainObservations FogMode-AlertLedger FogMode-StationTransfers; do
  run "4. Table $t (status, items, read/write units, indexes)" \
    aws dynamodb describe-table --table-name "$t" \
    --query 'Table.[TableStatus,ItemCount,ProvisionedThroughput.ReadCapacityUnits,ProvisionedThroughput.WriteCapacityUnits,join(`,`,GlobalSecondaryIndexes[].IndexName || `[]`)]'
done

run "5. Event rules on FogModeEventBus" \
  aws events list-rules --event-bus-name FogModeEventBus --query 'Rules[].[Name,State]'

run "6. Dispatcher schedule" \
  aws scheduler get-schedule --name fog-mode-dispatch --query '[State,ScheduleExpression]'

DLQ_URL=$(aws sqs get-queue-url --queue-name FogMode-DeadLetters --region "$R" --query QueueUrl --output text 2>/dev/null)
run "7. Dead-letter queue: messages waiting (should be 0)" \
  aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names ApproximateNumberOfMessages --query 'Attributes.ApproximateNumberOfMessages'

run "8. Parameter Store entries (names and types only, never values)" \
  aws ssm describe-parameters --parameter-filters Key=Name,Option=BeginsWith,Values=/fog-mode/ --query 'Parameters[].[Name,Type,LastModifiedDate]'

run "9. Alarms and their state" \
  aws cloudwatch describe-alarms --alarm-name-prefix fog-mode --query 'MetricAlarms[].[AlarmName,StateValue]'

run "10. SNS topics named FogModeAlerts (expected: none, email is off)" \
  aws sns list-topics --query "Topics[?contains(TopicArn,'FogModeAlerts')].TopicArn"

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

count "14. Last 24 h notifications held back because email is off" \
  aws logs filter-log-events --log-group-name /aws/lambda/fog-mode-send-notification --start-time "$DAY_AGO_MS" \
  --filter-pattern '"NOTIFICATIONS_MODE is disabled"' --query 'length(events)'

echo
echo "Done. Nothing was changed."
