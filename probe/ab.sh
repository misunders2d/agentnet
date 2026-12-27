#!/bin/bash
# The app before and after the emoji change, turn about.
export AGENTNET_LATENCY_ENGINES=webkit AGENTNET_LATENCY_VIEWPORTS=1440x960 AGENTNET_LATENCY_HELD=off AGENTNET_LATENCY_SUITES=messageactions
go test ./internal/ui -c -o /tmp/new.test
cp probe/old/comic.mjs internal/ui/static/skins/comic/entry.mjs; cp probe/old/office.mjs internal/ui/static/skins/office/entry.mjs
go test ./internal/ui -c -o /tmp/old.test
cd internal/ui
for r in $(seq 1 10); do for b in old new; do
 if [ $b = old ]; then cp ../../probe/old/comic.mjs static/skins/comic/entry.mjs; cp ../../probe/old/office.mjs static/skins/office/entry.mjs; else git checkout -q HEAD -- static/skins; fi
 /tmp/$b.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 300s -test.v > /tmp/log 2>&1
 echo "AB $b $r"; python3 ../../probe/read.py /tmp/log
done; done
exit 0
