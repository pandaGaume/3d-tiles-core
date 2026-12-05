// node analyze.mjs <run.json> [--brief]
import { readFileSync } from "node:fs";

const file = process.argv[2];
const brief = process.argv.includes("--brief");
const data = JSON.parse(readFileSync(file, "utf8"));
const p = data.probe;
const net = data.network;
const s = (ms) => (ms === undefined || Number.isNaN(ms) ? "   n/a" : (ms / 1000).toFixed(2).padStart(6));
const pad = (v, n) => String(v).padStart(n);
const quantile = (values, q) => {
    if (!values.length) return NaN;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
};
const sum = (values) => values.reduce((a, b) => a + b, 0);
const ms = (v) => (Number.isNaN(v) || v === undefined ? "n/a" : `${Math.round(v)} ms`);

const tiles = Object.entries(p.tiles).map(([id, t]) => ({ id, ...t }));
const terrain = tiles.filter((t) => t.lod >= 0);
const sched = p.sched;
const activation = new Map();
for (const rec of sched) if (rec.key.startsWith("activation:")) (activation.get(rec.key.slice(11)) ?? activation.set(rec.key.slice(11), []).get(rec.key.slice(11))).push(rec);
const finalIds = new Set(p.final.map((t) => t.id));
const tEnd = Math.max(...p.frames.map((f) => f.t1));
const lastSelection = Math.max(...terrain.map((t) => t.tSel ?? 0), ...terrain.map((t) => t.tDesel ?? 0));
const finalTiles = terrain.filter((t) => finalIds.has(t.id));
const finalVisible = p.final.filter((t) => t.visible);
const maxLod = Math.max(...p.final.map((t) => t.lod ?? -1));

console.log(`# ${data.url}`);
console.log(`${p.status}`);
console.log(`${p.statistics}`);
console.log(
    `config: strategy ${p.config.strategy}, SSE ${p.config.maxScreenSpaceError}, cells ${p.config.cells}, concurrency ${p.config.concurrency}, balance ${p.config.balance}, preloadSiblings ${p.config.preloadSiblings}, periphery ${p.config.hasPeriphery}, viewport ${p.config.viewport.join("x")}`,
);
if (p.errors.length || data.consoleErrors.length) console.log(`errors: ${[...p.errors, ...data.consoleErrors].slice(0, 5).join(" | ")}`);

// A. Timeline, in seconds since the navigation.
const descriptor = net.find((n) => n.url.endsWith("elevation.json"));
const firstSel = Math.min(...terrain.filter((t) => t.tSel !== undefined).map((t) => t.tSel));
const finalFirstShown = finalTiles.map((t) => t.tSel).filter((t) => t !== undefined);
const finalVisibleIds = new Set(finalVisible.map((t) => t.id));
const finalVisibleShown = finalTiles.filter((t) => finalVisibleIds.has(t.id)).map((t) => t.tSel);
const deepestShown = Math.min(...finalTiles.filter((t) => t.lod === maxLod).map((t) => t.tSel));
console.log(`\n## A. Timeline (seconds since navigation)`);
console.log(`dataset descriptor received      ${s(descriptor?.end)}`);
console.log(`runtime created, frame 1 done    ${s(p.tInstall)}`);
console.log(`first terrain tile displayed     ${s(firstSel)}`);
console.log(`first tile of deepest LOD ${pad(maxLod, 2)}     ${s(deepestShown)}`);
console.log(`final cut, visible tiles: 50 %   ${s(quantile(finalVisibleShown, 0.5))}`);
console.log(`final cut, visible tiles: 90 %   ${s(quantile(finalVisibleShown, 0.9))}`);
console.log(`final cut, visible tiles: 100 %  ${s(Math.max(...finalVisibleShown))}`);
console.log(`final cut, all tiles: 100 %      ${s(Math.max(...finalFirstShown))}`);
console.log(`last change of the selection     ${s(lastSelection)}`);
console.log(`last load settled                ${s(Math.max(...sched.map((r) => r.tEnd ?? 0)))}`);
console.log(`last runtime frame               ${s(tEnd)}`);
const T = Math.max(...finalVisibleShown);
const T0 = p.tInstall;
console.log(`=> cold start of the view, runtime created to final visible cut: ${((T - T0) / 1000).toFixed(2)} s`);

