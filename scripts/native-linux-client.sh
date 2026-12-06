#!/bin/bash
# internal/client on CI's Linux native job: only the tests listed in
# scripts/native-linux-client-tests.txt (the Linux race shards run all of them;
# TestNativeLinuxClientSelection keeps the list exact). Fails when a listed
# name is not a test of this build, so a stale name cannot select nothing.
# Never raise the 1800s bound.
set -euo pipefail
cd "$(dirname "$0")/.."
count=${AGENTNET_TEST_COUNT:-1}
# -count=0 would run nothing and pass.
if ! [[ "$count" =~ ^[1-9][0-9]{0,3}$ ]]; then
	echo "AGENTNET_TEST_COUNT must be a positive integer, not '$count'" >&2
	exit 2
fi
list=$(grep -vE '^[[:space:]]*(#|$)' scripts/native-linux-client-tests.txt || true)
if [ -z "$list" ] || grep -qvE '^Test[A-Za-z0-9_]*$' <<<"$list"; then
	echo "scripts/native-linux-client-tests.txt: no tests, or a line that is not a test name" >&2
	exit 1
fi
listed=$(go test -list '.*' ./internal/client | grep -E '^Test' || true)
missing=$(LC_ALL=C comm -23 <(LC_ALL=C sort <<<"$list") <(LC_ALL=C sort <<<"$listed"))
if [ -n "$missing" ]; then
	echo "listed for the Linux native run but not tests of internal/client here:" >&2
	echo "$missing" >&2
	exit 1
fi
echo "Linux native internal/client: $(wc -l <<<"$list") of $(wc -l <<<"$listed") tests (the race shards run all)"
go test -count="$count" -timeout 1800s -run "^($(paste -sd'|' - <<<"$list"))\$" ./internal/client
