#!/bin/bash
# One shard of the race suite, for CI's parallel race jobs. Every race
# invocation keeps the existing 600-second bound per package.
#   pkgs       every package except internal/client, internal/ui and cmd/agentnet
#   cmd-0/1    cmd/agentnet in two partitions
#   ui-0/1/2   internal/ui in three partitions (owner-approved October 22, 2026)
#   others     pkgs, cmd-0, cmd-1, ui-0, ui-1 and ui-2 in sequence; CI runs
#              those six as parallel jobs, together exactly "others"
#   client-K   shard K of COUNT of internal/client (0-based)
# UI always uses three partitions and cmd always two; COUNT is client-only.
# CI runs client-0 … client-27 with COUNT 28. Assignments that reached the
# package deadline in qualification run in two batches on the same runner.
#
# Client shards run one race test binary: AGENTNET_RACE_CLIENT_BIN names a
# prebuilt `go test -race -c ./internal/client` (CI's race-build job); without
# it the script compiles one. The tests are listed from that same binary and
# assigned longest-first to the least-loaded shard (LPT) by the weights in
# scripts/race-client-weights.tsv. Every shard derives the whole assignment and
# fails unless each listed test is assigned exactly once.
#
# The mixed-version tests (TestMixedVersion, TestTopicStateActualOldWriterBacklog)
# do not run under race: the native jobs run them on all three OSes and Linux
# requires them. Their child programs are normal builds either way, so the race
# copy asserted nothing the native runs do not.
# Usage: scripts/race-shard.sh pkgs|others|client-K|cmd-0|cmd-1|ui-0|ui-1|ui-2 [COUNT]
set -euo pipefail
cd "$(dirname "$0")/.."
shard=${1:-}
count=${2:-28}
# At most four digits each, so the arithmetic below cannot overflow.
if ! [[ "$count" =~ ^[1-9][0-9]{0,3}$ ]] ||
   ! [[ "$shard" =~ ^(pkgs|others)$ || "$shard" =~ ^(client|cmd|ui)-(0|[1-9][0-9]{0,3})$ ]]; then
	echo 'usage: race-shard.sh pkgs|others|client-K|cmd-0|cmd-1|ui-0|ui-1|ui-2 [positive client COUNT]' >&2
	exit 2
fi

