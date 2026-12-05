// node churn.mjs <run.json>: how often loads are queued again, and what the fetched DEM tiles were for.
import { readFileSync } from "node:fs";
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const p = data.probe;
const pad = (v, n) => String(v).padStart(n);
const tiles = Object.entries(p.tiles).map(([id, t]) => ({ id, ...t })).filter((t) => t.lod >= 0);
const finalIds = new Set(p.final.map((t) => t.id));
const finalVisible = new Set(p.final.filter((t) => t.visible).map((t) => t.id));
const category = (t) => (finalIds.has(t.id) ? (finalVisible.has(t.id) ? "final-visible" : "final-outside") : t.tSel !== undefined ? "transitional" : t.tReady !== undefined ? "never-displayed" : "never-loaded");
const why = (t) => (t.visReq ? (t.balance ? "view+balance" : "view") : t.periReq ? "periphery" : t.neighReq ? "neighbour" : "sibling");
const records = new Map();
for (const r of p.sched) if (r.key.startsWith("activation:")) (records.get(r.key.slice(11)) ?? records.set(r.key.slice(11), []).get(r.key.slice(11))).push(r);
console.log("origin        tiles  queued  completed  aborted  dropped-in-queue  slot-seconds");
const rows = new Map();
for (const t of tiles.filter((t) => t.tReq !== undefined)) {
    const row = rows.get(why(t)) ?? rows.set(why(t), { tiles: 0, queued: 0, done: 0, aborted: 0, dropped: 0, slot: 0 }).get(why(t));
    row.tiles++;
    for (const r of records.get(t.id) ?? []) {
        row.queued++;
        if (r.tStart === undefined) row.dropped++;
        else {
            if (r.aborted) row.aborted++;
            else if (r.tEnd !== undefined) row.done++;
            row.slot += ((r.tEnd ?? r.tStart) - r.tStart) / 1000;
        }
    }
}
for (const [name, r] of rows) console.log(`${name.padEnd(13)} ${pad(r.tiles, 5)} ${pad(r.queued, 7)} ${pad(r.done, 10)} ${pad(r.aborted, 8)} ${pad(r.dropped, 17)} ${pad(r.slot.toFixed(0), 13)}`);
// DEM fetches against the tiles of the runtime.
const byAddress = new Map(tiles.map((t) => [`${t.face}/${t.lod}/${t.x}/${t.y}`, t]));
const use = new Map();
for (const n of data.network) {
    const m = n.url.match(/elevation\/(\d+)\/(\d+)\/(\d+)\/(\d+)\.\w+$/);
    if (!m || n.end === undefined || n.failed) continue;
    const t = byAddress.get(`${m[1]}/${m[2]}/${m[3]}/${m[4]}`);
    const name = t ? (t.tReq === undefined ? "runtime tile never requested" : `${why(t)} -> ${category(t)}`) : "no runtime tile at this address";
    const row = use.get(name) ?? use.set(name, { count: 0, bytes: 0, seconds: 0 }).get(name);
    row.count++;
    row.bytes += n.bytes ?? 0;
    row.seconds += (n.end - n.start) / 1000;
}
console.log("\nDEM fetches by the runtime tile at the same address (origin of its first request -> what became of it):");
for (const [name, r] of [...use].sort((a, b) => b[1].count - a[1].count)) console.log(`${pad(r.count, 4)}  ${(r.bytes / 1048576).toFixed(1).padStart(5)} MiB  ${r.seconds.toFixed(0).padStart(4)} request-s  ${name}`);
const most = [...records].map(([id, list]) => [id, list.length]).sort((a, b) => b[1] - a[1]).slice(0, 5);
console.log("\nmost queued tiles:", most.map(([id, n]) => { const t = p.tiles[id]; return `${t.lod}/${t.x}/${t.y} x${n} (${why(t)}, ${category({ id, ...t })})`; }).join("; "));
const hist = {};
for (const [, list] of records) hist[list.length] = (hist[list.length] ?? 0) + 1;
console.log("tiles by number of times their load was queued:", JSON.stringify(hist));
