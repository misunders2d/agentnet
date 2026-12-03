#!/bin/bash
# Fail when a change grows one of the largest files: new code belongs in a
# focused file beside it. Compares line counts with the merge base of BASE
# (default origin/main, else HEAD~1) and the working tree.
# ALLOW_GOD_FILE_GROWTH=1 reports growth without failing; use it only for a
# growth the change's description justifies.
# Usage: scripts/check-god-files.sh [BASE]
set -euo pipefail
cd "$(dirname "$0")/.."

base=${1:-}
if [ -z "$base" ]; then
	base=origin/main
	git rev-parse -q --verify "$base^{commit}" >/dev/null || base=HEAD~1
fi
from=$(git merge-base "$base" HEAD)

grew=0
# internal/client/store.go is left out: AGENTS.md requires new schema steps
# to be appended there, and CI has no growth override.
for f in internal/client/conv.go internal/client/controls.go internal/client/worker.go \
	internal/client/participation.go internal/client/agentjob.go \
	internal/ui/web/src/store.ts internal/ui/ui.go; do
	[ -f "$f" ] || continue
	before=$(git show "$from:$f" 2>/dev/null | wc -l) || before=0
	after=$(wc -l <"$f")
	if [ "$after" -gt "$before" ]; then
		echo "$f grew from $before to $after lines"
		grew=1
	fi
done
if [ "$grew" = 1 ] && [ "${ALLOW_GOD_FILE_GROWTH:-}" != 1 ]; then
	echo "Put new code in a focused file, or set ALLOW_GOD_FILE_GROWTH=1 and justify the growth." >&2
	exit 1
fi
