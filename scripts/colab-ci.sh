#!/bin/bash
# Run Linux test jobs of one pushed commit on Colab CPU machines, beside
# GitHub's runners: before opening a pull request, and for repeats that would
# wait in GitHub's queue. It replaces no required GitHub job. macOS, Windows,
# Android and the container journey run only on GitHub.
#
# A JOB is "rendered-rest" for the browser tests no GitHub job runs
# (scripts/rendered-rest.sh, four shards), one scripts/race-shard.sh shard
# (pkgs, cmd-0, ui-1, client-7 …), or NAME=COMMAND, a shell command run at the
# repository root. The complete race suite is GitHub's: these CPUs are slower,
# and several of its shards run into their own time limits here.
# Jobs are dealt out over the machines in the given order; each machine (8 CPUs)
# runs -p of them at a time: two, so that a job has the four CPUs it gets on
# GitHub. Four at a time ran into time limits. Every job keeps its own timeouts. The account gets
# two such machines at once: refused ones are reported and the jobs go to the
# others, so do not start a second run beside a two-machine one.
#
# The commit is fetched from the public GitHub repository: push it first.
# Nothing from this computer is uploaded except the job list. Machines are
# stopped on exit, interruption included. Needs the colab CLI, signed in.
#
# Usage: scripts/colab-ci.sh [-c COMMIT] [-m MACHINES] [-p PARALLEL] [-o LOGDIR] JOB...
# Exit: 0 all passed, 1 a job failed or did not finish, 2 usage.
set -uo pipefail
cd "$(dirname "$0")/.."
commit=HEAD machines=2 parallel=2 out=
usage() { sed -n 's/^# Usage: /usage: /p' "$0" >&2; exit 2; }
while getopts c:m:p:o: o; do
	case $o in
	c) commit=$OPTARG ;; m) machines=$OPTARG ;; p) parallel=$OPTARG ;; o) out=$OPTARG ;; *) usage ;;
	esac