// B. Levels.
console.log(`\n## B. Levels (seconds since navigation; "final" = in the cut at rest)`);
console.log(`LOD  seen  req  ready  shown final vis | first req  first ready  first shown  last first-shown | load median  p90`);
const lods = [...new Set(terrain.map((t) => t.lod))].sort((a, b) => a - b);
for (const lod of lods) {
    const level = terrain.filter((t) => t.lod === lod);
    const req = level.filter((t) => t.tReq !== undefined);
    const ready = level.filter((t) => t.tReady !== undefined);
    const shown = level.filter((t) => t.tSel !== undefined);
    const final = level.filter((t) => finalIds.has(t.id));
    const visible = final.filter((t) => finalVisibleIds.has(t.id));
    const runs = level.flatMap((t) => (activation.get(t.id) ?? []).filter((r) => r.tEnd !== undefined && !r.aborted).map((r) => r.tEnd - r.tStart));
    console.log(
        `${pad(lod, 3)} ${pad(level.length, 5)} ${pad(req.length, 4)} ${pad(ready.length, 6)} ${pad(shown.length, 6)} ${pad(final.length, 5)} ${pad(visible.length, 3)} | ${s(Math.min(...req.map((t) => t.tReq)))} ${s(Math.min(...ready.map((t) => t.tReady)))}       ${s(Math.min(...shown.map((t) => t.tSel)))}       ${s(Math.max(...shown.map((t) => t.tSel)))}           | ${pad(ms(quantile(runs, 0.5)), 9)} ${pad(ms(quantile(runs, 0.9)), 8)}`,
    );
}

// C. What was requested, and what it was for.
const requested = terrain.filter((t) => t.tReq !== undefined);
const completed = requested.filter((t) => t.tReady !== undefined);
const category = (t) => {
    if (finalIds.has(t.id)) return finalVisibleIds.has(t.id) ? "final cut, visible" : "final cut, outside the view";
    if (t.tSel !== undefined) return "displayed then replaced";
    if (t.tReady !== undefined) return "loaded, never displayed";
    return "requested, never loaded";
};
console.log(`\n## C. Terrain tiles requested: ${requested.length}, loaded: ${completed.length}`);
const byCategory = new Map();
for (const t of requested) byCategory.set(category(t), [...(byCategory.get(category(t)) ?? []), t]);
for (const [name, list] of byCategory) console.log(`${pad(list.length, 5)}  ${name}`);
const why = (t) => {
    if (t.visReq) return t.balance ? "in view, required by the balance at some point" : "in view";
    if (t.periReq && t.neighReq) return "outside the view: periphery and neighbour";
    if (t.periReq) return "outside the view: periphery (frustum margin)";
    if (t.neighReq) return "outside the view: neighbour of a visible tile";
    return "outside the view: sibling preload";
};
console.log(`\nby what the tile was when first requested:`);
const byWhy = new Map();
for (const t of requested) byWhy.set(why(t), [...(byWhy.get(why(t)) ?? []), t]);
for (const [name, list] of [...byWhy].sort((a, b) => b[1].length - a[1].length)) {
    const counts = {};
    for (const t of list) counts[category(t)] = (counts[category(t)] ?? 0) + 1;
    console.log(`${pad(list.length, 5)}  ${name}  ->  ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}`);
}
const everBalance = requested.filter((t) => t.balance);
console.log(`\ntiles requested at least once at the balance priority: ${everBalance.length}`);
if (p.heavy) {
    console.log(`\nby the runtime method that first requested the tile (caller>callee):`);
    const byReason = new Map();
    for (const t of requested) byReason.set(t.reason, [...(byReason.get(t.reason) ?? []), t]);
    for (const [name, list] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
        const counts = {};
        for (const t of list) counts[category(t)] = (counts[category(t)] ?? 0) + 1;
        console.log(`${pad(list.length, 5)}  ${name.padEnd(52)} ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}`);
    }
}

