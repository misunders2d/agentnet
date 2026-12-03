#!/bin/bash
# Print a map of the repository to stdout, on demand. Writes nothing.
# Usage: scripts/map.sh
set -euo pipefail
cd "$(dirname "$0")/.."

echo "## Go packages: files (+tests), package summary (go doc)"
go list -f '{{.ImportPath}}	{{len .GoFiles}}(+{{len .TestGoFiles}}{{if .XTestGoFiles}}+{{len .XTestGoFiles}}{{end}})	{{.Doc}}' ./... |
	sed 's|^github.com/misunders2d/agentnet/||' | column -t -s $'\t'

echo
echo "## Entry points"
cat <<'EOF'
AGENTS.md                    rules and task routing
docs/HANDOFF.md              current state and file map
docs/TESTING.md              race shards, CI partitions, release gates
internal/ui/web/CONTRACTS.md Comic (default skin) screens and shared foundation
scripts/test-focus.sh --list fast focused tests by area
EOF
