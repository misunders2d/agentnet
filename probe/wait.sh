#!/bin/bash
export AGENTNET_LATENCY_ENGINES=webkit AGENTNET_LATENCY_VIEWPORTS=1440x960 AGENTNET_LATENCY_HELD=off
go test ./internal/ui -c -o /tmp/new.test
echo "A NEW BROWSER FOR EVERY PLAIN PAGE"; ROUNDS=3 node probe/plain.cjs
cd internal/ui
for r in 1 2 3 4 5 6; do for w in 1 3000; do
 PROBE_WAIT=$w AGENTNET_LATENCY_SUITES=messageactions,storage,cardchoices,unread /tmp/new.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 120s -test.v > /tmp/log 2>&1
 echo "WAIT $w $r"; python3 ../../probe/read.py /tmp/log; grep -m1 -oE '"error":"[^"]{0,120}' /tmp/log
done; done
rm -f /tmp/stop
( seen=" "; while [ ! -e /tmp/stop ]; do for p in $(pgrep -f 'WebKit.WebContent|WebKit.GPU'); do case "$seen" in *" $p "*) ;; *) seen="$seen$p "; sudo sample $p 4 2 -mayDie -file /tmp/s-$p.txt >/dev/null 2>&1 & ;; esac; done; sleep 0.05; done ) &
PROBE_WAIT=3000 AGENTNET_LATENCY_SUITES=cardchoices /tmp/new.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 120s -test.v > /tmp/log 2>&1
touch /tmp/stop; sleep 8; python3 ../../probe/read.py /tmp/log
for f in $(ls -S /tmp/s-*.txt | head -2); do echo "RAW $f"; sed '/^Binary Images/,$d' $f | grep -nE 'MetalContext|MTL|Metal|CA::CG::|ompile|semaphore|AGX|Thread_' | grep -vE '^[0-9]+: +[+!:| ]*[1-9] ' | cut -c1-240 | head -160; done
exit 0
