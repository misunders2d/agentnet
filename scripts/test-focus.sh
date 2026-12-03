#!/bin/bash
# Run one area's fast, focused tests (no race detector; seconds, not the race
# shards of docs/TESTING.md). An area is a package and, optionally, the test
# files whose Test functions to run, less the slow ones below (the race shards
# still run them).
# Usage: scripts/test-focus.sh --list | AREA [go test flags...]
set -euo pipefail
cd "$(dirname "$0")/.."

areas='arch                  ./internal                 arch_test.go
protocol              ./internal/protocol
envelope              ./internal/envelope
hub                   ./internal/hub             api_test.go enroll_test.go members_test.go stream_test.go
ui-server             ./internal/ui              server_test.go
client-conv           ./internal/client          conv_test.go
client-worker         ./internal/client          worker_test.go
client-store          ./internal/client          freshschema_test.go
client-participation  ./internal/client          participation_test.go'
slow='TestHarnessFlagsExist|TestWorkerStartupTimingAndLaunchFailure'

if [ "${1:-}" = --list ]; then
	echo "$areas"
	exit
fi
row=$(awk -v a="${1:-}" '$1 == a' <<<"$areas")
if [ -z "$row" ]; then
	echo "usage: test-focus.sh --list | AREA [go test flags...]" >&2
	exit 2
fi
shift
read -r _ pkg files <<<"$row"
run=.
if [ -n "$files" ]; then
	names=$(cd "$pkg" && sed -n 's/^func \(Test[A-Za-z0-9_]*\)(t \*testing\.T).*/\1/p' $files | grep -vxE "$slow" | paste -sd'|' -)
	run="^($names)\$"
fi
go test -count=1 -timeout 120s -run "$run" "$@" "$pkg"
