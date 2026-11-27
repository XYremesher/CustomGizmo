// Procedural "Island Level" generator - a few Presets buttons (see the
// ISLE/ISLE-2/RIVER buttons in the HTML, each calling generateIslandLevel
// with a different seed/mode below). Plain classic script, same shared-
// scope convention as voxel_texturing.js: reads/writes `voxels`,
// `voxelColors`, `voxelTexSlot`, `voxelBlockType`, `colorByVoxel` and calls
// `rebuildAssembly()`/`recenterCamera()`/`showToast()`, all defined
// elsewhere in the page, with no prefix needed.
//
// Shape: a roughly circular island with noise-driven rolling hills, a
// lake basin, a river trench, a cave tunnel hollowed into the tallest
// hill, and a single water plane that reads as both the lake's surface and
// the open ocean around the island's shore (one flat disc at sea level -
// land above it occludes it normally, so it only shows through where the
// terrain dips below that line). EVERY voxel placed gets an explicit
// assignment - 'soil' (grass-capped where exposed to open air, dirt
// everywhere else - see getBlockTypeTexWeights in voxel_texturing.js) for
// ordinary ground, a direct Sand paint for lake/river beds, a direct Rock
// paint for the cave's tunnel lining - never left at the default per-voxel
// hash colour.

function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Grid-height whose TOP SURFACE the water sits at - shared by the lake,
// the river and the open ocean around the island, so land and water meet
// at a consistent, single sea level instead of each feature inventing its
// own depth. The lake/river beds can still dip below this (down to a
// closed floor at y=0 - see naturalHeightAt below) for actual depth; this
// constant is just where the WATER SURFACE itself reads as being.
const WATER_LEVEL = 1;

