#!/bin/bash
# Variants of the same cold start through the local proxy: the same real tiles, the same link for every run.
cd "$(dirname "$0")"
until grep -q "CHAIN1 DONE" ../../tasks/b3l4w00i6.output; do sleep 2; done
D="http://127.0.0.1:8899/cube/mars/datasets/mars/global-0baf76880ef90d80ea3c/"
M="http://localhost:5177/?dataset=$D&lat=18.488057&lon=77.403449&pitch=65&imagery=none&radius=1500"
link() { curl -s "http://127.0.0.1:8899/__link?latency=$1&mibps=$2"; echo; }
run() { name=$1; shift; node run.mjs --url "$M" --out "$name.json" --timeout 260 "$@"; echo "$name link: $(curl -s http://127.0.0.1:8899/__link)"; }
link 0 0
run warm-active
run warm-base --variant base
link 250 0.7
run p-baseline-a
run p-baseline-b
run p-nopreload --variant nopreload
run p-nobalance --variant nobalance
run p-noperiphery --variant noperiphery
run p-alloff --variant nopreload,nobalance,noperiphery
run p-conc6 --variant conc6
run p-strategy-base --variant base --holes
link 250 0
run f-baseline
run f-alloff --variant nopreload,nobalance,noperiphery
run f-strategy-base --variant base
echo CHAIN2 DONE