// D. Scheduler.
const loads = sched.filter((r) => r.key.startsWith("activation:"));
const done = loads.filter((r) => r.tEnd !== undefined && !r.aborted);
const aborted = loads.filter((r) => r.aborted);
const never = loads.filter((r) => r.tStart === undefined);
const waits = loads.filter((r) => r.tStart !== undefined).map((r) => r.tStart - r.tEnq);
const runs = done.map((r) => r.tEnd - r.tStart);
console.log(`\n## D. Scheduler (${p.config.concurrency} slots)`);
console.log(
    `activations queued ${loads.length}, completed ${done.length}, aborted while running ${aborted.length}, cancelled before starting ${never.length}; subtree loads ${sched.filter((r) => r.key.startsWith("subtree:")).length}`,
);
console.log(`wait in the queue: median ${ms(quantile(waits, 0.5))}, p90 ${ms(quantile(waits, 0.9))}, max ${ms(Math.max(...waits))}, sum ${(sum(waits) / 1000).toFixed(1)} s`);
console.log(`time in a slot:    median ${ms(quantile(runs, 0.5))}, p90 ${ms(quantile(runs, 0.9))}, max ${ms(Math.max(...runs))}, sum ${(sum(runs) / 1000).toFixed(1)} s`);
const window = p.samples.filter((x) => x[0] >= T0 && x[0] <= T);
const busy = window.filter((x) => x[2] > 0);
const full = window.filter((x) => x[2] >= p.config.concurrency);
const empty = window.filter((x) => x[2] === 0 && x[1] === 0);
console.log(
    `between runtime creation and the final visible cut (${((T - T0) / 1000).toFixed(1)} s): mean slots in use ${(sum(window.map((x) => x[2])) / Math.max(1, window.length)).toFixed(1)}, all slots busy ${Math.round((100 * full.length) / window.length)} % of the time, some slot busy ${Math.round((100 * busy.length) / window.length)} %, nothing queued or running ${Math.round((100 * empty.length) / window.length)} %, mean queue ${(sum(window.map((x) => x[1])) / Math.max(1, window.length)).toFixed(1)}, peak queue ${Math.max(...window.map((x) => x[1]))}`,
);
console.log(`render frames per second in that window: ${((window.at(-1)?.[4] - window[0]?.[4]) / ((T - T0) / 1000)).toFixed(1)}`);

// E. Network.
const tilesNet = net.filter((n) => /\.(png|webp|jpg|bin)(\?|$)/.test(n.url));
const ok = tilesNet.filter((n) => n.end !== undefined && !n.failed);
const durations = ok.map((n) => n.end - n.start);
const ttfb = ok.filter((n) => n.response !== undefined).map((n) => n.response - n.start);
const urls = new Map();
for (const n of tilesNet) urls.set(n.url, (urls.get(n.url) ?? 0) + 1);
const duplicates = [...urls.values()].filter((count) => count > 1).length;
let inFlightPeak = 0;
const edges = ok.flatMap((n) => [
    [n.start, 1],
    [n.end, -1],
]);
edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
let inFlight = 0;
let busyTime = 0;
let weighted = 0;
let last = edges[0]?.[0] ?? 0;
for (const [t, d] of edges) {
    if (inFlight > 0) busyTime += t - last;
    weighted += inFlight * (t - last);
    last = t;
    inFlight += d;
    inFlightPeak = Math.max(inFlightPeak, inFlight);
}
console.log(`\n## E. Network (tile requests only)`);
console.log(
    `requests ${tilesNet.length}, completed ${ok.length}, failed or cancelled ${tilesNet.length - ok.length}, URLs requested twice or more ${duplicates}, bytes ${(sum(ok.map((n) => n.bytes ?? 0)) / 1048576).toFixed(1)} MiB, protocols ${[...new Set(ok.map((n) => n.protocol))].join(",")}, from disk cache ${ok.filter((n) => n.fromDiskCache).length}`,
);
console.log(`request duration: median ${ms(quantile(durations, 0.5))}, p90 ${ms(quantile(durations, 0.9))}, max ${ms(Math.max(...durations))}, sum ${(sum(durations) / 1000).toFixed(1)} s`);
console.log(`time to first byte: median ${ms(quantile(ttfb, 0.5))}, p90 ${ms(quantile(ttfb, 0.9))}`);
console.log(`median tile ${Math.round(quantile(ok.map((n) => n.bytes ?? 0), 0.5) / 1024)} KiB, largest ${Math.round(Math.max(...ok.map((n) => n.bytes ?? 0)) / 1024)} KiB`);
console.log(
    `requests in flight: peak ${inFlightPeak}, mean while any is in flight ${(weighted / Math.max(1, busyTime)).toFixed(1)}, time with at least one in flight ${(busyTime / 1000).toFixed(1)} s`,
);
const statuses = {};
for (const n of tilesNet) statuses[n.failed ?? n.status] = (statuses[n.failed ?? n.status] ?? 0) + 1;
console.log(`statuses: ${JSON.stringify(statuses)}`);
const stall = ok.filter((n) => n.timing).map((n) => n.timing.sendStart);
console.log(`browser side wait before the request is sent (queueing, connection): median ${ms(quantile(stall, 0.5))}, p90 ${ms(quantile(stall, 0.9))}, max ${ms(Math.max(...stall))}`);
const perLevel = new Map();
for (const n of ok) {
    const m = n.url.match(/\/(\d+)\/(\d+)\/(\d+)\/(\d+)\.\w+$/);
    if (!m) continue;
    const lod = Number(m[2]);
    perLevel.set(lod, [...(perLevel.get(lod) ?? []), n]);
}
console.log(`DEM tiles fetched per DEM level: ${[...perLevel].sort((a, b) => a[0] - b[0]).map(([lod, list]) => `L${lod}:${list.length}`).join(" ")}`);
const absent = tilesNet.filter((n) => n.status === 404).length;
if (absent) console.log(`404 answers: ${absent}`);