// A flat, translucent disc at sea level, sized to reach well past the
// island's shore - this single plane is what reads as BOTH the lake's
// water and the surrounding ocean. Land taller than WATER_LEVEL simply
// occludes it from the camera's view (ordinary depth-tested rendering),
// so it doesn't need to be shaped to the coastline at all; it only needs
// to be big enough that its edge never shows within view. Tracked at
// module scope so regenerating the island (or clearing the scene /
// loading an unrelated preset - see the calls to this in the main script)
// replaces/removes the old one instead of leaving a stray plane floating
// from a previous generation.
let islandWaterPlane = null;
function removeIslandWaterPlane() {
    if (!islandWaterPlane) return;
    scene.remove(islandWaterPlane);
    islandWaterPlane.geometry.dispose();
    islandWaterPlane.material.dispose();
    islandWaterPlane = null;
}
function addIslandWaterPlane(islandRadius) {
    removeIslandWaterPlane();
    const worldRadius = (islandRadius + 6) * cubeSize; // reaches past the shore on every side
    const geo = new THREE.CircleGeometry(worldRadius, 48);
    const mat = new THREE.MeshStandardMaterial({
        color: 0x2a6f97, transparent: true, opacity: 0.68,
        roughness: 0.15, metalness: 0.1, side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(geo, mat);
    plane.rotation.x = -Math.PI / 2;
    // Half a voxel (cubeSize/2) below the WATER_LEVEL voxel's top surface -
    // i.e. at that voxel's own centre height - per request, lower than the
    // "flush with the rim's top face" level this started at.
    plane.position.set(0, WATER_LEVEL * cubeSize, 0);
    scene.add(plane);
    islandWaterPlane = plane;
}

// opts: { seed, riverMode, R }
//   seed      - any integer; same seed -> same island (hills/jitter/cave
//               placement are all seeded, so "a few versions" just means a
//               few fixed seeds, picked via the Presets buttons below).
//   riverMode - 'fromLake' (default): a winding trench from the lake's
//               edge out to open water, as before.
//             - 'throughMiddle': the river crosses the WHOLE island, bank
//               to bank through roughly the centre, independent of the
//               lake (the two may or may not happen to meet).
//   R         - island footprint radius (grid units, x/z run -R..R).
function generateIslandLevel(opts) {
    opts = opts || {};
    const seed = opts.seed !== undefined ? opts.seed : 20240521;
    const riverMode = opts.riverMode || 'fromLake';
    const R = opts.R || 9;

    voxels.clear();
    voxelColors.clear();
    voxelTexSlot.clear();
    voxelBlockType.clear();

    const rng = mulberry32(seed);

    // ---- Height map: radial island falloff + layered sine "hills" + a touch of jitter ----
    const heightAt = new Map();
    function computeHeight(x, z) {
        const dist = Math.sqrt(x * x + z * z);
        const edge = Math.max(0, Math.min(1, (R - dist) / 2.5)); // solid out to R-2.5, tapers to the rim
        const hills = 1.6 * Math.sin(x * 0.5 + 1.3) * Math.cos(z * 0.42 + 0.7)
                    + 1.0 * Math.sin(x * 0.33 - 0.6) * Math.cos(z * 0.5 + 2.1)
                    + 0.6 * Math.sin((x + z) * 0.28 + 0.4);
        const jitter = (rng() - 0.5) * 0.6;
        return Math.max(0, Math.round((WATER_LEVEL + 1.2 + hills + jitter) * edge));
    }
    for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) heightAt.set(`${x},${z}`, computeHeight(x, z));
    // Snapshot BEFORE any carving: tells the placement loop below apart a
    // column that was always open ocean (no land there at all - leave it
    // empty) from one that WAS solid land before the lake/river dug into
    // it (must still get at least a floor voxel, even if carving brought
    // its height down to 0 - otherwise that spot has nothing placed in it
    // whatsoever, reading as a bottomless hole straight through the island
    // rather than a basin/bed with a closed bottom).
    const naturalHeightAt = new Map(heightAt);

    // ---- Lake: a circular basin, rim flush with WATER_LEVEL, deepening toward the centre ----
    const lakeCenter = { x: -Math.round(R * 0.22), z: Math.round(R * 0.22) };
    const lakeRadius = Math.max(2, R * 0.3);
    const lakeKeys = new Set();
    for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) {
        const key = `${x},${z}`;
        if (!heightAt.has(key)) continue;
        const dx = x - lakeCenter.x, dz = z - lakeCenter.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > lakeRadius) continue;
        lakeKeys.add(key);
        const depth = lakeRadius - d; // 0 at the rim, lakeRadius at the centre
        heightAt.set(key, Math.max(0, WATER_LEVEL - Math.round(depth * 0.6)));
    }

    // ---- River: a winding trench, bed flush with the lake's own floor so both read as one body of water ----
    const riverKeys = new Set();
    const riverBedHeight = Math.max(0, WATER_LEVEL - 1);
    if (riverMode === 'throughMiddle') {
        let rx = -R - 3, rz = (rng() - 0.5) * R * 0.6; // starts just outside the western shore, near the centre row
        const baseAngle = 0; // eastward, bank to bank
        for (let step = 0; step < Math.ceil((2 * R + 8) / 1.1); step++) {
            const ix = Math.round(rx), iz = Math.round(rz);
            riverKeys.add(`${ix},${iz}`);
            riverKeys.add(`${ix},${iz + 1}`); // 2-wide channel
            const angle = baseAngle + Math.sin(step * 0.5 + seed * 0.001) * 0.45;
            rx += Math.cos(angle) * 1.15;
            rz += Math.sin(angle) * 1.15;
            if (rx > R + 3) break;
        }
    } else {
        let rx = lakeCenter.x + lakeRadius, rz = lakeCenter.z;
        const baseAngle = 0.25; // roughly +X, wandering
        for (let step = 0; step < 20; step++) {
            const ix = Math.round(rx), iz = Math.round(rz);
            riverKeys.add(`${ix},${iz}`);
            riverKeys.add(`${ix},${iz + 1}`); // 2-wide channel
            const angle = baseAngle + Math.sin(step * 0.55) * 0.6;
            rx += Math.cos(angle) * 1.15;
            rz += Math.sin(angle) * 1.15;
            if (Math.sqrt(rx * rx + rz * rz) > R + 3) break;
        }
    }
    riverKeys.forEach(key => {
        if (!heightAt.has(key) || lakeKeys.has(key)) return;
        heightAt.set(key, riverBedHeight);
    });

    // ---- Cave: hollow a 2-tall tunnel into the tallest hill, away from the lake/river ----
    let hillKey = null, hillH = -1;
    heightAt.forEach((h, key) => {
        if (lakeKeys.has(key) || riverKeys.has(key)) return;
        if (h > hillH) { hillH = h; hillKey = key; }
    });
    const [hillX, hillZ] = hillKey.split(',').map(Number);
    const tunnelZ = hillZ;
    const tunnelXStart = hillX - 4, tunnelXEnd = hillX + 1;
    // Guarantee enough rock overhead along the whole tunnel run so it reads
    // as a proper hollowed-out cave rather than an open-topped trench.
    for (let x = tunnelXStart - 1; x <= tunnelXEnd + 1; x++) {
        for (let dz = -1; dz <= 1; dz++) {
            const key = `${x},${tunnelZ + dz}`;
            if (heightAt.has(key) && !lakeKeys.has(key) && !riverKeys.has(key)) {
                heightAt.set(key, Math.max(heightAt.get(key), 5));
            }
        }
    }
    const caveFloorY = 1, caveCeilY = 2; // the tunnel occupies y=1 and y=2
    const caveTunnelKeys = new Set();   // voxels deliberately NOT placed (the passage itself)
    const caveWallKeys = new Set();     // voxels that ARE placed but painted Rock (floor/ceiling/side walls)
    for (let x = tunnelXStart; x <= tunnelXEnd; x++) {
        caveTunnelKeys.add(`${x},${caveFloorY},${tunnelZ}`);
        caveTunnelKeys.add(`${x},${caveCeilY},${tunnelZ}`);
        caveWallKeys.add(`${x},${caveFloorY - 1},${tunnelZ}`);
        caveWallKeys.add(`${x},${caveCeilY + 1},${tunnelZ}`);
        caveWallKeys.add(`${x},${caveFloorY},${tunnelZ - 1}`); caveWallKeys.add(`${x},${caveCeilY},${tunnelZ - 1}`);
        caveWallKeys.add(`${x},${caveFloorY},${tunnelZ + 1}`); caveWallKeys.add(`${x},${caveCeilY},${tunnelZ + 1}`);
    }
    // The far end gets a back wall (rock) so the tunnel reads as a proper
    // cave rather than a pass-through; the near end (tunnelXStart) is left
    // open - that's the entrance, breaching the hillside on purpose.
    caveWallKeys.add(`${tunnelXEnd + 1},${caveFloorY},${tunnelZ}`);
    caveWallKeys.add(`${tunnelXEnd + 1},${caveCeilY},${tunnelZ}`);

    // ---- Place every voxel, with an explicit block-type/paint assignment ----
    for (let x = -R; x <= R; x++) {
        for (let z = -R; z <= R; z++) {
            const colKey = `${x},${z}`;
            const h = heightAt.get(colKey);
            const wasLand = naturalHeightAt.get(colKey) > 0;
            if (!wasLand && h <= 0) continue; // genuinely beyond the island's rim - no voxel at all
            const isWet = lakeKeys.has(colKey) || riverKeys.has(colKey);
            for (let y = 0; y <= h; y++) {
                const vKey = `${x},${y},${z}`;
                if (caveTunnelKeys.has(vKey)) continue; // hollowed-out passage - nothing placed here
                voxels.set(vKey, true);
                if (caveWallKeys.has(vKey)) {
                    voxelTexSlot.set(vKey, STONE_SLOT); // cave lining: Rock
                } else if (isWet) {
                    voxelTexSlot.set(vKey, SAND_SLOT); // lake shore / riverbed: Sand
                } else {
                    voxelBlockType.set(vKey, 'soil'); // ordinary ground: Soil
                }
            }
        }
    }

    bevelRadius = 0.3;
    document.getElementById('radius-slider').value = bevelRadius;
    elRadiusVal.textContent = bevelRadius.toFixed(2);
    colorByVoxel = true;
    document.getElementById('voxel-color-toggle').checked = true;
    rebuildAssembly();
    recenterCamera();
    addIslandWaterPlane(R);
    showToast('Island level generated - hills, lake, river, cave and open water!');
}

