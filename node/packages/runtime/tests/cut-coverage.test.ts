import type { ITileset } from "@spacexr/3d-tiles-core";
import { GeodeticSystem as FixtureGeodeticSystem } from "@spacexr/geodesy";
import { describe, expect, it } from "vitest";

import {
    DenseImplicitSubtreeLoader,
    TileRuntime,
    type IRuntimeAdapter,
    type ISpatialDerivationContext,
    type ISpatialMetric,
    type ITileActivationContext,
} from "../src";
import { createQuadtreeSource } from "./fixtures/quadtree-source";

const FIXTURE_SYSTEM = FixtureGeodeticSystem.WGS84;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TileRuntime coverage of the frustum margin", () => {
    interface ICamera {
        /** Names of the tiles in the view; the others are in the margin around it. */
        visible: readonly string[];
    }

    interface ISpatial {
        name: string;
        error: number;
    }

    /** Root refined into A, in the view, and B, in the margin around the view, whose load waits on `gate`. */
    function marginScenario(gate: Promise<void>) {
        const tileset = {
            asset: { version: "1.1" },
            geometricError: 100,
            root: {
                boundingVolume: { sphere: [0, 0, 0, 2] },
                geometricError: 100,
                refine: "REPLACE",
                content: { uri: "grid://root" },
                children: ["a", "b"].map((name) => ({
                    boundingVolume: { sphere: [0, 0, 0, 1] },
                    geometricError: 0,
                    content: { uri: `grid://${name}` },
                })),
            },
        } as unknown as ITileset;
        const spatial: ISpatialMetric<ICamera, ISpatial> = {
            derive: (context: ISpatialDerivationContext<ISpatial>) => ({
                name: context.tile.content?.uri ?? "",
                error: context.tile.geometricError,
            }),
            isVisible: (tile, camera) => camera.visible.includes(tile.name),
            isInPeriphery: () => true,
            screenSpaceError: ({ spatial }) => spatial.error,
        };
        const adapter: IRuntimeAdapter<ICamera, ISpatial, string, never> = {
            tilesets: { load: async () => ({ tileset }) },
            spatial,
            content: {
                load: async (context) => {
                    if (context.uri === "grid://b") await gate;
                    return { kind: "renderable", handle: context.uri };
                },
                attach: () => undefined,
                detach: () => undefined,
            },
        };
        const runtime = new TileRuntime({
            id: "margin",
            uri: "memory://tileset.json",
            adapter,
            maxScreenSpaceError: 10,
            preloadSiblings: false,
            coarseningDelayMilliseconds: 0,
        });
        const selected = () => runtime.selectedTiles.map((node) => node.id).sort();
        return { runtime, selected };
    }

    it("keeps the parent while a child in the margin of the view loads, so that turning the camera shows no hole", async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const { runtime, selected } = marginScenario(gate);
        const camera: ICamera = { visible: ["grid://root", "grid://a"] };

        for (let frame = 0; frame < 6; frame++) {
            await runtime.update(camera);
            await tick();
        }
        // A alone would leave the place of B empty: the camera turning towards it would see the clear colour.
        expect(selected()).toEqual(["margin/root"]);

        release();
        await runtime.whenIdle();
        await runtime.update(camera);
        expect(selected()).toEqual(["margin/root/0", "margin/root/1"]);
        await runtime.dispose();
    });
});

describe("TileRuntime margin with provisional contents", () => {
    interface ICamera {
        visible: readonly string[];
    }

    interface ISpatial {
        name: string;
        error: number;
    }

    /** Frames until root is replaced by A and B, whose contents are provisional: built at once, without a fetch. */
    async function framesToRefine(visible: readonly string[]): Promise<number> {
        const tileset = {
            asset: { version: "1.1" },
            geometricError: 100,
            root: {
                boundingVolume: { sphere: [0, 0, 0, 2] },
                geometricError: 100,
                refine: "REPLACE",
                content: { uri: "grid://root" },
                children: ["a", "b"].map((name) => ({
                    boundingVolume: { sphere: [0, 0, 0, 1] },
                    geometricError: 0,
                    content: { uri: `grid://${name}` },
                })),
            },
        } as unknown as ITileset;
        const adapter: IRuntimeAdapter<ICamera, ISpatial, string, never> = {
            tilesets: { load: async () => ({ tileset }) },
            spatial: {
                derive: (context: ISpatialDerivationContext<ISpatial>) => ({
                    name: context.tile.content?.uri ?? "",
                    error: context.tile.geometricError,
                }),
                isVisible: (tile, camera) => camera.visible.includes(tile.name),
                isInPeriphery: () => true,
                screenSpaceError: ({ spatial }) => spatial.error,
            },
            activation: {
                activate: async (context) => {
                    // A reload of a provisional content never settles here: only the provisional contents count.
                    if (context.refresh) return new Promise<void>(() => undefined);
                    for (const content of context.pendingContents)
                        await context.readiness.ready(content.id, {
                            kind: "renderable",
                            handle: content.uri,
                            provisional: content.uri !== "grid://root",
                        });
                },
                deactivate: () => undefined,
            },
            presentation: {
                present: () => undefined,
                hide: () => undefined,
                release: () => undefined,
            },
        };
        const runtime = new TileRuntime({
            id: "provisional-margin",
            uri: "memory://tileset.json",
            adapter,
            maxScreenSpaceError: 10,
            preloadSiblings: false,
            coarseningDelayMilliseconds: 0,
        });
        const camera: ICamera = { visible };
        let frames = 0;
        while (frames < 10 && runtime.selectedTiles.length !== 2) {
            await runtime.update(camera);
            await tick();
            frames++;
        }
        await runtime.dispose();
        return frames;
    }

    it("descends as fast with a child in the margin as with every child in the view", async () => {
        const inView = await framesToRefine(["grid://root", "grid://a", "grid://b"]);
        expect(inView).toBeLessThan(10);
        expect(await framesToRefine(["grid://root", "grid://a"])).toBe(inView);
    });
});

