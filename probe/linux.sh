# the two WebKit phone pages that vanished, and their neighbours, 25 times
npm install --prefix "$RUNNER_TEMP/b" --ignore-scripts --no-audit --no-fund playwright@1.63.0; "$RUNNER_TEMP/b/node_modules/.bin/playwright" install --with-deps webkit
export AGENTNET_PLAYWRIGHT="$RUNNER_TEMP/b/node_modules/playwright" AGENTNET_LATENCY_HISTORY_SCALE=10 AGENTNET_LATENCY_HOST_PLATFORM=browser AGENTNET_LATENCY_HELD=separate
export AGENTNET_LATENCY_SUITES=agentmore,settinglinks,requestlinks,saverecovery AGENTNET_LATENCY_ENGINES=webkit AGENTNET_LATENCY_VIEWPORTS=1440x960,390x844 DEBUG=pw:browser
f=0; for i in $(seq 1 25); do go test ./internal/ui -run '^TestUIResponsivenessRendered$' -count=1 -timeout 600s -v > o.log 2>&1 && echo "ok $i" || { f=$((f+1)); echo "FAIL $i"; grep -a 'fixture failures\|crash\|pw:browser.*\(err\|ERR\|SIG\|WTF\)' o.log | cut -c1-400 | tail -25; sudo dmesg | grep -i 'oom\|segfault\|killed\|trap' | tail -5; }; done; echo "failed $f of 25"; free -m
