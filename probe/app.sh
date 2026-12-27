#!/bin/bash
# The app's own screens with one kind of styling switched off at a time.
# macOS ships bash 3.2: no associative arrays.
css() { case $1 in
 none) echo '' ;;
 noanim) echo '*,*::before,*::after{animation:none!important;transition:none!important}' ;;
 noshadow) echo '*,*::before,*::after{box-shadow:none!important;text-shadow:none!important}' ;;
 nofilter) echo '*,*::before,*::after{filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;mask:none!important;-webkit-mask:none!important}' ;;
 nolayers) echo '*,*::before,*::after{will-change:auto!important;transform:none!important;contain:none!important;content-visibility:visible!important}' ;;
 nofont) echo '*{font-family:Helvetica!important}' ;;
 noround) echo '*{border-radius:0!important}' ;;
esac; }
export AGENTNET_LATENCY_ENGINES=webkit AGENTNET_LATENCY_VIEWPORTS=1440x960,390x844 AGENTNET_LATENCY_HELD=off AGENTNET_LATENCY_SUITES=messageactions,unread,storage,cardchoices
for round in ${ROUNDS:-1 2 3}; do for k in ${KINDS:-none noanim noshadow nofilter nolayers nofont noround}; do
 PROBE_CSS="$(css $k)" go test ./internal/ui -run '^TestUIResponsivenessRendered$' -count=1 -timeout 300s -v > app-$k-$round.log 2>&1
 echo "APP $k $round"; python3 probe/read.py app-$k-$round.log
done; done
exit 0
