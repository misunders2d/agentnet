#!/bin/bash
# the message menu check, again and again; part 2 with the machine kept busy
export AGENTNET_INTERACTION_ENGINE=webkit AGENTNET_INTERACTION_HEADED=1 SHOTS=$RUNNER_TEMP; cd internal/ui
[ "$1" != 1 ] && for i in $(seq 1 $(($1*2))); do (while :; do :; done) & done
f=0
for i in $(seq 1 60); do
  if node testdata/interaction_rendered.cjs > $RUNNER_TEMP/o 2>&1; then echo "ok $i"; else f=$((f+1)); echo "FAIL $i"; [ $f -le 5 ] && cat $RUNNER_TEMP/o; fi
done
echo "failed $f of 60"; kill $(jobs -p) 2>/dev/null; exit 0
