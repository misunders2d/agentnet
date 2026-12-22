#!/bin/bash
# The browser tests no GitHub job runs, so they cannot rot unseen (MEL-749):
# rendered Playwright tests outside go.yml's own lists, and the IndexedDB
# tests outside go.yml's browser storage step. scripts/colab-ci.sh runs them
# ("rendered-rest") before a release. A skip counts as a failure.
# Usage: scripts/rendered-rest.sh [K N]   shard K of N (default: everything)
set -euo pipefail
cd "$(dirname "$0")/.."
k=${1:-0} n=${2:-1}
[[ $k =~ ^[0-9]+$ && $n =~ ^[1-9][0-9]*$ ]] && (( k < n )) || { sed -n 's/^# Usage: /usage: /p' "$0" >&2; exit 2; }
version=$(sed -n 's/^ *PLAYWRIGHT_VERSION: //p' .github/workflows/go.yml)
tooling=${XDG_CACHE_HOME:-$HOME/.cache}/agentnet-rendered/$version
mkdir -p "$tooling"
# Shards on one machine install once.
(
	flock 9
	command -v ffmpeg >/dev/null || { sudo apt-get update -q && sudo apt-get install -yq ffmpeg; } # TestMediaSenderRendered
	if [[ ! -e $tooling/ready ]]; then
		npm install --prefix "$tooling" --ignore-scripts --no-audit --no-fund "playwright@$version"
		"$tooling/node_modules/.bin/playwright" install --with-deps chromium firefox webkit
		touch "$tooling/ready"
	fi
) 9> "$tooling/lock"
export AGENTNET_PLAYWRIGHT="$tooling/node_modules/playwright"
AGENTNET_CHROMIUM=$(node -p 'require(process.env.AGENTNET_PLAYWRIGHT).chromium.executablePath()')
export AGENTNET_CHROMIUM AGENTNET_CHROME=$AGENTNET_CHROMIUM
# Colab's container forbids the namespaces Chrome's sandbox is made of. The
# IndexedDB tests start Chrome themselves; Playwright already goes without.
if ! unshare -Ur true 2>/dev/null; then
	AGENTNET_CHROME=$tooling/chrome-without-sandbox
	printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$AGENTNET_CHROMIUM" > "$AGENTNET_CHROME.$$"
	chmod +x "$AGENTNET_CHROME.$$" && mv "$AGENTNET_CHROME.$$" "$AGENTNET_CHROME"
fi
export AGENTNET_TYPING_COMBINED=1 # opt-in gate of a test that passes
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
go test -c -o "$work/ui.test" ./internal/ui
# go.yml's rendered lists, its single-test steps and its storage step.
listed=$(grep -oE "\^\(?Test[A-Za-z0-9_|()]*\)?\\$" .github/workflows/go.yml | sort -u | paste -sd'|')
[[ -n $listed ]] || { echo "no browser test lists found in go.yml" >&2; exit 1; }
cd internal/ui
# Also the Playwright tests whose names omit "Rendered".
tests=$("$work/ui.test" -test.list 'Rendered|RealIndexedDB$|^(TestComicAttachedUpdaterUnavailable|TestComicUpdateAvailableProminent|TestLocalSkinCacheRecovery|TestSkinPackagesContractOnly|TestOwnInviteBrowserHostJourney)$' |
	grep '^Test' | grep -vE "$listed" | awk -v k="$k" -v n="$n" '(NR-1)%n==k')
[[ -n $tests ]] || { echo "no tests in shard $k of $n" >&2; exit 1; }
passed=0 failed=()
for t in $tests; do
	# Each test keeps the rendered steps' own 600-second bound.
	if ! "$work/ui.test" -test.run "^$t\$" -test.count 1 -test.timeout 600s -test.v > "$work/$t.log" 2>&1; then
		failed+=("$t"); cat "$work/$t.log"
	elif grep -q -- "--- SKIP: $t " "$work/$t.log"; then
		failed+=("$t"); echo "unexpected skip: $t"; cat "$work/$t.log"
	else
		passed=$((passed + 1))
	fi
done
echo "passed $passed, failed ${#failed[@]}: ${failed[*]}"
(( ${#failed[@]} == 0 ))
