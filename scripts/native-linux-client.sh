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
#     declares init() or TestMain (either changes every test, not some), and no such
#     _test.go file declares helpers without a test.
# Files come from go list (all of the package's file kinds), declarations from
# Go's parser (scripts/nativelinuxdecls), which functions are tests from the
# test binaries' own lists.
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
# Every file go test compiles for the package: its own, cgo, in-package and
# external (client_test) test files.
files_of() {
	go list "$@" -f '{{range .GoFiles}}{{println .}}{{end}}{{range .CgoFiles}}{{println .}}{{end}}{{range .TestGoFiles}}{{println .}}{{end}}{{range .XTestGoFiles}}{{println .}}{{end}}' ./internal/client | sorted
}
native_files=$(files_of)
race_files=$(files_of -race)
# The other systems as their CI runners build them: macos-latest is arm64,
# windows-latest amd64; both have a C compiler, so cgo is on.
darwin_files=$(GOOS=darwin GOARCH=arm64 CGO_ENABLED=1 files_of)
windows_files=$(GOOS=windows GOARCH=amd64 CGO_ENABLED=1 files_of)
linux_only=$(LC_ALL=C comm -23 <(cat <<<"$native_files") <(sorted <<<"$darwin_files"$'\n'"$windows_files"))
one_build=$(LC_ALL=C comm -3 <(cat <<<"$native_files") <(cat <<<"$race_files") | tr -d '\t')
varying=$(sorted <<<"$linux_only"$'\n'"$one_build" | sed '/^$/d')
# Declarations in those files, from Go's parser (scripts/nativelinuxdecls).
decls=""
if [ -n "$varying" ]; then
	decls=$(go run ./scripts/nativelinuxdecls $(sed 's|^|internal/client/|' <<<"$varying"))
fi

problems=$(
	LC_ALL=C comm -23 <(cat <<<"$list") <(cat <<<"$native") | sed 's/^/not a test of the native Linux binary: /'
	LC_ALL=C comm -23 <(cat <<<"$native") <(cat <<<"$race") | LC_ALL=C comm -23 - <(cat <<<"$list") | sed 's/^/in the native Linux binary, not the race one, and not listed: /'
	# Which functions are tests is go test's answer for these builds, never ours.
	inventory=$(sorted <<<"$native"$'\n'"$race")
	declare -A funcs=() tests=()
	while read -r kind path name; do
		[ -n "$kind" ] || continue
		f=${path#internal/client/}
		funcs[$f]=1
		[[ $kind == func ]] || continue
		if [[ $name == init ]]; then
			echo "$f: init() in a file built only on Linux or in one Linux build changes every test; decide it separately"
		elif [[ $name == TestMain ]]; then
			tests[$f]=1
			echo "$f: TestMain in a file built only on Linux or in one Linux build changes every test; decide it separately"
		elif [[ $f == *_test.go ]] && grep -qxF "$name" <<<"$inventory"; then
			# Only test files declare tests; a production function may share a test's name.
			tests[$f]=1
			if grep -qxF "$f" <<<"$linux_only" && ! grep -qxF "$name" <<<"$list"; then
				echo "in $f, built only on Linux, and not listed: $name"
			fi
		fi
	done <<<"$decls"
	for f in "${!funcs[@]}"; do
		if [[ $f == *_test.go && -z ${tests[$f]:-} ]]; then
			echo "$f: test helpers built only on Linux or in one Linux build, and no test; their callers need a decision"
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
