import type { ITileset } from "@spacexr/3d-tiles-core";
import { describe, expect, it } from "vitest";

import { CameraChangeFlags, TileRuntime, type IRuntimeAdapter, type ITileActivationContext } from "../src";

/** The camera asks every tile above `depth` to refine. */
interface ICamera {
    depth: number;
}

interface ISpatial {
    value: number;
}

interface IHandle {
    uri: string;
    version: number;
    provisional: boolean;
}

// Root, then a child, then a grandchild: every tile replaces its parent.
const tileset: ITileset = {
    asset: { version: "1.1" },
    geometricError: 4,
    root: {
        boundingVolume: { sphere: [0, 0, 0, 1] },
        geometricError: 4,
        refine: "REPLACE",
        content: { uri: "grid://0" },
        children: [
            {
                boundingVolume: { sphere: [0, 0, 0, 1] },
                geometricError: 2,
                content: { uri: "grid://1" },
                children: [{ boundingVolume: { sphere: [0, 0, 0, 1] }, geometricError: 0, content: { uri: "grid://2" } }],
            },
        ],
    },
};

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
}

/** Pipeline ports: the root loads its own content, deeper tiles are provisional; reloads wait for the gate. */
function pipeline() {
    const contexts: Array<ITileActivationContext<ISpatial, IHandle, never>> = [];
    const presented = new Set<string>();
    let version = 0;
    let gate = deferred();
    const adapter: IRuntimeAdapter<ICamera, ISpatial, IHandle, never> = {
        tilesets: { load: async () => ({ tileset }) },
        spatial: {
            derive: () => ({ value: 1 }),
            isVisible: () => true,
            screenSpaceError: ({ camera, depth }) => (depth < camera.depth ? 100 : 0),
        },
        activation: {
            activate: async (context) => {
                contexts.push(context);
                if (context.refresh)
                    await Promise.race([gate.promise, new Promise((done) => context.signal.addEventListener("abort", done))]);
                for (const content of context.pendingContents) {
                    if (context.signal.aborted) {
                        await context.readiness.cancelled(content.id);
                        continue;
                    }
                    const provisional = !context.refresh && content.uri !== "grid://0";
                    const handle = { uri: content.uri, version: ++version, provisional };
                    await context.readiness.ready(content.id, { kind: "renderable", handle, provisional });
                }
            },
            deactivate: () => undefined,
        },
        presentation: {
            present: (context) => {
                for (const { handle } of context.resources) presented.add(`${handle.uri}#${handle.version}`);
            },
            hide: (context) => {
                for (const { handle } of context.resources) presented.delete(`${handle.uri}#${handle.version}`);
            },
            release: () => undefined,
        },
    };
    return {
        adapter,
        contexts,
        presented,
        reloads: () =>
            contexts.filter((context) => context.refresh).map((context) => context.pendingContents.map((content) => content.uri).join()),
        open: () => {
            gate.resolve();
            gate = deferred();
        },
    };
}

async function frames(runtime: TileRuntime<ICamera, ISpatial, IHandle, never>, camera: ICamera, count: number): Promise<void> {
    for (let index = 0; index < count; index++) {
        runtime.onCameraChanged(camera, CameraChangeFlags.All);
        await runtime.processFrame();
        await new Promise((done) => setTimeout(done, 0));
    }
}

describe("provisional contents", () => {
    it("descends through provisional tiles, then reloads only the leaf of the cut, without a hole", async () => {
        const ports = pipeline();
        const runtime = new TileRuntime({ id: "provisional", uri: "memory://tileset.json", adapter: ports.adapter });
        await frames(runtime, { depth: 2 }, 6);
        const child = runtime.root!.children[0]!;
        const leaf = child.children[0]!;
        // The leaf is displayed with its provisional content while its own content loads.
        expect(leaf.selected).toBe(true);
        expect(ports.presented).toEqual(new Set(["grid://2#3"]));
        expect(leaf.contents[0]!.stale).toBe(true);
        // The tile the descent went through never reloads.
        expect(ports.reloads()).toEqual(["grid://2"]);

        ports.open();
        await runtime.whenIdle();
        await frames(runtime, { depth: 2 }, 1);
        expect(ports.presented).toEqual(new Set(["grid://2#4"]));
        expect(leaf.contents[0]!.stale).toBe(false);
        expect(leaf.contents[0]!.handle?.provisional).toBe(false);
        expect(child.contents[0]!.stale).toBe(true);
        await runtime.dispose();
    });

    it("stops the reload of a tile that refines again", async () => {
        const ports = pipeline();
        const runtime = new TileRuntime({
            id: "refines",
            uri: "memory://tileset.json",
            adapter: ports.adapter,
            coarseningDelayMilliseconds: 0,
        });
        await frames(runtime, { depth: 1 }, 6);
        const child = runtime.root!.children[0]!;
        expect(child.selected).toBe(true);
        expect(ports.reloads()).toEqual(["grid://1"]);
        const reload = ports.contexts.find((context) => context.refresh)!;

        await frames(runtime, { depth: 2 }, 6);
        expect(reload.signal.aborted).toBe(true);
        expect(child.contents[0]!.stale).toBe(true);
        expect(child.contents[0]!.handle?.provisional).toBe(true);
        expect(ports.reloads()).toEqual(["grid://1", "grid://2"]);
        await runtime.dispose();
    });

    it("loads contents that are not provisional once, as before", async () => {
        const ports = pipeline();
        ports.adapter.activation!.activate = async (context) => {
            ports.contexts.push(context);
            for (const content of context.pendingContents)
                await context.readiness.ready(content.id, {
                    kind: "renderable",
                    handle: { uri: content.uri, version: 0, provisional: false },
                });
        };
        const runtime = new TileRuntime({ id: "exact", uri: "memory://tileset.json", adapter: ports.adapter });
        await frames(runtime, { depth: 2 }, 6);
        const leaf = runtime.root!.children[0]!.children[0]!;
        expect(leaf.selected).toBe(true);
        expect(leaf.contents[0]!.stale).toBe(false);
        expect(ports.reloads()).toEqual([]);
        await runtime.dispose();
    });
});
