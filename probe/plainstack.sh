#!/bin/bash
( seen=" "; while [ ! -e /tmp/pstop ]; do for p in $(pgrep -f 'WebKit.WebContent|WebKit.GPU'); do case "$seen" in *" $p "*) ;; *) seen="$seen$p "; sudo sample $p 4 2 -mayDie -file /tmp/p-$p.txt >/dev/null 2>&1 & ;; esac; done; sleep 0.05; done ) &
ROUNDS=2 node probe/plain.cjs
touch /tmp/pstop; sleep 8
for f in $(ls -tr /tmp/p-*.txt); do [ -s "$f" ] && { echo "STACK plain $f"; python3 probe/stack.py "$f"; }; done
echo "NOW WITHOUT RECORDING"; ROUNDS=6 node probe/plain.cjs
system_profiler SPDisplaysDataType | head -20
exit 0
