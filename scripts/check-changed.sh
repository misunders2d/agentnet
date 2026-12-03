#!/bin/bash
# Fast checks on what changed since the merge base of BASE (default
# origin/main, else HEAD~1), working tree included: gofmt and go vet on the
# changed Go, staticcheck when installed, the architecture test and the
# god-file guard. Stops at the first failure. Works with Bash 3.2 (macOS).
# Usage: scripts/check-changed.sh [BASE]
set -euo pipefail
cd "$(dirname "$0")/.."

base=${1:-}
if [ -z "$base" ]; then
	base=origin/main
	git rev-parse -q --verify "$base^{commit}" >/dev/null || base=HEAD~1
fi
if ! from=$(git merge-base "$base" HEAD 2>/dev/null); then
	echo "check-changed: no merge base with '$base'; run 'git fetch origin' or pass BASE" >&2
	exit 2
fi

# Changed and new Go files outside testdata, and their package directories.
list=$(mktemp)
trap 'rm -f "$list"' EXIT
git diff -z --name-only --diff-filter=d "$from" -- '*.go' >"$list"
git ls-files -z --others --exclude-standard -- '*.go' >>"$list"
gofiles=()
pkgs=()
while IFS= read -r -d '' f; do
	case "/$f" in */testdata/*) continue ;; esac
	gofiles+=("./$f") # ./ keeps a leading-dash path from reading as an option
	d=$(dirname "./$f")
	case " ${pkgs[*]-} " in *" $d "*) ;; *) pkgs+=("$d") ;; esac
done <"$list"

if [ "${#gofiles[@]}" -gt 0 ]; then
	echo "gofmt: ${#gofiles[@]} changed Go files"
	unformatted=$(gofmt -l "${gofiles[@]}")
	if [ -n "$unformatted" ]; then
		echo "not gofmt-formatted:" >&2
		echo "$unformatted" >&2
		exit 1
	fi
	echo "go vet: ${pkgs[*]}"
	go vet "${pkgs[@]}"
	if command -v staticcheck >/dev/null; then
		staticcheck "${pkgs[@]}"
	else
		echo "staticcheck not on PATH, skipped"
	fi
else
	echo "no changed Go files: gofmt, go vet and staticcheck skipped"
fi
go test -count=1 -run TestArch ./internal
scripts/check-god-files.sh "$base"
echo "check-changed: ok"
