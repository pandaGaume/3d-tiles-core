// Page side of the cold start measurement. Injected before any script of the page. It observes the runtime from outside:
// it wraps methods to stamp times and read arguments, and changes no decision.
(() => {
    const HEAVY = /*HEAVY*/ false;
    const HOLES = /*HOLES*/ false;
    const VARIANT = "/*VARIANT*/".split(",");
    const now = () => performance.now();
    const r1 = (v) => Math.round(v * 10) / 10;
    const P = (window.__PROBE__ = {
        href: location.href,
        heavy: HEAVY,
        installed: false,
        frames: [],
        tiles: {},
        sched: [],
        cancels: [],
        samples: [],
        holes: [],
        errors: [],
        evictions: 0,
        subtrees: 0,
        renderFrames: 0,
        tLast: 0,
    });
    try {
        performance.setResourceTimingBufferSize(200000);
    } catch {
        // Not essential.
    }
    let value;
    Object.defineProperty(window, "__SPACEXR_EXAMPLE__", {
        configurable: true,
        enumerable: true,
        get: () => value,
        set(v) {
            value = v;
            try {
                install(v);
            } catch (e) {
                P.errors.push(String((e && e.stack) || e));
            }
        },
    });

    function install(example) {
        const rt = example.runtime;
        const s = rt.scheduler;
        P.installed = true;
        P.tInstall = now();
        P.frameAtInstall = rt.frame;
        P.config = {
            strategy: rt.selectionStrategy,
            maxScreenSpaceError: rt.maxScreenSpaceError,
            hysteresis: rt.refinementHysteresisRatio,
            coarseningDelay: rt.coarseningDelayMilliseconds,
            preloadSiblings: rt.preloadSiblings,
            balance: !!rt.quadtreeBalance,
            concurrency: s.concurrency,
            cells: example.terrain.cells,
            maxLoadAttempts: rt.maxLoadAttempts,
            cache: rt.cacheOptions,
            hasPeriphery: typeof rt.adapter.spatial.isInPeriphery === "function",
            imageryRuntime: !!example.imageryRuntime,
            viewport: [example.scene.getEngine().getRenderWidth(), example.scene.getEngine().getRenderHeight()],
            hardwareConcurrency: navigator.hardwareConcurrency,
        };

        // Counterfactual runs: one rule of the runtime switched off, to measure what it costs.
        if (VARIANT.includes("nopreload")) rt.preloadSiblings = false;
        if (VARIANT.includes("noperiphery")) rt.adapter.spatial.isInPeriphery = () => false;
        if (VARIANT.includes("nobalance")) {
            rt.extendQuadtreeBalance = () => false;
            rt.holdUnbalancedRefinements = () => false;
        }
        if (VARIANT.includes("base")) rt.selectionStrategy = "base";
        P.config.strategy = rt.selectionStrategy;
        for (const v of VARIANT) if (v.startsWith("conc")) s.concurrency = Number(v.slice(4));
        // A terrain tile reads the DEM tile N levels above its own address, as a sub-area: one DEM tile then serves 4^N terrain tiles.
        for (const v of VARIANT)
            if (v.startsWith("demup")) {
                const shift = Number(v.slice(5));
                const tiles = example.body.elevation.pyramid.rasters.tiles;
                const original = tiles.options.servingLevel;
                tiles.options = {
                    ...tiles.options,
                    servingLevel: (address) => Math.min(original ? original(address) : address.lod, Math.max(0, address.lod - shift)),
                };
            }
        P.config.variant = VARIANT.join(",");
        P.config.concurrency = s.concurrency;
        P.config.preloadSiblings = rt.preloadSiblings;

        const tileOf = (node) => {
            let r = P.tiles[node.id];
            if (!r) {
                let a;
                try {
                    a = rt.quadtreeLocation(node)?.address;
                } catch {
                    a = undefined;
                }
                r = P.tiles[node.id] = { lod: a ? a.lod : -1, face: a ? a.face : -1, x: a ? a.x : -1, y: a ? a.y : -1, depth: node.depth };
            }
            return r;
        };

        // Why a tile is requested: the innermost runtime methods that led to the request.
        const stack = [];
        if (HEAVY) {
            for (const name of [
                "visit",
                "collectReplacementFront",
                "preloadSibling",
                "selectNode",
                "selectReadyCoverageAncestor",
                "retainVisibleSelectedDescendants",
                "visitBase",
                "collectBaseReplacementFront",
                "preloadBasePeriphery",
                "protectBaseCoverageAncestors",
                "selectBaseCoverage",
                "selectBaseTile",
                "refineBaseQuadtreeCut",
                "retainBaseCut",
                "keepDisplayedInPlaceOf",
            ]) {
                const f = rt[name];
                rt[name] = function (...a) {
                    stack.push(name);
                    try {
                        return f.apply(this, a);
                    } finally {
                        stack.pop();
                    }
                };
            }
        }
        const request = rt.requestNodeContents;
        rt.requestNodeContents = function (node, priority, requested) {
            if (node.contents.length) {
                const r = tileOf(node);
                const reason = HEAVY ? stack.slice(-2).join(">") : "";
                if (r.tReq === undefined) {
                    r.tReq = r1(now());
                    r.fReq = rt.frame;
                    r.reason = reason;
                    r.visReq = node.visible;
                    r.prioReq = priority;
                    r.sseReq = r1(node.screenSpaceError);
                    if (!node.visible) {
                        r.periReq = rt.adapter.spatial.isInPeriphery?.(node.spatial, rt.lastCamera) === true;
                        r.neighReq = rt.isNeighbourOfVisible(node);
                    }
                }
                if (HEAVY) (r.reasons ||= {})[reason] = (r.reasons[reason] || 0) + 1;
                if (priority === Number.MAX_SAFE_INTEGER) r.balance = true;
                if (node.visible) r.everVisible = true;
            }
            return request.call(this, node, priority, requested);
        };

        // Frames: duration, phases, passes of the balance.
        let cur;
        const update = rt.performUpdate;
        rt.performUpdate = async function (camera) {
            const f = { t0: now(), passes: 0, extended: 0, held: 0 };
            cur = f;
            try {
                const res = await update.call(this, camera);
                f.t1 = now();
                f.frame = res.frame;
                f.selected = res.selected.length;
                f.requested = res.requested.length;
                f.pending = res.pendingLoads;
                f.unbalanced = res.unbalanced.length;
                f.nodes = rt.nodes.size;
                f.marks = rt.balanceRefinements.size;
                f.holds = rt.balanceHolds.size;
                const lods = {};
                let visible = 0;
                for (const n of res.selected) {
                    const r = tileOf(n);
                    lods[r.lod] = (lods[r.lod] || 0) + 1;
                    if (n.visible) visible++;
                }
                f.lods = lods;
                f.visible = visible;
                f.queued = s.queued.size;
                f.running = s.running.size;
                for (const k of ["t0", "t1", "tTraversal", "tSweep0", "tSweep1"]) if (f[k] !== undefined) f[k] = r1(f[k]);
                P.frames.push(f);
                P.tLast = now();
                return res;
            } finally {
                cur = undefined;
            }
        };
        const extend = rt.extendQuadtreeBalance;
        rt.extendQuadtreeBalance = function (desired) {
            if (cur) cur.passes++;
            const before = rt.balanceRefinements.size;
            const added = extend.call(this, desired);
            if (cur) cur.extended += rt.balanceRefinements.size - before;
            return added;
        };
        const hold = rt.holdUnbalancedRefinements;
        rt.holdUnbalancedRefinements = function (desired) {
            const before = rt.balanceHolds.size;
            const held = hold.call(this, desired);
            if (cur) cur.held += rt.balanceHolds.size - before;
            return held;
        };
        const deactivate = rt.deactivatePipelineTilesOutsideWorkingSet;
        rt.deactivatePipelineTilesOutsideWorkingSet = function () {
            if (cur) cur.tTraversal = now();
            return deactivate.call(this);
        };
        const sweep = rt.sweepCache;
        rt.sweepCache = async function (force) {
            if (cur) cur.tSweep0 = now();
            try {
                return await sweep.call(this, force);
            } finally {
                if (cur) cur.tSweep1 = now();
            }
        };

        // Scheduler: when each load waits, starts and ends.
        const enqueue = s.enqueue;
        s.enqueue = function (key, priority, run) {
            const rec = { key, prio: priority, tEnq: r1(now()), fEnq: rt.frame, queuedAtEnq: s.queued.size };
            const wrapped = (signal) => {
                rec.tStart = r1(now());
                return run(signal).finally(() => {
                    rec.tEnd = r1(now());
                    rec.aborted = signal.aborted;
                    P.tLast = now();
                });
            };
            const added = enqueue.call(this, key, priority, wrapped);
            if (added) P.sched.push(rec);
            return added;
        };
        const cancel = s.cancel;
        s.cancel = function (key) {
            const where = s.queued.has(key) ? "queued" : s.running.has(key) ? "running" : undefined;
            if (where) P.cancels.push([key, r1(now()), where]);
            return cancel.call(this, key);
        };

        rt.events.subscribe((e) => {
            const t = r1(now());
            switch (e.type) {
                case "content-state": {
                    const r = tileOf(e.tile);
                    const status = e.content.status;
                    (r.states ||= []).push([t, status]);
                    if (status === 3 && r.tReady === undefined) r.tReady = t;
                    if (status === 5) r.cancelled = (r.cancelled || 0) + 1;
                    if (status === 4) r.failed = (r.failed || 0) + 1;
                    break;
                }
                case "tile-selected": {
                    const r = tileOf(e.tile);
                    if (r.tSel === undefined) {
                        r.tSel = t;
                        r.visSel = e.tile.visible;
                    }
                    r.sel = (r.sel || 0) + 1;
                    r.selectedNow = true;
                    break;
                }
                case "tile-deselected": {
                    const r = tileOf(e.tile);
                    r.selectedNow = false;
                    r.tDesel = t;
                    break;
                }
                case "tile-deactivated": {
                    const r = tileOf(e.tile);
                    r.deactivated = (r.deactivated || 0) + 1;
                    break;
                }
                case "subtree-state":
                    if (e.subtree.status === 3) P.subtrees++;
                    break;
                case "cache-eviction":
                    P.evictions++;
                    break;
                case "error":
                    P.errors.push(`${e.phase}: ${String(e.error)}`.slice(0, 300));
                    break;
            }
        });

        const scene = example.scene;
        const pyramid = example.body?.elevation?.pyramid;
        let countHoles;
        let lastHoles = 0;
        scene.onAfterRenderObservable.add(() => {
            P.renderFrames++;
            if (!HOLES) return;
            const t = now();
            if (t - lastHoles < 200) return;
            lastHoles = t;
            countHoles ||= holeCounter(scene);
            const holeCount = countHoles();
            P.holes.push([r1(t), holeCount, example.terrain.placed ? example.terrain.placed.length : 0]);
            if (holeCount > 0 && example.terrain.placed) {
                const k = (a) => `${a.face ?? ""}/${a.lod}/${a.x}/${a.y}`;
                const engine = example.terrain;
                const handles = engine.handles ? [...engine.handles] : [];
                (P.holeDetails ||= []).push({
                    t: r1(t),
                    holes: holeCount,
                    noPage: engine.placed.filter((p) => p.demTiles.length === 0).map((p) => k(p.instance.address)),
                    provisionalPresented: handles.filter((h) => h.source && h.presented).map((h) => k(h.identity) + "<" + k(h.source)),
                    placed: engine.placed.map((p) => k(p.instance.address) + "@" + p.demTiles.map(k).join("+")),
                    image: scene.getEngine().getRenderingCanvas().toDataURL("image/png"),
                });
            }
        });
        setInterval(() => {
            P.samples.push([
                r1(now()),
                s.queued.size,
                s.running.size,
                rt.nodes.size,
                P.renderFrames,
                pyramid ? pyramid.size : 0,
                example.imageryRuntime ? example.imageryRuntime.pendingLoads : 0,
            ]);
        }, 100);
    }

    /** Background pixels below the terrain, in one column out of eight: the measure of the terrain bench. */
    function holeCounter(scene) {
        const gl = scene.getEngine()._gl;
        const clear = scene.clearColor;
        const background = [clear.r * 255, clear.g * 255, clear.b * 255];
        let buffer;
        return () => {
            const w = gl.drawingBufferWidth;
            const h = gl.drawingBufferHeight;
            if (!buffer || buffer.length !== w * h * 4) buffer = new Uint8Array(w * h * 4);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
            let holes = 0;
            for (let x = 4; x < w; x += 8) {
                let terrainSeen = false;
                for (let y = h - 1; y >= 0; y--) {
                    const i = (y * w + x) * 4;
                    const isBackground =
                        Math.abs(buffer[i] - background[0]) < 5 &&
                        Math.abs(buffer[i + 1] - background[1]) < 5 &&
                        Math.abs(buffer[i + 2] - background[2]) < 5;
                    if (!isBackground) terrainSeen = true;
                    else if (terrainSeen) holes++;
                }
            }
            return holes;
        };
    }

    P.state = () => {
        const example = value;
        if (!example) return { installed: false, t: now() };
        const rt = example.runtime;
        const im = example.imageryRuntime;
        return {
            installed: true,
            t: now(),
            tLast: P.tLast,
            pending: rt.pendingLoads,
            work: rt.hasPendingWork,
            imageryPending: im ? im.pendingLoads : 0,
            imageryWork: im ? im.hasPendingWork : false,
            frames: P.frames.length,
            selected: rt.selectedTiles.length,
        };
    };

    P.export = () => {
        const example = value;
        const rt = example.runtime;
        const terrain = example.terrain;
        const final = rt.selectedTiles.map((n) => {
            const a = rt.quadtreeLocation(n)?.address;
            return { id: n.id, lod: a?.lod, face: a?.face, x: a?.x, y: a?.y, visible: n.visible, sse: r1(n.screenSpaceError) };
        });
        const placed = terrain.placed
            ? terrain.placed.map(({ instance }) => ({
                  a: instance.address,
                  coarser: instance.coarserEdges,
                  finer: instance.finerEdges,
                  level: instance.terrainLevel,
                  dem: terrain.elevation?.pyramid.rasters.areaOf(instance.terrain).ancestor,
              }))
            : [];
        const resources = performance
            .getEntriesByType("resource")
            .filter((e) => !e.name.startsWith(location.origin))
            .map((e) => [e.name, r1(e.startTime), r1(e.responseEnd), e.transferSize, r1(e.responseStart), r1(e.requestStart)]);
        return JSON.stringify({
            href: P.href,
            heavy: P.heavy,
            timeOrigin: performance.timeOrigin,
            tInstall: P.tInstall,
            frameAtInstall: P.frameAtInstall,
            config: P.config,
            frames: P.frames,
            tiles: P.tiles,
            sched: P.sched,
            cancels: P.cancels,
            samples: P.samples,
            holes: P.holes,
            holeDetails: P.holeDetails,
            errors: P.errors,
            evictions: P.evictions,
            subtrees: P.subtrees,
            renderFrames: P.renderFrames,
            final,
            placed,
            resources,
            unbalancedAtEnd: rt.unbalancedCount,
            demTiles: example.body?.elevation?.pyramid.size ?? 0,
            deepestDem: example.body?.elevation?.deepestLOD,
            status: document.getElementById("runtime-status")?.textContent,
            statistics: document.getElementById("runtime-statistics")?.textContent,
            instrumentation: rt.instrumentation.snapshot(),
        });
    };
})();
