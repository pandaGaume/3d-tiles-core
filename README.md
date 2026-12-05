[![npm core](https://img.shields.io/npm/v/@spacexr/3d-tiles-core?label=3d-tiles-core)](https://www.npmjs.com/package/@spacexr/3d-tiles-core)
[![npm runtime](https://img.shields.io/npm/v/@spacexr/3d-tiles-runtime?label=3d-tiles-runtime)](https://www.npmjs.com/package/@spacexr/3d-tiles-runtime)
[![CI](https://github.com/pandaGaume/3d-tiles-core/actions/workflows/ci-node.yml/badge.svg)](https://github.com/pandaGaume/3d-tiles-core/actions/workflows/ci-node.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

# 3D Tiles Core

Renderer-neutral contracts and the single SpaceXR 3D Tiles runtime, shared by terrain and 3D content.

| Package | Responsibility |
| --- | --- |
| `@spacexr/3d-tiles-core` | Immutable wire model, JSON codecs, validation and extensions |
| `@spacexr/3d-tiles-runtime` | Traversal, selection, availability, streaming, caches and presentation lifecycle |

The repository keeps `node/`, `conformance/`, cross-language `docs/`, and the reserved `dotnet/` and `cpp/` directories. The runtime never adds mutable state or scene objects to serialized documents. Ellipsoids and coordinate transforms remain in `@spacexr/geodesy`. Tile addressing, topologies and tiling schemes come from `@spacexr/tiles` in [spacexr-tiling](../spacexr-tiling/README.md).

## Framework repositories

Raster, DEM and grid packages have moved to [terrain-core](../terrain-core/README.md). The existing Babylon adapter, shader tools, terrain benchmark and both reference examples have moved to [spacexr-rendering](../spacexr-rendering/README.md). Package identities, versions, APIs, tests and algorithms are preserved. All terrain remains compatible with implicit tilesets and uses this runtime.

## Development

```sh
cd node
npm ci
npm run check
```

For integration, open [3d-tiles-core.code-workspace](3d-tiles-core.code-workspace), or [SpaceXR-Framework](../spacexr-rendering/SpaceXR-Framework.code-workspace). The default build task builds core, terrain and rendering in dependency order. From `../spacexr-rendering`, `npm run framework:install`, `npm run framework:build`, `npm run framework:check` and `npm run framework:verify` provide the shared workflow.

## Documentation

- [Runtime architecture](docs/runtime-architecture.md)
- [Generic tiles](docs/tiles.md)
- [Terrain package documentation](../terrain-core/README.md)
- [Rendering pipeline and historical measurements](../spacexr-rendering/docs/terrain-pipeline.md)
- [Repository migration and consumers](../spacexr-rendering/docs/framework-migration.md)

The Node release retains its `node-v*` tag series and publishes only the three packages owned here. Moved packages require their new npm publisher configuration before any future release. License: Apache-2.0.

The generic libraries require explicit physical and geodetic inputs. Provider presets are confined to samples. The cube and lunar tools are outside this delivery. See the [layering and planned Earth integration](../spacexr-rendering/docs/architecture.md).
