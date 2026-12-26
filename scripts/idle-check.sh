#!/bin/bash
# Is the installed AgentNet quiet while nobody uses it? Measures what every
# running agentnet process of this user reads and writes over MINUTES (default
# 10) and fails above 1 MiB/s for any of them. v0.11.44, woken again and
# again by its own check, read 146 MiB/s on one laptop. Linux.
# Usage: scripts/idle-check.sh [MINUTES]
set -euo pipefail
minutes=${1:-10}
[[ $minutes =~ ^[1-9][0-9]{0,2}$ ]] || { echo 'usage: idle-check.sh [MINUTES]' >&2; exit 2; }
moved() { awk '/^[rw]char:/ {n+=$2} END {printf "%.0f", n}' "/proc/$1/io" 2>/dev/null; }
declare -A start
for pid in $(pgrep -u "$(id -u)" -x 'agentnet|agentnet-app' || true); do
	n=$(moved "$pid") && start[$pid]=$n
done
((${#start[@]})) || { echo 'agentnet is not running' >&2; exit 1; }
sleep "${minutes}m"
bad=0 measured=0
for pid in "${!start[@]}"; do
	# One that ended is a short command or a restart, not an idle process.
	end=$(moved "$pid") || { echo "$pid ended"; continue; }
	kib=$(((end - start[$pid]) / 1024 / (minutes * 60)))
	verdict=ok
	measured=1
	if ((kib > 1024)); then verdict='TOO MUCH' bad=1; fi
	echo "$pid $(tr '\0' ' ' <"/proc/$pid/cmdline" | cut -c1-60): $kib KiB/s $verdict"
done
((measured)) || { echo "agentnet did not stay running" >&2; exit 1; }
exit "$bad"