// F. Runtime frames.
const frames = p.frames;
const inWindow = frames.filter((f) => f.t0 >= T0 && f.t0 <= T);
const frameMs = inWindow.map((f) => f.t1 - f.t0);
const traversal = inWindow.filter((f) => f.tTraversal !== undefined).map((f) => f.tTraversal - f.t0);
const activationMs = inWindow.filter((f) => f.tSweep0 !== undefined && f.tTraversal !== undefined).map((f) => f.tSweep0 - f.tTraversal);
const sweepMs = inWindow.filter((f) => f.tSweep1 !== undefined).map((f) => f.tSweep1 - f.tSweep0);
const tail = inWindow.filter((f) => f.tSweep1 !== undefined).map((f) => f.t1 - f.tSweep1);
console.log(`\n## F. Runtime frames between runtime creation and the final visible cut`);
console.log(`frames ${inWindow.length} (${(inWindow.length / ((T - T0) / 1000)).toFixed(1)} per second); in total for the run ${frames.length}`);
console.log(`frame duration: median ${ms(quantile(frameMs, 0.5))}, p90 ${ms(quantile(frameMs, 0.9))}, max ${ms(Math.max(...frameMs))}, sum ${(sum(frameMs) / 1000).toFixed(2)} s (${Math.round((100 * sum(frameMs)) / (T - T0))} % of the window)`);
console.log(
    `  of which traversal and balance passes ${(sum(traversal) / 1000).toFixed(2)} s, activation and presentation ${(sum(activationMs) / 1000).toFixed(2)} s, cache sweep ${(sum(sweepMs) / 1000).toFixed(2)} s, imbalance report, events and statistics ${(sum(tail) / 1000).toFixed(2)} s`,
);
const passes = inWindow.map((f) => f.passes);
console.log(`traversal passes per frame: median ${quantile(passes, 0.5)}, p90 ${quantile(passes, 0.9)}, max ${Math.max(...passes)}, total ${sum(passes)}`);
console.log(`frames that requested nothing ${inWindow.filter((f) => f.requested === 0).length}; frames with an unbalanced edge ${inWindow.filter((f) => f.unbalanced > 0).length}, worst ${Math.max(...inWindow.map((f) => f.unbalanced))} edges; frames holding a refinement ${inWindow.filter((f) => f.holds > 0).length}`);
console.log(`nodes at the end ${frames.at(-1).nodes}; balance marks, peak ${Math.max(...frames.map((f) => f.marks))}`);

