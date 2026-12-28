# the group whose last page gave no answer, 15 times, in the real app
export AGENTNET_LATENCY_DISPOSABLE_GUI=1 AGENTNET_LATENCY_HISTORY_SCALE=10 AGENTNET_LATENCY_SUITES=navigation,settings,unread,actions,history
export AGENTNET_NATIVE_SHELL="$GITHUB_WORKSPACE/desktop/src-tauri/target/release/agentnet-app.exe"
f=0; for i in $(seq 1 30); do go test ./internal/ui -run '^TestUIResponsivenessRendered$' -count=1 -timeout 180s -v > o.log 2>&1 && r=ok || { r=FAIL; f=$((f+1)); }
echo "$r $i $(grep -o 'Rendered/history ([0-9.]*s' o.log)"; [ $r = ok ] || cut -c1-600 o.log | grep -v '"ok": true' | tail -30; done; echo "failed $f of 30"