run_partition() {
	local package=$1 k=$2 n=$3 label=$4 tests
	# Balance measured parent costs with literal fixture moves.
	# Keep every test and the 600-second bound for the selected count.
	tests=$(go test -list '.*' "$package" | awk -v k="$k" -v n="$n" -v ui="$([[ $package = ./internal/ui ]] && echo 1 || echo 0)" '
		/^Test/ {
			part=i++%n
			if (ui && n==3) {
				if ($0=="TestMEL736OneBrowserParity") part=0
				if ($0=="TestMEL736OneRendered") part=0
				if ($0=="TestBrowserEngineBacklogCatchUp") part=1
				if ($0=="TestTwoOrdinaryPeopleLinkedStateJourney") part=1
				if ($0=="TestBrowserAssistantReactionsMatchGo") part=1
				if ($0=="TestLiveUnreadProvider") part=2
				if ($0=="TestLiveBusyConversationJourney") part=2
				if ($0=="TestLiveUnreadHistoryScale") part=0
				if ($0=="TestLiveIdentity") part=0
			}
			if (part==k) print
		}')
	if [ -z "$tests" ]; then
		echo "shard $label of $n has no tests"
		return
	fi
	echo "shard $label of $n: $(echo "$tests" | wc -l) tests"
	# Keep each UI assignment on its runner. Split its tests into two
	# sequential batches so a slow fixture cannot consume both deadlines.
	local batches=1 batch selected failed=0
	if [[ $package == ./internal/ui ]]; then batches=2; fi
	for ((batch=0; batch<batches; batch++)); do
		selected=$(awk -v b="$batch" -v n="$batches" '(NR-1)%n==b' <<<"$tests")
		[[ -n $selected ]] || continue
		go test -race -json -count=1 -timeout 600s -run "^($(paste -sd'|' - <<<"$selected"))\$" "$package" || failed=1
	done
	return "$failed"
}

run_pkgs() {
	local packages
	packages=$(go list ./... | awk '!/\/internal\/(client|ui)$/ && !/\/cmd\/agentnet$/')
	echo "race pkgs: skipping TestMixedVersion and TestTopicStateActualOldWriterBacklog (the native jobs run them)"
	go test -race -count=1 -timeout 600s -skip '^(TestMixedVersion|TestTopicStateActualOldWriterBacklog)$' $packages
}

run_client_batch() {
	local tests=$1 bin=$2 pkg=$3 pattern
	shift 3
	[ -n "$tests" ] || return 0
	pattern="^($(paste -sd'|' - <<<"$tests"))\$"
	# Match go test -race -json -count=1 -timeout 600s. Reuse the same
	# prebuilt binary and the fixture schema image in each batch.
	if [ -n "$bin" ]; then
		(cd internal/client && AGENTNET_TEST_SCHEMA_IMAGE=1 go tool test2json -t -p "$pkg" \
			"$@" "$bin" -test.v=test2json -test.paniconexit0 -test.count=1 -test.timeout=600s -test.run "$pattern" </dev/null)
	else
		AGENTNET_TEST_SCHEMA_IMAGE=1 go test -race -json -count=1 -timeout 600s -run "$pattern" ./internal/client
	fi
}

run_client() {
	local k=$1 n=$2 bin=${AGENTNET_RACE_CLIENT_BIN:-} pkg='' list assignment problems tests direct=1
	local watchdog=(timeout -s QUIT -k 5s 660s)
	# The prebuilt binary needs an outer watchdog (GNU timeout). Where there is
	# none (stock macOS), go test lists and runs instead, with its own deadline.
	if ! command -v timeout >/dev/null; then
		direct=0
		echo "race client: no timeout command; running through go test" >&2
	fi
	if (( direct )); then
		if [ -z "$bin" ]; then
			build_dir=$(mktemp -d)
			trap 'rm -rf -- "$build_dir"' EXIT
			bin=$build_dir/client.test
			go test -race -c -o "$bin" ./internal/client
		fi
		[[ $bin = /* ]] || bin=$PWD/$bin
		test -x "$bin" || { echo "race client binary $bin is not executable" >&2; exit 1; }
		pkg=$(go list ./internal/client)
		# What go test gives the binary: $GOROOT/bin first on PATH, and an outer
		# deadline of the 600-second bound plus one minute (SIGQUIT, then kill
		# five seconds later). Listing gets the same deadline, so a hang in test
		# discovery cannot outlive it.
		PATH="$(go env GOROOT)/bin:$PATH"
		export PATH
		list=$(cd internal/client && "${watchdog[@]}" "$bin" -test.list '.*' </dev/null)
	else
		bin=''
		list=$(go test -race -timeout 600s -list '.*' ./internal/client)
	fi
	list=$(grep -E '^(Test|Example|Fuzz)' <<<"$list" || true)
	# Each name becomes part of a -test.run regexp: only whole Go identifiers.
	problems=$(grep -vE '^(Test|Example|Fuzz)[A-Za-z0-9_]*$' <<<"$list" || true)
	if [ -z "$list" ] || [ -n "$problems" ]; then
		echo "race client binary listed no tests, or names that are not identifiers:" >&2
		echo "${problems:-(no tests)}" >&2
		exit 1
	fi
	# LPT: heaviest first (ties by name), each to the least-loaded shard (ties
	# to the lowest index). Integer milliseconds and LC_ALL=C keep every
	# shard's copy of the assignment identical.
	assignment=$(awk -F'\t' '
		NR==FNR { if ($0 !~ /^#/ && NF==2) w[$1]=$2; next }
		{ print (($0 in w) ? w[$0] : 10000) "\t" $0 }' scripts/race-client-weights.tsv - <<<"$list" |
		LC_ALL=C sort -t$'\t' -k1,1nr -k2,2 |
		awk -F'\t' -v n="$n" '{
			best=0
			for (j=1; j<n; j++) if (load[j]+0 < load[best]+0) best=j
			load[best]+=$1
			print best "\t" $2
		}')
	# Exactly one shard per listed test: no name listed or assigned twice,
	# the assigned names are the listed names, every shard index in range.
	problems=$(
		LC_ALL=C sort <<<"$list" | uniq -d | sed 's/^/listed twice: /'
		cut -f2 <<<"$assignment" | LC_ALL=C sort | uniq -d | sed 's/^/assigned twice: /'
		awk -F'\t' -v n="$n" '$1 !~ /^[0-9]+$/ || $1+0 >= n { print "shard out of range: " $0 }' <<<"$assignment"
		if [ "$(cut -f2 <<<"$assignment" | LC_ALL=C sort)" != "$(LC_ALL=C sort <<<"$list")" ]; then
			echo "assigned names differ from listed names"
		fi
	)
	if [ -n "$problems" ]; then
		echo "client assignment over $n shards is not exactly one shard per listed test:" >&2
		echo "$problems" >&2
		exit 1
	fi
	tests=$(awk -F'\t' -v k="$k" '$1==k {print $2}' <<<"$assignment")
	if [ -z "$tests" ]; then
		echo "shard client-$k of $n has no tests"
		return
	fi
	echo "shard client-$k of $n: $(wc -l <<<"$tests") of $(wc -l <<<"$list") tests, $(awk -F'\t' 'NR==FNR { if ($0 !~ /^#/ && NF==2) w[$1]=$2; next } { s += ($0 in w) ? w[$0] : 10000 } END { printf "%d", s/1000 }' scripts/race-client-weights.tsv - <<<"$tests") s by weight"
	# The 28-way assignment moves as new tests arrive. Every shard can
	# receive a long history test. Keep the same package bound on each half.
	case "$n" in
	28)
		# The assignment is already in descending weight order. Alternate
		# the tests to balance both batches and retain the full assignment.
		local failed=0
		run_client_batch "$(awk 'NR%2' <<<"$tests")" "$bin" "$pkg" "${watchdog[@]}" || failed=1
		run_client_batch "$(awk 'NR%2==0' <<<"$tests")" "$bin" "$pkg" "${watchdog[@]}" || failed=1
		return "$failed"
		;;
	*) run_client_batch "$tests" "$bin" "$pkg" "${watchdog[@]}" ;;
	esac
}

case $shard in
pkgs) run_pkgs ;;
others)
	run_pkgs
	run_partition ./cmd/agentnet 0 2 cmd-0
	run_partition ./cmd/agentnet 1 2 cmd-1
	run_partition ./internal/ui 0 3 ui-0
	run_partition ./internal/ui 1 3 ui-1
	run_partition ./internal/ui 2 3 ui-2
	;;
*)
	k=${shard#*-}
	case $shard in
	cmd-*) partitions=2 package=./cmd/agentnet ;;
	ui-*) partitions=3 package=./internal/ui ;;
	*) partitions=$count package=./internal/client ;;
	esac
	if (( k >= partitions )); then
		echo "shard $shard is outside count $partitions" >&2
		exit 2
	fi
	if [[ $package = ./internal/client ]]; then
		run_client "$k" "$partitions"
	else
		run_partition "$package" "$k" "$partitions" "$shard"
	fi
	;;
esac
