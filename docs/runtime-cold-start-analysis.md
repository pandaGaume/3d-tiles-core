# Runtime cold start to a deep level: algorithm and measurements

Analysis of `@spacexr/3d-tiles-runtime` at `bff0e1f` (main), measured on 2026-11-29. Nothing in the runtime was changed: the measurements observe the built package from outside, in the Mars example of `spacexr-rendering`. One correction was made on the way, in the Mars composition of `spacexr-rendering`, which did not draw the cut of the runtime as the Moon does (section 7.3); sections 3.1 to 3.9 were measured before it, section 3.10 after it.

The question: opening a view directly on a deep place (LOD 14 to 15) takes about a minute when tiles come from the network. Where does that minute go, and why does the result still show holes and cracks?

Contents:

1. [What was measured](#1-what-was-measured)
2. [Results in one page](#2-results-in-one-page)
3. [Measurements](#3-measurements)
4. [The algorithm in pseudo code](#4-the-algorithm-in-pseudo-code)
5. [Every rule that asks for a load](#5-every-rule-that-asks-for-a-load)
6. [Holes and cracks: what the code allows](#6-holes-and-cracks-what-the-code-allows)
7. [Faults found while measuring](#7-faults-found-while-measuring)
8. [Limits of this analysis](#8-limits-of-this-analysis)
9. [How to reproduce](#9-how-to-reproduce)

## 1. What was measured

- **View.** The Mars example (`spacexr-rendering/examples/babylon-mars`), Jezero crater, opened directly at `?lat=18.488057&lon=77.403449&radius=1500&pitch=65&imagery=none`: the camera is 676 m above the ground. At rest the cut holds 187 tiles, 120 of them in view, from LOD 4 to LOD 14 in view (LOD 15 outside it). Terrain runtime only.
- **Settings**, those of `terrain-config.json` and the Mars composition: `selectionStrategy: "active"`, screen-space error 10, hysteresis 0.2, 64 cells, 12 concurrent loads, quadtree balance on the cube topology, `preloadSiblings` at its default (true), `frustumMargin` 0.25, coarsening delay 300 ms, DEM tiles of 256 cells, dataset `DEM LOD 0..14`, grid `LOD 0..16`.
- **Browser.** Headless Chrome on the GPU of the machine, 1184 x 765, a fresh profile for every run (no HTTP cache). It renders at 108 to 114 frames per second throughout.
- **Network.** Two set-ups, on the same real tiles:
  - the public bucket of the example, over HTTP/1.1 (what the browser negotiated);
  - a local caching proxy in front of the same bucket, with a fixed link of 250 ms per request and 0.7 MiB/s shared by all requests. It exists because the real link drifted between 0.34 and 0.65 MiB/s over the session, which made runs incomparable. With these values the proxy reproduces the real runs: 63.6 s and 62.7 s against 66.7 s and 68.9 s, 0.68 against 0.65 MiB/s, a median request of 3.3 s against 3.2 s.
- **Probe.** A script injected before the page wraps methods of the runtime and of its scheduler to stamp times and read arguments, subscribes to the runtime events, and records every network request through the DevTools protocol. It changes no decision. The variants of section 3.8 switch one rule off by writing a private field of the runtime at start, in the page only.

Times are in seconds since the navigation unless said otherwise. The runtime is created 0.95 s after the navigation.

## 2. Results in one page

1. **The cold start takes 66.7 s and 68.9 s** (two runs, real link) from the creation of the runtime to the complete visible cut. The first tile appears after 2.5 s. The view stays at LOD 4 or coarser, flat, until 16 s. The first tile of LOD 14 appears at 58 s.

2. **The computation of the runtime is 2 % of that time.** 518 frames, 3 ms each (median), 1.6 s in total, of which 1.4 s of traversal. The traversal, the balance passes, the cache sweep and the statistics are not where the time goes.

3. **The time is the bytes.** The run fetches 287 DEM tiles, 46.6 MiB, and the link carries 0.65 MiB/s whatever the number of parallel requests (24 of the same tiles fetched alone: 0.59 MiB/s with 6 connections, 0.73 MiB/s with 12). 46.6 MiB at 0.65 MiB/s is 72 s, and the last load settles at 71.8 s. The 12 load slots are all busy 94 % of the time.

4. **A quarter of those bytes is the view at rest.** Of 282 fetches and 45.7 MiB (shaped link, section 3.4):

   | What the tile became                                     | Fetches |  MiB | Share |
   | -------------------------------------------------------- | ------: | ---: | ----: |
   | In the final cut, in view                                |      80 | 11.7 |  26 % |
   | Displayed on the way down, then replaced by its children |      80 | 13.3 |  29 % |
   | In the final cut, outside the view                       |      38 |  5.6 |  12 % |
   | Loaded, never displayed                                  |      80 | 14.3 |  31 % |
   | Cancelled after its fetch, other                         |       4 |  0.6 |   1 % |

   Seen by origin: 153 fetches (24.1 MiB, 53 %) are tiles in view, 128 fetches (21.3 MiB, 47 %) are tiles outside the view: neighbours of visible tiles 97, sibling preload 20, periphery 11.

5. **The descent is serial in depth.** Level `L + 1` is requested only once every visible tile of level `L` on the front is ready and displayed (section 4.3). The view needs 15 levels in sequence. On the path to the deepest tile, a level costs 4.3 s on average: 0.4 s waiting for a slot, 2.8 s loading, 0.9 s waiting for its siblings or for the balance. The same tile fetched alone takes 0.45 to 0.6 s: the rest is the contention of point 3.

6. **Switching rules off confirms it** (same link, section 3.8): without sibling preload and neighbours 54.4 s; without the balance 62.8 s; without the periphery 62.5 s; without the three 52.8 s. On a link that is not limited in bandwidth the same view takes 16.3 s, and 12.8 s without the three rules: that is the floor of the level by level descent with 250 ms per request.

7. **Each terrain tile downloads 16 times the heights it draws.** A tile of 64 cells fetches the DEM tile of 256 cells at its own address: 257 x 257 heights for the 65 x 65 it reads. The 80 DEM tiles of the visible cut cover the same grid vertices as 19 DEM tiles two levels up; the 278 DEM tiles of the whole run, as 43 (section 3.6). The other heights are not unused: the lighting reads them, pixel by pixel. With grids of 256 cells, the dimension of the DEM tile, the view is complete in 43.5 s instead of 56.1 s for 28.9 MiB instead of 45.7, with nine times the triangles (section 3.10).

8. **Four faults were found while measuring** (section 7), the fourth being a frame every 300 ms at rest when a tile is refined by the balance alone: loads queued and cancelled at every frame under a balance hold (four tiles queued 144 to 194 times each, 1 903 activations for 738 tiles); 12 load slots over the 6 connections a browser opens to an HTTP/1.1 host, so that a request waits 1.8 s in the browser before leaving; and, in the Mars composition, an engine that fetches cover tiles itself, outside the runtime.

9. **Holes and cracks.** At rest and while the camera turns, the bench probe finds none on these two views: 0 hole pixel, 0 m between shared edge vertices, on Mars and on the Moon. During the cold start, Mars shows no hole, and the Moon at ground level shows background over half of the view for as long as only coarse levels are displayed (section 3.9). Section 6 lists what the code allows; a view where they persist is needed to go further.

## 3. Measurements

Raw text reports, the scripts and three screenshots are in [terrain-tests/T20-cold-start](terrain-tests/T20-cold-start/). Run names below are those files.

### 3.1 Timeline

Real link, run `mars-1500-b` (run `mars-1500-a` in brackets), seconds since the navigation.

| Event                                                 |        Time |
| ----------------------------------------------------- | ----------: |
| Dataset descriptor received                           | 0.91 (0.90) |
| Runtime created, frame 1 done                         | 0.95 (0.93) |
| First terrain tile displayed                          | 3.46 (3.30) |
| Deepest level displayed reaches LOD 1                 |         6.2 |
| LOD 2                                                 |        10.0 |
| LOD 3                                                 |        12.1 |
| LOD 4                                                 |        14.6 |
| LOD 5                                                 |        16.5 |
| LOD 6 and 7                                           |        17.2 |
| LOD 8                                                 |        23.6 |
| LOD 9                                                 |        28.2 |
| LOD 10                                                |        33.9 |
| LOD 11                                                |        36.6 |
| LOD 12                                                |        42.5 |
| LOD 13                                                |        50.8 |
| LOD 14                                                |        58.3 |
| Half of the tiles of the final visible cut displayed  | 57.5 (58.1) |
| 90 % of them                                          | 67.0 (68.8) |
| All of them                                           | 67.7 (69.8) |
| All tiles of the final cut, outside the view included | 72.7 (74.4) |
| Last load settled                                     | 72.7 (74.7) |

Half of the final visible cut is displayed in the last 10 seconds: the tiles the view needs are the last ones requested.

### 3.2 Level by level

Run `mars-1500-b`. `seen`: nodes created; `req`: tiles whose content was requested; `ready`: loaded; `sel`: selected at least once (at LOD 4, 8 and 12, the roots of implicit subtrees, an active tile outside the view is also selected while it waits for its subtree and draws nothing, which is why `first sel` precedes `first ready` there); `final`: in the cut at rest; `vis`: of which in view.

```text
LOD  seen  req  ready   sel  final vis | first req  first ready  first sel  | load median   p90
  0     6    6      6     1      0   0 |    0.96       2.58        3.46     |   2466 ms   2684 ms
  1    24   24     20     1      0   0 |    3.46       5.71        6.18     |   2711 ms   4617 ms
  2    48   48     10     3      0   0 |    3.47       8.36       10.01     |   2458 ms   3663 ms
  3    64   64     14     4      0   0 |    3.47      10.07       12.13     |   2418 ms   3455 ms
  4    60   40     20    53      3   1 |    7.62      14.60        6.18     |   2501 ms   3279 ms
  5    60   60     43    25     16   7 |   12.23      15.15       16.49     |      0 ms    719 ms
  6    64   64     56    37     21  15 |   14.61      16.48       17.17     |      0 ms      0 ms
  7    60   60     53    35     17  11 |   14.61      17.16       17.17     |      0 ms   2128 ms
  8    56   51     34    49     16  10 |   21.07      23.60       21.06     |   1553 ms   3561 ms
  9    56   56     32    24     18  12 |   24.97      28.18       28.19     |   3327 ms   5014 ms
 10    60   60     28    24     16  10 |   24.97      33.44       33.85     |   3172 ms   5184 ms
 11    56   56     29    24     16  12 |   28.19      36.56       36.57     |   2685 ms   4541 ms
 12    60   45     33    56     20  14 |   35.41      42.46       33.85     |   3379 ms   5537 ms
 13    56   56     32    26     20  13 |   35.41      47.56       50.84     |   3095 ms   5573 ms
 14    44   44     24    22     22  15 |   37.00      55.83       58.34     |   2202 ms   3933 ms
 15     4    4      4     2      2   0 |   56.52      68.16       68.17     |      0 ms      0 ms
```

Readings:

- About 60 tiles are requested per level for 10 to 15 that end in view. The whole body is requested at LOD 1 (24 tiles of 24) and three quarters of LOD 2 and 3 with it, at 3.5 s: the six faces touch each other, so every face is a neighbour of the visible one (4.5).
- LOD 5 to 7 load in 0 ms: the dataset has no tile of its own there at this place, so the terrain tile reads a sub-area of an ancestor already in memory. This is what a load costs when no fetch is needed, and why LOD 5, 6 and 7 pass in one second.
- Elsewhere a load takes 2.2 to 3.4 s (median), against 0.45 to 0.6 s for the same tile alone.

### 3.3 The path to the deepest tile

Run `mars-1500-b`, tile `14/5901/4751` of face 1, the last tile of the deepest visible level to be displayed, and its 14 ancestors. `queue`: time between the request and a free slot; `load`: time in the slot (fetch, decode, bounding volume); `gate`: time between its parent being ready and its own request.

```text
LOD  requested  queue ms  load ms   ready  displayed  gate ms   required by the balance at some point
  0      0.96        0     1615     2.58      3.46
  1      3.46        0     2561     6.02      6.18       883
  2      6.17       26     2958     9.16     10.01       154
  3     10.01       56     2065    12.13     12.13       850
  4     12.23      152     2214    14.60     14.61       105
  5     14.61       81     3744    18.43     18.51         8
  6     18.51      837     1709    21.05     21.06        74
  7     21.06        0     2128    23.19     23.19         5
  8     23.60      176     1188    24.96     24.97       414
  9     24.97      274     2945    28.18     28.19         2
 10     28.19      228     5263    33.68     33.85         7
 11     33.84      971     2685    37.50     42.69       160    yes
 12     40.22     1531     3769    47.98     50.84      2723    yes
 13     50.83     1165     4145    56.14     59.83      2849    yes
 14     59.82      620     3332    63.77     65.73      3677
```

64.8 s from the creation of the runtime to this tile on screen: 42.3 s in load slots (15 loads in sequence), 6.1 s waiting for a slot, 11.9 s between a parent ready and its child requested (the parent is not displayed yet: its own siblings, or the children of a neighbour the balance waits for, are still loading), 2.0 s between ready and displayed, and 2.5 s in attempts that were cancelled and queued again (section 7.1).

Each row starts where the previous one ends: the request of level `L + 1` follows the display of level `L` by a few milliseconds, never precedes it.

### 3.4 What was requested, and what it was for

Run `mars-1500-b`: 738 terrain tiles requested, 438 loaded.

| What the tile became                | Tiles |
| ----------------------------------- | ----: |
| In the final cut, in view           |   120 |
| In the final cut, outside the view  |    67 |
| Displayed, then replaced            |   159 |
| Loaded, never displayed             |   141 |
| Requested, never loaded (cancelled) |   251 |

By what the tile was when the runtime first requested it:

| Origin                                         | Tiles | Final, in view | Final, outside | Displayed then replaced | Never displayed | Never loaded |
| ---------------------------------------------- | ----: | -------------: | -------------: | ----------------------: | --------------: | -----------: |
| In view                                        |    80 |             57 |              0 |                      19 |               4 |            0 |
| In view, required by the balance at some point |   120 |             63 |              0 |                      54 |               3 |            0 |
| Outside the view, neighbour of a visible tile  |   452 |              0 |             54 |                      74 |             112 |          212 |
| Outside the view, sibling preload only         |    70 |              0 |              0 |                      11 |              20 |           39 |
| Outside the view, periphery and neighbour      |    16 |              0 |             13 |                       1 |               2 |            0 |

The instrumented run (`mars-1500-heavy`) names the method that made the first request: `collectReplacementFront > preloadSibling` for 559 tiles of 759 (74 %), `visit > collectReplacementFront` for the other 200. No tile was first requested by `selectNode` or by a coverage ancestor.

The same accounting in fetches and bytes, shaped link (`p-baseline-a`, 282 fetches, 45.7 MiB): the table of section 2, point 4. Several tiles need no fetch (sub-area of an ancestor), so tiles and fetches differ.

### 3.5 The scheduler

Run `mars-1500-b`, 12 slots.

|                                        |                      |
| -------------------------------------- | -------------------: |
| Activations queued                     | 1 903, for 738 tiles |
| Completed                              |                  473 |
| Aborted while running                  |                  370 |
| Dropped from the queue before starting |                1 060 |
| Slots in use, mean                     |           11.7 of 12 |
| All slots busy                         |     94 % of the time |
| Queue length, mean and peak            |           89 and 153 |
| Time with nothing queued or running    |                  0 % |
| Time in a slot, median and p90         |      1.4 s and 4.2 s |

Tiles by the number of times their load was queued: 623 once, 111 between 2 and 14 times, and the four children of `6/24/17` 144 times each (194 times in run `a`). None of those four needs a fetch (the dataset has no tile of its own there), and in run `a` two of them became ready 6.4 s after their first request. Section 7.1 explains the loop.

Visible tiles of LOD 8 and deeper waited 5.6 s for a slot on average when they waited at all (125 loads, 698 s in total). The loads that took a slot meanwhile were other tiles in view 2 300 times, neighbours 184 times: priorities do put the view first (median priority at the request: 5 to 12 for a tile in view, 1.2 to 1.9 for a neighbour), and the queue is long because of the volume in view itself once the link is saturated.

### 3.6 The network

Run `mars-1500-b`.

|                                                                |                                                  |
| -------------------------------------------------------------- | -----------------------------------------------: |
| Tile requests                                                  |                   298: 287 completed, 11 aborted |
| Bytes                                                          |                                         46.6 MiB |
| Protocol                                                       |                                         HTTP/1.1 |
| Tile size, median and largest                                  |                              172 KiB and 211 KiB |
| Request duration, median, p90, max                             |                              3.2 s, 4.9 s, 6.2 s |
| Time to first byte, median                                     |                                            2.3 s |
| Wait in the browser before the request is sent, median and p90 |                                  1.8 s and 3.3 s |
| Requests in flight, mean and peak                              |                                      13.3 and 22 |
| Throughput over the run                                        |                                       0.65 MiB/s |
| The same tile requested alone (curl)                           | 0.45 to 0.6 s, of which 0.37 s to the first byte |
| 24 tiles alone, 6 and 12 in parallel                           |                              0.59 and 0.73 MiB/s |

DEM tiles fetched per DEM level: L0 6, L1 20, L2 11, L3 17, L4 20, L5 2, L6 6, L7 10, L8 21, L9 28, L10 28, L11 28, L12 33, L13 32, L14 25.

The DEM level a terrain tile reads. Counting only tiles that have data of their own:

|                              | DEM tiles fetched now | DEM tiles holding the same grid samples, two levels up |
| ---------------------------- | --------------------: | -----------------------------------------------------: |
| Final visible cut            |                    80 |                                                     19 |
| Every tile loaded in the run |                   278 |                                                     43 |

A grid of 64 cells reads one height in four along each axis of a DEM tile of 256 cells; the DEM tile two levels up has exactly the spacing of the grid. This is a count on the measured run, not a change that was tried.

### 3.7 The frames of the runtime

Run `mars-1500-b`, between the creation of the runtime and the complete visible cut (66.7 s).

|                                            |                         |
| ------------------------------------------ | ----------------------: |
| Runtime frames                             |    518 (7.8 per second) |
| Frame duration, median, p90, max           |       3 ms, 6 ms, 12 ms |
| Sum of the frames                          | 1.62 s, 2 % of the time |
| of which traversal and balance passes      |                  1.36 s |
| activation and presentation                |                  0.07 s |
| cache sweep                                |                  0.13 s |
| imbalance report, events, statistics       |                  0.07 s |
| Traversal passes per frame, median and max |                 2 and 4 |
| Frames that requested nothing new          |                     511 |
| Frames holding a refinement                |                     175 |
| Frames with an unbalanced edge             |                       0 |
| Nodes at the end                           |                     675 |

The durations include the overhead of the probe. A frame follows almost every settled load; 511 of 518 only re-evaluate the same cut.

### 3.8 One rule off at a time

Shaped link (250 ms, 0.7 MiB/s), same view, same tiles. `view`: seconds from the creation of the runtime to the complete visible cut; `all`: to the complete cut.

| Run                                                      | view s | all s | Tiles requested | Loaded | Never displayed | Fetches |  MiB | Activations queued | Aborted |
| -------------------------------------------------------- | -----: | ----: | --------------: | -----: | --------------: | ------: | ---: | -----------------: | ------: |
| Baseline (`p-baseline-a`)                                |   63.6 |  66.8 |             756 |    438 |             135 |     282 | 45.7 |              1 324 |     330 |
| Baseline again (`p-baseline-b`)                          |   62.7 |  66.8 |             756 |    438 |             135 |     282 | 45.7 |              1 380 |     374 |
| `preloadSiblings` off: no sibling preload, no neighbours |   54.4 |  54.6 |             216 |    216 |               8 |     238 | 37.6 |              3 578 |   1 202 |
| Balance off                                              |   62.8 |  66.9 |             756 |    436 |             138 |     282 | 45.7 |                756 |      18 |
| Periphery off                                            |   62.5 |  66.7 |             756 |    438 |             135 |     282 | 45.7 |              1 460 |     392 |
| The three off                                            |   52.8 |  52.8 |             200 |    200 |               6 |     226 | 35.9 |                200 |       0 |
| 6 load slots instead of 12                               |   60.1 |  66.3 |             748 |    381 |             104 |     278 | 44.9 |              1 850 |      11 |
| `selectionStrategy: "base"`                              |   61.1 |  61.1 |             329 |    329 |             140 |     259 | 41.9 |                333 |       0 |

The same on a link with 250 ms per request and no bandwidth limit (it then carries 2.8 MiB/s):

| Run                                                | view s | Fetches |  MiB |
| -------------------------------------------------- | -----: | ------: | ---: |
| Baseline (`f-baseline`)                            |   16.3 |     296 | 48.3 |
| The three rules off                                |   12.8 |     226 | 35.9 |
| Base strategy                                      |   14.9 |     259 | 41.9 |
| Base strategy, tiles on the local disk, no latency |    7.2 |     259 | 41.9 |

Readings:

- With the three rules off, 226 fetches remain for 200 runtime tiles: 80 for the final visible cut (11.7 MiB), 67 for the levels of the descent (11.4 MiB), 6 never displayed, and **73 (11.7 MiB) at addresses where the runtime has no tile**. Those are the cover tiles the GPU engine of the Mars composition fetches itself (`coverFill`, section 4.10). With the neighbours on, the runtime has already loaded them and only 1 such fetch remains.
- The balance does not change the bytes nor the time: the tiles it requires are in view and would load anyway. It doubles the activations queued (the churn of 7.1) and, off, leaves up to 6 edges two levels apart in a frame.
- The periphery changes nothing here: the neighbours already cover it.
- With `preloadSiblings` off the churn gets worse, not better: 3 578 activations for 216 tiles, eight tiles queued 264 or 265 times, one 304 times. The holds are the cause, not the preload.
- With 6 slots a request lasts 1.8 s instead of 3.3 s and waits 0.24 s in the browser instead of 1.75 s; fewer tiles outside the view get loaded before the view is complete (104 never displayed instead of 135).
- The base strategy requests 329 tiles and loads them all; 140 are never displayed, mostly the siblings outside the view that it waits for (94 fetches, 16.0 MiB).

### 3.9 Holes and edges

`holes`: background pixels below terrain, one column in eight, the measure of the terrain bench. `edge gap`: largest distance between vertices that two drawn tiles share, recomputed from the instance attributes as the vertex shader does; the probe is checked at each run by injecting a gap of 100 m.

| Run                                                                                 | Hole pixels while loading                                          | At rest       | While turning, 0.7 rad/s for 8 s                                   |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------- | ------------------------------------------------------------------ |
| Mars, Jezero, 676 m (`mars-1500-heavy`, `mars-1500-turn`)                           | 0 in 486 samples                                                   | 0 px, gap 0 m | 0 px in 172 frames, gap 0 m in view (7.1 m outside), 3 level drops |
| Moon, south pole, 1.5 m above the ground (`moon-ground-static`, `moon-ground-turn`) | up to 55 365 px, 49 % of the sampled pixels, in 199 samples of 744 | 0 px, gap 0 m | 0 px in 378 frames, gap 0 m, 23 level drops in 15 frames           |
| Moon, same view, heading swaying (`moon-ground-sway`)                               | up to 55 327 px                                                    | 0 px, gap 0 m | 0 px in 661 frames, gap 0 m, no level drop                         |

The runtime reported no edge two levels apart between visible tiles in any frame of any run with the balance on.

The Moon runs were made while the real link was at its slowest; their durations are not comparable with the Mars runs and are not quoted. In `moon-ground-static` the hole lasts from the first tiles drawn (LOD 1) until LOD 4 is displayed, 40 s on that link. During that time 4 to 5 tiles are selected (LOD 1 and 2) and the tile that contains the camera is one of them, selected and presented. See [the screenshot](terrain-tests/T20-cold-start/moon-32s-after-start.png) and section 6.1.

### 3.10 Grids at the dimension of the DEM tile

Context given by the user after the first version of this document: the rule that takes the grid two levels below the DEM was set for imagery over the DEM and drifted to the terrain grid; nothing but that drift justifies 64 cells, and the founding SpaceXR code draws a DEM tile with a grid of its own dimension, 256 cells (adaptable, down or up to 512).

The setting exists (`grid.cells`, `?grid=` in the examples), so the same cold start was measured with 64, 128 and 256 cells, shaped link, same view, **after the Mars composition was aligned with the Moon** (7.3): the geometry drawn is the cut of the runtime. `fps`: rendered frames per second while loading and at rest; the display of the machine caps them at 120.

|                      Cells |        view s | all s | Fetches |  MiB | Tiles in view | Levels in view | Instances | Triangles | fps loading | fps at rest | Activations queued |
| -------------------------: | ------------: | ----: | ------: | ---: | ------------: | -------------- | --------: | --------: | ----------: | ----------: | -----------------: |
|    64 (`r-64-a`, `r-64-b`) | 56.1 and 56.1 |  66.6 |     282 | 45.7 |           120 | 4 to 14        |       187 |     1.5 M |         119 |         120 |    1 481 and 1 637 |
|              128 (`r-128`) |          45.4 |  51.0 |     204 | 34.2 |            61 | 3 to 14        |       107 |     3.5 M |         119 |         118 |                777 |
| 256 (`r-256-a`, `r-256-b`) | 43.5 and 44.2 |  44.0 |     169 | 28.9 |            59 | 0 to 14        |       105 |    13.8 M |  103 and 94 |   76 and 73 |   9 298 and 10 434 |

Hole pixels while loading: 0 in 353 samples with 64 cells, 0 in 721 samples with 256. At rest, both: 0 hole pixel, 0 m between shared edge vertices.

Readings:

- With 256 cells the view is complete in 43.5 s instead of 56.1 s (22 % less) for 28.9 MiB instead of 45.7 (37 % less). The link is saturated again (0.65 MiB/s): 28.9 MiB at that rate is 44 s. The time is still the bytes.
- The depth does not change: LOD 14 is reached with every size, so the descent still has 15 levels in sequence. The tiles around the camera refine down to the deepest level whatever their error, because the screen-space error divides by the distance to the bounding sphere of the tile, which is close to zero for a tile the camera stands in or next to (`ecef.ts`, `screenSpaceError`).
- The number of tiles per level is halved (about 5 in view instead of 12), not divided by 16, while each tile has 16 times the triangles: 13.8 M triangles are drawn instead of 1.5 M, and the frame rate at rest goes from the cap of 120 to about 75 (headless Chrome, this GPU).
- What the 28.9 MiB of the 256-cell run were: 39 fetches (6.1 MiB, 21 %) for the final visible cut, 66 (11.7 MiB, 40 %) for levels displayed then replaced, 38 (6.3 MiB) for tiles kept outside the view, 22 (3.9 MiB) never displayed. The levels of the descent are now the largest share.
- The churn of 7.1 grows with the grid: 9 298 activations queued for 238 tiles, 3 198 aborted while running, eight tiles queued 325 times; 30 fetches aborted and 16 tiles fetched twice.
- At rest with 256 cells the runtime never goes idle (7.4): 336 frames after the cut is complete, one every 307 ms.

Before the alignment the same sizes gave 63.6 s (64 cells), 59.2 s (128) and 76.5 to 79.7 s (256), with 411, 279 and 255 instances and, at 256 cells, 33.4 M triangles at 13 frames per second while loading. Those numbers belong to the older engine path and are superseded by the table above.

### 3.11 A terrain tile reading the DEM level of its own cell size

A first proposal, measured without changing code: the probe replaces `servingLevel` of the DEM pyramid in the page (`TilePyramid.areaOf`, the one place that decides which DEM tile serves an address), so that a terrain tile reads the DEM tile `log2(256 / cells)` levels above its own address, as a sub-area. One DEM tile then serves 16 terrain tiles of 64 cells. It is the rule the terrain already follows below the depth of the DEM (terrain LOD 15 and 16 read DEM LOD 14), applied at every level. Same view, same shaped link, Mars aligned with the Moon.

| Cells, DEM level read                          |        view s | all s | Fetches |  MiB | Link used, MiB/s | Triangles | fps loading | Load in a slot, median | Activations queued |
| ---------------------------------------------- | ------------: | ----: | ------: | ---: | ---------------: | --------: | ----------: | ---------------------: | -----------------: |
| 64, own level (today, `r-64-a`)                |          56.1 |  66.6 |     282 | 45.7 |             0.69 |     1.5 M |         119 |               2 286 ms |              1 481 |
| 64, two levels up (`u-64-up2-a`, `u-64-up2-b`) | 17.8 and 17.9 |  18.4 |      51 |  8.9 |             0.48 |     1.5 M |         120 |                  74 ms |                728 |
| 128, own level (`r-128`)                       |          45.4 |  51.0 |     204 | 34.2 |             0.67 |     3.5 M |         119 |                        |                777 |
| 128, one level up (`u-128-up1`)                |          21.3 |  21.3 |      67 | 11.8 |             0.55 |     3.5 M |         120 |               1 026 ms |                381 |
| 256, own level (`r-256-a`)                     |          43.5 |  44.0 |     169 | 28.9 |             0.65 |    13.8 M |         103 |                        |              9 298 |

With 64 cells two levels up: no hole pixel while loading (117 samples) nor at rest, 0 m between shared edge vertices, the same 187 tiles selected and the same 120 in view.

Readings:

- The view is complete in 17.8 s instead of 56.1 s, for 8.9 MiB instead of 45.7. The link is no longer saturated. About 4 DEM tiles are fetched per level instead of 20 to 33.
- Most loads no longer wait for the network: the DEM tile is already in memory, brought by a sibling or by the level above (median time in a slot 74 ms). The 15 levels are still requested one after the other.
- The cost is the lighting. The shader derives the normal of each pixel from the elevation page: read two levels up, the page has the sample spacing of the grid, and the fine relief is visibly softer than today, where the page is four times finer than the grid. Compare [today](terrain-tests/T20-cold-start/mars-64-own-level.png) and [two levels up](terrain-tests/T20-cold-start/mars-64-two-levels-up.png). The 128-cell variant was not looked at.
- Limits of this test: the switch is global to the pyramid, so the height of the camera is also read two levels up, which a real change would not do; and it is one view.

### 3.12 One DEM tile loaded once for every grid drawing a part of it

The change, in terrain-core and spacexr-rendering (uncommitted): a DEM tile of 256 cells is drawn by one grid of 256 cells, or by 16 grids of 64 cells, each drawing one part of it at the resolution of the DEM. `cubeDemPyramid` takes the cells of the grids (`tileCells`) and reads the size of the DEM tiles from `elevation.json`; `levelsPerDemTile` gives the number of levels the grids of one DEM tile span. Nothing else had to change for the reuse: the DEM cache (`TilePyramid`) and the elevation pages on the GPU were already keyed by DEM tile, so a DEM tile is fetched, decoded and uploaded once whatever the number of grids reading it. The depth of the terrain is the deepest DEM level of the dataset plus those levels; the camera height reads the deepest DEM tiles. Mars and the Moon carry the same change, and the runtime refuses grids other than those the DEM was loaded for.

Same Jezero view, same shaped link (250 ms, 0.7 MiB/s), [`shared-dem-tiles.txt`](terrain-tests/T20-cold-start/shared-dem-tiles.txt):

| Run                                                   |        view s | Fetches |  MiB | Holes at rest | Selected |
| ----------------------------------------------------- | ------------: | ------: | ---: | ------------: | -------: |
| Mars, 64 cells, before (`r-64-a`, `r-64-b`)           |          56.1 |     282 | 45.7 |             0 |      187 |
| Mars, 64 cells, shared DEM tiles (`s-64-a`, `s-64-b`) | 17.0 and 18.3 |      51 |  8.9 |             0 |      187 |
| Mars, 256 cells, before (`r-256-a`)                   |          43.5 |     169 | 28.9 |               |          |
| Mars, 256 cells, after (`s-256-a`)                    |          43.8 |     168 | 28.7 |               |          |
| Moon ground view, 64 cells, after (`s-moon-ground-b`) |          18.1 |      50 |  9.4 |               |      169 |

- At 64 cells the view is complete about three times sooner, for a fifth of the bytes. At 256 cells nothing changes, as expected: one grid already drew one whole DEM tile.
- The Moon ground view fetched 296 DEM tiles (55.5 MiB) before, on the real link; it now fetches 50. Its earlier time, 128.6 s, was measured on a slower real link and is not comparable; 18.1 s is on the shaped link.
- The hole counter of the Moon ground view (about 55 000 pixels before and after) counts the sky above its horizon.
- Below the deepest DEM level the lighting of a grid follows the DEM tile it draws: softer than before at the intermediate levels, where each grid used to read a DEM tile four times finer than itself; identical at the deepest level.

### 3.13 Stepwise DEM descent: deeper levels drawn with the DEM in memory

The change, in 3d-tiles-core and spacexr-rendering (uncommitted): the descent loads the DEM level after level down to `dem.stepwiseMaxLOD` of `terrain-config.json` (5, URL `stepwise`). Deeper, a terrain tile whose DEM tile is not in memory is ready at once, drawn with the deepest DEM tile in memory above it: the engine reports it to the runtime as a `provisional` content. The runtime refines through it like any ready tile, so the gate of section 4.3 costs one frame per level instead of one load. It asks for the tile's own DEM tile (a reload, as for `invalidate`) only once the tile is a leaf of the cut, and swaps it in between two frames; a tile the descent goes through never loads its own DEM tile.

Failures first, in the order met:

1. **The cut went too deep** (`t-step5-a`, `t-step5-b`): 202 tiles at rest instead of 187, LOD 15 in view, 55 fetches. A provisional tile kept the bounding volume its resolver prepared from the deepest ancestor with recorded quadrant ranges, several levels up: far too large, so its screen-space error was overstated. With `stepwise=3` the same cause made the cut oscillate (`t-step3-a`: 1 877 frames, 280 617 loads queued, 38.3 s). Cause removed: a provisional tile reports the height range of its own area in the DEM tile it draws, which bounds what it draws.
2. **Cracks while loading** (`v-holes-1` to `-3`): dark lines along tile edges for about one second near the end, 8 to 40 hole pixels per sample, never at rest. Every instance had its elevation page. The cut chose which side of an edge gives its heights by the level of the DEM tile serving each tile (`areaOf`), not the one it reads: a provisional tile next to a loaded tile of the same level read its edge from its ancestor, its neighbour from its own DEM tile. Cause removed: the cut compares the level of the DEM tile each tile actually reads; both sides then read the coarser one (`w-holes-1` to `-3`: 0 samples with holes out of 293).

Results, same shaped link (250 ms, 0.7 MiB/s), [`stepwise-dem.txt`](terrain-tests/T20-cold-start/stepwise-dem.txt):

| Run                                                    |        view s | Fetches |  MiB | Holes while loading | Holes at rest | Selected |
| ------------------------------------------------------ | ------------: | ------: | ---: | ------------------: | ------------: | -------: |
| Mars Jezero, every level (`x-step14-a`, `stepwise=14`) |          17.1 |      51 |  8.9 |                     |               |      187 |
| Mars Jezero, `stepwise=5` (`x-step5-a`, `x-step5-b`)   | 13.0 and 12.9 |      46 |  8.1 |                   0 |             0 |      187 |
| Mars Jezero, `stepwise=3` (`x-step3-a`)                |          12.5 |      45 |  7.9 |                     |               |      187 |
| Moon ground view, every level (`x-moon-step14`)        |          18.8 |      53 | 10.0 |                     |               |      169 |
| Moon ground view, `stepwise=5` (`x-moon-step5`)        |          14.7 |      43 |  8.3 |                     |               |      169 |

- The cut at rest is the one of every level: 187 tiles, 120 in view, down to LOD 14 on Jezero; 0 m between shared edge vertices at rest.
- The view is now close to its byte floor: 8.1 MiB at 0.7 MiB/s is 11.6 s, against 13.0 s. What remains is the bytes of the tiles of the cut.
- On Jezero, terrain LOD 0 to 7 (DEM 0 to 5) still descend level by level and are displayed by 7.4 s; LOD 8 to 14 then appear between 8.3 and 10.7 s, provisional, and the tiles of the cut swap to their own DEM until 13.8 s. Part of that time is provisional activations waiting for a load slot behind fetches (LOD 11: requested at 9.10 s, ready at 10.62 s, for a load of 0 ms): they go through the same scheduler of 12 slots.
- The hole counter of the Moon ground view still counts its sky (about 55 000 pixels, before and after).

### 3.14 Junctions joined in the shader, neighbours up to two levels apart

The change, in terrain-core, 3d-tiles-core and spacexr-rendering (uncommitted): runtime-selected tiles of the GPU engine all draw one regular grid; the vertex shader moves each edge vertex of the fine tile that its coarser neighbour does not have onto the neighbour's edge, for a neighbour up to 3 levels coarser. `quadtreeBalance.maxLevelDifference` lets the runtime leave that many levels between neighbours; the Moon and Mars use 2 (`selection.maxNeighborLevelDifference`, URL `levels`).

Failures first, in the order met:

1. **Earth stayed at the stepwise depth** (seen by the user, then in the page): the Earth adapter answered every refresh itself, keeping the handle, for its imagery invalidation. A provisional tile was then marked fresh and never loaded its own DEM tile: the relief stayed at the precision of a level-5 ancestor. Cause removed: the engine says which handles are provisional (`ITerrainEngine.isProvisional`), and the adapter forwards their reload to it, the new handle taking over the imagery page. In the relief view, 31 tiles down to LOD 12, 0 provisional at rest, the same cut as with the stepwise descent off.
2. **Jumps of four levels are still published** (`y-mars-l1`, `y-mars-l2`, `y-moon-l1`): the engine reported once a tile four levels finer than its neighbour, with `levels=1` as with `levels=2`. The balance allows such jumps while neighbours load (section 6). The shader joins at most 3 levels; the engine reduces the difference and the edge cracks. Not removed: it needs the published cut to never exceed `maxLevelDifference`.

Results, same shaped link (250 ms, 0.7 MiB/s), cold start then a zoom out and back in 12 s (Mars 1.5 to 300 km, the Moon 35 m to 50 km):

| Run                          | view s | Frames with holes on the path | Worst hole px | Holes at rest | Edge gap at rest |  Selected at rest |
| ---------------------------- | -----: | ----------------------------: | ------------: | ------------: | ---------------: | ----------------: |
| Mars Jezero, `levels=1`      |  14.10 |                      6 of 930 |           214 |             0 |              0 m | 187 (120 in view) |
| Mars Jezero, `levels=2`      |  13.33 |                      0 of 909 |             0 |             0 |              0 m | 187 (120 in view) |
| Moon ground view, `levels=1` |  19.69 |                      0 of 609 |             0 |             0 |              0 m | 169 (106 in view) |
| Moon ground view, `levels=2` |  19.68 |                      7 of 664 |        45 562 |             0 |              0 m | 169 (106 in view) |

- In view, the tiles the balance required fell from 120 to 65 on Mars and from 106 to 53 on the Moon.
- The hole counter of the Moon ground view counts its sky when the horizon enters the view; its 45 562 pixels are not established as holes.
- At rest in the browser on Jezero: 179 tiles instead of 187, no jump of two levels left.

## 4. The algorithm in pseudo code

File references are to [tile-runtime.ts](../node/packages/runtime/src/runtime/tile-runtime.ts) unless another file is named. The Moon and Mars compositions use `selectionStrategy: "active"`; the Earth composition uses `"base"` (section 4.12).

Vocabulary used below:

- **visible**: `spatial.isVisible(tile, camera)`, bounding sphere against the horizon and the frustum planes ([ecef.ts:157](../node/packages/runtime/src/spatial/ecef.ts#L157)).
- **active**: visible, or in the periphery (frustum planes moved outward by `frustumMargin`, 0.25 here), or a neighbour of a visible selected tile of the previous frame.
- **ready**: every content of the tile that can be presented is `Renderable`, `Ready` and has a handle (`isNodePresentationReady`, line 1296).
- **selected / desired**: in the cut of the frame. A selected tile is presented to the adapter if it is ready; a selected tile that is not ready draws nothing.
- **front** of a refined tile: for each child, the child itself if it has content, else the fronts of its children.

### 4.1 Who runs a frame, and when

[runtime-driver.ts](../../spacexr-rendering/packages/3d-tiles-babylon/src/runtime/runtime-driver.ts), `BabylonRuntimeDriver`:

```text
after each rendered frame (scene.onAfterRenderObservable):
    read the camera; if it changed: runtime.onCameraChanged(frame)          # cameraDirty = true
    if a runtime frame is still running: return                              # at most one at a time
    if not runtime.hasPendingWork: return                                    # a still camera costs nothing
    runtime.processFrame()                                                   # asynchronous, not awaited

runtime.hasPendingWork =                                                     # line 352
    refreshNeeded            # set by markDirty(): a load settled, a subtree arrived, requestFrame()
    or cameraDirty
    or a coarsening delay expired
```

Consequences. A runtime frame never starts by itself: it follows a load that settled or a camera move. The selection of a frame is computed for the camera of the previous rendered frame and presented one or more rendered frames later. Loads that settle while a frame runs set `refreshNeeded` again, so each settled load costs one more frame.

### 4.2 One frame

`performUpdate`, line 516:

```text
frame += 1; refreshNeeded = false
await hooks.beforeFrame
await applyRefreshes()                                   # swap reloaded contents (invalidate), usually nothing
selectedAtFrameStart = every node with selected == true
balanceRefinements = {}                                  # marks: tiles the 2:1 balance forces to refine
balanceHolds = {}                                        # tiles whose refinement waits for a neighbour

repeat (pass = 1, 2, ... at most 32):                    # MAX_BALANCE_PASSES, line 178
    desired = {}; requested = []
    replacementFrontNodes = {}; activeThisFrame = {}     # NOTE: cleared at every pass, see 4.7
    for every node: visible = false; active = false
    visit(root)                                          # 4.3
    if extendQuadtreeBalance(desired): continue          # 4.6: new marks, traverse again
    if not holdUnbalancedRefinements(desired): break     # 4.6: new holds, traverse again

updateVisibleTiles(desired)                              # 4.5: the neighbours of the next frame; asks one more frame when the set changed
await deactivatePipelineTilesOutsideWorkingSet()         # 4.7: cancel the load of every tile the LAST pass did not request

entering = desired tiles not yet selected, coarsest first
staying  = desired tiles already selected
for tile in entering, then staying: await activateNode(tile)       # 4.10: present ready contents
for tile in selected and not desired, deepest first: await deactivateNode(tile)   # hide
await sweepCache()                                       # 4.11
unbalanced = findImbalances(desired)                     # reported, not corrected
emit "frame"; hooks.afterFrame; instrumentation.publish()
```

### 4.3 The traversal of the active strategy

`visit(node)`, line 976. It decides, for one tile, between three outcomes: ignore the subtree, select the tile (or what stands in for it), or descend.

```text
visit(node):
    if not updateActivity(node): return                  # 4.5: neither visible, in the periphery, nor a neighbour.
                                                         # The whole subtree is ignored, and so are its loads (4.7).
    touch node for the cache
    node.sse = spatial.screenSpaceError(node)            # geometricError / metres per pixel at the bounding sphere

    if node is implicit and its subtree is not Ready:
        requestImplicitSubtree(node, priority = sse)     # 4.8
        selectNode(node); return

    potential     = node has a content that can be presented (Unknown or Renderable)
    wasRefining   = node was refined in the previous frame
    threshold     = maxScreenSpaceError(depth) *
                    (wasRefining ? 1 - hysteresis                       # 0.8: coarsen later than refine
                                 : max(1, refinementThresholdScale()))  # raised while the camera moves fast
    balanceMarked = node address in balanceRefinements                  # 4.6
    held          = potential and node in balanceHolds                  # 4.6
    required      = sse > threshold
                    or (not potential and not obeysGeometricError(node))   # a tile with nothing to show always refines
                    or balanceMarked
    delayed       = isCoarseningDelayed(node, wasRefining, required)    # stays refined 300 ms after the last "required"
    wants         = not held and (required or delayed)
    if wants: materializeImplicitChildren(node)          # 4.8: creates the 4 child nodes, no load
    refine        = wants and node has children
                    and (node.visible or at least one child is active)  # outside the view: only into active children
    setRefinementState(node, refine)

    # ---- the tile is a leaf of the cut -------------------------------------------------------------
    if not refine:
        if potential and node is not ready:
            requestNodeContents(node, loadPriority(node))               # 4.7. priority: sse if visible, else sse * 0.25
            if stableReplacementCut and retainVisibleSelectedDescendants(node): return
                                                         # keep whatever was displayed below it at frame start,
                                                         # WITHOUT checking that it covers the tile (see 6)
            if not node.visible: return                  # outside the view: nothing is selected for this place
            if selectReadyCoverageAncestor(node.parent): return          # nearest ready ancestor stands in
        selectNode(node); return                         # ready: displayed. Not ready and nothing above: selected, draws nothing

    # ---- ADD refinement ----------------------------------------------------------------------------
    if node.refine == ADD:
        selectNode(node); for child: visit(child); return

    # ---- REPLACE refinement: the children replace the node only as a complete, ready set -----------
    floor = balanceMarked ? BALANCE_LOAD_PRIORITY : 0    # Number.MAX_SAFE_INTEGER, line 184
    ready = AND over ALL children of collectReplacementFront(child, floor)   # 4.4. No short circuit:
                                                                             # every child is requested together
    if ready:
        for child: visit(child)                          # only now can the next level be looked at
    else:
        if balanceMarked and stableReplacementCut and selectedDescendantsCover(node)
           and retainVisibleSelectedDescendants(node): return            # keep the finer tiles already displayed
        if not obeysGeometricError(node) and selectReadyCoverageAncestor(node): return
                                                         # the node itself if ready, else its nearest ready ancestor
        if stableReplacementCut and retainVisibleSelectedDescendants(node): return
        selectNode(node)                                 # nothing ready anywhere above: selected, draws nothing
```

The property that shapes the cold start is in the REPLACE branch: `visit(child)` is only reached when the whole visible front of `node` is ready. A child is requested by `collectReplacementFront` in the frame where its parent is first visited as a refining tile, and that frame only exists once the parent itself was reached through its own parent's ready front. **Level `L + 1` is requested only after every visible tile of the front at level `L` is ready.** There is no skipping of levels.

`selectNode(node)` (line 1460): `desired.add(node)`, touch, `requestNodeContents(node, loadPriority(node))`.

`selectReadyCoverageAncestor(start)` (line 1311): walks up from `start` and selects the first ready tile. Returns false when none is ready up to the root.

`retainVisibleSelectedDescendants(node)` (line 1390): for every tile selected at the start of the frame that is a descendant of `node` and still active: put it back in `desired`. Returns whether at least one was kept.

`selectedDescendantsCover(node)` (line 1370): recursive: every child is selected at frame start, or not visible, or is itself covered by its children.

### 4.4 The replacement front and the sibling preload

`collectReplacementFront(node, floor)`, line 1070. Returns whether `node` is ready to take part in the replacement of its parent, and requests what is missing.

```text
collectReplacementFront(node, floor):
    updateActivity(node)
    if not node.visible:
        if preloadSiblings or node.active: preloadSibling(node)          # loads it in the background
        return true                                                      # a child outside the view never blocks
    touch; node.sse = screenSpaceError(node)
    priority = max(node.sse, floor)
    if node is implicit and its subtree is not Ready:
        requestImplicitSubtree(node, priority); return false
    if node has presentable contents:
        replacementFrontNodes.add(node)                                  # protected from cache eviction
        requestNodeContents(node, priority)
        return every presentable content is Renderable and Ready
    if isSatisfiedEmpty(node): return true                               # known empty and under its threshold
    materializeImplicitChildren(node)                                    # a tile without content: its children are the front
    if node has no children: return true
    return AND over children of collectReplacementFront(child, floor)

preloadSibling(node):                                                    # line 1115
    touch; sse = screenSpaceError(node)
    priority = sse * PRELOAD_PRIORITY_SCALE                              # 0.25, line 181
    if node is implicit and its subtree is not Ready: requestImplicitSubtree(node, priority); return
    if node has presentable contents: requestNodeContents(node, priority)
```

With `preloadSiblings` (default true), every child outside the view of every refined tile is loaded, at every level of the descent. Its descendants are not, unless the child is itself active (4.5), in which case `visit(child)` goes on below it.

### 4.5 Activity: visible, periphery, neighbours

```text
updateActivity(node):                                                    # line 1336
    node.visible = spatial.isVisible(node.spatial, camera)
    node.active  = node.visible
                   or spatial.isInPeriphery(node.spatial, camera)        # frustum planes moved out by frustumMargin
                   or (preloadSiblings and isNeighbourOfVisible(node))
    return node.active

isNeighbourOfVisible(node):                                              # line 1346, quadtree-balance.ts:41
    for each of the 8 positions around node (4 edges, 4 corners), through the topology (cube faces included):
        n = the tile at that position, at the level of node
        if n, or any ancestor of n, is in visibleTiles: return true      # visibleTiles: visible selected tiles of the PREVIOUS frame
    return false

updateVisibleTiles(desired):                                             # line 1352, end of each frame
    visibleTiles = addresses of the desired tiles that are visible
    if the set changed: requestFrame()                                   # one more frame
```

An active tile outside the view is traversed by `visit` like a visible one: it refines by its own screen-space error, into the children that are active, and it is selected once ready (it stays selected when it leaves the view). Because a child outside the view never blocks its parent's front (`return true` above), the descent through active tiles outside the view is **not gated by readiness**: every level of the ring that the previous frame's visible cut touches is requested as soon as the visible cut reaches that level.

### 4.6 The quadtree balance: marks and holds

[quadtree-balance.ts](../node/packages/runtime/src/runtime/quadtree-balance.ts).

```text
extendQuadtreeBalance(desired):                                          # line 1225; quadtreeBalanceRefinements, quadtree-balance.ts:97
    for each VISIBLE tile T of desired, of level L >= 2:
        for each of its 4 edge neighbours N at level L:
            for each ancestor A of N at level L - 2 or coarser, deepest first:
                if A already marked: stop                                # its ancestors were marked with it
                mark A in balanceRefinements
    return whether a mark was added                                      # true: the frame traverses again

# In visit, a marked tile is "required": it refines whatever its screen-space error,
# and its children load at BALANCE_LOAD_PRIORITY, above every screen-space error.

findImbalances(desired):                                                 # line 1244; quadtreeImbalances, quadtree-balance.ts:67
    for each VISIBLE tile T of desired:
        for each edge neighbour N of T at its level:
            if an ancestor of N two levels up or more is in desired (visible): report (fine = T, coarseLod = level of that ancestor)

holdUnbalancedRefinements(desired):                                      # line 1271
    refinedAtFrameStart = every ancestor of a tile selected at frame start
    for each (fine, coarseLod) of findImbalances(desired):
        for ancestor A of fine, from its parent upward:
            if level(A) < coarseLod: stop
            if level(A) > coarseLod + 1 or A is not ready: continue
            if A in refinedAtFrameStart: stop                            # a refinement already displayed is never undone
            add A to balanceHolds; stop
    return whether a hold was added                                      # true: the frame traverses again

# In visit, a held tile does not refine in this pass: it is selected as a leaf and its subtree is not traversed.
# balanceHolds is emptied at the start of every frame, so pass 1 of every frame refines the tile again.
```

Tiles outside the view take no part: neither marks nor imbalances look at a desired tile that is not visible.

### 4.7 Requests, the scheduler, cancellation

```text
requestNodeContents(node, priority):                                     # line 1471
    if node has no contents: return
    activeThisFrame.add(node)                                            # "requested in this pass"
    if node.selectionState != Active:
        node.selectionState = Active; node.activationId += 1; emit "tile-activated"; entering = true
    if a content is Queued: followQueuedPriority(key, priority)          # the highest priority asked in this frame
    requestPipelineActivation(node, priority, entering)

requestPipelineActivation(node, priority, entering):                     # line 1525
    pending = presentable contents that are Idle, Failed or Cancelled, with attempts < maxLoadAttempts (3)
    if pending is empty and not entering: return
    mark pending as Queued
    added = scheduler.enqueue("activation:" + node.id, priority, run = activatePipelineTile)
    if not added: restore the statuses                                   # an activation of this tile is queued or running

PriorityScheduler (priority-scheduler.ts):
    enqueue(key, priority, run):
        if key is running: return false
        if key is queued: update its priority; return false
        add to the queue; pump(); return true
    pump():
        while running < concurrency (12 here) and the queue is not empty:
            next = highest priority, oldest first on a tie               # sorts the whole queue each time
            start next.run(signal); when it settles: pump()
    cancel(key): drop it from the queue, or abort its signal if it runs

deactivatePipelineTilesOutsideWorkingSet():                              # line 1903, once per frame, after the passes
    for every node with selectionState == Active and not in activeThisFrame:
        node.activationId += 1; node.selectionState = Inactive
        scheduler.cancel("activation:" + node.id)                        # dropped from the queue, or aborted while running
        every Queued content of the node becomes Idle
        adapter.activation.deactivate(...); emit "tile-deactivated"
```

`activeThisFrame` is emptied at the start of every pass (4.2), so only the last pass of a frame decides which loads survive. A tile requested by pass 1 and not reached by the last pass is queued and then cancelled in the same frame.

The scheduled task, `activatePipelineTile` (line 1556):

```text
activatePipelineTile(node, pending, priority, signal):
    for content in pending: attempts += 1; status = Preparing
    await adapter.activation.activate({ tile, pendingContents, priority, signal, readiness })
          or the abort of the signal, whichever comes first              # an aborted activation frees its slot at once
    wait until every pending content is settled through readiness

readiness.ready(contentId, result):
    ignored if the signal is aborted or node.activationId changed
    acceptContentResult(node, content, result)                           # line 1985:
        handle, cost
        node.contentHeights = result.tileHeightRange
        if result.tileBoundingVolume: refineTileBoundingVolume(node)     # the spatial state now comes from the measured heights
        refreshImplicitChildBounds(node)                                 # children already created get the quadrant ranges of this DEM
    status = Ready; markDirty()                                          # asks for a frame
readiness.failed: status = Failed; markDirty()       # retried by a later request, up to 3 attempts
readiness.cancelled: attempts -= 1; status = Cancelled; markDirty()
```

### 4.8 Implicit tiles: subtrees, children, bounds

```text
requestImplicitSubtree(node, priority):                                  # line 2576
    enqueue "subtree:..." in the same scheduler; DenseImplicitSubtreeLoader answers at once (no network)
    when it settles: availability known, applyImplicitContents(node) creates the content descriptors, markDirty()

materializeImplicitChildren(node):                                       # line 2660
    needs the subtree of node to be Ready; does it once
    for each of the 4 children available in the subtree:
        a child at a subtree boundary (every subtreeLevels = 4 levels) gets a new subtree, not loaded yet
        source = createImplicitTileSource(child)                         # asks the resolver for the bounding volume
        createNode(child)                                                # contents are created only when its subtree is Ready
```

A tile at a subtree boundary costs one extra frame: its first visit only requests its subtree. With `subtreeLevels: 4` that is one extra frame every 4 levels, in addition to the frame per level.

The bounding volume of a child comes from the resolver of the cube source ([grid-source.ts:245](../../terrain-core/packages/terrain-tileset/src/grid-source.ts#L245)): the height range recorded by the DEM of its parent for its quadrant (`ChildHeightRanges`), or else the range of the deepest ancestor that has one, or else 0. The range is exact only once the parent's DEM is loaded; `refreshImplicitChildBounds` corrects children created earlier.

### 4.9 Activation in the adapter and the DEM

[gpu-terrain-engine.ts:279](../../spacexr-rendering/packages/3d-tiles-babylon/src/terrain/gpu/gpu-terrain-engine.ts#L279), `GpuTerrainEngine.activate`:

```text
activate(context):
    identity = address of the tile (face, lod, x, y)
    heights = await pyramid.tileHeights(identity, signal)                # DemPyramid -> RasterPyramid -> TilePyramid
        the DEM tile serving the address: the DEM tile AT THE SAME ADDRESS down to the depth of the dataset there,
        else the deepest ancestor that exists (a sub-area of it, no fetch if it is in memory)
        fetch the PNG (main thread), decode it in a worker, keep the stitched grid of 257 x 257 heights
        record the height range of its 4 quadrants for the 4 children
    build the pick patch (8 x 8 cells sampled from the DEM)
    pyramid.retain(identity)
    readiness.ready(handle, tileBoundingVolume from the measured minimum and maximum)
```

One terrain tile of 64 cells asks for one DEM tile of 256 cells at its own address: 257 x 257 heights for a grid that reads 65 x 65 of them. The terrain goes two levels deeper than the DEM (`maxLOD = deepest + log2(256 / 64)`), where it reads sub-areas of the deepest DEM tile.

A request aborted by the runtime does not abort its fetch at once: the DEM pyramid keeps a load nobody waits for during `abortDelayMilliseconds` (500), and a new request for the same tile within that time takes it over.

### 4.10 Presentation and the drawn cut

```text
activateNode(node):                                                      # line 2119
    if already selected and no new ready content: return
    resolve metadata; adapter.presentation.present(ready contents); node.selected = true
deactivateNode(node): adapter.presentation.hide(...); node.selected = false
```

`GpuTerrainEngine.present` marks the handle presented and sets `dirty`; before the next render `rebuild` computes the instances ([gpu-terrain-engine.ts:494](../../spacexr-rendering/packages/3d-tiles-babylon/src/terrain/gpu/gpu-terrain-engine.ts#L494)):

```text
rebuild():
    terrain = addresses of the presented handles
    if geometrySelection == "runtime" (Moon, Earth):
        instances = cut.connectTerrain(terrain)                          # one instance per presented tile, nothing added, nothing balanced
    else (Mars):
        instances = cut.update(terrain + coverFill(terrain), imagery)    # the engine completes the cover of the body with coarse tiles,
                                                                         # splits by imagery, and balances its own leaves 2:1
    for each instance:
        coarserEdges = edges whose neighbour leaf is coarser (by any number of levels)
        finerEdges   = edges whose neighbour leaves are finer
        edgeTerrain[edge], cornerTerrain[corner] = the coarsest tile touching: its DEM gives the heights there
        elevation page of each of those DEM tiles: elevations.acquire(demTile)
            undefined when the DEM tile is not in memory or the texture array is full
            then: the tile's own page; and if that is missing too: no page (layer -1)
    one instanced grid per mask of coarser edges: the finer tile drops every other vertex on such an edge (one level of difference)
```

In the vertex shader an instance without a page reads a height of 0 (`if (reference.w < 0.0) return 0.0`).

### 4.11 Cache

`sweepCache` runs at the end of every frame (line 2841): contents not selected, not attached, not on a replacement front and unused for 60 s (or over the budgets) are released; subtree payloads likewise; implicit branches whose tiles are all unused are pruned. It took no part in the cold start measured here: nothing was evicted before the view was complete.

### 4.12 The base strategy (Earth)

`visitBase`, line 629. Same decision per tile, with these differences:

```text
visitBase(node):
    if an ancestor of node is already in desired (REPLACE): return
    node.visible = node.active = isVisible(node)
    if not visible:
        preloadBasePeriphery(node); return                               # line 691: if in the periphery, load it AND recurse
                                                                         # into its descendants down to the threshold; never selected
    if node has presentable contents:
        replacementFrontNodes.add(node)
        requestNodeContents(node, sse)                                   # EVERY visible tile on the way down is requested,
                                                                         # refined or not: the whole hierarchy above the cut loads
    if subtree not Ready: request it; selectBaseCoverage(node); return
    required, delayed as in 4.3 (no hold)
    if not refining: selectBaseCoverage(node); return
    if ADD: select if ready; visit children; return
    ready = AND over ALL children of collectBaseReplacementFront(child, floor = node.sse)
                                                                         # line 730: unlike 4.4, a child OUTSIDE the view
                                                                         # is requested at max(its sse, floor) and DOES block the front
    if not ready: selectBaseCoverage(node, retainRefinedCoverage = true); return
    for child: visitBase(child)

after visitBase(root):
    if a cold branch would replace displayed detail: retainBaseCut()     # keep the previous cut as a whole
    closeBaseQuadtreeCut()                                               # line 833: refine ready coarse neighbours until every edge is
                                                                         # within one level; a new tile that cannot be admitted waits and
                                                                         # what was displayed in its place stays
    protectBaseCoverageAncestors()                                       # line 960: request and protect EVERY ancestor of every desired tile
```

So the base strategy loads, for a view: every visible tile of every level above the cut, every sibling of a refined tile whether visible or not (and waits for it), the periphery down to the threshold, and the support tiles of the balance. It publishes a tile only when it is ready and its edges are within one level, and leaves a place empty until then ("No ready coverage exists during bootstrap", line 830).

## 5. Every rule that asks for a load

What each rule requested in the measured view (shaped link, `p-baseline-a`, 282 fetches, 45.7 MiB; tiles from `mars-1500-b`). A tile is counted under the rule that first requested it.

| Rule                                                  | Code                                                                                    | What it asks for                                                                                 |                  Tiles |                            Fetches |        MiB | What became of the fetches                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------: | ---------------------------------: | ---------: | ------------------------------------------------------------------------------------- |
| Replacement front of a refined tile, children in view | `visit` > `collectReplacementFront`, lines 1043 and 1100                                | Every child in view of every refined tile, level after level                                     |                    200 |                                153 |       24.1 | 80 final in view, 67 displayed then replaced, 6 never displayed                       |
| Neighbours of visible tiles                           | `updateActivity` > `isNeighbourOfVisible`, line 1346, then `preloadSibling` and `visit` | Tiles outside the view touching a visible tile of the previous frame, refined by their own error |                    452 |                                 97 |       15.9 | 57 never displayed, 29 final outside the view, 8 displayed then replaced, 3 cancelled |
| Sibling preload                                       | `collectReplacementFront` > `preloadSibling`, line 1078                                 | Every child outside the view of a refined tile, not otherwise active                             |                     70 |                                 20 |        3.8 | 16 never displayed, 4 displayed then replaced                                         |
| Periphery                                             | `isInPeriphery`, frustum margin 0.25                                                    | Tiles outside the view within the margin                                                         |                     16 |                                 11 |        1.6 | 9 final outside the view, 2 other                                                     |
| Balance marks                                         | `extendQuadtreeBalance`, line 1225                                                      | Children of a coarse neighbour of a visible tile, at the highest priority                        | 120 of the 200 in view |                      counted above |            | Same tiles as the front; the rule changes their priority and forces refinements       |
| Balance holds                                         | `holdUnbalancedRefinements`, line 1271                                                  | Nothing; cancels what pass 1 requested under the held tile                                       |                        |                                    |            | The churn of 7.1                                                                      |
| Unready leaf, coverage ancestor                       | `visit` line 1024, `selectNode`, `selectReadyCoverageAncestor`                          | The tile itself                                                                                  |                      0 |                                  0 |          0 | Not exercised by a cold start                                                         |
| Implicit subtrees                                     | `requestImplicitSubtree`, line 2576                                                     | Availability of a subtree, every 4 levels                                                        |           176 subtrees |                                  0 |          0 | No network (dense loader); one frame each                                             |
| Camera height                                         | `datasetHeightAt`, `babylon-mars/src/tile-service.ts`                                   | The 6 faces at LOD 0 and the deepest DEM tile under the camera                                   |                        |                                  7 |            | Outside the runtime scheduler                                                         |
| Cover of the body, Mars composition only              | `GpuTerrainEngine.coverFill`, line 621                                                  | A DEM tile for every place the cut leaves empty                                                  |                        | 1 (73 when the neighbours are off) | 0.1 (11.7) | Outside the runtime scheduler: no priority, no cancellation                           |

The base strategy adds, in place of the first four rows: every visible tile above the cut (`visitBase`, line 649), every sibling of a refined tile in view or not, which the front waits for (`collectBaseReplacementFront`, line 730), the periphery down to the threshold (`preloadBasePeriphery`, line 691), every ancestor of every desired tile (`protectBaseCoverageAncestors`, line 960), and the support tiles of the balance (`refineBaseQuadtreeCut`, line 881). Measured on the same view by switching the strategy of the Mars runtime in the page: 329 tiles, all loaded, 140 never displayed.

### What the numbers point at, by size

These are readings of the measurements, not changes that were tried.

1. **The bytes per tile** (3.6). The view at rest needs 11.7 MiB in 80 DEM tiles because each grid of 64 cells downloads 256 cells. The geometry reads one height in sixteen; the lighting of the Moon and Mars reads them all, since the fragment shader derives the normal of each pixel from the elevation page. According to the user the 64 cells are a drift from a rule made for imagery, and the intended grid has the dimension of the DEM tile. Setting 256 cells removes 37 % of the bytes and 22 % of the time (3.10); the 15 levels of the descent remain, and become the largest share of what is downloaded.
2. **The levels of the descent** (29 % of the bytes, and the 15 sequential round trips). A level is requested only when the level above is displayed, and the bounding volume of a child comes from the DEM of its parent (4.8): the serial descent and the height ranges are tied together.
3. **The tiles outside the view** (47 % of the bytes; 31 % never displayed). They compete with the view on a saturated link, and they are requested without waiting: the ring at a level is requested as soon as the view reaches that level, while the view itself waits for the level above.
4. **The slots and the connections** (7.2), 5 % here.
5. **The churn of the holds** (7.1), a few seconds here, more frames and aborted loads than time.

## 6. Holes and cracks: what the code allows

Measured facts first, then the paths of the code that can leave a hole or a crack, with what these runs showed for each. None of the persistent defects the question describes was reproduced on the two views measured: a view where they remain at rest would settle which path is at work.

### 6.1 During the cold start

**Measured, Moon at ground level.** From the first tiles drawn until LOD 4 is displayed, the lower half of the image is the clear colour (49 % of the sampled pixels). The cut then holds 4 to 5 tiles of LOD 1 and 2. The tile containing the camera is selected and presented during the whole hole: the runtime did not leave that place without a tile.

**Inference, not verified.** The camera stands 1.5 m above the ground computed from the deepest DEM. A grid of LOD 1 has cells of about 21 km: its surface does not pass 1.5 m under the camera, and where it passes above, the rays looking down meet nothing. The hole closes when a level fine enough puts the surface back under the camera. Comparing the height of the LOD 1 to 4 grids at the camera position with the camera height would confirm or reject this.

**Measured, Mars at 676 m.** No hole at any time. The GPU engine of the Mars composition completes the cover itself and the camera is higher above the ground.

**Code.** Before any tile is ready, `visit` selects the unready tile and nothing is drawn (lines 1030 and 1066): 2.5 s here.

In both cases the duration of the defect is the duration of the cold start of section 3: the hole is the same minute seen from the ground.

### 6.2 A place the camera of the frame did not see

- A tile outside the view that is not ready is not selected, and nothing stands in for it (line 1027).
- A refined tile is replaced as soon as its children **in view** are ready (line 1077: a child outside the view returns `true`). A child outside the view that is not loaded leaves its place empty in the cut.
- The camera of a frame is the camera of the previous rendered frame, and the cut is presented later still (4.1).

With `geometrySelection: "runtime"` (Moon, Earth) the engine draws exactly the presented tiles; with the Mars composition it fills the cover with coarse tiles. So on the Moon and on Earth a place entering the view shows the clear colour until a tile of the ring is ready there. **Measured:** 0 hole pixel while turning at 0.7 rad/s on the Moon view, once loaded: the ring was loaded. Not measured: a turn during loading, or a faster move.

### 6.3 Retained descendants that do not cover their tile

When a tile must be displayed and is not ready, `retainVisibleSelectedDescendants` keeps the descendants displayed at the start of the frame (lines 1025 and 1065). Only the branch of the balance checks first that they cover the tile (`selectedDescendantsCover`, line 1056). On the two other paths, a tile whose displayed descendants cover only part of it leaves the rest empty. This needs a coarser tile that is not ready while finer ones are displayed, as when zooming out after an eviction. **Not exercised by these runs.**

### 6.4 A drawn tile without its elevation page

An instance whose DEM tile is not in memory, or which gets no layer because the texture array is full, is drawn with a height of 0 ([elevation-pages.ts:104](../../spacexr-rendering/packages/3d-tiles-babylon/src/terrain/gpu/elevation-pages.ts#L104), `if (reference.w < 0.0) return 0.0` in the vertex shader). On a body whose ground is far from the reference surface (2.1 km under it at Jezero) the tile is then a slab far from its neighbours. `present` reloads a DEM tile that left the cache, asynchronously (gpu-terrain-engine.ts:372). **Not observed in these runs.**

### 6.5 Edges

- The junction geometry joins two tiles **one level apart**: the finer tile drops every other vertex of the edge (`runtimeGridTopology`). An edge two levels apart or more is a crack.
- The balance only looks at tiles in view: `extendQuadtreeBalance` and `findImbalances` skip a desired tile that is not visible (lines 1230 and 1249). Active tiles outside the view are selected and drawn all the same. An edge between a tile in view and a drawn tile outside it can be two levels apart, is not reported in `unbalanced`, and is on screen as soon as the camera turns.
- A refinement already displayed is never held (line 1285): when a coarse neighbour comes next to it, the edge stays two levels apart until the children of the neighbour load, and is reported.
- The heights of an edge come from the DEM of the coarsest tile touching it; when that page cannot be acquired the instance falls back to its own DEM for that edge (gpu-terrain-engine.ts:576), and the two sides then read two DEM levels.

**Measured:** 0 m between shared vertices in view, at rest and while turning, on both bodies; 7.1 m on an edge outside the view on Mars while turning; no frame with an edge two levels apart between visible tiles. The probe does not test edges during the cold start itself.

### 6.6 Level drops

While turning on the Moon, 23 tiles in view and drawn were replaced by an ancestor in 15 frames (3 on Mars). This is a pop of detail, not a hole.

## 7. Faults found while measuring

### 7.1 Loads queued and cancelled at every frame under a balance hold

`activeThisFrame` is emptied at the start of every pass (line 568), and `balanceHolds` at the start of every frame (line 563). When pass 1 refines a tile, requests the children it lacks, and a later pass of the same frame holds that tile (4.6), the last pass does not reach those children: `deactivatePipelineTilesOutsideWorkingSet` drops their loads from the queue, or aborts them if they had started. The next frame begins without holds and does it again. The abort runs synchronously after the passes, before any promise of the load can settle, so a load under a tile held at every frame cannot complete, even when it needs no fetch.

Measured: 1 903 activations queued for 738 tiles (run `b`), 370 aborted while running, 1 060 dropped from the queue; four tiles queued 144 times (194 in run `a`), 264 to 304 times with `preloadSiblings` off; 175 frames of 518 hold a refinement. With the balance off: 756 activations for 756 tiles, 18 aborted. On the path of 3.3 it costs 2.5 s of 64.8 s; two tiles needing no fetch took 6.4 s to become ready. Aborted activations also abort 11 to 13 fetches per run, when no new request takes them over within the abort delay of the DEM pyramid.

### 7.2 Twelve load slots over six connections

The bucket answers the browser in HTTP/1.1, and a browser opens 6 connections to such a host. With 12 slots, half of the running loads wait inside the browser: 1.8 s (median) before a request is sent, and a request lasts 3.3 s. With 6 slots: 0.24 s and 1.8 s. The order of the scheduler stops at the slot: among requests handed to the browser there is no priority, and a load that has started is not preempted by a more urgent one. On this link, which is limited by its bandwidth, the total changes by 5 % (60.1 s against 63 s). A host answering in HTTP/2 or HTTP/3 would not have this limit; none was measured.

### 7.3 The Mars composition draws a cut that is not the cut of the runtime

`createMarsRuntime` does not pass `geometrySelection: "runtime"` to the GPU engine, as the Moon and Earth compositions do. The engine then completes the cover with coarse tiles (`coverFill`), splits tiles by imagery and balances its own leaves: 411 instances drawn for 187 selected tiles at rest, and DEM tiles fetched outside the runtime scheduler (73 fetches, 11.7 MiB, once the neighbours of the runtime no longer load them first). It is also why Mars shows no hole during loading where the Moon does.

This is an oversight, not a design: the user states that the two bodies are meant to run the same engine. `mars-runtime.ts` and `moon-runtime.ts` are the same file under two names, and differ by these two lines only (their `tile-service.ts` and configuration are identical). Mars was created as a copy on 2026-11-15 (`184ad28`); the Moon received `geometrySelection: "runtime"` on 2026-11-20 (`10d453f`, "cube terrain on the runtime instanced path") and Mars was not updated.

Corrected on 2026-11-29 in the working tree of `spacexr-rendering` (`packages/babylon-mars/src/mars-runtime.ts`, the two lines of the Moon; not committed). The two files are now identical apart from the names. Measured after the correction, 64 cells, shaped link: the same 282 fetches and 45.7 MiB, 187 instances for 187 selected tiles instead of 411, the complete visible cut at 56.1 s instead of 63.6 s (the complete cut still at 66.6 s), no hole pixel while loading or at rest, 0 m between shared edge vertices.

What it means for this document. Sections 3.1 to 3.9 were measured before the correction. The loads of the runtime do not depend on the option (1 fetch of 282 came from the engine), so the accounting of tiles, fetches and bytes stands; the time to the visible cut is 7.5 s shorter after it, and the instance counts quoted there are those of the older engine path. Section 3.10 was measured after the correction.

### 7.4 A frame every 300 ms at rest when a tile is refined by the balance alone

Measured with 256 cells: after the cut is complete, 386 frames in 120 s, one every 310 ms (median), with no load, no hold and no change of the selection. The interval is `coarseningDelayMilliseconds`. Not seen with the balance off, nor in the runs with 64 cells, which go idle.

Reading of the code, not verified by a test: the marks of the balance are emptied at the start of each frame, so pass 1 finds a tile refined only by the balance "no longer required" and starts its coarsening delay (`isCoarseningDelayed`, line 1171), which schedules a frame at its expiry (`nextCoarseningAt`, read by `hasPendingWork`); pass 2 marks the tile again, which clears the delay. The next frame starts a new one.

## 8. Limits of this analysis

- One view per body, one window size, a camera at rest for every timing. Imagery was off: the imagery runtime adds its own loads on the same link and was not measured. WebGL only.
- No earlier commit was measured, so the regression is not dated: this document says where the time goes today, not which change brought it.
- The base strategy was measured by switching the strategy of the Mars runtime in the page, with the Mars adapter. The Earth composition (Web Mercator, its own adapter, `manual` driver) was not run: its example exposes no handle for the probe.
- The shaped link is a model: a fixed delay per request and one queue of bytes at a fixed rate. It reproduces the real runs within 5 %, on this link only. Why the real link carries 0.65 MiB/s, and drifted down to 0.34 during the session, was not investigated: the public development address of the bucket and the connection of the machine cannot be told apart from here.
- The Moon runs coincided with the slowest state of the real link; only their holes and edges are used.
- The cause given for the Moon hole (6.1) is an inference.
- The analysis reads the dataset through `elevation.json`, as the code does, and not through `manifest.json` of the revision, which it did not consult until after section 3.11. The manifest gives, for each published tile, its source, its coverage and its minimum and maximum heights. Under the measured view the sources are MOLA (levels 0 to 4), CTX 20 m (5 to 10) and HiRISE 1 m (11 to 14). On the cube a tile of level 14 has a sample spacing of about 1.27 m, so the 1 m of HiRISE is slightly under-sampled at the deepest published level; level 15 (about 0.64 m) is not published. The terrain levels 15 and 16 of the 64-cell grid are interpolations of level 14, not data.
- The probe adds time to the frames it measures and reads private fields of the runtime; it must follow the code if those are renamed.
- `docs/terrain-test-log.md` is now a three line pointer in this repository, so no entry was added there.

## 9. How to reproduce

Scripts are in [terrain-tests/T20-cold-start](terrain-tests/T20-cold-start/): `probe.js` (page side), `run.mjs` (headless Chrome through the DevTools protocol, Node 22), `analyze.mjs`, `churn.mjs`, `compare.mjs`, `proxy.mjs`, `chain2.sh` (the batch of variants).

```bash
# The example must be running: npm run dev --prefix ../spacexr-rendering/examples/babylon-mars   (port 5177)
node run.mjs --url "http://localhost:5177/?lat=18.488057&lon=77.403449&pitch=65&imagery=none&radius=1500" --out run.json
node analyze.mjs run.json          # sections A to I
node churn.mjs run.json            # loads queued again, fetches by fate
node compare.mjs a.json b.json     # one line per run

# Options of run.mjs: --heavy (which method requested each tile), --holes (hole pixels while loading),
# --shots <folder>, --variant nopreload|nobalance|noperiphery|conc6|base|demup2 (comma separated; demupN: N levels up),
# --integrity <path of terrain-bench/page-probe.js> [--integrity-path '{"turn":0.7}' --integrity-seconds 8]

# The same link for every run: tiles fetched once from the bucket, then served from disk.
node proxy.mjs --upstream https://<host of the bucket> --port 8899 --latency 250 --mibps 0.7
# then open the example with &dataset=http://127.0.0.1:8899/<path of the revision>/
```

The raw JSON of each run (1 to 10 MB) was not kept in the repository; the text reports are.
