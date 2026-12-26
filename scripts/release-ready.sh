#!/bin/bash
# May COMMIT be released? Yes only when, on exactly that commit, a full run of
# go.yml has ended and every job in it succeeded, and so did its timed jobs
# (desktop, Android) with ten times the history. A job that failed or never got
# a machine may be made good by a later run of the whole job on that commit.
# Missing, running, cancelled, skipped or failed: no. release.yml asks before
# it builds and before it drafts; ask before tagging too.
# Usage: scripts/release-ready.sh COMMIT     (needs gh and jq)
#        scripts/release-ready.sh --runs FILE   judge saved runs (tests)
set -euo pipefail
shopt -s inherit_errexit
repo=${GITHUB_REPOSITORY:-misunders2d/agentnet}

# [{title, status, created_at, jobs: [{name, status, conclusion, completed_at}]}]
# of COMMIT's manual runs, each job at its latest attempt.
runs() {
	local id title status created
	gh api --paginate "repos/$repo/actions/workflows/go.yml/runs?head_sha=$1&event=workflow_dispatch&per_page=100" \
		--jq '.workflow_runs[] | [.id, .display_title, .status, .created_at] | @tsv' |
		while IFS=$'\t' read -r id title status created; do
			gh api --paginate "repos/$repo/actions/runs/$id/jobs?filter=latest&per_page=100" --jq '.jobs[]' |
				jq -s --arg title "$title" --arg status "$status" --arg created "$created" \
					'{title: $title, status: $status, created_at: $created, jobs: map({name, status, conclusion, completed_at})}'
		done | jq -s .
}

case ${1:-} in
--runs) all=$(cat "$2") ;;
*)
	[[ ${1:-} =~ ^[0-9a-f]{40}$ ]] || { echo 'usage: release-ready.sh COMMIT (40 hex digits)' >&2; exit 2; }
	all=$(runs "$1")
	;;
esac

# A Mac job on macos-26 stands for the same job on macos-latest, and native
# there includes the two macos-client halves (go.yml, AGENTNET_CLIENT_SHARDED).
problems=$(jq -r '
	def stands_for: if . == "native (macos-26)" then "native (macos-latest)", "macos-client (0)", "macos-client (1)"
		else sub("macos-26"; "macos-latest") end;
	# The last word on each job. One still running comes last; what a run of
	# chosen jobs leaves out, it skips, which says nothing.
	def results(titles): [.[] | select(.title | IN(titles)) | .title as $t | .jobs[]
			| select($t == "full" or .conclusion != "skipped")
			| {name: (.name | stands_for), result: (.conclusion // .status), at: (if .status == "completed" then .completed_at else "9" end)}]
		| sort_by(.at, .result != "success") | reduce .[] as $j ({}; .[$j.name] = $j.result);
	# Every job a full run has. A job added to go.yml counts by itself; one that
	# leaves it must leave here too.
	def expected: ("ubuntu-latest", "macos-latest", "windows-latest" | "native (\(.))", "native-rendered (\(.))"),
		(range(6) | "windows-client (\(.))"), (range(2) | "macos-client (\(.))"), "race-build", "race-plan",
		((range(28) | "client-\(.)"), "pkgs", "cmd-0", "cmd-1", "ui-0", "ui-1", "ui-2" | "race (\(.))"), "container",
		("ubuntu-22.04", "windows-latest", "macos-latest" | "desktop / app (\(.))"), "android-qualification / android";
	(map(select(.title == "full")) | sort_by(.created_at) | last) as $full
	| if $full == null then "no full run of go.yml on this commit"
	  elif $full.status != "completed" then "the full run has not ended: \($full.status)"
	  else ([expected, ($full.jobs[].name | select(. != "windows-task-probe"))] | unique) as $names
		| results("full", "whole jobs") as $now | results("10x history") as $ten
		| ($names[] | select($now[.] != "success") | "\(.): \($now[.] // "not run")"),
		  ($names[] | select(startswith("desktop / ") or startswith("android-qualification")) | select($ten[.] != "success")
			| "\(.) with ten times the history: \($ten[.] // "not run")")
	  end' <<<"$all")
if [ -n "$problems" ]; then
	echo "not ready to release:" >&2
	echo "$problems" >&2
	exit 1
fi
echo "ready to release: every check passed on this commit"
