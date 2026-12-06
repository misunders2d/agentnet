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
# CI runs client-0 … client-27 with COUNT 28 (owner-approved November 30, 2026;
# 24 from November 9 outgrew the 600-second bound with v0.11.15).
#
# Client shards run one race test binary: AGENTNET_RACE_CLIENT_BIN names a
# prebuilt `go test -race -c ./internal/client` (CI's race-build job); without
# it the script compiles one. The tests are listed from that same binary and
# assigned longest-first to the least-loaded shard (LPT) by the weights in
# scripts/race-client-weights.tsv. Every shard derives the whole assignment and
# fails unless each listed test is assigned exactly once.
# Each shard then runs its tests as two concurrent processes of that one
# binary: the shard's tests split longest-first into two halves by the same
# weights (equal weights alternate), each process with its own outer deadline,
# 600-second bound and log. The guard also proves the halves of every shard are
# disjoint and together exactly that shard's tests. Both processes are waited
# for; either failing fails the shard, and both logs are printed in full. An
# INT or TERM to the shard stops both processes, then prints both logs.
# Without GNU timeout (stock macOS) a shard runs serially through go test.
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
				if ($0=="TestBrowserEngineBacklogCatchUp") part=2
				if ($0=="TestTwoOrdinaryPeopleLinkedStateJourney") part=2
				if ($0=="TestBrowserAssistantReactionsMatchGo") part=2
				if ($0=="TestLiveUnreadProvider") part=0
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
	go test -race -json -count=1 -timeout 600s -run "^($(echo "$tests" | paste -sd'|' -))\$" "$package"
}

run_pkgs() {
	local packages
	packages=$(go list ./... | awk '!/\/internal\/(client|ui)$/ && !/\/cmd\/agentnet$/')
	echo "race pkgs: skipping TestMixedVersion and TestTopicStateActualOldWriterBacklog (the native jobs run them)"
	go test -race -count=1 -timeout 600s -skip '^(TestMixedVersion|TestTopicStateActualOldWriterBacklog)$' $packages
}

