#!/bin/bash
# May COMMIT be released? Yes only when one full run of go.yml on exactly that
# commit exists and every job in it succeeded, Android included. A job that
# failed or never got a machine may be made good by a newer run of the whole
# job on the same commit. Missing, running, cancelled, skipped or failed: no.
# release.yml runs this before it builds anything; run it before tagging too.
# Usage: scripts/release-ready.sh COMMIT     (needs gh and jq)
#        scripts/release-ready.sh --runs FILE   judge saved runs (tests)
set -euo pipefail
shopt -s inherit_errexit
repo=${GITHUB_REPOSITORY:-misunders2d/agentnet}

# [{id, title, jobs: [{name, status, conclusion}]}] of COMMIT's manual runs.
runs() {
	local id title
	gh api --paginate "repos/$repo/actions/workflows/go.yml/runs?head_sha=$1&event=workflow_dispatch&per_page=100" \
		--jq '.workflow_runs[] | [.id, .display_title] | @tsv' |
		while IFS=$'\t' read -r id title; do
			gh api --paginate "repos/$repo/actions/runs/$id/jobs?filter=latest&per_page=100" --jq '.jobs[]' |
				jq -s --argjson id "$id" --arg title "$title" \
					'{id: $id, title: $title, jobs: map({name, status, conclusion})}'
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
	map(select(.title == "full" or .title == "whole jobs")) | sort_by(.id)
	| (map(select(.title == "full")) | last) as $full
	| if $full == null then "no full run of go.yml on this commit" else
		# What a run of chosen jobs leaves out, it skips: that says nothing.
		(reduce (.[] | .title as $t | .jobs[] | select($t == "full" or .conclusion != "skipped") | {name: (.name | stands_for), result: (.conclusion // .status)}) as $j ({}; .[$j.name] = $j.result)) as $now
		| ($full.jobs | map(.name) | if any(startswith("android-qualification")) then empty else "android-qualification: not in the full run" end),
		  ($full.jobs[].name | select(. != "windows-task-probe") | select($now[.] != "success") | "\(.): \($now[.])")
	  end' <<<"$all")
if [ -n "$problems" ]; then
	echo "not ready to release:" >&2
	echo "$problems" >&2
	exit 1
fi
echo "ready to release: every check passed on this commit"
