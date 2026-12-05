#!/bin/bash
# The same cold start once one DEM tile serves every grid drawing a part of it.
cd "$(dirname "$0")"
D="http://127.0.0.1:8899/cube/mars/datasets/mars/global-0baf76880ef90d80ea3c/"
M="http://localhost:5177/?dataset=$D&lat=18.488057&lon=77.403449&pitch=65&imagery=none&radius=1500"
PP="C:/Users/GuillaumePelletier/Documents/GitHub/Gaume/spacexr-rendering/packages/tools/src/terrain-bench/page-probe.js"
run() { name=$1; grid=$2; shift 2; node run.mjs --url "$M&grid=$grid" --out "$name.json" --timeout 150 "$@"; echo "$name link: $(curl -s http://127.0.0.1:8899/__link)"; }
curl -s "http://127.0.0.1:8899/__link?latency=250&mibps=0.7"; echo
run s-64-a 64
run s-64-b 64 --holes --shots shots-s64 --integrity "$PP"
run s-256-a 256
echo CHAIN4 DONE
