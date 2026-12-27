#!/bin/bash
# What the page's process does during the pause: native call stacks.
export AGENTNET_LATENCY_ENGINES=webkit AGENTNET_LATENCY_VIEWPORTS=${VP:-1440x960} AGENTNET_LATENCY_HELD=off
go test ./internal/ui -c -o /tmp/ui.test
cd internal/ui
run() { # name suite
 rm -f /tmp/stop
 ( seen=" "; while [ ! -e /tmp/stop ]; do for p in $(pgrep -f 'WebKit.WebContent'); do case "$seen" in *" $p "*) ;; *) seen="$seen$p "; sudo sample $p 4 2 -mayDie -file /tmp/s-$1-$p.txt >/dev/null 2>&1 & ;; esac; done; sleep 0.05; done ) &
 AGENTNET_LATENCY_SUITES=$2 /tmp/ui.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 300s -test.v > /tmp/log-$1 2>&1
 touch /tmp/stop; sleep 6; echo "APP $1"; python3 ../../probe/read.py /tmp/log-$1
 for f in /tmp/s-$1-*.txt; do [ -s "$f" ] && { echo "STACK $1 $f"; python3 ../../probe/stack.py "$f"; }; done
}
for r in 1 2; do run normal$r messageactions; PROBE_BLOCK=twemoji run noemojifont$r messageactions; PROBE_BLOCK=woff2 run nofonts$r messageactions; run settings$r storage; done
AGENTNET_LATENCY_VIEWPORTS=390x844 run narrow messageactions
# Without the sampler, which slows things itself.
for r in 1 2 3 4; do for b in none twemoji woff2; do
 PROBE_BLOCK=$b AGENTNET_LATENCY_SUITES=messageactions,unread,cardchoices /tmp/ui.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 300s -test.v > /tmp/log 2>&1
 echo "APP blocked:$b $r"; python3 ../../probe/read.py /tmp/log; done; done
exit 0
