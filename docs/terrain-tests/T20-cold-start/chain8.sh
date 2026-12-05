#!/bin/bash
# Junctions joined in the shader: cold start, then a zoom out and back, with neighbours one or two levels apart.
cd "$(dirname "$0")"
D="http://127.0.0.1:8899/cube/mars/datasets/mars/global-0baf76880ef90d80ea3c/"
M="http://localhost:5177/?dataset=$D&lat=18.488057&lon=77.403449&pitch=65&imagery=none&radius=1500&grid=64"
L="http://localhost:5176/?dataset=http://127.0.0.1:8899/cube/moon/datasets/moon/global-99bcf7766dc093ba0f2f/&lat=-89.135019&lon=106.871898&radius=35.2&pitch=87.24&yaw=-148.53&imagery=none"
PP="C:/Users/GuillaumePelletier/Documents/GitHub/Gaume/spacexr-rendering/packages/tools/src/terrain-bench/page-probe.js"
# One zoom out and back in 12 s: 1500 m to 300 km on Mars, 35 m to 50 km on the Moon.
MZ='{"zoom":{"nearest":1500,"farthest":300000,"rate":0.883}}'
LZ='{"zoom":{"nearest":35.2,"farthest":50000,"rate":1.21}}'
run() { name=$1; url=$2; shift 2; node run.mjs --url "$url" --out "$name.json" --timeout 150 "$@"; }
curl -s "http://127.0.0.1:8899/__link?latency=250&mibps=0.7"; echo
for levels in 1 2; do
    run y-mars-l$levels "$M&levels=$levels" --integrity "$PP" --integrity-path "$MZ" --integrity-seconds 12
    run y-moon-l$levels "$L&levels=$levels" --integrity "$PP" --integrity-path "$LZ" --integrity-seconds 12
done
echo CHAIN8 DONE
