#!/bin/bash
# The same cold start with the stepwise DEM descent: down to dem.stepwiseMaxLOD level by level, deeper tiles first drawn with the DEM in memory.
cd "$(dirname "$0")"
D="http://127.0.0.1:8899/cube/mars/datasets/mars/global-0baf76880ef90d80ea3c/"
M="http://localhost:5177/?dataset=$D&lat=18.488057&lon=77.403449&pitch=65&imagery=none&radius=1500&grid=64"
L="http://localhost:5176/?dataset=http://127.0.0.1:8899/cube/moon/datasets/moon/global-99bcf7766dc093ba0f2f/&lat=-89.135019&lon=106.871898&radius=35.2&pitch=87.24&yaw=-148.53&imagery=none"
PP="C:/Users/GuillaumePelletier/Documents/GitHub/Gaume/spacexr-rendering/packages/tools/src/terrain-bench/page-probe.js"
run() { name=$1; url=$2; shift 2; node run.mjs --url "$url" --out "$name.json" --timeout 150 "$@"; echo "$name link: $(curl -s http://127.0.0.1:8899/__link)"; }
curl -s "http://127.0.0.1:8899/__link?latency=250&mibps=0.7"; echo
run t-step5-a "$M"
run t-step5-b "$M" --holes --shots shots-t5 --integrity "$PP"
run t-step14-a "$M&stepwise=14"
run t-step3-a "$M&stepwise=3"
run t-moon-step5 "$L" --holes --shots shots-tmoon
echo CHAIN5 DONE
