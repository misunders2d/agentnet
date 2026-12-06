#!/bin/bash
# internal/client on CI's Linux native job: only the tests listed in
# scripts/native-linux-client-tests.txt. The Linux race shards run every client
# test; this run keeps the ones whose Linux run differs without race.
# Before running, it checks the list against the real build configurations:
#   - every listed name is a test of the native Linux test binary;
#   - every test in the native Linux binary but not in the race binary is listed;
#   - every test in a file the native Linux build compiles but the macOS and
#     Windows builds do not is listed;
#   - no file in only one of the two Linux builds, or in Linux's alone,
#     declares init() (it would change every test, not some).
# --check stops after the checks. Never raise the 1800s bound.
# Usage: bash scripts/native-linux-client.sh [--check]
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
problems=$(LC_ALL=C sort <<<"$list" | uniq -d)
[ -z "$problems" ] || { echo "listed twice: $problems" >&2; exit 1; }
sorted() { LC_ALL=C sort -u; }
list=$(sorted <<<"$list")

tests_of() { go test "$@" -list '.*' ./internal/client | grep -E '^Test' | sorted; }
native=$(tests_of)
race=$(tests_of -race)
files_of() { go list "$@" -f '{{range .GoFiles}}{{println .}}{{end}}{{range .TestGoFiles}}{{println .}}{{end}}' ./internal/client | sorted; }
native_files=$(files_of)
race_files=$(files_of -race)
darwin_files=$(GOOS=darwin CGO_ENABLED=1 files_of)
windows_files=$(GOOS=windows CGO_ENABLED=1 files_of)

problems=$(
	LC_ALL=C comm -23 <(cat <<<"$list") <(cat <<<"$native") | sed 's/^/not a test of the native Linux binary: /'
	LC_ALL=C comm -23 <(cat <<<"$native") <(cat <<<"$race") | LC_ALL=C comm -23 - <(cat <<<"$list") | sed 's/^/in the native Linux binary, not the race one, and not listed: /'
	linux_only=$(LC_ALL=C comm -23 <(cat <<<"$native_files") <(sorted <<<"$darwin_files"$'\n'"$windows_files"))
	one_build=$(LC_ALL=C comm -3 <(cat <<<"$native_files") <(cat <<<"$race_files") | tr -d '\t')
	for f in $linux_only; do
		[[ $f == *_test.go ]] || continue
		grep -oE '^func Test[A-Za-z0-9_]*\(' "internal/client/$f" | sed 's/^func //; s/($//' |
			LC_ALL=C comm -23 <(sorted) <(cat <<<"$list") | sed "s|^|in $f, built only on Linux, and not listed: |"
	done
	for f in $(sorted <<<"$linux_only"$'\n'"$one_build"); do
		if grep -qE '^func init\(\)' "internal/client/$f"; then
			echo "$f: init() in a file built only on Linux or in one Linux build changes every test; decide it separately"
		fi
	done
)
if [ -n "$problems" ]; then
	echo "scripts/native-linux-client-tests.txt does not match the builds:" >&2
	echo "$problems" >&2
	exit 1
fi
echo "Linux native internal/client: $(wc -l <<<"$list") of $(wc -l <<<"$native") tests (the race shards run all)"
[[ ${1:-} == --check ]] && exit 0
go test -count="$count" -timeout 1800s -run "^($(paste -sd'|' - <<<"$list"))\$" ./internal/client