describe("TileRuntime quadtree balance across frames", () => {
    interface ICamera {
        /** Longitude and latitude, in radians, where the screen-space error is high. */
        focus: readonly [number, number];
    }

    interface ISpatial {
        region: readonly number[];
    }

    /** Refines only the tiles containing the focus point, as a camera close to the ground would. */
    class FocusMetric implements ISpatialMetric<ICamera, ISpatial> {
        public derive(context: ISpatialDerivationContext<ISpatial>): ISpatial {
            return { region: context.tile.boundingVolume.region ?? [] };
        }

        public isVisible(): boolean {
            return true;
        }

        public screenSpaceError({ camera, spatial }: { camera: ICamera; spatial: ISpatial }): number {
            const [west, south, east, north] = spatial.region;
            const [longitude, latitude] = camera.focus;
            return longitude >= west! && longitude <= east! && latitude >= south! && latitude <= north! ? 1000 : 0;
        }
    }

    /** Focus just west of the prime meridian: the balance refines the eastern tiles next to it. */
    function balanceScenario(
        delayed: (address: { lod: number; x: number; y: number }) => Promise<void> | undefined,
        coarseningDelayMilliseconds = 0,
        clock?: () => number,
    ) {
        const source = createQuadtreeSource({
            geodeticSystem: FIXTURE_SYSTEM,
            urlTemplates: "grid://{z}/{x}/{y}",
            maximumZoom: 3,
            subtreeLevels: 4,
        });
        const activate = async (context: ITileActivationContext<ISpatial, string, never>): Promise<void> => {
            for (const content of context.pendingContents) {
                await delayed(source.dataSource.addressOf(context.tile.implicit!.coordinates));
                if (context.signal.aborted) {
                    await context.readiness.cancelled(content.id);
                    continue;
                }
                await context.readiness.ready(content.id, {
                    kind: "renderable",
                    handle: content.uri,
                });
            }
        };
        const adapter: IRuntimeAdapter<ICamera, ISpatial, string, never> = {
            tilesets: { load: async () => ({ tileset: source.tileset }) },
            subtrees: new DenseImplicitSubtreeLoader(),
            implicitTiles: source.resolver,
            spatial: new FocusMetric(),
            activation: { activate, deactivate: () => undefined },
            presentation: {
                present: () => undefined,
                hide: () => undefined,
                release: () => undefined,
            },
        };
        const runtime = new TileRuntime({
            id: "frames",
            uri: "memory://frames/tileset.json",
            adapter,
            maxScreenSpaceError: 1,
            quadtreeBalance: true,
            preloadSiblings: false,
            coarseningDelayMilliseconds,
            ...(clock ? { clock } : {}),
            maxConcurrentLoads: 8,
        });
        const camera: ICamera = { focus: [-0.01, 0.3] };
        const selected = () => runtime.selectedTiles.map((tile) => source.dataSource.addressOf(tile.implicit!.coordinates));
        return { runtime, camera, selected };
    }

    it("asks for no frame at rest when a tile is refined by the balance alone", async () => {
        let now = 0;
        const { runtime, camera, selected } = balanceScenario(
            () => undefined,
            300,
            () => now,
        );
        for (let frame = 0; frame < 6; frame++) {
            await runtime.update(camera);
            await runtime.whenIdle();
        }
        const cut = JSON.stringify(selected());
        expect(Math.max(...selected().map((tile) => tile.lod))).toBe(3);

        // Nothing moves and nothing loads: no coarsening delay may be pending, at any time.
        for (let step = 1; step <= 5; step++) {
            now = step * 400;
            expect(runtime.hasPendingWork).toBe(false);
            await runtime.update(camera);
            expect(JSON.stringify(selected())).toBe(cut);
        }
        expect(runtime.hasPendingWork).toBe(false);
        await runtime.dispose();
    });
});