// "Archipelago" terrain - a second, separate preset from generateIslandLevel
// above (own button - see the ARCHI preset in the HTML): a much WIDER main
// landmass, woven with distinct FLAT plateaus rather than rolling hills
// everywhere, surrounded by several smaller satellite islands scattered in
// the open water around it. Also carries its own cave - dug into the
// tallest hill on the FAR (west, -X) side of the main landmass, i.e.
// "behind" it as seen from the default spawn camera, which starts out
// looking at the origin from positive X/Z - plus a paved Rock path from
// the island's centre out to the cave mouth, same idea as
// generateIslandLevel's cave but reached by a visible road instead of
// just being somewhere you might stumble into.
//
// opts: { seed, R } - R is the MAIN landmass radius (grid units); satellite
// islands are placed well outside it automatically, scaled off the same R.
function generateArchipelagoLevel(opts) {
    opts = opts || {};
    const seed = opts.seed !== undefined ? opts.seed : 4242;
    const R = opts.R || 17; // wide - nearly double generateIslandLevel's default R=9

    voxels.clear();
    voxelColors.clear();
    voxelTexSlot.clear();
    voxelBlockType.clear();

    const rng = mulberry32(seed);

    // Broad, low-frequency mask (independent of the hill noise below) that
    // marks out patches of the main landmass as flat plains instead of
    // rolling hills - wherever it clears the threshold, height comes from a
    // single flat formula with no hill terms at all, so the WHOLE patch
    // shares one elevation (tapered only by the island's own shoreline
    // falloff), rather than just having its peaks clipped.
    const PLATEAU_THRESHOLD = 0.5;
    function plateauMask(x, z) {
        return Math.sin(x * 0.1 + 3.1) * Math.cos(z * 0.12 - 2.4) + Math.sin((x - z) * 0.065 + 1.0) * 0.55;
    }
    function mainLandHeight(x, z) {
        const dist = Math.sqrt(x * x + z * z);
        const edge = Math.max(0, Math.min(1, (R - dist) / 3.5));
        if (edge <= 0) return 0;
        if (plateauMask(x, z) > PLATEAU_THRESHOLD) {
            return Math.max(0, Math.round((WATER_LEVEL + 2) * edge));
        }
        const hills = 1.7 * Math.sin(x * 0.4 + 1.1) * Math.cos(z * 0.33 + 0.6)
                    + 1.0 * Math.sin(x * 0.24 - 0.5) * Math.cos(z * 0.38 + 2.0)
                    + 0.5 * Math.sin((x + z) * 0.2 + 0.4);
        const jitter = (rng() - 0.5) * 0.5;
        return Math.max(0, Math.round((WATER_LEVEL + 1.3 + hills + jitter) * edge));
    }

    const heightAt = new Map();
    for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) heightAt.set(`${x},${z}`, mainLandHeight(x, z));

    // Satellite islands: small separate landmasses scattered in a ring
    // clear of the main shore (gap of open water in between), each its own
    // little hill so they don't all read as identical stamps. Written
    // straight into the SAME heightAt map - the placement loop below walks
    // every key the map holds, not a fixed -R..R box, so these reach the
    // scene without needing their own separate pass.
    const NUM_SATELLITE_ISLANDS = 6;
    for (let i = 0; i < NUM_SATELLITE_ISLANDS; i++) {
        const angle = (i / NUM_SATELLITE_ISLANDS) * Math.PI * 2 + rng() * 0.5;
        const ringDist = R + 6 + rng() * 7; // clear water gap past the main shore
        const cx = Math.round(Math.cos(angle) * ringDist), cz = Math.round(Math.sin(angle) * ringDist);
        const ir = 2 + Math.floor(rng() * 3); // island radius 2-4
        for (let dx = -ir - 1; dx <= ir + 1; dx++) {
            for (let dz = -ir - 1; dz <= ir + 1; dz++) {
                const d = Math.sqrt(dx * dx + dz * dz);
                if (d > ir) continue;
                const localEdge = Math.min(1, Math.max(0, (ir - d) / 1.5));
                const bump = 0.8 * Math.sin((cx + dx) * 0.6 + (cz + dz) * 0.5 + i * 2.1);
                const h = Math.max(0, Math.round((WATER_LEVEL + 1 + bump) * localEdge));
                if (h <= 0) continue;
                const key = `${cx + dx},${cz + dz}`;
                heightAt.set(key, Math.max(heightAt.get(key) || 0, h));
            }
        }
    }

    // ---- Cave: hollow a 2-tall tunnel into the tallest hill on the far
    // (west) side of the main landmass, well clear of the satellite
    // islands (which all sit beyond +6 of R, so x > -R*0.25 safely
    // excludes them). Same recipe as generateIslandLevel's cave: guarantee
    // rock overhead along the run, hollow floor/ceiling y=1/2, Rock-paint
    // the walls. Unlike that one, the open MOUTH is on the east end
    // (tunnelXEnd, facing the island's centre) rather than the west, since
    // that's the side the path below actually reaches - the west end gets
    // an explicit back wall instead. ----
    let hillKey = null, hillH = -1;
    heightAt.forEach((h, key) => {
        const [hx] = key.split(',').map(Number);
        if (hx > -R * 0.25) return; // only the far/"behind" side qualifies
        if (h > hillH) { hillH = h; hillKey = key; }
    });
    const [hillX, hillZ] = hillKey.split(',').map(Number);
    const tunnelZ = hillZ;
    // tunnelXStart (west, far from centre) is the BACK of the cave;
    // tunnelXEnd (east, toward centre) is the MOUTH - the side the path
    // below actually reaches, so it has to be the one left open.
    const tunnelXStart = hillX - 4, tunnelXEnd = hillX + 1;
    for (let x = tunnelXStart - 1; x <= tunnelXEnd + 1; x++) {
        for (let dz = -1; dz <= 1; dz++) {
            const key = `${x},${tunnelZ + dz}`;
            heightAt.set(key, Math.max(heightAt.get(key) || 0, 5));
        }
    }
    const caveFloorY = 1, caveCeilY = 2; // the tunnel occupies y=1 and y=2
    const caveTunnelKeys = new Set();    // voxels deliberately NOT placed (the passage itself)
    const caveWallKeys = new Set();      // voxels that ARE placed but painted Rock (floor/ceiling/side walls)
    // Passage runs one column PAST tunnelXEnd too, so the mouth definitely
    // breaches all the way through the boosted hill mass above regardless
    // of that column's own height, instead of leaving a thin roof plug.
    for (let x = tunnelXStart; x <= tunnelXEnd + 1; x++) {
        caveTunnelKeys.add(`${x},${caveFloorY},${tunnelZ}`);
        caveTunnelKeys.add(`${x},${caveCeilY},${tunnelZ}`);
    }
    for (let x = tunnelXStart; x <= tunnelXEnd; x++) {
        caveWallKeys.add(`${x},${caveFloorY - 1},${tunnelZ}`);
        caveWallKeys.add(`${x},${caveCeilY + 1},${tunnelZ}`);
        caveWallKeys.add(`${x},${caveFloorY},${tunnelZ - 1}`); caveWallKeys.add(`${x},${caveCeilY},${tunnelZ - 1}`);
        caveWallKeys.add(`${x},${caveFloorY},${tunnelZ + 1}`); caveWallKeys.add(`${x},${caveCeilY},${tunnelZ + 1}`);
    }
    // The far (west) end gets a back wall so the tunnel reads as a proper
    // cave rather than a pass-through; the near (east) end at
    // tunnelXEnd/+1 is left open on purpose - that's the mouth the path
    // below leads to.
    caveWallKeys.add(`${tunnelXStart - 1},${caveFloorY},${tunnelZ}`);
    caveWallKeys.add(`${tunnelXStart - 1},${caveCeilY},${tunnelZ}`);

    // ---- Path: a flattened, Rock-paved 3-wide strip from the island's
    // centre straight out to the cave mouth, so there's an actual road
    // leading there instead of the cave just existing somewhere in the
    // hills. Flattening (rather than just painting) the strip is what
    // makes it read as a walkable causeway cut through the terrain. Stops
    // two columns short of tunnelXEnd so it never overlaps the hollowed
    // mouth itself - overwriting those columns' height here would refill
    // the passage solid, sealing the entrance right back up.
    const pathKeys = new Set();
    const pathHeight = caveFloorY; // flush with the tunnel's own floor level
    for (let x = tunnelXEnd + 2; x <= 0; x++) {
        for (let dz = -1; dz <= 1; dz++) {
            const key = `${x},${tunnelZ + dz}`;
            pathKeys.add(key);
            heightAt.set(key, pathHeight);
        }
    }

    // ---- Place every voxel: Rock-paved on the path/cave walls, Sand near
    // the waterline (beach fringe, both on the main landmass's shore and
    // every satellite island's), Soil everywhere else ----
    let maxIslandDist = R;
    heightAt.forEach((h, colKey) => {
        if (h <= 0) return;
        const [x, z] = colKey.split(',').map(Number);
        maxIslandDist = Math.max(maxIslandDist, Math.sqrt(x * x + z * z));
        const isBeach = h <= WATER_LEVEL + 1;
        const isPathCol = pathKeys.has(colKey);
        for (let y = 0; y <= h; y++) {
            const vKey = `${x},${y},${z}`;
            if (caveTunnelKeys.has(vKey)) continue; // hollowed-out passage - nothing placed here
            voxels.set(vKey, true);
            if (caveWallKeys.has(vKey)) {
                voxelTexSlot.set(vKey, STONE_SLOT); // cave lining: Rock
            } else if (isPathCol && y === h) {
                voxelTexSlot.set(vKey, STONE_SLOT); // paved road surface: Rock
            } else if (isBeach) {
                voxelTexSlot.set(vKey, SAND_SLOT);
            } else {
                voxelBlockType.set(vKey, 'soil');
            }
        }
    });

    bevelRadius = 0.3;
    document.getElementById('radius-slider').value = bevelRadius;
    elRadiusVal.textContent = bevelRadius.toFixed(2);
    colorByVoxel = true;
    document.getElementById('voxel-color-toggle').checked = true;
    rebuildAssembly();
    recenterCamera();
    addIslandWaterPlane(maxIslandDist + 2);
    showToast('Archipelago generated - wide landmass, flats, islands, and a cave with a road leading to it!');
}
