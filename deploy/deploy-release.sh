#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
source "$SCRIPT_DIR/lib.sh"

PROJECT_ROOT="$(default_project_root)"
ENV_FILE=""
DEPLOY_TAG_OVERRIDE=""
SKIP_BUILD="false"
SKIP_PUBLIC_CHECKS="false"
SHELL_DEPLOY_TAG="${DEPLOY_TAG:-}"
SHELL_VITE_SENTRY_RELEASE="${VITE_SENTRY_RELEASE:-}"

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --project-root)
      PROJECT_ROOT="$2"
      shift 2
      ;;
    --env-file)
      ENV_FILE="$2"
      shift 2
      ;;
    --tag)
      DEPLOY_TAG_OVERRIDE="$2"
      shift 2
      ;;
    --skip-build)
      SKIP_BUILD="true"
      shift
      ;;
    --skip-public-checks)
      SKIP_PUBLIC_CHECKS="true"
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

ENV_FILE="$(resolve_env_file "$PROJECT_ROOT" "$ENV_FILE")"
STATE_FILE="$(state_file_path "$PROJECT_ROOT")"

require_command docker
require_command git
load_env_file "$ENV_FILE"
load_state_file "$STATE_FILE"

DEFAULT_TAG="$(date +%Y%m%d%H%M)-$(git -C "$PROJECT_ROOT" rev-parse --short HEAD)"
export APP_ENV_FILE="$ENV_FILE"
export DEPLOY_TAG="${DEPLOY_TAG_OVERRIDE:-${SHELL_DEPLOY_TAG:-$DEFAULT_TAG}}"
export VITE_SENTRY_RELEASE="${SHELL_VITE_SENTRY_RELEASE:-$DEPLOY_TAG}"

OLD_LAST_GOOD_RELEASE_TAG="${LAST_GOOD_RELEASE_TAG:-}"
OLD_PREVIOUS_GOOD_RELEASE_TAG="${PREVIOUS_GOOD_RELEASE_TAG:-}"

CURRENT_LIVE_RELEASE_TAG="${LIVE_RELEASE_TAG:-}"
RELEASE_PHASE="build"
trap record_release_failure EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
write_release_state in_progress

echo "[deploy] project_root=$PROJECT_ROOT env_file=$ENV_FILE tag=$DEPLOY_TAG"

if [[ "$SKIP_BUILD" != "true" ]]; then
  compose_cmd "$PROJECT_ROOT" "$ENV_FILE" build
fi

RELEASE_PHASE="up"
CURRENT_LIVE_RELEASE_TAG=""
write_release_state in_progress
compose_cmd "$PROJECT_ROOT" "$ENV_FILE" up -d --no-build
RELEASE_PHASE="catalog"
prepare_catalog_for_web "$PROJECT_ROOT" "$ENV_FILE"
RELEASE_PHASE="smoke"

smoke_args=(--project-root "$PROJECT_ROOT" --env-file "$ENV_FILE")
if [[ "$SKIP_PUBLIC_CHECKS" == "true" ]]; then
  smoke_args+=(--skip-public-checks)
fi

"$PROJECT_ROOT/deploy/post-deploy-smoke.sh" "${smoke_args[@]}"

if [[ "$DEPLOY_TAG" != "$OLD_LAST_GOOD_RELEASE_TAG" ]]; then
  OLD_PREVIOUS_GOOD_RELEASE_TAG="${OLD_LAST_GOOD_RELEASE_TAG:-$OLD_PREVIOUS_GOOD_RELEASE_TAG}"
fi
OLD_LAST_GOOD_RELEASE_TAG="$DEPLOY_TAG"
CURRENT_LIVE_RELEASE_TAG="$DEPLOY_TAG"
RELEASE_PHASE="complete"
write_release_state success
trap - EXIT INT TERM
echo "[deploy] success tag=$DEPLOY_TAG"

# Keep the release state authoritative even if Docker cleanup fails.
if release_images="$(compose_cmd "$PROJECT_ROOT" "$ENV_FILE" config --images)" &&
   local_images="$(docker image ls --format '{{.Repository}}:{{.Tag}}')" &&
   container_images="$(docker ps -a --format '{{.Image}}')"; then
  while IFS= read -r image; do
    tag="${image##*:}"
    case "$tag" in
      latest|'<none>'|"$CURRENT_LIVE_RELEASE_TAG"|"$OLD_PREVIOUS_GOOD_RELEASE_TAG") continue ;;
    esac
    if ! grep -Fxq -- "${image%:*}:$DEPLOY_TAG" <<< "$release_images" ||
       grep -Fxq -- "$image" <<< "$container_images"; then
      continue
    fi
    docker image rm -- "$image" || echo "[deploy] could not remove old image $image" >&2
  done <<< "$local_images"
else
  echo "[deploy] could not inventory images for cleanup" >&2
fi
