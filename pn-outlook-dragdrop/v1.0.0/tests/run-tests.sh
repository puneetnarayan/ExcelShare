#!/usr/bin/env bash
# Everything that can be verified WITHOUT Windows. The Explorer-drop tests are scripts/run-e2e.ps1 (Windows only).
set -euo pipefail
cd "$(dirname "$0")/.."
node --test tests/unit.test.js | tee /tmp/unit.out | grep -E "^# (tests|pass|fail)"
vec=$(grep -o 'PAYLOAD_VECTOR [0-9a-f]*' /tmp/unit.out | awk '{print $2}')
dotnet run --project host/PayloadTests -- "$vec"
