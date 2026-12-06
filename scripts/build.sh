#!/bin/sh
# Build agentnet for the usual laptop and server platforms into dist/, at most
# four builds at a time. Fails unless every build succeeded and all six
# programs exist.
# Usage: scripts/build.sh [VERSION]
set -eu
version=${1:-$(git describe --tags --always --dirty 2>/dev/null || echo dev)}
cd "$(dirname "$0")/.."
mkdir -p dist
targets='linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64'
output() {
	case $1 in
	windows/*) echo "dist/agentnet-${1%/*}-${1#*/}.exe" ;;
	*) echo "dist/agentnet-${1%/*}-${1#*/}" ;;
	esac
}
# A file left by an earlier build must not stand in for a failed one.
for target in $targets; do
	rm -f "$(output "$target")"
done
AGENTNET_BUILD_VERSION=$version
export AGENTNET_BUILD_VERSION
status=0
for target in $targets; do
	echo "$target $(output "$target")"
done | xargs -P 4 -n 2 sh -c '
	os=${1%/*} arch=${1#*/}
	CGO_ENABLED=0 GOOS=$os GOARCH=$arch go build -trimpath \
		-ldflags "-s -w -X github.com/misunders2d/agentnet/internal/protocol.Version=$AGENTNET_BUILD_VERSION" \
		-o "$2" ./cmd/agentnet || { echo "build $1 failed" >&2; exit 1; }
' sh || status=1
for target in $targets; do
	out=$(output "$target")
	if [ -s "$out" ]; then
		echo "$out"
	else
		echo "missing $out" >&2
		status=1
	fi
done
exit "$status"