// G. Critical path to the deepest tile displayed last.
const byAddress = new Map(terrain.map((t) => [`${t.face}/${t.lod}/${t.x}/${t.y}`, t]));
const maxVisibleLod = Math.max(...finalVisible.map((t) => t.lod ?? -1));
const target = finalTiles.filter((t) => finalVisibleIds.has(t.id) && t.lod === maxVisibleLod).sort((a, b) => b.tSel - a.tSel)[0];
if (target) {
    console.log(`\n## G. Path to the deepest tile displayed last: face ${target.face}, ${target.lod}/${target.x}/${target.y}`);
    console.log(`LOD   requested   queue  slot(load)   ready   displayed | wait after the parent was ready | first request made as`);
    let previous;
    const chain = [];
    for (let lod = 0; lod <= target.lod; lod++) {
        const shift = target.lod - lod;
        const t = byAddress.get(`${target.face}/${lod}/${Math.floor(target.x / 2 ** shift)}/${Math.floor(target.y / 2 ** shift)}`);
        if (!t) continue;
        const rec = (activation.get(t.id) ?? []).find((r) => r.tEnd !== undefined && !r.aborted);
        const gate = previous?.tReady !== undefined && t.tReq !== undefined ? t.tReq - previous.tReady : undefined;
        chain.push({ lod, t, rec, gate });
        console.log(
            `${pad(lod, 3)}   ${s(t.tReq)}   ${pad(rec ? Math.round(rec.tStart - rec.tEnq) : "n/a", 6)} ${pad(rec ? Math.round(rec.tEnd - rec.tStart) : "n/a", 8)}    ${s(t.tReady)}   ${s(t.tSel)}    | ${pad(gate === undefined ? "n/a" : Math.round(gate), 8)} ms                     | ${why(t)}${p.heavy ? ` (${t.reason})` : ""}`,
        );
        previous = t;
    }
    const queue = sum(chain.map((c) => (c.rec ? c.rec.tStart - c.rec.tEnq : 0)));
    const load = sum(chain.map((c) => (c.rec ? c.rec.tEnd - c.rec.tStart : 0)));
    const gate = sum(chain.map((c) => Math.max(0, c.gate ?? 0)));
    const total = target.tSel - T0;
    const first = chain[0]?.t.tReq - T0;
    const lastReady = chain.at(-1).t.tReady;
    console.log(
        `runtime created to this tile displayed: ${(total / 1000).toFixed(2)} s = before the first request ${ms(first)} + waiting in the queue ${ms(queue)} + loading ${ms(load)} + waiting between a parent ready and its child requested ${ms(gate)} + ready to displayed ${ms(target.tSel - lastReady)} (overlaps of early requests: ${ms(total - first - queue - load - gate - (target.tSel - lastReady))})`,
    );
}

// H. Holes and edges.
if (p.holes.length) {
    const inside = p.holes.filter((h) => h[0] <= T + 2000);
    console.log(`\n## H. Hole pixels while loading (background below terrain, one column in eight)`);
    console.log(`samples ${inside.length}, with holes ${inside.filter((h) => h[1] > 0).length}, worst ${Math.max(...inside.map((h) => h[1]))} pixels`);
    if (!brief) console.log(inside.map((h) => `${(h[0] / 1000).toFixed(1)}s:${h[1]}px/${h[2]}inst`).join("  "));
}
if (data.integrity) {
    const i = data.integrity;
    console.log(`\n## I. At rest (terrain bench probe)`);
    console.log(
        `holes at rest ${i.holesAtRest} px; worst shared edge gap at rest ${i.worstSharedEdgeAtRestMetres} m; probe detects an injected gap: ${i.probeDetects}; shared vertices per check ${i.sharedVerticesPerCheck}; selected at rest ${i.lod?.selectedAtRest}, worst error at rest ${i.lod?.worstErrorAtRest}`,
    );
    console.log(
        `path: frames ${i.frames}, frames with holes ${i.framesWithHoles}, worst ${i.worstHoles} px; worst shared edge gap in view ${i.worstSharedEdgeMetres} m; level drops ${i.levelDrops}; settle ${i.settleSeconds} s`,
    );
    if (i.worstPairAtRest && !brief) console.log(JSON.stringify(i.worstPairAtRest));
    if (i.error) console.log(i.error);
}
const junctions = p.placed.filter((x) => x.coarser || x.finer).length;
console.log(`\nfinal cut: ${p.final.length} tiles (${finalVisible.length} in view), LODs ${JSON.stringify(frames.at(-1).lods)}, instances drawn ${p.placed.length}, with a junction ${junctions}, unbalanced edges at the end ${p.unbalancedAtEnd}, DEM tiles in memory ${p.demTiles}`);
const deeperThanData = p.placed.filter((x) => x.dem && x.dem.lod < x.a.lod).length;
console.log(`instances reading a DEM tile coarser than themselves: ${deeperThanData}`);
