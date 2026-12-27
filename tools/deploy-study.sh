#!/usr/bin/env bash
# Deploys the study (Research Mode) to staging on logina-research with the lead's own gcloud and
# firebase logins. Lead only; run from the repo root on the study branch. Never deploys logina-dev.
# With --release --approved-by "<name or role>" it refuses unapproved text and records the release.
set -euo pipefail

RELEASE=false
APPROVED_BY=
while [ $# -gt 0 ]; do
  case "$1" in
    --release) RELEASE=true; shift ;;
    --approved-by) APPROVED_BY=${2:-}; shift; [ $# -eq 0 ] || shift ;;
    *) echo "Unknown argument '$1'." >&2; exit 1 ;;
  esac
done
if [ "$RELEASE" = true ] && [ -z "$APPROVED_BY" ]; then
  echo "Refusing: --release needs --approved-by \"<name or role>\"." >&2
  exit 1
fi
if [ "$RELEASE" = false ] && [ -n "$APPROVED_BY" ]; then
  echo "Refusing: --approved-by goes with --release." >&2
  exit 1
fi

P=${P:-logina-research}
R=asia-southeast1

# Guards: all of them run before any cloud call or build.
if [ "$P" != "logina-research" ]; then
  echo "Refusing: the study deploys only to logina-research, not '$P'." >&2
  exit 1
fi
BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "study" ]; then
  echo "Refusing: deploy from the study branch, not '$BRANCH'." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "Refusing: commit or stash your changes first." >&2
  exit 1
fi
if [ ! -f apps/web/.env.study ]; then
  echo "Refusing: apps/web/.env.study is missing (CLOUD-SETUP 1.8 values)." >&2
  exit 1
fi
WEB_PROJECT=$(sed -n 's/^VITE_FIREBASE_PROJECT_ID=//p' apps/web/.env.study | tr -d '\r')
if [ "$WEB_PROJECT" != "$P" ]; then
  echo "Refusing: apps/web/.env.study points the web at '$WEB_PROJECT', not $P." >&2
  exit 1
fi
STUDY_WEB_API_KEY=$(sed -n 's/^VITE_FIREBASE_API_KEY=//p' apps/web/.env.study | tr -d '\r')
if [ -z "$STUDY_WEB_API_KEY" ]; then
  echo "Refusing: VITE_FIREBASE_API_KEY is empty in apps/web/.env.study." >&2
  exit 1
fi

pnpm check

SHA=$(git rev-parse --short HEAD)
REG=$R-docker.pkg.dev/$P/study

WORKER_ENV="APP_MODE=study,STUDY_PROJECT_ID=$P,STUDY_DATABASE_ID=(default),STUDY_ID=logina-study,BUILD_SHA=$SHA"
API_ENV="APP_MODE=study,STUDY_PROJECT_ID=$P,STUDY_DATABASE_ID=(default),STUDY_IDENTITY_DATABASE_ID=study-identity,STUDY_ID=logina-study"
API_ENV="$API_ENV,STUDY_ACTIVE_VERSION=synthetic-2026-12-v1,STUDY_COLLECTION_ENABLED=false,STUDY_ALLOW_SYNTHETIC=true"
API_ENV="$API_ENV,STUDY_CONTENT_BUCKET=$P-content,STUDY_CODE_KMS_KEY=projects/$P/locations/$R/keyRings/study/cryptoKeys/study-code-key"
API_ENV="$API_ENV,BUILD_SHA=$SHA,TRUSTED_PROXY_HOPS=${TRUSTED_PROXY_HOPS:-2}"

# The web is built first, so a release with unapproved text stops before anything is deployed.
# Shell values win over apps/web/.env.study, so the build always talks to the real API.
VITE_BUILD_SHA=$SHA VITE_STUDY_FAKE_API=false VITE_APP_MODE=study pnpm --filter @logina/web exec vite build --mode study
if [ "$RELEASE" = true ]; then
  pnpm study:release check --api-env "$API_ENV" --approved-by "$APPROVED_BY" --dist apps/web/dist
fi

gcloud builds submit --project "$P" --config apps/api/cloudbuild.yaml --substitutions=_TAG="$SHA",_IMAGE="$REG/api" .
gcloud builds submit --project "$P" --config apps/worker/cloudbuild.yaml --substitutions=_TAG="$SHA",_IMAGE="$REG/worker" .

gcloud run deploy study-worker --project "$P" --region "$R" --image "$REG/worker:$SHA" \
  --service-account "study-worker@$P.iam.gserviceaccount.com" \
  --no-allow-unauthenticated --set-env-vars "$WORKER_ENV"
gcloud run deploy study-api --project "$P" --region "$R" --image "$REG/api:$SHA" \
  --service-account "study-api@$P.iam.gserviceaccount.com" \
  --allow-unauthenticated --min-instances 0 --set-env-vars "$API_ENV" \
  --set-secrets "STUDY_CODE_HMAC_SECRET=study-code-hmac-key:latest"

# Hourly expiry sweep: only study-scheduler may call the worker, with an OIDC token for it.
gcloud run services add-iam-policy-binding study-worker --project "$P" --region "$R" --member="serviceAccount:study-scheduler@$P.iam.gserviceaccount.com" --role=roles/run.invoker >/dev/null
WORKER_URL=$(gcloud run services describe study-worker --project "$P" --region "$R" --format='value(status.url)')
if gcloud scheduler jobs describe study-expiry-sweep --project "$P" --location "$R" >/dev/null 2>&1; then
  gcloud scheduler jobs update http study-expiry-sweep --project "$P" --location "$R" --schedule="0 * * * *" \
    --uri="$WORKER_URL/internal/study/sweep-expired" --http-method=POST \
    --oidc-service-account-email=study-scheduler@$P.iam.gserviceaccount.com --oidc-token-audience="$WORKER_URL"
else
  gcloud scheduler jobs create http study-expiry-sweep --project "$P" --location "$R" --schedule="0 * * * *" \
    --uri="$WORKER_URL/internal/study/sweep-expired" --http-method=POST \
    --oidc-service-account-email=study-scheduler@$P.iam.gserviceaccount.com --oidc-token-audience="$WORKER_URL"
fi

firebase deploy --config firebase.study.json --only hosting,firestore --project "$P"

STUDY_WEB_API_KEY=$STUDY_WEB_API_KEY pnpm study:smoke --base-url "https://$P.web.app"
if [ "$RELEASE" = true ]; then
  API_DIGEST=$(gcloud artifacts docker images describe "$REG/api:$SHA" --project "$P" --format='value(image_summary.digest)')
  WORKER_DIGEST=$(gcloud artifacts docker images describe "$REG/worker:$SHA" --project "$P" --format='value(image_summary.digest)')
  pnpm study:release write --api-env "$API_ENV" --approved-by "$APPROVED_BY" --commit "$(git rev-parse HEAD)" \
    --api-digest "$API_DIGEST" --worker-digest "$WORKER_DIGEST"
fi
echo "Deployed study $SHA to https://$P.web.app"