run_client() {
	local k=$1 n=$2 bin=${AGENTNET_RACE_CLIENT_BIN:-} pkg list assignment halves problems tests pattern watchdog direct=1 h failed=0
	local -a pids=() statuses=(0 0) counts=() reaped=()
	local alive tries
	# The prebuilt binary needs an outer watchdog (GNU timeout). Where there is
	# none (stock macOS), go test lists and runs instead, with its own deadline.
	if ! command -v timeout >/dev/null; then
		direct=0
		echo "race client: no timeout command; running through go test" >&2
	fi
	if (( direct )); then
		# One scratch directory (global, for the EXIT trap): the binary when
		# none is given, and the two processes' logs.
		race_client_work=$(mktemp -d)
		trap 'rm -rf -- "$race_client_work"' EXIT
		if [ -z "$bin" ]; then
			bin=$race_client_work/client.test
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
		watchdog=(timeout -s QUIT -k 5s 660s)
		list=$(cd internal/client && "${watchdog[@]}" "$bin" -test.list '.*' </dev/null)
	else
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
	# Each shard's tests in two halves (shard, half, name): heaviest first to
	# the lighter half of its shard, ties to half 0, so equal weights alternate.
	# The assignment is already in that order (weight, then name).
	halves=$(awk -F'\t' '
		NR==FNR { if ($0 !~ /^#/ && NF==2) w[$1]=$2; next }
		{ print (($2 in w) ? w[$2] : 10000) "\t" $1 "\t" $2 }' scripts/race-client-weights.tsv - <<<"$assignment" |
		awk -F'\t' '{
			h = (load[$2, 1]+0 < load[$2, 0]+0) ? 1 : 0
			load[$2, h] += $1
			print $2 "\t" h "\t" $3
		}')
	# Exactly one shard per listed test: no name listed or assigned twice,
	# the assigned names are the listed names, every shard index in range.
	# Exactly one half per assigned test: no name halved twice, every half 0
	# or 1, and the halves of each shard are exactly that shard's tests.
	problems=$(
		LC_ALL=C sort <<<"$list" | uniq -d | sed 's/^/listed twice: /'
		cut -f2 <<<"$assignment" | LC_ALL=C sort | uniq -d | sed 's/^/assigned twice: /'
		awk -F'\t' -v n="$n" '$1 !~ /^[0-9]+$/ || $1+0 >= n { print "shard out of range: " $0 }' <<<"$assignment"
		if [ "$(cut -f2 <<<"$assignment" | LC_ALL=C sort)" != "$(LC_ALL=C sort <<<"$list")" ]; then
			echo "assigned names differ from listed names"
		fi
		cut -f3 <<<"$halves" | LC_ALL=C sort | uniq -d | sed 's/^/halved twice: /'
		awk -F'\t' '$2 !~ /^[01]$/ { print "half out of range: " $0 }' <<<"$halves"
		if [ "$(cut -f1,3 <<<"$halves" | LC_ALL=C sort)" != "$(LC_ALL=C sort <<<"$assignment")" ]; then
			echo "halves differ from the shard assignment"
		fi
	)
	if [ -n "$problems" ]; then
		echo "client assignment over $n shards is not exactly one shard and one half per listed test:" >&2
		echo "$problems" >&2
		exit 1
	fi
	tests=$(awk -F'\t' -v k="$k" '$1==k {print $2}' <<<"$assignment")
	if [ -z "$tests" ]; then
		echo "shard client-$k of $n has no tests"
		return
	fi
	echo "shard client-$k of $n: $(wc -l <<<"$tests") of $(wc -l <<<"$list") tests, $(awk -F'\t' 'NR==FNR { if ($0 !~ /^#/ && NF==2) w[$1]=$2; next } { s += ($0 in w) ? w[$0] : 10000 } END { printf "%d", s/1000 }' scripts/race-client-weights.tsv - <<<"$tests") s by weight"
	# As go test -race -json -count=1 -timeout 600s would run it: in the
	# package directory, stdin empty, $GOROOT/bin on PATH, under the outer
	# deadline, with test2json's events. Client stores start from a
	# copy of the fresh schema and say how many (internal/client/freshschema_test.go).
	if (( ! direct )); then
		pattern="^($(paste -sd'|' - <<<"$tests"))\$"
		AGENTNET_TEST_SCHEMA_IMAGE=1 go test -race -json -count=1 -timeout 600s -run "$pattern" ./internal/client
		return
	fi
	# Two concurrent processes, one per half, each with its own outer deadline,
	# 600-second bound and log; an empty half (a one-test shard) does not run.
	# GNU timeout leads its own process group and records its PID, so an INT or
	# TERM to this shard stops both halves' groups before the logs print.
	race_client_signal=
	trap 'race_client_signal=INT' INT
	trap 'race_client_signal=TERM' TERM
	for h in 0 1; do
		tests=$(awk -F'\t' -v k="$k" -v h="$h" '$1==k && $2==h {print $3}' <<<"$halves")
		counts[h]=0
		[ -n "$tests" ] || continue
		counts[h]=$(wc -l <<<"$tests")
		echo "client-$k process $((h + 1)) of 2: ${counts[h]} tests, $(awk -F'\t' 'NR==FNR { if ($0 !~ /^#/ && NF==2) w[$1]=$2; next } { s += ($0 in w) ? w[$0] : 10000 } END { printf "%d", s/1000 }' scripts/race-client-weights.tsv - <<<"$tests") s by weight"
		pattern="^($(paste -sd'|' - <<<"$tests"))\$"
		(cd internal/client && AGENTNET_TEST_SCHEMA_IMAGE=1 go tool test2json -t -p "$pkg" \
			bash -c 'echo $$ >"$0" && exec "$@"' "$race_client_work/process-$h.pid" \
			"${watchdog[@]}" "$bin" -test.v=test2json -test.paniconexit0 -test.count=1 -test.timeout=600s -test.run "$pattern" \
			</dev/null >"$race_client_work/process-$h.log" 2>&1) &
		pids[h]=$!
	done
	# Wait for both, whatever the first one did; then both logs in full. A
	# trapped signal, pending or ending a wait early (status above 128), stops
	# both: TERM each half's watchdog group while its launcher runs, for about
	# ten seconds, then KILL the groups still running once. A half's log is
	# complete when its launcher has exited; one still running is not waited for.
	for h in 0 1; do
		[ -z "$race_client_signal" ] || break
		[ -n "${pids[h]:-}" ] || continue
		wait "${pids[h]}" || statuses[h]=$?
		[ -z "$race_client_signal" ] || break
		reaped[h]=1
	done
	if [ -n "$race_client_signal" ]; then
		for (( tries = 0; tries <= 60; tries++ )); do
			alive=0
			for h in 0 1; do
				[ -n "${pids[h]:-}" ] && [ -z "${reaped[h]:-}" ] && kill -0 "${pids[h]}" 2>/dev/null || continue
				alive=1
				if (( tries <= 50 )) && [ -s "$race_client_work/process-$h.pid" ]; then
					kill -s "$( (( tries < 50 )) && echo TERM || echo KILL)" -- "-$(cat "$race_client_work/process-$h.pid")" 2>/dev/null || true
				fi
			done
			(( alive )) || break
			sleep 0.2
		done
		for h in 0 1; do
			[ -n "${pids[h]:-}" ] && [ -z "${reaped[h]:-}" ] || continue
			if kill -0 "${pids[h]}" 2>/dev/null; then
				statuses[h]=137
				echo "client-$k process $((h + 1)) of 2 still running after KILL; its log may be partial" >&2
				continue
			fi
			statuses[h]=0
			wait "${pids[h]}" 2>/dev/null || statuses[h]=$?
		done
	fi
	for h in 0 1; do
		[ -n "${pids[h]:-}" ] || continue
		echo "=== client-$k process $((h + 1)) of 2: ${counts[h]} tests, exit status ${statuses[h]} ==="
		cat "$race_client_work/process-$h.log"
		(( statuses[h] == 0 )) || failed=${statuses[h]}
	done
	if [ -n "$race_client_signal" ]; then
		echo "client-$k of $n stopped by SIG$race_client_signal" >&2
		exit $(( 128 + $(kill -l "$race_client_signal") ))
	fi
	if (( failed )); then
		echo "client-$k of $n failed: process 1 exit status ${statuses[0]}, process 2 exit status ${statuses[1]}" >&2
		exit "$failed"
	fi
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
