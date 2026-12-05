#!/usr/bin/env bash
# E2 spike: builds the MCP Apps reference host (ext-apps examples/basic-host) at the tag that matches
# the npm package the spike reads (v2.0.4) into scripts/spike/_host. The host is not on npm.
set -euo pipefail
cd "$(dirname "$0")"
TAG=v2.0.4
mkdir -p _host
if [ ! -d _host/ext-apps ]; then git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" https://github.com/modelcontextprotocol/ext-apps.git _host/ext-apps; fi
rm -rf _host/basic-host && cp -r _host/ext-apps/examples/basic-host _host/basic-host
cd _host/basic-host
# Outside the repo's workspace: the published @modelcontextprotocol/ext-apps@2.0.4 stands in for the source build.
npm install --no-audit --no-fund --ignore-scripts @modelcontextprotocol/ext-apps@2.0.4 >/dev/null
npm install --no-audit --no-fund --ignore-scripts >/dev/null
# (their `tsc --noEmit` needs @types/cors, which the workspace hoists; vite builds without it)
INPUT=index.html npx vite build >/dev/null
INPUT=sandbox.html npx vite build >/dev/null
ls dist