done
shift $((OPTIND - 1))
[[ $# -gt 0 && $machines =~ ^[1-9]$ && $parallel =~ ^[1-9][0-9]?$ ]] || usage
commit=$(git rev-parse --verify --quiet "$commit^{commit}") || usage
jobs=()
for j in "$@"; do
	if [[ $j == rendered-rest ]]; then
		for k in 0 1 2 3; do jobs+=("rendered-rest-$k=scripts/rendered-rest.sh $k 4"); done
	elif [[ $j =~ ^[A-Za-z0-9_-]+=.+ && $j != *$'\n'* ]] || [[ $j =~ ^(pkgs|cmd-[01]|ui-[0-2]|client-([0-9]|1[0-9]|2[0-7]))$ ]]; then
		jobs+=("$j")
	else
		echo "unknown job: $j" >&2; usage
	fi
done
dupes=$(printf '%s\n' "${jobs[@]%%=*}" | sort | uniq -d)
[[ -z $dupes ]] || { echo "named twice: $dupes" >&2; exit 2; }
(( machines <= ${#jobs[@]} )) || machines=${#jobs[@]}
out=${out:-$(mktemp -d "${TMPDIR:-/tmp}/agentnet-colab.XXXXXX")}
mkdir -p "$out" && out=$(cd "$out" && pwd) || exit 2
run=ci-${commit:0:8}-$$
names=()
remote() { local s=$1; shift; colab --config "$out/$s.session.json" "$@"; }
stop_all() {
	trap '' INT TERM
	local s
	for s in "${names[@]}"; do
		[[ -e $out/$s.session.json ]] || continue
		{ remote "$s" stop -s "$s" >/dev/null 2>&1 || echo "could not stop $s: check colab sessions" >&2; } &
	done
	wait
}
trap stop_all EXIT
trap 'exit 130' INT TERM

# Runs on the machine as root: tools, then the jobs as an ordinary user (some
# tests check refusals that root bypasses). GNU xargs keeps -p jobs running.
read -r -d '' setup <<'REMOTE'
set -euo pipefail
commit=$1 parallel=$2
cd /content
exec > setup.log 2>&1
id ci >/dev/null 2>&1 || useradd -m -s /bin/bash ci
# Browser packages are installed by the job itself, as on GitHub's runners.
command -v sudo >/dev/null || { apt-get update -q; apt-get install -yq sudo; }
echo 'ci ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/ci
# The machine is itself a container; the updater rightly refuses to replace a
# program inside one, which its tests cannot do without.
rm -f /.dockerenv
git init -q src
cd src
git remote add origin https://github.com/misunders2d/agentnet
# The mixed-version tests build published releases from their tags.
git fetch -q --tags origin
git fetch -q origin "$commit"
git checkout -q --detach "$commit"
test "$(git rev-parse HEAD)" = "$commit"
go=$(awk '$1 == "go" {print $2}' go.mod)
curl -fsSL "https://go.dev/dl/go$go.linux-amd64.tar.gz" | tar -xz -C /usr/local
node=$(curl -fsSL https://nodejs.org/dist/latest-v26.x/SHASUMS256.txt | awk '/linux-x64.tar.xz$/ {print $2}')
curl -fsSL "https://nodejs.org/dist/latest-v26.x/$node" | tar -xJ --strip-components=1 -C /usr/local
chown -R ci:ci /content/src
install -d -o ci -g ci /content/logs
cat > /content/env.sh <<'ENV'
export PATH=/usr/local/go/bin:/usr/local/bin:/usr/bin:/bin CI=true
cd /content/src
ENV
cat > /content/job.sh <<'JOB'
. /content/env.sh
name=${1%%=*}
start=$(date +%s)
case $1 in
*=*) bash -c "${1#*=}" ;;
*) AGENTNET_RACE_CLIENT_BIN=/content/src/client.test scripts/race-shard.sh "$1" 28 ;;
esac > "/content/logs/$name.log" 2>&1 < /dev/null
status=$?
printf '%s\t%s\t%s\n' "$name" "$status" $(($(date +%s) - start)) >> /content/logs/results.tsv
JOB
runuser -u ci -- bash -ec '. /content/env.sh
	(cd internal/ui/web && npm ci --ignore-scripts --no-audit --no-fund && node -e "require(\"./node_modules/esbuild\").transformSync(\"\")")
	go build ./...
	if grep -q "^client-" /content/jobs; then go test -race -c -o client.test ./internal/client; fi'
runuser -u ci -- bash -c "xargs -d '\n' -a /content/jobs -P $parallel -I{} bash /content/job.sh {}"
REMOTE

# A connection to a machine sometimes times out: try each short step again.
again() {
	local k
	for k in {1..6}; do "$@" && return; sleep 10; done
	return 1
}
put() { remote "$1" ssh -s "$1" -- "cat > /content/$2" < "$out/$1.$2" >> "$out/$1.log" 2>&1; }
start() { # only once, however often it is asked
	remote "$1" ssh -s "$1" -- "mkdir /content/started 2>/dev/null || exit 0; setsid nohup bash -c 'bash /content/setup $commit $parallel; echo \$? > /content/done' >/dev/null 2>&1 &" </dev/null >> "$out/$1.log" 2>&1
}
fetch() {
	remote "$1" ssh -s "$1" -- 'tar -cz -C /content setup.log logs' </dev/null 2>> "$out/$1.log" > "$out/$1.tgz" &&
		tar -xzf "$out/$1.tgz" -C "$out" --one-top-level="$1" && rm -f "$out/$1.tgz"
}
machine() {
	local i=$1 s=$2 k log="$out/$2.log"
	for ((k = i; k < ${#jobs[@]}; k += machines)); do printf '%s\n' "${jobs[k]}"; done > "$out/$s.jobs"
	printf '%s\n' "$setup" > "$out/$s.setup"
	again put "$s" jobs && again put "$s" setup || return 1
	# Detached, so a dropped connection loses nothing; the wait reconnects.
	again start "$s" || return 1
	for k in {1..30}; do
		remote "$s" ssh -s "$s" -- 'timeout 600 bash -c "until [ -e /content/done ]; do sleep 2; done"' </dev/null >> "$log" 2>&1 && break
		sleep 5
	done
	again fetch "$s" || echo "no logs from $s" >&2
	remote "$s" stop -s "$s" >> "$log" 2>&1 && rm -f "$out/$s.session.json"
}
pids=()
for ((i = 0; i < machines; i++)); do
	names+=("$run-$i")
	remote "$run-$i" new -s "$run-$i" --high-mem > "$out/$run-$i.log" 2>&1 && continue
	echo "machine $((i + 1)) refused: $(grep -m1 -i refused "$out/$run-$i.log" || tail -n 1 "$out/$run-$i.log")" >&2
	unset 'names[-1]'
	break
done
machines=${#names[@]}
(( machines > 0 )) || { echo "no Colab machine; nothing ran" >&2; exit 1; }
for ((i = 0; i < machines; i++)); do machine "$i" "${names[i]}" & pids+=($!); done
wait "${pids[@]}"

# A job counts only with its own recorded exit status.
results=$(cat "$out"/*/logs/results.tsv 2>/dev/null)
failed=0
printf 'commit %s, %s machine(s), %s at a time\n' "$commit" "$machines" "$parallel"
for j in "${jobs[@]%%=*}"; do
	row=$(awk -F'\t' -v j="$j" '$1 == j' <<<"$results")
	if [[ -z $row ]]; then echo "NO RESULT $j"; failed=1; continue; fi
	IFS=$'\t' read -r _ status seconds <<<"$row"
	if [[ $status == 0 ]]; then echo "pass $j ${seconds}s"; else echo "FAIL $j ${seconds}s (exit $status)"; failed=1; fi
done
echo "logs: $out"
exit "$failed"
