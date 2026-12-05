// node compare.mjs <run.json>...: one line per run.
import { readFileSync } from "node:fs";
const pad = (v, n) => String(v).padStart(n);
const q = (values, f) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * f))] : NaN; };
console.log("run".padEnd(26) + " view-s  all-s first-s | tiles req  loaded  final-vis  transit  never-shown  not-loaded | fetch   MiB  MiB/s  req-med-ms | frames  queued  aborted  dropped | maxLOD  holes  unbal");
for (const file of process.argv.slice(2)) {
    const d = JSON.parse(readFileSync(file, "utf8"));
    const p = d.probe;
    const tiles = Object.entries(p.tiles).map(([id, t]) => ({ id, ...t })).filter((t) => t.lod >= 0);
    const finalIds = new Set(p.final.map((t) => t.id));
    const visibleIds = new Set(p.final.filter((t) => t.visible).map((t) => t.id));
    const req = tiles.filter((t) => t.tReq !== undefined);
    const T0 = p.tInstall;
    const view = Math.max(...tiles.filter((t) => visibleIds.has(t.id)).map((t) => t.tSel));
    const all = Math.max(...tiles.filter((t) => finalIds.has(t.id)).map((t) => t.tSel));
    const first = Math.min(...tiles.filter((t) => t.tSel !== undefined).map((t) => t.tSel));
    const net = d.network.filter((n) => /\.(png|webp|jpg)(\?|$)/.test(n.url) && n.end !== undefined && !n.failed);
    const bytes = net.reduce((a, n) => a + (n.bytes ?? 0), 0);
    const span = (Math.max(...net.map((n) => n.end)) - Math.min(...net.map((n) => n.start))) / 1000;
    const loads = p.sched.filter((r) => r.key.startsWith("activation:"));
    const worstHoles = p.holes.length ? Math.max(...p.holes.map((h) => h[1])) : "-";
    console.log(
        file.replace(".json", "").padEnd(26) +
            `${pad(((view - T0) / 1000).toFixed(1), 7)} ${pad(((all - T0) / 1000).toFixed(1), 6)} ${pad(((first - T0) / 1000).toFixed(1), 6)} | ${pad(req.length, 9)} ${pad(req.filter((t) => t.tReady !== undefined).length, 7)} ${pad(visibleIds.size, 10)} ${pad(req.filter((t) => !finalIds.has(t.id) && t.tSel !== undefined).length, 8)} ${pad(req.filter((t) => !finalIds.has(t.id) && t.tSel === undefined && t.tReady !== undefined).length, 12)} ${pad(req.filter((t) => t.tReady === undefined).length, 11)} | ${pad(net.length, 5)} ${pad((bytes / 1048576).toFixed(1), 5)} ${pad((bytes / 1048576 / span).toFixed(2), 6)} ${pad(Math.round(q(net.map((n) => n.end - n.start), 0.5)), 11)} | ${pad(p.frames.length, 6)} ${pad(loads.length, 7)} ${pad(loads.filter((r) => r.aborted).length, 8)} ${pad(loads.filter((r) => r.tStart === undefined).length, 8)} | ${pad(Math.max(...p.final.filter((t) => t.visible).map((t) => t.lod)), 6)} ${pad(worstHoles, 6)} ${pad(Math.max(...p.frames.map((f) => f.unbalanced)), 6)}`,
    );
}
