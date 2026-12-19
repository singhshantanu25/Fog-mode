#!/usr/bin/env bash
# Build the Fog Mode web app against the live API and publish it on AWS
# Amplify Hosting (manual deploy: no Git connection, no build servers).
#
#   export AWS_PROFILE=fog-mode-tools AWS_REGION=ap-south-1
#   bash scripts/deploy-web.sh
#
# What it creates the first time: one Amplify app named "fog-mode" with one
# branch "main". Later runs reuse them and only upload a new version.
# It reads the API address from the FogMode stack, so nothing is typed by hand.
# The built site contains only the public API address: no keys. The script
# checks that before uploading and stops if it finds anything that looks
# like a key.
set -euo pipefail
R="${AWS_REGION:-ap-south-1}"
APP_NAME="fog-mode"
BRANCH="main"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "1/6 Reading the API address from the FogMode stack"
API=$(aws cloudformation describe-stacks --stack-name FogMode --region "$R" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
case "$API" in https://*.execute-api.*.amazonaws.com) ;; *) echo "Unexpected ApiUrl: $API" >&2; exit 1 ;; esac
echo "    $API"
# Sign-in settings. Both are public identifiers (the web client has no secret).
POOL=$(aws cloudformation describe-stacks --stack-name FogMode --region "$R" \
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text)
CLIENT=$(aws cloudformation describe-stacks --stack-name FogMode --region "$R" \
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolClientId'].OutputValue" --output text)
case "$POOL" in "$R"_*) ;; *) echo "No UserPoolId output on the FogMode stack. Run cdk deploy first." >&2; exit 1 ;; esac
case "$CLIENT" in ""|None) echo "No UserPoolClientId output on the FogMode stack. Run cdk deploy first." >&2; exit 1 ;; esac
echo "    sign-in: user pool $POOL"

echo "2/6 Building the web app in live mode (demo data off)"
rm -rf apps/web/out
NEXT_PUBLIC_API_BASE_URL="$API" NEXT_PUBLIC_USE_MOCKS=false \
  NEXT_PUBLIC_COGNITO_USER_POOL_ID="$POOL" NEXT_PUBLIC_COGNITO_CLIENT_ID="$CLIENT" npm run build -w @fog-mode/web >/tmp/fog-mode-web-build.log 2>&1 \
  || { tail -30 /tmp/fog-mode-web-build.log; exit 1; }
grep -rqF "$API" apps/web/out || { echo "The build doesn't contain the API address; stopping." >&2; exit 1; }

for f in hero.mp4 viaduct.jpg station-clock.jpg; do
  if [ -f "apps/web/out/media/$f" ]; then echo "    media: $f included"; else echo "    media: $f not added, so the drawn scenery shows there (bash scripts/add-media.sh)"; fi
done

echo "3/6 Checking the build for anything that looks like a key"
if grep -rEq 'AIza[0-9A-Za-z_-]{20,}|rg_[0-9A-Za-z]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN' apps/web/out; then
  echo "Something in apps/web/out looks like a key. Not uploading." >&2; exit 1
fi

ZIP="/tmp/fog-mode-web.zip"
rm -f "$ZIP"
(cd apps/web/out && zip -qr "$ZIP" .)
echo "    $(du -h "$ZIP" | cut -f1) to upload"

echo "4/6 Finding or creating the Amplify app and branch"
APP_ID=$(aws amplify list-apps --region "$R" --query "apps[?name=='$APP_NAME'].appId | [0]" --output text)
if [ -z "$APP_ID" ] || [ "$APP_ID" = "None" ]; then
  APP_ID=$(aws amplify create-app --name "$APP_NAME" --platform WEB --region "$R" --query app.appId --output text)
  echo "    created app $APP_ID"
else
  echo "    using app $APP_ID"
fi
if ! aws amplify get-branch --app-id "$APP_ID" --branch-name "$BRANCH" --region "$R" >/dev/null 2>&1; then
  aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" --stage PRODUCTION --region "$R" >/dev/null
  echo "    created branch $BRANCH"
fi

echo "5/6 Uploading"
read -r JOB_ID UPLOAD_URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --region "$R" \
  --query '[jobId,zipUploadUrl]' --output text)
curl -sS --fail -X PUT -H 'content-type: application/x-zip-compressed' --upload-file "$ZIP" "$UPLOAD_URL" >/dev/null
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --region "$R" >/dev/null

echo "6/6 Waiting for Amplify to publish (job $JOB_ID)"
STATUS="PENDING"
for _ in $(seq 1 60); do
  STATUS=$(aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --region "$R" \
    --query job.summary.status --output text)
  case "$STATUS" in SUCCEED|FAILED|CANCELLED) break ;; esac
  sleep 5
done
SITE="https://$BRANCH.$APP_ID.amplifyapp.com"
echo
echo "Deployment status: $STATUS"
[ "$STATUS" = "SUCCEED" ] || exit 1
echo "Site: $SITE"
echo
# The API already allows this address: infrastructure/cdk/cdk.json lists it in
# allowedOrigins, so a plain `cdk deploy` keeps it. Only a new Amplify
# address would need adding there.
if grep -q "$SITE" infrastructure/cdk/cdk.json 2>/dev/null; then
  echo "The API already allows this site (cdk.json allowedOrigins). Nothing else to do."
else
  echo "This site isn't in infrastructure/cdk/cdk.json allowedOrigins yet. Add it there, then run:"
  echo "  npx -w @fog-mode/infrastructure cdk deploy"
fi
