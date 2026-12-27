#!/bin/bash
A='*,*::before,*::after'
css() { case $1 in
 none) echo ':root{--probe:1}' ;;
 noanim) echo "$A{animation:none!important;transition:none!important}" ;;
 noshadow) echo "$A{box-shadow:none!important;text-shadow:none!important}" ;;
 nofilter) echo "$A{filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}" ;;
 nomask) echo "$A{mask:none!important;-webkit-mask:none!important;-webkit-mask-image:none!important;clip-path:none!important}" ;;
 nogradient) echo "$A{background-image:none!important}" ;;
 nolayers) echo "$A{will-change:auto!important;transform:none!important;translate:none!important;scale:none!important;rotate:none!important;contain:none!important;content-visibility:visible!important;isolation:auto!important}" ;;
 nofont) echo '*{font-family:Helvetica!important}' ;;
 noround) echo "$A{border-radius:0!important}" ;;
 noborder) echo "$A{border-color:transparent!important;outline:none!important}" ;;
 nosvg) echo 'svg{visibility:hidden!important}svg *{visibility:hidden!important}' ;;
 noimg) echo 'img,canvas,video{visibility:hidden!important}' ;;
 noopacity) echo "$A{opacity:1!important;mix-blend-mode:normal!important}" ;;
 notext) echo '*{color:transparent!important;-webkit-text-fill-color:transparent!important}' ;;
 flat) echo "$A{animation:none!important;transition:none!important;box-shadow:none!important;text-shadow:none!important;filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;mask:none!important;-webkit-mask:none!important;clip-path:none!important;background-image:none!important;will-change:auto!important;border-radius:0!important;opacity:1!important}svg{visibility:hidden!important}svg *{visibility:hidden!important}" ;;
 empty) echo '*{visibility:hidden!important}' ;;
esac; }
export AGENTNET_LATENCY_ENGINES=webkit AGENTNET_LATENCY_VIEWPORTS=1440x960 AGENTNET_LATENCY_HELD=off
go test ./internal/ui -c -o /tmp/new.test
cd internal/ui
for r in 1 2 3 4 5; do for k in none flat noanim noshadow nofilter nomask nogradient nolayers nofont noround noborder nosvg noimg noopacity notext; do
 PROBE_CSS="$(css $k)" AGENTNET_LATENCY_SUITES=storage,cardchoices /tmp/new.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 120s -test.v > /tmp/log 2>&1
 echo "KNOCK $k $r"; python3 ../../probe/read.py /tmp/log; grep -m1 -oE '"error":"[^"]{0,120}' /tmp/log
done; done
# What the Mac's graphics threads do meanwhile.
rm -f /tmp/stop
( seen=" "; while [ ! -e /tmp/stop ]; do for p in $(pgrep -f 'WebKit.WebContent'); do case "$seen" in *" $p "*) ;; *) seen="$seen$p "; sudo sample $p 4 2 -mayDie -file /tmp/s-$p.txt >/dev/null 2>&1 & ;; esac; done; sleep 0.05; done ) &
AGENTNET_LATENCY_SUITES=cardchoices /tmp/new.test -test.run '^TestUIResponsivenessRendered$' -test.count=1 -test.timeout 120s -test.v > /tmp/log 2>&1
touch /tmp/stop; sleep 8
for f in $(ls -S /tmp/s-*.txt | head -1); do echo "RAW $f"; grep -nE 'MetalContext|MTL|Metal|CA::CG::|ompile|semaphore|AGX|Thread_' $f | cut -c1-260 | head -400; done
exit 0
