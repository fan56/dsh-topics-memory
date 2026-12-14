#!/usr/bin/env bash
# Host-side driver: build the Ubuntu 24.04 e2e image from this source tree
# and run the whole scenario suite inside one container (the container's
# isolated $DSH_HOME keeps the host config untouched).
#
# Usage:  ./e2e/run-e2e.sh          (from anywhere; resolves the repo root)
#
# Requirements: podman with a running machine (`podman machine start`).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="${IMAGE:-localhost/dsh-topics-memory-e2e:latest}"

# The supported dsh host is an explicit constant, never floated across
# dist-tags: dsh `latest`/`next` can move independently of this source line.
# BUMP RULE: raise this only in the PR that adapts the source to the new host
# closure. Policy (2026-12-12): rolling is retired.
DSH_VERSION='0.3.0-rc.1'
printf '==> dsh closure: %s\n' "$DSH_VERSION"

printf '==> building image %s (context: %s)\n' "$IMAGE" "$REPO_ROOT"
podman build --build-arg DSH_VERSION="$DSH_VERSION" -f "$REPO_ROOT/e2e/Containerfile" -t "$IMAGE" "$REPO_ROOT"

printf '==> running scenario suite (all state stays inside the container)\n'
podman run --rm --name dsh-topics-memory-e2e \
  -v "$REPO_ROOT/e2e:/e2e:ro" \
  "$IMAGE" \
  bash /e2e/scenarios/run-all.sh

printf '==> e2e finished OK\n'
