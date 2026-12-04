// Live, in-game voxel-to-rounded-cube mesh builder for the 'local_voxel'
// level - ported from the standalone editor (voxel_roundcube_pro.html's
// rebuildAssembly() + voxel_texturing.js's triplanar material/block-type
// system), r128-classic-script -> r160 ES module, plus a genuinely
// INCREMENTAL removeVoxel() the editor never had.
//
// Why this exists: the old pipeline exported a baked GLB (see git history /
// VoxelLevels/level.glb) - that bake only carries a vertex-colour
// approximation, never the triplanar textures/block types, which is why
// textures "didn't come through". This module keeps the level as LIVE
// voxel data in the game itself (voxels/voxelBlockType/voxelTexSlot below),
// so the exact same triplanar material the editor previews is what the
// player actually sees, and the player can dig soil/rock blocks out of it
// at runtime.
//
// Dropped on purpose (editor-only authoring features the generated terrain
// never exercises - see Editor/IKRig/ProjectFiles's plan doc for the
// decision trail): vertex overrides/edit mode, per-edge/corner custom radii,
// wireframe/subdiv-point visualization, the modular-type colour palette
// (irrelevant once colorByVoxel is always true here - see below), mirror-
// plane symmetrize, and diffuseAcrossMesh's blendRadius>0 cross-voxel
// diffusion (the live level never turns this on; if it ever does, the
// incremental path below would need revisiting - flagged, not solved).
//
// Scale: generates directly at the GAME's native block size (cubeSize=3.0)
// rather than the editor's 2.0 + a post-hoc 1.5x scale on the whole baked
// mesh (VOXEL_LEVEL_SCALE) - bevelRadius is scaled by that same 1.5x so the
// bevel reads identically proportioned. This also means a raycast hit's
// world position already lines up with voxel grid coordinates with no
// extra unscale step.
//
// ---- Incremental digging, in one paragraph ----
// Every triangle this module emits is tagged with its OWNING voxel
// (triOwner). voxelToTriangles is the reverse index: voxel key -> the set
// of triangle "slots" it owns. Removing a voxel strips every triangle owned
// by it AND its 26 neighbours (a corner's classification - and therefore
// its geometry - can only change if one of the up to 8 voxels touching that
// corner changes, and the corner-walk only ever visits octants within
// Chebyshev-1 of the voxel whose corners are being walked; see the
// corner-walk below), then re-walks faces/edges/corners for just that
// 27-voxel set and re-emits fresh geometry - bounded cost, independent of
// how big the rest of the level is. A removed triangle's slot isn't
// compacted/renumbered (that would mean relocating OTHER, untouched
// triangles and fixing up every index that referenced them, including the
// position-grouping maps below - a lot of bookkeeping for no real benefit
// here): instead it's collapsed to a zero-area triangle (all 3 vertices
// pinned to one point) and its slot is pushed onto a free-list a later dig
// can reuse. GPU upload stays a plain "whole buffer changed, re-upload" per
// dig (`needsUpdate = true`) rather than tracked partial ranges - the part
// that actually hitches a frame is the JS recomputation (the editor's own
// rebuildAssembly has none of this incremental machinery and walks every
// voxel/edge/corner from scratch every call), not a `bufferSubData` memcpy
// of a few MB, so that's where the effort below actually goes.
//
// Every vertex this module emits is ALSO registered, by its rounded world
// position, into two running "position group" indexes (two different
// roundings, matching the editor's own two separate passes) - these are
// what let a dig only re-average normals/colours for the handful of
// positions actually touched (new vertices this dig added, or old ones a
// removed triangle took away) instead of the editor's own full-mesh
// re-grouping every single call.

import * as THREE from 'three';

// ============================================================
// Mesh parameters - module-level constants, not editor sliders. This file
// backs exactly one live level per game session, so singleton module state
// (rather than a class with fields) is the honest shape: there is never a
// second instance to keep separate.
// ============================================================
export let cubeSize = 3.0;
// 0.5 editor units × 1.5 (cubeSize 2.0→3.0 scale) = 0.75 world units.
// At bevelDetail=1 (no subdivision) the rounded look comes entirely from
// pushing vertices inward by this radius; a bigger radius = rounder edges
// without needing more triangles. ONE shared value for every voxel - a
// per-voxel random version was tried (hashed from grid coordinates) and
// reverted: the corner walk in walkVoxelList dedups cornerPts by
// distance < 0.0001, assuming every contributing voxel offsets by the
// SAME amount so matching corners land on the exact same point and
// collapse into one. Differing radii meant they no longer coincide -
// near-but-not-quite-duplicate points survived the dedup, and the
// fan/sort logic turned them into degenerate sliver triangles - a
// spiky, exploded-looking surface, confirmed live, not just theorized.
//
// 0.9 (1.35 world units, 90% of the half-width) looked nicer but left only
// cubeSize - 2*bevelRadius = 0.3 world units of FLAT face on a single
// exposed voxel - both grass placement (rejects anything whose normal
// tips past GRASS_MIN_UP, which a bevel this wide does almost everywhere
// except a tiny flat cap) and ledge-grab (wants a real flat vertical wall,
// not a sliver) need far more than that. A stacked pair still worked
// because the SHARED INTERIOR FACE between two solid voxels gets no bevel
// at all (hasVoxel sees a neighbour there, so that edge is never beveled),
// giving a full flat band only at the seam - which is exactly why a single
// exposed step read as unclimbable while two stacked ones didn't.
export let bevelRadius = 0.5 * 1.5;
// 1 = no subdivision at all: faces are flat quads, edges are single quads,
// corners are base polygons — zero projectToSDF calls, so removeVoxel's
// walkVoxelList cost is dominated by enumeration, not projection.
export let bevelDetail = 1;
const explodeFactor = 0; // editor-only visualization aid, always off in-game

let radiusFeatureCatalog = new Map();
let _walkOwnerFilter = null;

// Before an incremental re-walk: drop every feature the region owns. The walk
// recreates the ones that still exist from current geometry; the ones the
// edit destroyed must not linger, or their vertex keys can match new geometry
// at the same spot and drag it with a radius that belongs to nothing.
function dropRegionFeatures(regionKeys) {
    radiusFeatureCatalog.forEach((f, k) => { if (regionKeys.has(f.owner)) radiusFeatureCatalog.delete(k); });
}

// A corner/edge an edit creates has no radius of its own. Left at the default
// next to randomized neighbours, the vertices it shares with them follow THEIR
// transform while the rest stay put, and the bevel tears. So it takes the mean
// radius of the features it touches (a random one only if it touches none).
function inheritMissingRadii(regionKeys, nearKeys) {
    const byVert = new Map();
    radiusFeatureCatalog.forEach(f => {
        const r = radiusFeatureRadii.get(f.key);
        if (r === undefined || !nearKeys.has(f.owner)) return;
        f.vertexKeys.forEach(k => { const a = byVert.get(k); if (a) { a.s += r; a.n++; } else byVert.set(k, { s: r, n: 1 }); });
    });
    const range = getRadiusFeatureRange();
    radiusFeatureCatalog.forEach(f => {
        if (!regionKeys.has(f.owner) || radiusFeatureRadii.has(f.key)) return;
        let s = 0, n = 0;
        f.vertexKeys.forEach(k => { const a = byVert.get(k); if (a) { s += a.s / a.n; n++; } });
        radiusFeatureRadii.set(f.key, n ? s / n : range.min + Math.random() * (range.max - range.min));
    });
}
export const radiusFeatureRadii = new Map();

// Radius by PLACE instead of per feature: smooth noise over world position,
// between min and max, so some areas come out sharp and others round. Being a
// pure function it needs no storage and gives a dig, a streamed tile and a
// full build the same answer. While it is set, radiusFeatureRadii is unused.
let radiusRange = null;      // { min, max } in world units
let radiusSeed = 1;
export function setRadiusRange(min, max, seed) {
    radiusRange = min === undefined ? null : { min: Math.min(min, max), max: Math.max(min, max) };
    if (seed !== undefined) radiusSeed = seed | 0;
}
function lattice(x, y, z) {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(radiusSeed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const RADIUS_PATCH = 5;      // cubes across one sharp or round area
// Single cells that keep their own radius: "x,y,z" -> world units. Used for
// the holes things climb out of.
export const holeRadii = new Map();
function fieldRadius(p) {
    for (const [key, r] of holeRadii) {
        const [x, y, z] = key.split(',').map(Number);
        // The features of that cell's faces and rim, not its neighbours' far sides.
        const reach = cubeSize * 0.8;
        if (Math.abs(p.x - x * cubeSize) < reach && Math.abs(p.y - y * cubeSize) < reach
            && Math.abs(p.z - z * cubeSize) < reach) return r;
    }
    const s = cubeSize * RADIUS_PATCH;
    const f = [p.x / s, p.y / s, p.z / s], i = f.map(Math.floor);
    const [u, v, w] = f.map((q, k) => { const t = q - i[k]; return t * t * (3 - 2 * t); });
    const mix = (a, b, t) => a + (b - a) * t;
    const at = (dx, dy, dz) => lattice(i[0] + dx, i[1] + dy, i[2] + dz);
    const n = mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
                  mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
    // Averaged noise bunches around the middle; stretch it so both ends occur.
    const t = Math.min(1, Math.max(0, (n - 0.5) * 2.2 + 0.5));
    return radiusRange.min + (radiusRange.max - radiusRange.min) * t;
}

const _vk32 = new Float32Array(3);
function vertKey(x, y, z) {
    _vk32[0] = x; _vk32[1] = y; _vk32[2] = z;
    return `${_vk32[0].toFixed(4)},${_vk32[1].toFixed(4)},${_vk32[2].toFixed(4)}`;
}

// The largest bevel any edge can currently get, for code that must stay inside
// the mesh (the Island Cave water mask). holeRadii are not included: they are
// per-cell overrides for ambush holes, not a property of the terrain.
export function maxBevelRadius() {
    return radiusRange ? radiusRange.max : getRadiusFeatureRange().max;
}
function getRadiusFeatureRange() {
    return { min: Math.max(0.02, bevelRadius * 0.4), max: Math.min(cubeSize * 0.45, bevelRadius * 1.6) };
}

export function randomizeRadii() {
    const range = getRadiusFeatureRange();
    radiusFeatureCatalog.forEach(feature => {
        radiusFeatureRadii.set(feature.key, range.min + Math.random() * (range.max - range.min));
    });
    console.log(`randomizeRadii: ${radiusFeatureRadii.size} features set (catalog has ${radiusFeatureCatalog.size} features), range [${range.min.toFixed(3)}, ${range.max.toFixed(3)}], bevelRadius=${bevelRadius}`);
}

export function resetRadii() {
    radiusFeatureRadii.clear();
}

// regionKeys: only slots owned by these voxels move. nearKeys: only features
// owned by these voxels are evaluated - wide enough to include every feature
// that can share a vertex with the region, so the averages match a full build.
function applyRadiusFeatureTransform(regionKeys, nearKeys) {
    if (!radiusRange && radiusFeatureRadii.size === 0) return;
    const transformedPoints = new Map();
    let featuresApplied = 0;
    radiusFeatureCatalog.forEach(feature => {
        const radius = radiusRange ? fieldRadius(feature.center) : radiusFeatureRadii.get(feature.key);
        if (radius === undefined) return;
        if (nearKeys && !nearKeys.has(feature.owner)) return;
        featuresApplied++;
        const scale = radius / bevelRadius;
        feature.vertexKeys.forEach(key => {
            const coords = key.split(',').map(Number);
            const point = new THREE.Vector3(coords[0], coords[1], coords[2]);
            const offset = point.clone().sub(feature.center);
            if (feature.axis) {
                const ax = feature.axis.clone().normalize();
                const axial = ax.clone().multiplyScalar(offset.dot(ax));
                point.copy(feature.center).add(axial).add(offset.sub(axial).multiplyScalar(scale));
            } else {
                point.copy(feature.center).add(offset.multiplyScalar(scale));
            }
            // A vertex shared by several features takes their AVERAGE. "Last
            // feature wins" depended on catalog order, which an edit and a
            // full build don't share - so the same vertex landed in two places.
            const acc = transformedPoints.get(key);
            if (acc) { acc.p.add(point); acc.n++; } else transformedPoints.set(key, { p: point, n: 1 });
        });
    });
    transformedPoints.forEach(acc => { acc.p.divideScalar(acc.n); });
    let vertsTransformed = 0;
    for (let slot = 0; slot < triCount; slot++) {
        if (triOwner[slot] === null) continue;
        if (regionKeys && !regionKeys.has(triOwner[slot])) continue;
        for (let c = 0; c < 3; c++) {
            const idx = slot * 3 + c;
            const x = position[idx * 3], y = position[idx * 3 + 1], z = position[idx * 3 + 2];
            const key = vertKey(x, y, z);
            const acc = transformedPoints.get(key);
            if (acc) {
                const transformed = acc.p;
                const oldNK = normalKeyAt(idx), oldCK = colorKeyAt(idx);
                groupRemove(normalGroups, oldNK, idx);
                groupRemove(colorGroups, oldCK, idx);
                dirtyNormalKeys.add(oldNK);
                dirtyColorKeys.add(oldCK);

                position[idx * 3] = transformed.x;
                position[idx * 3 + 1] = transformed.y;
                position[idx * 3 + 2] = transformed.z;

                const newNK = normalKeyAt(idx), newCK = colorKeyAt(idx);
                groupAdd(normalGroups, newNK, idx);
                groupAdd(colorGroups, newCK, idx);
                dirtyNormalKeys.add(newNK);
                dirtyColorKeys.add(newCK);
                vertsTransformed++;
            }
        }
    }
    console.log(`radiusTransform: ${featuresApplied} features applied, ${transformedPoints.size} unique points, ${vertsTransformed} vertex slots re-grouped`);
}
const shapeInvertConfig = {
    corner: false, innerCorner: false, creaseCorner: false,
    concaveCorner: false, saddleConcaveCorner: false,
    complexSaddle: false, extrusionCorner: false,
    threeWay: false, edge: false, concaveEdge: true, face: false
};

// ============================================================
// Live voxel data - the single source of truth for this level's shape.
// Seeded once at build() time (see generateArchipelagoVoxelData below,
// ported from voxel_terrain_gen.js) and mutated in place by removeVoxel().
// ============================================================
export const voxels = new Map();          // "x,y,z" -> true
export const voxelBlockType = new Map();   // "x,y,z" -> 'soil' | undefined
export const voxelTexSlot = new Map();     // "x,y,z" -> slot index | undefined
const voxelColors = new Map();             // never populated by the archipelago generator - kept only so getVoxelColor matches the editor's fallback exactly

function defaultVoxelColor(x, y, z) {
    const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453) % 1;
    return new THREE.Color().setHSL(h, 0.65, 0.58);
}
function getVoxelColor(x, y, z) {
    const key = `${x},${y},${z}`;
    return voxelColors.get(key) || defaultVoxelColor(x, y, z);
}

function hasVoxel(x, y, z) { return voxels.has(`${x},${y},${z}`); }

// ============================================================
// Triplanar material + block-type texture weights, ported from
// voxel_texturing.js verbatim minus every DOM-wiring line (radio/file-input
// listeners, the tex-scale slider, randomPaintAllVoxels) - none of that is
// relevant to a runtime mesh, only to the editor's own sidebar.
// ============================================================
export const TEX_SLOT_COUNT = 6;
const TEX_SLOT_KINDS = ['grass', 'dirt', 'stone', 'wood', 'sand', 'brick'];
const GRASS_SLOT = TEX_SLOT_KINDS.indexOf('grass');
const DIRT_SLOT = TEX_SLOT_KINDS.indexOf('dirt');
export const STONE_SLOT = TEX_SLOT_KINDS.indexOf('stone');
export const SAND_SLOT = TEX_SLOT_KINDS.indexOf('sand');
const texturePalette = new Array(TEX_SLOT_COUNT).fill(null);

// Soil: grass on exposed upward faces, dirt elsewhere - see
// voxel_texturing.js's own comment for the full rationale, ported as-is.
// Soil exposed by digging (or freshly placed) starts as bare dirt and greens
// over time: 0 = dirt, 1 = grown. A voxel absent from this map is fully grown.
// Advanced by tickGrassGrowth, which rewrites only that voxel's tex weights.
export const grassGrowth = new Map();
// Cells just dug out or filled with sand: "x,y,z" -> age 0 .. 1. Sand surfaces
// in and just around such a cell start wet and smooth, then dry, and the wind
// ripples come back.
export const sandFresh = new Map();
function growthOf(key) { const g = grassGrowth.get(key); return g === undefined ? 1 : g * g * (3 - 2 * g); }

function getBlockTypeTexWeights(blockType, aboveFilled, normalY, growth = 1) {
    if (blockType === 'soil') {
        const grassW = aboveFilled ? 0 : Math.max(0, normalY) * growth;
        return [[GRASS_SLOT, grassW], [DIRT_SLOT, 1 - grassW]];
    }
    return null;
}

const blankTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
blankTexture.needsUpdate = true;

// Was a from-scratch ShaderMaterial (two hardcoded lights, hand-rolled
// diffuse) - looked fine but could never receive shadows, because nothing
// in a bare ShaderMaterial's fragment shader samples the shadow map; that
// machinery only exists in three's own lit-material templates. Rebuilt as
// a MeshStandardMaterial with the triplanar/6-slot-weight blend injected
// via onBeforeCompile instead - same pattern game_js.js's
// applyTriplanarGrass already uses for the terrain under this platform,
// just with multiple weighted slots instead of one. Everything three's
// own template already does (real scene lights, shadow receiving AND
// casting, tone mapping so a bright highlight rolls off instead of
// clipping to flat white) comes for free; onBeforeCompile only replaces
// how diffuseColor.rgb gets its value.
const _voxelTriUniforms = {
    tex0: { value: blankTexture }, tex1: { value: blankTexture }, tex2: { value: blankTexture },
    tex3: { value: blankTexture }, tex4: { value: blankTexture }, tex5: { value: blankTexture },
    hasTex0: { value: 0 }, hasTex1: { value: 0 }, hasTex2: { value: 0 },
    hasTex3: { value: 0 }, hasTex4: { value: 0 }, hasTex5: { value: 0 },
    texScale: { value: 0.5 },
};
export const triplanarMaterial = new THREE.MeshStandardMaterial({
    side: THREE.FrontSide,
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
});
export const cloudShadowUniforms = {
    cloudShadowEnabled: { value: 0 },
    cloudShadowNodes: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
    cloudShadowOrigin: { value: new THREE.Vector3() },
    cloudShadowDirection: { value: new THREE.Vector3(0, 1, 0) },
    cloudShadowCount: { value: 0 },
    cloudShadowScale: { value: 1 },
    cloudShadowStrength: { value: 0 }
};
// ---- Trail paint ----
// Ground that has been walked on: a faint, patchy wear along the middle of the
// top face of each trail column, joined to its neighbours. Whatever is under
// it still shows; the voxels themselves are untouched.
const TRAIL_W = 256, TRAIL_H = 64; // columns; wider than any loaded window
const trailPixels = new Uint8Array(TRAIL_W * TRAIL_H * 4);
const trailTexture = new THREE.DataTexture(trailPixels, TRAIL_W, TRAIL_H, THREE.RGBAFormat);
trailTexture.magFilter = trailTexture.minFilter = THREE.NearestFilter;
trailTexture.needsUpdate = true;
// Per column: r = how sandy the surroundings are, g = how rocky, b = how near
// soil is. Filtered, so
// the path changes character over a cube or so instead of at a line.
const trailKindPixels = new Uint8Array(TRAIL_W * TRAIL_H * 4);
const trailKindTexture = new THREE.DataTexture(trailKindPixels, TRAIL_W, TRAIL_H, THREE.RGBAFormat);
trailKindTexture.magFilter = trailKindTexture.minFilter = THREE.LinearFilter;
trailKindTexture.wrapS = trailKindTexture.wrapT = THREE.RepeatWrapping;
trailKindTexture.needsUpdate = true;
// The shader's value noise, read from a texture: one fetch where four sin()
// hashes were, and the ground asks for it dozens of times a pixel (measured on
// a phone: the ground shader alone held it under 60 fps). Same hash, so the
// look is the same; repeats every 256 noise cells, tens of units at the finest.
const noisePixels = new Uint8Array(256 * 256 * 4);
for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
        const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
        noisePixels[(y * 256 + x) * 4] = Math.round((h - Math.floor(h)) * 255);
    }
}
const noiseTexture = new THREE.DataTexture(noisePixels, 256, 256);
noiseTexture.magFilter = noiseTexture.minFilter = THREE.LinearFilter;
noiseTexture.wrapS = noiseTexture.wrapT = THREE.RepeatWrapping;
noiseTexture.needsUpdate = true;
// ---- Baked trail amount ----
// trailAmount() was the heaviest per-pixel cost in the ground shader: called
// 6 times per fragment, each doing ~8 texture reads.  Baked to a texture at
// setTrail time so the shader reads one fetch instead of computing on the fly.
const BAKE_PER_CELL = 4;
const BAKE_W = TRAIL_W * BAKE_PER_CELL; // 1024
const BAKE_H = TRAIL_H * BAKE_PER_CELL; // 256
const bakePixels = new Uint8Array(BAKE_W * BAKE_H * 4);
const trailBakeTexture = new THREE.DataTexture(bakePixels, BAKE_W, BAKE_H, THREE.RGBAFormat);
trailBakeTexture.magFilter = trailBakeTexture.minFilter = THREE.LinearFilter;
trailBakeTexture.wrapS = trailBakeTexture.wrapT = THREE.RepeatWrapping;
trailBakeTexture.needsUpdate = true;
function bakeTrailAmount(cs) {
    bakePixels.fill(0);
    if (!cs) { trailBakeTexture.needsUpdate = true; return; }
    const noiseAt = (x, y) => {
        x = ((Math.floor(x) % 256) + 256) % 256;
        y = ((Math.floor(y) % 256) + 256) % 256;
        return noisePixels[(y * 256 + x) * 4] / 255;
    };
    const noise = (px, pz) => {
        const ix = Math.floor(px), iz = Math.floor(pz);
        let fx = px - ix, fz = pz - iz;
        fx = fx * fx * (3 - 2 * fx);
        fz = fz * fz * (3 - 2 * fz);
        const a = noiseAt(ix, iz), b = noiseAt(ix + 1, iz);
        const c = noiseAt(ix, iz + 1), d = noiseAt(ix + 1, iz + 1);
        return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    };
    const tdata = (cx, cz) => {
        cx = ((cx % TRAIL_W) + TRAIL_W) % TRAIL_W;
        cz = ((cz % TRAIL_H) + TRAIL_H) % TRAIL_H;
        const o = (cz * TRAIL_W + cx) * 4;
        return { bits: trailPixels[o], y: trailPixels[o + 1],
            use: trailPixels[o + 2] / 255, on: trailPixels[o + 3] > 127 };
    };
    const half = u => 0.09 + 0.27 * u;
    const arm = (px, pz, cx, cz, dx, dz, use) => {
        const nb = tdata(cx + dx, cz + dz);
        const other = nb.on ? nb.use : use;
        const ex = dx * 0.5, ez = dz * 0.5;
        const dot1 = px * ex + pz * ez, dot2 = ex * ex + ez * ez;
        const s = Math.max(0, Math.min(1, dot1 / dot2));
        const mixed = use + s * ((use + other) * 0.5 - use);
        return Math.hypot(px - ex * s, pz - ez * s) / half(mixed);
    };
    const ss = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    for (let tz = 0; tz < BAKE_H; tz++) {
        for (let tx = 0; tx < BAKE_W; tx++) {
            const wx = (tx + 0.5) / BAKE_PER_CELL * cs;
            const wz = (tz + 0.5) / BAKE_PER_CELL * cs;
            // Quick skip: no trail within one cell of here
            const rawCx = Math.round(wx / cs), rawCz = Math.round(wz / cs);
            let near = false;
            for (let dx = -1; dx <= 1 && !near; dx++)
                for (let dz = -1; dz <= 1 && !near; dz++)
                    if (tdata(rawCx + dx, rawCz + dz).on) near = true;
            if (!near) continue;
            const gx = wx / cs + 0.34 * (noise(wx * 0.38, wz * 0.38) - 0.5);
            const gz = wz / cs + 0.34 * (noise(wz * 0.38 + 19, wx * 0.38 + 19) - 0.5);
            const cx = Math.round(gx), cz = Math.round(gz);
            const t = tdata(cx, cz);
            if (!t.on) continue;
            const bits = t.bits, px = gx - cx, pz = gz - cz;
            let d;
            if (bits === 5 || bits === 6 || bits === 9 || bits === 10) {
                const corX = (bits & 1) ? 0.5 : -0.5;
                const corZ = (bits & 4) ? 0.5 : -0.5;
                d = Math.abs(Math.hypot(px - corX, pz - corZ) - 0.5) / half(t.use);
            } else {
                d = Math.hypot(px, pz) / half(t.use);
                if (bits & 1) d = Math.min(d, arm(px, pz, cx, cz, 1, 0, t.use));
                if (bits & 2) d = Math.min(d, arm(px, pz, cx, cz, -1, 0, t.use));
                if (bits & 4) d = Math.min(d, arm(px, pz, cx, cz, 0, 1, t.use));
                if (bits & 8) d = Math.min(d, arm(px, pz, cx, cz, 0, -1, t.use));
            }
            d += 0.5 * (noise(wx * 2.3, wz * 2.3) - 0.5) + 0.25 * (noise(wx * 0.8 + 3, wz * 0.8 + 3) - 0.5);
            const amount = 1 - ss(0.6, 1.25, d);
            if (amount > 0) bakePixels[(tz * BAKE_W + tx) * 4] = Math.round(Math.min(1, amount) * 255);
        }
    }
    trailBakeTexture.needsUpdate = true;
    let nz = 0; for (let i = 0; i < bakePixels.length; i += 4) if (bakePixels[i]) nz++;
    console.log('[trailBake]', nz, 'of', BAKE_W * BAKE_H, 'texels non-zero');
}
// ---- Baked bump maps (soil lumps + sand ripples) ----
// soilHeight gradient + sandRipple gradient cost 20 noise reads per pixel.
// Baked to a tileable RGBA texture at load: RG = soil slope * 0.42,
// BA = sand ripple slope * 0.055. Tiles every 32 world units.
const BUMP_TILE = 32, BUMP_RES = 256, BUMP_SCALE = 96;
const bumpPixels = new Uint8Array(BUMP_RES * BUMP_RES * 4);
const bumpBakeTexture = new THREE.DataTexture(bumpPixels, BUMP_RES, BUMP_RES, THREE.RGBAFormat);
bumpBakeTexture.magFilter = bumpBakeTexture.minFilter = THREE.LinearFilter;
bumpBakeTexture.wrapS = bumpBakeTexture.wrapT = THREE.RepeatWrapping;
bumpBakeTexture.needsUpdate = true;
(function bakeBumpMaps() {
    const noiseAt = (x, y) => {
        x = ((Math.floor(x) % 256) + 256) % 256;
        y = ((Math.floor(y) % 256) + 256) % 256;
        return noisePixels[(y * 256 + x) * 4] / 255;
    };
    const ns = (px, pz) => {
        const ix = Math.floor(px), iz = Math.floor(pz);
        let fx = px - ix, fz = pz - iz;
        fx = fx * fx * (3 - 2 * fx);
        fz = fz * fz * (3 - 2 * fz);
        const a = noiseAt(ix, iz), b = noiseAt(ix + 1, iz);
        const c = noiseAt(ix, iz + 1), d = noiseAt(ix + 1, iz + 1);
        return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    };
    const soilH = (wx, wz) =>
        ns(wx * 0.85 + 5, wz * 0.85 + 5) + 0.45 * ns(wx * 2.4 + 9, wz * 2.4 + 9) + 0.18 * ns(wx * 6, wz * 6);
    const sandR = (wx, wz) => {
        const warp = ns(wx * 0.32, wz * 0.32) * 5 + ns(wx * 1.05, wz * 1.05) * 1.3;
        const t = (wx * 0.86 + wz * 0.51) * 6.5 + warp;
        return Math.sin(t + 0.5 * Math.sin(t));
    };
    const enc = v => Math.max(0, Math.min(255, Math.round(128 + v * BUMP_SCALE)));
    const step = BUMP_TILE / BUMP_RES;
    for (let tz = 0; tz < BUMP_RES; tz++) {
        for (let tx = 0; tx < BUMP_RES; tx++) {
            const wx = (tx + 0.5) * step, wz = (tz + 0.5) * step;
            const soilGx = (soilH(wx + 0.07, wz) - soilH(wx - 0.07, wz)) / 0.14 * 0.42;
            const soilGz = (soilH(wx, wz + 0.07) - soilH(wx, wz - 0.07)) / 0.14 * 0.42;
            const sandGx = (sandR(wx + 0.05, wz) - sandR(wx - 0.05, wz)) / 0.1 * 0.055;
            const sandGz = (sandR(wx, wz + 0.05) - sandR(wx, wz - 0.05)) / 0.1 * 0.055;
            const o = (tz * BUMP_RES + tx) * 4;
            bumpPixels[o] = enc(soilGx);
            bumpPixels[o + 1] = enc(soilGz);
            bumpPixels[o + 2] = enc(sandGx);
            bumpPixels[o + 3] = enc(sandGz);
        }
    }
    bumpBakeTexture.needsUpdate = true;
})();
const _trailUniforms = { noiseMap: { value: noiseTexture }, trailBakeMap: { value: trailBakeTexture }, bumpBakeMap: { value: bumpBakeTexture }, trailKind: { value: trailKindTexture }, trailMask: { value: trailTexture }, trailShape: { value: new THREE.Vector3(1, 0, 0) } };
// cells: [{ x, z, y (top layer), bits: 1 +x, 2 -x, 4 +z, 8 -z, use: 0..1 }]; null = none.
export function setTrail(cells, size, lift) {
    trailPixels.fill(0);
    const wrap = (v, n) => ((v % n) + n) % n;
    for (const c of cells || []) {
        const o = (wrap(c.z, TRAIL_H) * TRAIL_W + wrap(c.x, TRAIL_W)) * 4;
        trailPixels[o] = c.bits;
        trailPixels[o + 1] = c.y;
        trailPixels[o + 2] = Math.round((c.use ?? 1) * 255);
        trailPixels[o + 3] = 255;
    }
    // Spread onto the neighbours too, or filtering would fade toward zero at
    // the path's own sides.
    const sums = new Map();
    for (const c of cells || []) {
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const o = (wrap(c.z + dz, TRAIL_H) * TRAIL_W + wrap(c.x + dx, TRAIL_W)) * 4;
            let e = sums.get(o);
            if (!e) sums.set(o, e = [0, 0, 0, 0]);
            e[0] += c.sand || 0; e[1] += c.rock || 0; e[2]++; e[3] += c.soil || 0;
        }
    }
    trailKindPixels.fill(0);
    sums.forEach((e, o) => {
        trailKindPixels[o] = Math.round(e[0] / e[2] * 255);
        trailKindPixels[o + 1] = Math.round(e[1] / e[2] * 255);
        trailKindPixels[o + 2] = Math.round(e[3] / e[2] * 255);
        trailKindPixels[o + 3] = 255;
    });
    trailKindTexture.needsUpdate = true;
    trailTexture.needsUpdate = true;
    _trailUniforms.trailShape.value.set(size || 1, lift || 0, cells ? 1 : 0);
    bakeTrailAmount(size);
}
const TRAIL_GLSL = `
            uniform sampler2D trailMask;
            uniform sampler2D trailKind;
            uniform vec3 trailShape; // cube size, world y of layer 0's centre, on
            uniform sampler2D noiseMap;
            uniform sampler2D trailBakeMap;
            uniform sampler2D bumpBakeMap;
            float trailNoise(vec2 p) {
                vec2 i = floor(p), f = fract(p);
                f = f * f * (3.0 - 2.0 * f);
                return texture2D(noiseMap, (i + f + 0.5) / 256.0).r;
            }
            vec4 trailData(vec2 cell) {
                return texture2D(trailMask, vec2((mod(cell.x, 256.0) + 0.5) / 256.0, (mod(cell.y, 64.0) + 0.5) / 64.0));
            }
            float trailHalf(float use) { return mix(0.09, 0.36, use); }
            float trailArm(vec2 p, vec2 cell, vec2 dir, float use) {
                vec4 nb = trailData(cell + dir);
                float other = nb.a > 0.5 ? nb.b : use;
                vec2 end = dir * 0.5;
                float s = clamp(dot(p, end) / dot(end, end), 0.0, 1.0);
                return length(p - end * s) / trailHalf(mix(use, (use + other) * 0.5, s));
            }
            float trailAmount(vec3 world) {
                vec2 g = world.xz / trailShape.x
                    + 0.34 * (vec2(trailNoise(world.xz * 0.38), trailNoise(world.zx * 0.38 + 19.0)) - 0.5);
                vec2 cell = floor(g + 0.5);
                vec4 t = trailData(cell);
                if (t.a < 0.5) return 0.0;
                float layer = (world.y - trailShape.y) / trailShape.x;
                if (abs(layer - (floor(t.g * 255.0 + 0.5) + 0.5)) > 0.45) return 0.0;
                float bits = floor(t.r * 255.0 + 0.5);
                vec2 p = g - cell;
                bool east = mod(bits, 2.0) >= 1.0, west = mod(floor(bits / 2.0), 2.0) >= 1.0;
                bool south = mod(floor(bits / 4.0), 2.0) >= 1.0, north = mod(floor(bits / 8.0), 2.0) >= 1.0;
                float d;
                if ((bits == 5.0 || bits == 6.0 || bits == 9.0 || bits == 10.0)) {
                    vec2 corner = vec2(east ? 0.5 : -0.5, south ? 0.5 : -0.5);
                    d = abs(length(p - corner) - 0.5) / trailHalf(t.b);
                } else {
                    d = length(p) / trailHalf(t.b);
                    if (east) d = min(d, trailArm(p, cell, vec2(1.0, 0.0), t.b));
                    if (west) d = min(d, trailArm(p, cell, vec2(-1.0, 0.0), t.b));
                    if (south) d = min(d, trailArm(p, cell, vec2(0.0, 1.0), t.b));
                    if (north) d = min(d, trailArm(p, cell, vec2(0.0, -1.0), t.b));
                }
                d += 0.5 * (trailNoise(world.xz * 2.3) - 0.5) + 0.25 * (trailNoise(world.xz * 0.8 + 3.0) - 0.5);
                return 1.0 - smoothstep(0.6, 1.25, d);
            }
            // Baked trailAmount for the gradient in trailBend: 4 texture reads
            // instead of 4× full trailAmount (~32 reads). The bake is filled at
            // setTrail time (JS side); if the texture fails to upload on a device,
            // trailBend just returns zero — a visual subtlety, not a correctness
            // issue, since trailPaint still uses the live trailAmount.
            float readBakedTrail(vec2 worldXZ) {
                return texture2D(trailBakeMap, worldXZ / (trailShape.x * vec2(256.0, 64.0))).r;
            }
            vec3 trailGround(vec3 world) {
                return texture2D(trailKind, (world.xz / trailShape.x + 0.5) / vec2(256.0, 64.0)).rgb;
            }
            // How much the path shows as a worn track. Out on open sand it is
            // just smooth sand; it only wears through where soil is close.
            float trailMarked(vec3 world, float onSand) {
                return mix(1.0, smoothstep(0.05, 0.6, trailGround(world).b), onSand);
            }
            // How far to tip the surface normal so the path reads as trodden in:
            // the slope of a shallow dip, as a world-space offset.
            vec3 trailBend(vec3 world, vec3 n, float onSand) {
                float top = smoothstep(0.7, 0.92, n.y);
                if (trailShape.z < 0.5 || top <= 0.0 || trailData(floor(world.xz / trailShape.x + 0.5)).a < 0.5) return vec3(0.0);
                // Gradient from the baked texture: 4 reads, not 4× full trailAmount.
                const float E = 0.5;
                vec2 slope = vec2(
                    readBakedTrail(world.xz + vec2(E, 0.0)) - readBakedTrail(world.xz - vec2(E, 0.0)),
                    readBakedTrail(world.xz + vec2(0.0, E)) - readBakedTrail(world.xz - vec2(0.0, E))
                ) / (2.0 * E);
                vec3 ground = trailGround(world);
                slope *= mix(0.2, 0.3, max(ground.r, onSand)) * (1.0 - 0.75 * ground.g) * top;
                float steep = length(slope);
                if (steep > 1.1) slope *= 1.1 / steep;
                return vec3(slope.x, 0.0, slope.y);
            }
            // Lumps in earth and turf, so soil doesn't read as a flat sheet.
            float soilHeight(vec2 w) {
                return trailNoise(w * 0.85 + 5.0) + 0.45 * trailNoise(w * 2.4 + 9.0) + 0.18 * trailNoise(w * 6.0);
            }
            float soilCover(vec3 world, vec3 n, float soil) {
                float top = smoothstep(0.75, 0.95, n.y);
                float near = 1.0 - smoothstep(30.0, 65.0, length(world - cameraPosition));
                return smoothstep(0.35, 0.8, soil) * top * near;
            }
            // Wind ripples: long crests across the wind, wandering and patchy.
            float sandRipple(vec2 w) {
                float warp = trailNoise(w * 0.32) * 5.0 + trailNoise(w * 1.05) * 1.3;
                float t = dot(w, vec2(0.86, 0.51)) * 6.5 + warp;
                return sin(t + 0.5 * sin(t));
            }
            float sandRippleCover(vec3 world, vec3 n, float sand) {
                float top = smoothstep(0.8, 0.96, n.y);
                // Gone in the distance, where thin stripes would only shimmer.
                float near = 1.0 - smoothstep(28.0, 60.0, length(world - cameraPosition));
                float patches = 0.25 + 0.75 * smoothstep(0.25, 0.65, trailNoise(world.xz * 0.14 + 31.0));
                return smoothstep(0.35, 0.85, sand) * top * near * patches * (1.0 - vTexWeightsB.z);
            }
            // Flat paint; the dip itself is a normal bend lit by the scene.
            // trodden returns how much path is here, so ripples can stay off it.
            vec3 trailPaint(vec3 ground, vec3 world, vec3 n, float onSand, vec3 sandTex, out float trodden) {
                trodden = 0.0;
                float top = smoothstep(0.7, 0.92, n.y);
                if (trailShape.z < 0.5 || top <= 0.0 || trailData(floor(world.xz / trailShape.x + 0.5)).a < 0.5) return ground;
                float amount = readBakedTrail(world.xz) * top;
                if (amount <= 0.0) return ground;
                // The whole strip is cleared of ripples, marked or not.
                trodden = smoothstep(0.0, 0.45, amount);
                float raw = amount;
                amount *= trailMarked(world, onSand);
                vec3 around = trailGround(world);
                float sand = around.r, rocky = around.g;
                float grain = 0.82 + 0.36 * trailNoise(world.xz * 11.0);
                // The packed-sand look everywhere, soil included: built from the
                // sand texture, so it is the same on any ground.
                vec3 dust = mix(sandTex, vec3(0.62, 0.50, 0.30), 0.55) * vec3(0.92, 0.89, 0.84) * grain;
                // Among grass the track keeps some of it, in uneven patches.
                float grassBack = 0.28 + 0.42 * smoothstep(0.35, 0.7, trailNoise(world.xz * 1.7 + 23.0));
                dust = mix(dust, ground, grassBack * (1.0 - onSand) * (1.0 - rocky));
                // Rock takes a footfall far less: a faint scuff.
                float strength = mix(0.82, 0.85, sand) * (1.0 - 0.68 * rocky);
                vec3 col = mix(ground, dust, amount * strength);
                return col;
            }`;
// ---- Footprints ----
// A height map of shoe prints around the player, wrapped over world x/z:
// r = depth, g = the height of the ground it was left on (in quarter units).
// The shader paints its walls dark and light so it reads as a hollow.
const PRINT_TEX = 512, PRINT_SPAN = 24; // texels, world units
const printPixels = new Uint8Array(PRINT_TEX * PRINT_TEX * 2);
const printTexture = new THREE.DataTexture(printPixels, PRINT_TEX, PRINT_TEX, THREE.RGFormat);
printTexture.magFilter = printTexture.minFilter = THREE.LinearFilter;
printTexture.wrapS = printTexture.wrapT = THREE.RepeatWrapping;
printTexture.needsUpdate = true;
const _printUniforms = { printMap: { value: printTexture }, printCentre: { value: new THREE.Vector3(0, 0, 0) } };
export function setPrintCentre(x, z, on) { _printUniforms.printCentre.value.set(x, z, on ? 1 : 0); }
// prints: [{ x, z, y (ground), heading, depth 0..1 }] - the whole set.
export function setPrints(prints) {
    printPixels.fill(0);
    const texel = PRINT_SPAN / PRINT_TEX;
    const wrap = v => ((v % PRINT_TEX) + PRINT_TEX) % PRINT_TEX;
    // Sole and heel: [along, half length, half width] in world units.
    const parts = [[0.05, 0.11, 0.08], [-0.105, 0.065, 0.066]];
    for (const p of prints) {
        if (!p || p.depth <= 0) continue;
        const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
        const cx = Math.round(p.x / texel), cz = Math.round(p.z / texel), reach = Math.ceil(0.2 / texel);
        const level = Math.max(0, Math.min(255, Math.round(p.y * 4)));
        for (let a = -reach; a <= reach; a++) {
            for (let b = -reach; b <= reach; b++) {
                const dx = (cx + a + 0.5) * texel - p.x, dz = (cz + b + 0.5) * texel - p.z;
                const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
                let d = 0;
                for (const [at, len, wide] of parts) {
                    const r = Math.hypot((along - at) / len, across / wide);
                    d = Math.max(d, Math.min(1, Math.max(0, (1.25 - r) / 0.5)));
                }
                const o = (wrap(cz + b) * PRINT_TEX + wrap(cx + a)) * 2;
                // Ground height is kept for the rim too, or filtering would
                // fade it toward zero at the print's own edge.
                if (Math.hypot(along, across) < 0.24) printPixels[o + 1] = level;
                const v = Math.round(d * p.depth * 255);
                if (v > printPixels[o]) printPixels[o] = v;
            }
        }
    }
    printTexture.needsUpdate = true;
}
const PRINT_GLSL = `
            uniform sampler2D printMap;
            uniform vec3 printCentre; // x, z of the player; z = on
            float printDepth(vec3 world) {
                vec2 t = texture2D(printMap, world.xz / ${PRINT_SPAN.toFixed(1)}).rg;
                return t.r * (1.0 - step(0.35, abs(world.y - t.g * 255.0 / 4.0)));
            }
            // Within reach of the player: the map wraps, so farther would repeat.
            bool printNear(vec3 world, vec3 n) {
                return printCentre.z > 0.5 && n.y > 0.75 && length(world.xz - printCentre.xy) < ${(PRINT_SPAN * 0.46).toFixed(1)};
            }`;

const _groundWaterUniform = { groundWaterY: { value: -9999 } };
export function setGroundWaterY(y) { _groundWaterUniform.groundWaterY.value = y; }
// Wet spots are drawn per pixel from this list (per vertex, a big flat face
// could only smear them between its corners): xyz = cell centre, w = wetness.
const WET_SPOTS = 12;
const _wetUniforms = {
    wetSpots: { value: Array.from({ length: WET_SPOTS }, () => new THREE.Vector4()) },
    wetRadius: { value: 2 },
};
function refreshWetSpots() {
    const spots = _wetUniforms.wetSpots.value;
    _wetUniforms.wetRadius.value = cubeSize * 0.82;
    let n = 0;
    // Newest last in the map, so walk it backwards.
    const entries = [...sandFresh];
    for (let i = entries.length - 1; i >= 0 && n < WET_SPOTS; i--) {
        const [key, age] = entries[i];
        const wet = 1 - Math.max(0, age - 0.15) / 0.65;
        if (wet <= 0) continue;
        const [x, y, z] = key.split(',').map(v => v * cubeSize);
        // The shader compares world positions; the level is lifted off the origin.
        const off = mesh && mesh.parent ? mesh.parent.position : null;
        spots[n++].set(x + (off ? off.x : 0), y + (off ? off.y : 0), z + (off ? off.z : 0), wet);
    }
    while (n < WET_SPOTS) spots[n++].set(0, 0, 0, 0);
}
triplanarMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, _voxelTriUniforms, _trailUniforms, _groundWaterUniform, _wetUniforms, _printUniforms, cloudShadowUniforms);
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
            attribute vec4 texWeightsA;
            attribute vec4 texWeightsB;
            varying vec4 vTexWeightsA;
            varying vec4 vTexWeightsB;
            varying vec3 vVoxelWorldPos;
            varying vec3 vVoxelWorldNormal;`)
        .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
            vVoxelWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`)
        // <skinning_vertex> is the same universal anchor applyTriplanarGrass
        // uses - present in every material's vertex template, and runs after
        // `transformed` is its final (posed) value.
        .replace('#include <skinning_vertex>', `#include <skinning_vertex>
            vTexWeightsA = texWeightsA;
            vTexWeightsB = texWeightsB;
            vVoxelWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
            varying vec4 vTexWeightsA;
            varying vec4 vTexWeightsB;
            varying vec3 vVoxelWorldPos;
            varying vec3 vVoxelWorldNormal;
            uniform sampler2D tex0, tex1, tex2, tex3, tex4, tex5;
            uniform float hasTex0, hasTex1, hasTex2, hasTex3, hasTex4, hasTex5;
            uniform float texScale;
            uniform float groundWaterY;
            uniform float cloudShadowEnabled, cloudShadowScale, cloudShadowStrength;
            uniform int cloudShadowCount;
            uniform vec4 cloudShadowNodes[12];
            uniform vec3 cloudShadowOrigin, cloudShadowDirection;
            ${PRINT_GLSL}
            uniform vec4 wetSpots[12];
            uniform float wetRadius;
            ${TRAIL_GLSL}
            vec3 voxelTriplanar(sampler2D tex, vec3 pos, vec3 n, float scale) {
                vec3 bw = abs(n);
                bw = bw / (bw.x + bw.y + bw.z + 0.00001);
                // A flat face shows one plane of the three: don't read the rest.
                bw = max(bw - 0.03, 0.0);
                bw = bw / (bw.x + bw.y + bw.z + 0.00001);
                vec3 c = vec3(0.0);
                if (bw.x > 0.0) c += texture2D(tex, pos.yz * scale).rgb * bw.x;
                if (bw.y > 0.0) c += texture2D(tex, pos.xz * scale).rgb * bw.y;
                if (bw.z > 0.0) c += texture2D(tex, pos.xy * scale).rgb * bw.z;
                return c;
            }`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
            if (cloudShadowEnabled > 0.5) {
                float shadow = 0.0;
                for (int i = 0; i < 12; i++) {
                    if (i >= cloudShadowCount) break;
                    vec4 cloud = cloudShadowNodes[i];
                    vec3 center = cloud.xyz + cloudShadowOrigin;
                    float height = center.y - vVoxelWorldPos.y;
                    if (height <= 0.0) continue;
                    vec2 projected = vVoxelWorldPos.xz + cloudShadowDirection.xz
                        * (height / max(cloudShadowDirection.y, 0.2));
                    float radius = cloud.w * cloudShadowScale;
                    float s = 1.0 - smoothstep(radius * 0.25, radius * 1.35, length(projected - center.xz));
                    shadow = max(shadow, s);
                }
                float transmittance = 1.0 - shadow * cloudShadowStrength;
                reflectedLight.directDiffuse *= transmittance;
                reflectedLight.directSpecular *= transmittance;
            }`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            if (vVoxelWorldPos.y >= groundWaterY) {
                vec3 wn = normalize(vVoxelWorldNormal);
                float onSand = smoothstep(0.35, 0.85, vTexWeightsB.x);
                vec3 bend = trailBend(vVoxelWorldPos, wn, onSand);
                float here = trailShape.z > 0.5
                    ? smoothstep(0.0, 0.45, readBakedTrail(vVoxelWorldPos.xz)) : 0.0;
                float ripple = sandRippleCover(vVoxelWorldPos, wn, vTexWeightsB.x) * (1.0 - here);
                if (ripple > 0.0) {
                    vec2 sandSlope = (texture2D(bumpBakeMap, vVoxelWorldPos.xz / 32.0).ba - 0.502) * 2.656;
                    bend -= vec3(sandSlope.x, 0.0, sandSlope.y) * ripple;
                }
                float lumps = soilCover(vVoxelWorldPos, wn, vTexWeightsA.x + vTexWeightsA.y);
                if (lumps > 0.0) {
                    vec2 soilSlope = (texture2D(bumpBakeMap, vVoxelWorldPos.xz / 32.0).rg - 0.502) * 2.656;
                    bend -= vec3(soilSlope.x, 0.0, soilSlope.y) * lumps;
                }
                normal = normalize(normal + (viewMatrix * vec4(bend, 0.0)).xyz);
            }`)
        // Replaces <color_fragment> outright rather than adding to it - that
        // chunk's own job (vertexColors=true) is multiplying diffuseColor by
        // vColor, and this consumes vColor itself as the leftover-weight
        // fallback instead, same as the old shader's vVertColor.
        .replace('#include <color_fragment>', `
            {
                vec3 n = normalize(vVoxelWorldNormal);
                vec3 texSum = vec3(0.0);
                float wUsed = 0.0;
                if (hasTex0 > 0.5 && vTexWeightsA.x > 0.004) { texSum += voxelTriplanar(tex0, vVoxelWorldPos, n, texScale) * vTexWeightsA.x; wUsed += vTexWeightsA.x; }
                if (hasTex1 > 0.5 && vTexWeightsA.y > 0.004) { texSum += voxelTriplanar(tex1, vVoxelWorldPos, n, texScale) * vTexWeightsA.y; wUsed += vTexWeightsA.y; }
                if (hasTex2 > 0.5 && vTexWeightsA.z > 0.004) { texSum += voxelTriplanar(tex2, vVoxelWorldPos, n, texScale) * vTexWeightsA.z; wUsed += vTexWeightsA.z; }
                if (hasTex3 > 0.5 && vTexWeightsA.w > 0.004) { texSum += voxelTriplanar(tex3, vVoxelWorldPos, n, texScale) * vTexWeightsA.w; wUsed += vTexWeightsA.w; }
                if (hasTex4 > 0.5 && vTexWeightsB.x > 0.004) { texSum += voxelTriplanar(tex4, vVoxelWorldPos, n, texScale) * vTexWeightsB.x; wUsed += vTexWeightsB.x; }
                if (hasTex5 > 0.5 && vTexWeightsB.y > 0.004) { texSum += voxelTriplanar(tex5, vVoxelWorldPos, n, texScale) * vTexWeightsB.y; wUsed += vTexWeightsB.y; }
                wUsed = min(wUsed, 1.0);
                diffuseColor.rgb = texSum + vColor * (1.0 - wUsed);
                if (vVoxelWorldPos.y >= groundWaterY) {
                // Wet sand: darker and browner until it dries.
                float wet = 0.0;
                for (int i = 0; i < 12; i++) {
                    if (wetSpots[i].w <= 0.0) break;
                    vec3 from = vVoxelWorldPos - wetSpots[i].xyz;
                    float round = 1.0 - smoothstep(wetRadius * 0.82, wetRadius * 1.08, length(from.xz));
                    wet = max(wet, wetSpots[i].w * round * (1.0 - step(wetRadius * 1.1, abs(from.y))));
                }
                diffuseColor.rgb *= mix(vec3(1.0), vec3(0.70, 0.57, 0.42), wet * smoothstep(0.2, 0.7, vTexWeightsB.x));
                float trodden;
                vec3 pathSand = vec3(0.0);
                if (trailShape.z > 0.5 && n.y > 0.7 && trailData(floor(vVoxelWorldPos.xz / trailShape.x + 0.5)).a > 0.5) {
                    pathSand = voxelTriplanar(tex4, vVoxelWorldPos, n, texScale);
                }
                diffuseColor.rgb = trailPaint(diffuseColor.rgb, vVoxelWorldPos, n, smoothstep(0.35, 0.85, vTexWeightsB.x),
                    pathSand, trodden);
                float ripple = sandRippleCover(vVoxelWorldPos, n, vTexWeightsB.x) * (1.0 - trodden);
                if (ripple > 0.0) diffuseColor.rgb *= 1.0 + 0.075 * ripple * sandRipple(vVoxelWorldPos.xz);
                if (printNear(vVoxelWorldPos, n)) {
                    diffuseColor.rgb *= 1.0 - 0.3 * printDepth(vVoxelWorldPos);
                }
                float lumps = soilCover(vVoxelWorldPos, n, vTexWeightsA.x + vTexWeightsA.y);
                if (lumps > 0.0) diffuseColor.rgb *= 1.0 + 0.17 * lumps * (soilHeight(vVoxelWorldPos.xz) - 0.8);
                }
            }`);
};
// Not part of three's program cache key on its own - without this, this
// material could share a compiled program with some other onBeforeCompile'd
// MeshStandardMaterial that happens to hash the same base settings.
triplanarMaterial.customProgramCacheKey = () => 'voxelTriplanar';
function updateTriplanarUniforms() {
    for (let i = 0; i < TEX_SLOT_COUNT; i++) {
        const tex = texturePalette[i];
        _voxelTriUniforms['tex' + i].value = tex || blankTexture;
        _voxelTriUniforms['hasTex' + i].value = tex ? 1 : 0;
    }
}

// ---- Procedural pixel-art textures, ported verbatim from voxel_texturing.js ----
function makeProcCanvas() {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 32;
    return c;
}
function canvasToTexture(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
}
function mixHex(hex, amt) {
    const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
    const t = amt < 0 ? 0 : 255;
    const f = Math.abs(amt);
    const mr = Math.round(r + (t - r) * f), mg = Math.round(g + (t - g) * f), mb = Math.round(b + (t - b) * f);
    return `rgb(${mr},${mg},${mb})`;
}
function generateProceduralTexture(kind) {
    const canvas = makeProcCanvas();
    const ctx = canvas.getContext('2d');
    const N = canvas.width;
    const px = (x, y, hex, jitter) => {
        ctx.fillStyle = mixHex(hex, (Math.random() * 2 - 1) * jitter);
        ctx.fillRect(x, y, 1, 1);
    };
    if (kind === 'grass') {
        const base = 0x5a9c3f;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.22);
        for (let i = 0; i < 40; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0;
            ctx.fillStyle = mixHex(base, Math.random() > 0.5 ? 0.25 : -0.3);
            ctx.fillRect(x, y, 1, 1 + ((Math.random() * 2) | 0));
        }
    } else if (kind === 'dirt') {
        const base = 0x6b4a2f;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.18);
        for (let i = 0; i < 26; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0, s = 1 + ((Math.random() * 3) | 0);
            ctx.fillStyle = mixHex(base, -0.2 - Math.random() * 0.2);
            ctx.fillRect(x, y, s, s);
        }
    } else if (kind === 'stone') {
        const base = 0x8a8a8a;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.14);
        for (let i = 0; i < 20; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0;
            ctx.fillStyle = mixHex(base, -0.25);
            ctx.fillRect(x, y, 1 + ((Math.random() * 2) | 0), 1);
        }
        for (let i = 0; i < 5; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0, len = 3 + ((Math.random() * 5) | 0);
            ctx.strokeStyle = mixHex(base, -0.35);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y + (Math.random() > 0.5 ? 1 : -1)); ctx.stroke();
        }
    } else if (kind === 'wood') {
        const base = 0xa97c50;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.1);
        const plankH = 8;
        for (let y = 0; y < N; y += plankH) {
            ctx.fillStyle = mixHex(base, -0.3);
            ctx.fillRect(0, y, N, 1);
        }
        for (let p = 0; p < N / plankH; p++) {
            for (let i = 0; i < 4; i++) {
                const gx = (Math.random() * N) | 0;
                ctx.strokeStyle = mixHex(base, -0.18);
                ctx.beginPath(); ctx.moveTo(gx, p * plankH); ctx.lineTo(gx, p * plankH + plankH); ctx.stroke();
            }
        }
    } else if (kind === 'sand') {
        const base = 0xdbc67e;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.1);
    } else if (kind === 'brick') {
        const base = 0xa33b2d, mortar = 0x9a8d7c;
        ctx.fillStyle = mixHex(base, 0); ctx.fillRect(0, 0, N, N);
        const brickH = 8, brickW = 16;
        ctx.fillStyle = mortar;
        for (let y = 0; y < N; y += brickH) ctx.fillRect(0, y, N, 1);
        for (let row = 0; row < N / brickH; row++) {
            const offset = (row % 2 === 0) ? 0 : brickW / 2;
            for (let x = -brickW; x < N + brickW; x += brickW) ctx.fillRect(x + offset, row * brickH, 1, brickH);
        }
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const d = ctx.getImageData(x, y, 1, 1).data;
            if (d[0] === (base >> 16 & 255) && d[1] === (base >> 8 & 255) && d[2] === (base & 255)) px(x, y, base, 0.15);
        }
    }
    return canvasToTexture(canvas);
}
TEX_SLOT_KINDS.forEach((kind, i) => { texturePalette[i] = generateProceduralTexture(kind); });
updateTriplanarUniforms();

// ============================================================
// Geometry helpers - ported near-verbatim from voxel_roundcube_pro.html.
// They read bevelRadius/cubeSize/explodeFactor/shapeInvertConfig/bevelDetail
// as free variables from the module scope above, exactly like the original
// read them as script-globals - this is the single biggest risk-reducer in
// this port: the actual bevel/corner/edge MATH is untouched, only where it
// lives changed.
// ============================================================
const DIRS = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];

function boundaryPointKey(p) { return `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`; }
function boundaryEdgeKey(A, B) {
    const ka = boundaryPointKey(A), kb = boundaryPointKey(B);
    return ka < kb ? ka + '|' + kb : kb + '|' + ka;
}
function cacheAllMidpoints(profile, boundaryCache) {
    function recurse(lo, hi) {
        if (hi - lo <= 1) return;
        const mid = (lo + hi) / 2;
        boundaryCache.set(boundaryEdgeKey(profile[lo], profile[hi]), profile[mid]);
        recurse(lo, mid);
        recurse(mid, hi);
    }
    recurse(0, profile.length - 1);
}
function getManhattanDist(v1, v2) {
    return Math.abs(v1.x - v2.x) + Math.abs(v1.y - v2.y) + Math.abs(v1.z - v2.z);
}
function smoothMin(a, b, k) {
    if (k <= 0.00001) return Math.min(a, b);
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}
// Per-walkVoxelList projection cache: quantised input point -> projected
// result. Cleared at the start of each walkVoxelList call (the core set
// changes between calls, so cached results are only valid within one walk).
// The quantisation (3 decimal places ≈ 0.001 world units, well below
// visible precision at cubeSize=3.0) collapses the many floating-point-
// near-identical midpoints that different callers (edge subdivision on
// adjacent edges, corner subdivision sharing a vertex) independently
// compute for the same geometric point.
let _projCache = new Map();
let _projCacheHits = 0, _projCacheMisses = 0;
function _projCacheKey(px, py, pz, smoothK) {
    // Higher precision cache keys for better hit rates - reduce from 1000x to 100x quantization
    return ((px * 100 + 0.5) | 0) + ',' + ((py * 100 + 0.5) | 0) + ',' + ((pz * 100 + 0.5) | 0) + ',' + ((smoothK * 10000 + 0.5) | 0);
}

// Only the cores around a point can decide its distance: anything three or
// more cells away is at least two cubes off, farther than the surface the
// point is being pulled onto. Walking every core in the level instead was
// ~87% of a detail-2 build. The original order is kept because smoothMin
// folds in sequence.
const _nearCores = new WeakMap(); // voxelCores -> { grid, lists }
const _cellKey = (x, y, z) => ((x + 32768) * 65536 + (y + 32768)) * 65536 + (z + 32768);
function coresNear(p, voxelCores) {
    if (voxelCores.length <= 125) return voxelCores;
    let index = _nearCores.get(voxelCores);
    if (!index) {
        index = { grid: new Map(), lists: new Map() };
        voxelCores.forEach((c, i) => index.grid.set(
            _cellKey(Math.round(c.cx / cubeSize), Math.round(c.cy / cubeSize), Math.round(c.cz / cubeSize)), i));
        _nearCores.set(voxelCores, index);
    }
    const x = Math.round(p.x / cubeSize), y = Math.round(p.y / cubeSize), z = Math.round(p.z / cubeSize);
    const key = _cellKey(x, y, z);
    let list = index.lists.get(key);
    if (!list) {
        const found = [];
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
            const i = index.grid.get(_cellKey(x + dx, y + dy, z + dz));
            if (i !== undefined) found.push(i);
        }
        found.sort((a, b) => a - b);
        list = found.length ? found.map(i => voxelCores[i]) : voxelCores;
        index.lists.set(key, list);
    }
    return list;
}

function projectToSDF(p, voxelCores, smoothK = 0) {
    const inKey = _projCacheKey(p.x, p.y, p.z, smoothK);
    const cached = _projCache.get(inKey);
    if (cached) { _projCacheHits++; return cached.clone(); }
    _projCacheMisses++;

    const cores = coresNear(p, voxelCores);
    const getSDF = (px, py, pz) => {
        let minDist = Infinity;
        for (let i = 0; i < cores.length; i++) {
            const core = cores[i];
            let dx = 0;
            if (px < core.cx - core.nx) dx = (core.cx - core.nx) - px;
            else if (px > core.cx + core.px) dx = px - (core.cx + core.px);
            let dy = 0;
            if (py < core.cy - core.ny) dy = (core.cy - core.ny) - py;
            else if (py > core.cy + core.py) dy = py - (core.cy + core.py);
            let dz = 0;
            if (pz < core.cz - core.nz) dz = (core.cz - core.nz) - pz;
            else if (pz > core.cz + core.pz) dz = pz - (core.cz + core.pz);
            const outDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            let dx_in = Math.max(px - (core.cx + core.px), (core.cx - core.nx) - px);
            let dy_in = Math.max(py - (core.cy + core.py), (core.cy - core.ny) - py);
            let dz_in = Math.max(pz - (core.cz + core.pz), (core.cz - core.nz) - pz);
            const inDist = Math.min(Math.max(dx_in, dy_in, dz_in), 0);
            const d = outDist + inDist;
            if (i === 0) minDist = d;
            else if (smoothK > 0) minDist = smoothMin(minDist, d, smoothK);
            else if (d < minDist) minDist = d;
        }
        return minDist;
    };
    let px = p.x, py = p.y, pz = p.z;
    const eps = 0.001;
    const damping = 0.5;
    // Reduce iterations from 12 to 8 for first build - good enough precision, 33% faster
    const maxIter = 8;
    for (let iter = 0; iter < maxIter; iter++) {
        const d = getSDF(px, py, pz);
        if (d === Infinity) break;
        const error = d - bevelRadius;
        if (Math.abs(error) < 0.00001) break;
        const dx = getSDF(px + eps, py, pz) - d;
        const dy = getSDF(px, py + eps, pz) - d;
        const dz = getSDF(px, py, pz + eps) - d;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        px -= (dx / len) * error * damping;
        py -= (dy / len) * error * damping;
        pz -= (dz / len) * error * damping;
    }
    const result = new THREE.Vector3(px, py, pz);
    _projCache.set(inKey, result);
    return result.clone();
}

function getFaceVertex(x, y, z, D, U, V) {
    if (!hasVoxel(x, y, z) || hasVoxel(x + D.x, y + D.y, z + D.z)) return null;
    const bU = hasVoxel(x + U.x, y + U.y, z + U.z), bV = hasVoxel(x + V.x, y + V.y, z + V.z);
    const bUD = hasVoxel(x + U.x + D.x, y + U.y + D.y, z + U.z + D.z), bVD = hasVoxel(x + V.x + D.x, y + V.y + D.y, z + V.z + D.z);
    const bUV = hasVoxel(x + U.x + V.x, y + U.y + V.y, z + U.z + V.z);
    const bUVD = hasVoxel(x + U.x + V.x + D.x, y + U.y + V.y + D.y, z + U.z + V.z + D.z);

    // Reverted: per-voxel random radius (voxelBevelRadius) broke corner
    // construction badly - confirmed live, not just theorized. The corner
    // walk in walkVoxelList dedups cornerPts by distance < 0.0001 assuming
    // every contributing voxel offset by the SAME amount, so two corners
    // land on the exact same point and collapse into one. Differing radii
    // meant they no longer coincide - nearly-but-not-quite-duplicate points
    // survived the dedup, and the fan/sort logic built degenerate sliver
    // triangles out of them. That's the spiky "exploded" surface, not
    // organic irregularity. Back to one shared value everywhere.
    const r = bevelRadius;
    let shiftU = !(bU && !bUD) ? r : 0;
    let shiftV = !(bV && !bVD) ? r : 0;

    if (bU && bV && !bUV) { shiftU = r; shiftV = r; }
    if (bU && !bV && bUV && !bUD) { shiftU = -r; shiftV = r; }
    if (!bU && bV && bUV && !bVD) { shiftU = r; shiftV = -r; }
    if (bUVD && !bUD && !bVD && bUV && (bU || bV)) { shiftU = r; shiftV = r; }
    if (bVD && bU && !bUD && !bUVD && (bV || bUVD)) { shiftU = -r; shiftV = r; }
    else if (bUD && bV && !bVD && !bUVD && (bU || bUVD)) { shiftU = r; shiftV = -r; }

    let isSaddleCorner = false;
    const cx = x + (D.x + U.x + V.x) / 2;
    const cy = y + (D.y + U.y + V.y) / 2;
    const cz = z + (D.z + U.z + V.z) / 2;

    const localVoxels = [];
    for (let dx of [-0.5, 0.5]) for (let dy of [-0.5, 0.5]) for (let dz of [-0.5, 0.5]) {
        const sx = Math.floor(cx + dx), sy = Math.floor(cy + dy), sz = Math.floor(cz + dz);
        if (hasVoxel(sx, sy, sz)) localVoxels.push({ x: sx, y: sy, z: sz, key: `${sx},${sy},${sz}` });
    }

    const visited = new Set();
    const comp = [];
    const queue = [{ x, y, z, key: `${x},${y},${z}` }];
    visited.add(`${x},${y},${z}`);
    while (queue.length > 0) {
        const curr = queue.shift();
        comp.push(curr);
        localVoxels.forEach(other => {
            if (!visited.has(other.key) && areConnected(curr, other, cx, cy, cz)) { visited.add(other.key); queue.push(other); }
        });
    }

    if (comp.length === 4) {
        let hasDiag = false;
        for (let i = 0; i < comp.length; i++) {
            for (let j = i + 1; j < comp.length; j++) {
                if (getManhattanDist(comp[i], comp[j]) === 3) { hasDiag = true; break; }
            }
            if (hasDiag) break;
        }
        if (hasDiag) isSaddleCorner = true;
    }
    if (isSaddleCorner) {
        if (bU && !bUD) shiftU = 0;
        if (bV && !bVD) shiftV = 0;
    }

    const half = cubeSize / 2;
    return new THREE.Vector3(x * cubeSize, y * cubeSize, z * cubeSize)
        .add(D.clone().multiplyScalar(half)).add(U.clone().multiplyScalar(half - shiftU)).add(V.clone().multiplyScalar(half - shiftV));
}

function areConnected(u, v, cx, cy, cz) {
    if (Math.abs(u.x - v.x) + Math.abs(u.y - v.y) + Math.abs(u.z - v.z) !== 1) return false;
    const eps = 1e-5;
    for (let dy of [-0.5, 0.5]) {
        const y_val = Math.round(cy + dy);
        if (Math.abs(u.y - y_val) < 0.1 && Math.abs(v.y - y_val) < 0.1) {
            const v00 = hasVoxel(cx - 0.5, y_val, cz - 0.5), v11 = hasVoxel(cx + 0.5, y_val, cz + 0.5);
            const v10 = hasVoxel(cx + 0.5, y_val, cz - 0.5), v01 = hasVoxel(cx - 0.5, y_val, cz + 0.5);
            if (v00 && v11 && !v10 && !v01) if (Math.sign(u.x - cx + u.z - cz + eps) !== Math.sign(v.x - cx + v.z - cz + eps)) return false;
            if (v10 && v01 && !v00 && !v11) if (Math.sign(u.x - cx - (u.z - cz) + eps) !== Math.sign(v.x - cx - (v.z - cz) + eps)) return false;
        }
    }
    for (let dz of [-0.5, 0.5]) {
        const z_val = Math.round(cz + dz);
        if (Math.abs(u.z - z_val) < 0.1 && Math.abs(v.z - z_val) < 0.1) {
            const v00 = hasVoxel(cx - 0.5, cy - 0.5, z_val), v11 = hasVoxel(cx + 0.5, cy + 0.5, z_val);
            const v10 = hasVoxel(cx + 0.5, cy - 0.5, z_val), v01 = hasVoxel(cx - 0.5, cy + 0.5, z_val);
            if (v00 && v11 && !v10 && !v01) if (Math.sign(u.x - cx + u.y - cy + eps) !== Math.sign(v.x - cx + v.y - cy + eps)) return false;
            if (v10 && v01 && !v00 && !v11) if (Math.sign(u.x - cx - (u.y - cy) + eps) !== Math.sign(v.x - cx - (v.y - cy) + eps)) return false;
        }
    }
    for (let dx of [-0.5, 0.5]) {
        const x_val = Math.round(cx + dx);
        if (Math.abs(u.x - x_val) < 0.1 && Math.abs(v.x - x_val) < 0.1) {
            const v00 = hasVoxel(x_val, cy - 0.5, cz - 0.5), v11 = hasVoxel(x_val, cy + 0.5, cz + 0.5);
            const v10 = hasVoxel(x_val, cy + 0.5, cz - 0.5), v01 = hasVoxel(x_val, cy - 0.5, cz + 0.5);
            if (v00 && v11 && !v10 && !v01) if (Math.sign(u.y - cy + u.z - cz + eps) !== Math.sign(v.y - cy + v.z - cz + eps)) return false;
            if (v10 && v01 && !v00 && !v11) if (Math.sign(u.y - cy - (u.z - cz) + eps) !== Math.sign(v.y - cy - (v.z - cz) + eps)) return false;
        }
    }
    return true;
}

function pickQuadDiagonalOrder(q0, q1, q2, q3, normal) {
    const sideOf = (A, B, P) => {
        const diag = new THREE.Vector3().subVectors(B, A);
        const sepDir = new THREE.Vector3().crossVectors(diag, normal);
        return sepDir.dot(P.clone().sub(A));
    };
    const diag02Valid = (sideOf(q0, q2, q1) > 0) !== (sideOf(q0, q2, q3) > 0);
    const diag13Valid = (sideOf(q1, q3, q0) > 0) !== (sideOf(q1, q3, q2) > 0);
    let useDiag02;
    if (diag02Valid && diag13Valid) useDiag02 = q0.distanceTo(q2) <= q1.distanceTo(q3);
    else useDiag02 = diag02Valid;
    return useDiag02 ? [q0, q1, q2, q3] : [q1, q2, q3, q0];
}

function subdivideTriangle(A, B, C, depth, color, vx, vy, vz, normal, voxelCores, plane, isInverted, boundaryCache, radialBias, smoothK, radiusFeature = null) {
    if (depth === 0) {
        let fA = A, fB = B, fC = C;
        if (isInverted && plane && plane.normal.lengthSq() > 0.001) {
            const refA = new THREE.Vector3(); plane.projectPoint(A, refA); fA = refA.clone().multiplyScalar(2).sub(A);
            const refB = new THREE.Vector3(); plane.projectPoint(B, refB); fB = refB.clone().multiplyScalar(2).sub(B);
            const refC = new THREE.Vector3(); plane.projectPoint(C, refC); fC = refC.clone().multiplyScalar(2).sub(C);
        }
        addPolygon([fA, fB, fC], color, vx, vy, vz, normal, radiusFeature);
        return;
    }
    const pullFactor = radialBias !== undefined ? radialBias : 1;
    const midOf = (P, Q, pull) => {
        if (boundaryCache) {
            const cached = boundaryCache.get(boundaryEdgeKey(P, Q));
            if (cached) return cached;
        }
        const flat = P.clone().add(Q).multiplyScalar(0.5);
        if (pull >= 1) return projectToSDF(flat, voxelCores, smoothK);
        const proj = projectToSDF(flat, voxelCores, smoothK);
        return flat.lerp(proj, pull);
    };
    const AB = midOf(A, B, pullFactor);
    const BC = midOf(B, C, 1);
    const CA = midOf(C, A, pullFactor);
    subdivideTriangle(A, AB, CA, depth - 1, color, vx, vy, vz, normal, voxelCores, plane, isInverted, boundaryCache, radialBias, smoothK, radiusFeature);
    subdivideTriangle(B, BC, AB, depth - 1, color, vx, vy, vz, normal, voxelCores, plane, isInverted, boundaryCache, radialBias, smoothK, radiusFeature);
    subdivideTriangle(C, CA, BC, depth - 1, color, vx, vy, vz, normal, voxelCores, plane, isInverted, boundaryCache, radialBias, smoothK, radiusFeature);
    subdivideTriangle(AB, BC, CA, depth - 1, color, vx, vy, vz, normal, voxelCores, plane, isInverted, boundaryCache, radialBias, smoothK, radiusFeature);
}

function buildSpherifiedCornerCap(sphereCenter, R, axisD, axisU, axisV, gridN, color, vx, vy, vz, referenceNormal, boundaryCache, voxelCores, smoothK, dPt, uPt, vPt, radiusFeature = null) {
    function bisectPoint(A, B, frac) {
        if (frac <= 0) return A;
        if (frac >= 1) return B;
        if (Math.abs(frac - 0.5) < 1e-9) {
            const cached = boundaryCache && boundaryCache.get(boundaryEdgeKey(A, B));
            if (cached) return cached;
            return projectToSDF(A.clone().add(B).multiplyScalar(0.5), voxelCores, smoothK);
        }
        const mid = bisectPoint(A, B, 0.5);
        if (frac < 0.5) return bisectPoint(A, mid, frac * 2);
        return bisectPoint(mid, B, (frac - 0.5) * 2);
    }
    function samplePatch(fixedAxis, uAxis, vAxis, anchorPt, uEndPt, vEndPt) {
        const grid = [];
        for (let i = 0; i < gridN; i++) {
            const row = [];
            const u = i / (gridN - 1);
            for (let j = 0; j < gridN; j++) {
                const v = j / (gridN - 1);
                if (anchorPt && uEndPt && vEndPt && (i === 0 || j === 0) && !(i === 0 && j === 0)) {
                    row.push(j === 0 ? bisectPoint(anchorPt, uEndPt, u * 0.5) : bisectPoint(anchorPt, vEndPt, v * 0.5));
                    continue;
                }
                if (anchorPt && i === 0 && j === 0) { row.push(anchorPt); continue; }
                const Vx = uAxis.x * u + vAxis.x * v + fixedAxis.x;
                const Vy = uAxis.y * u + vAxis.y * v + fixedAxis.y;
                const Vz = uAxis.z * u + vAxis.z * v + fixedAxis.z;
                const len = Math.sqrt(Vx * Vx + Vy * Vy + Vz * Vz) || 1;
                row.push(new THREE.Vector3(sphereCenter.x + R * Vx / len, sphereCenter.y + R * Vy / len, sphereCenter.z + R * Vz / len));
            }
            grid.push(row);
        }
        return grid;
    }
    function emitGrid(grid) {
        for (let i = 0; i < gridN - 1; i++) {
            for (let j = 0; j < gridN - 1; j++) {
                const p00 = grid[i][j], p10 = grid[i + 1][j], p11 = grid[i + 1][j + 1], p01 = grid[i][j + 1];
                addPolygon([p00, p10, p11, p01], color, vx, vy, vz, referenceNormal, radiusFeature);
            }
        }
    }
    emitGrid(samplePatch(axisV, axisD, axisU, vPt, dPt, uPt));
    emitGrid(samplePatch(axisD, axisU, axisV, dPt, uPt, vPt));
    emitGrid(samplePatch(axisU, axisV, axisD, uPt, vPt, dPt));
}

// ============================================================
// Persistent mesh store - the part with no editor equivalent. See the
// "Incremental digging" header comment above for the tombstone/free-list
// design and why it avoids relocating untouched triangles entirely.
// ============================================================
const INITIAL_TRI_CAPACITY = 4096;
let triCapacity = INITIAL_TRI_CAPACITY;
let vertCapacity = triCapacity * 3;
let position = new Float32Array(vertCapacity * 3);
let rawNormal = new Float32Array(vertCapacity * 3);
let finalNormal = new Float32Array(vertCapacity * 3);
let rawColor = new Float32Array(vertCapacity * 3);
let finalColor = new Float32Array(vertCapacity * 3);
let rawTexW = new Float32Array(vertCapacity * 6);
let finalTexWA = new Float32Array(vertCapacity * 4);
let finalTexWB = new Float32Array(vertCapacity * 4);
let indexArr = new Uint32Array(vertCapacity);
for (let i = 0; i < vertCapacity; i++) indexArr[i] = i;

let triCount = 0; // high-water mark in triangle slots (includes tombstoned holes)
const freeSlots = []; // reusable tombstoned triangle slot indices

const triOwner = []; // triOwner[slot] = "x,y,z" voxel key, or null for a free slot
const voxelToTriangles = new Map(); // voxel key -> Set<slot>

const normalGroups = new Map(); // "x.xx,y.yy,z.zz" (2dp) -> Set<vertex index>
const colorGroups = new Map();  // "x.xxx,y.yyy,z.zzz" (3dp) -> Set<vertex index>
let dirtyNormalKeys = new Set();
let dirtyColorKeys = new Set();

let mesh = null;
let geometry = null;

function growCapacity(minTriCapacity) {
    let newTriCapacity = triCapacity;
    while (newTriCapacity < minTriCapacity) newTriCapacity *= 2;
    if (newTriCapacity === triCapacity) return;
    const newVertCapacity = newTriCapacity * 3;
    const copy3 = (oldArr) => { const n = new Float32Array(newVertCapacity * 3); n.set(oldArr); return n; };
    position = copy3(position);
    rawNormal = copy3(rawNormal);
    finalNormal = copy3(finalNormal);
    rawColor = copy3(rawColor);
    finalColor = copy3(finalColor);
    const rawTexWNew = new Float32Array(newVertCapacity * 6); rawTexWNew.set(rawTexW); rawTexW = rawTexWNew;
    const texANew = new Float32Array(newVertCapacity * 4); texANew.set(finalTexWA); finalTexWA = texANew;
    const texBNew = new Float32Array(newVertCapacity * 4); texBNew.set(finalTexWB); finalTexWB = texBNew;
    const idxNew = new Uint32Array(newVertCapacity);
    for (let i = 0; i < newVertCapacity; i++) idxNew[i] = i;
    indexArr = idxNew;
    triCapacity = newTriCapacity;
    vertCapacity = newVertCapacity;
}

function normalKeyAt(idx) { const i = idx * 3; return ((position[i] * 100 + 0.5) | 0) + ',' + ((position[i + 1] * 100 + 0.5) | 0) + ',' + ((position[i + 2] * 100 + 0.5) | 0); }
function colorKeyAt(idx) { const i = idx * 3; return ((position[i] * 1000 + 0.5) | 0) + ',' + ((position[i + 1] * 1000 + 0.5) | 0) + ',' + ((position[i + 2] * 1000 + 0.5) | 0); }

function groupAdd(map, key, idx) {
    let set = map.get(key);
    if (!set) { set = new Set(); map.set(key, set); }
    set.add(idx);
}
function groupRemove(map, key, idx) {
    const set = map.get(key);
    if (!set) return;
    set.delete(idx);
    if (set.size === 0) map.delete(key);
}

// Allocates a fresh triangle slot (reusing a tombstoned one if available)
// and writes its 3 vertices' raw data - position/normal/colour/tex-weight -
// then registers it with its owner and both position-group indexes,
// marking those group keys dirty so the final resolve pass (below) picks
// them up. Mirrors addPolygon's per-vertex pushes in the editor, just into
// a stable slot instead of always appending.
function allocTriangle(vx, vy, vz, p0, p1, p2, flatNormal, color, texW6) {
    let slot;
    if (freeSlots.length > 0) slot = freeSlots.pop();
    else {
        slot = triCount++;
        growCapacity(triCount);
    }
    const key = `${vx},${vy},${vz}`;
    triOwner[slot] = key;
    let set = voxelToTriangles.get(key);
    if (!set) { set = new Set(); voxelToTriangles.set(key, set); }
    set.add(slot);

    const pts = [p0, p1, p2];
    for (let c = 0; c < 3; c++) {
        const idx = slot * 3 + c;
        const p = pts[c];
        position[idx * 3] = p.x; position[idx * 3 + 1] = p.y; position[idx * 3 + 2] = p.z;
        rawNormal[idx * 3] = flatNormal.x; rawNormal[idx * 3 + 1] = flatNormal.y; rawNormal[idx * 3 + 2] = flatNormal.z;
        rawColor[idx * 3] = color.r; rawColor[idx * 3 + 1] = color.g; rawColor[idx * 3 + 2] = color.b;
        for (let ch = 0; ch < 6; ch++) rawTexW[idx * 6 + ch] = texW6[ch];

        const nKey = normalKeyAt(idx), cKey = colorKeyAt(idx);
        groupAdd(normalGroups, nKey, idx);
        groupAdd(colorGroups, cKey, idx);
        dirtyNormalKeys.add(nKey);
        dirtyColorKeys.add(cKey);
    }
    return slot;
}

// Tombstones a triangle: unregisters it from its owner/position-groups
// (marking those groups dirty, since the remaining members' average can
// change) and collapses its 3 vertices onto one point so it draws as
// nothing. The slot itself is NOT reused until a later allocTriangle pops
// it off freeSlots - no other triangle's indices move, which is the whole
// point (see the module header).
function freeTriangle(slot) {
    const key = triOwner[slot];
    if (key) {
        const set = voxelToTriangles.get(key);
        if (set) { set.delete(slot); if (set.size === 0) voxelToTriangles.delete(key); }
    }
    triOwner[slot] = null;
    const anchorX = position[slot * 3 * 3], anchorY = position[slot * 3 * 3 + 1], anchorZ = position[slot * 3 * 3 + 2];
    for (let c = 0; c < 3; c++) {
        const idx = slot * 3 + c;
        const nKey = normalKeyAt(idx), cKey = colorKeyAt(idx);
        groupRemove(normalGroups, nKey, idx);
        groupRemove(colorGroups, cKey, idx);
        dirtyNormalKeys.add(nKey);
        dirtyColorKeys.add(cKey);
        position[idx * 3] = anchorX; position[idx * 3 + 1] = anchorY; position[idx * 3 + 2] = anchorZ;
    }
    freeSlots.push(slot);
}

function removeTrianglesOwnedBy(voxelKey) {
    const set = voxelToTriangles.get(voxelKey);
    if (!set) return;
    for (const slot of Array.from(set)) freeTriangle(slot);
}

// Resolves every group a just-finished build()/removeVoxel() touched:
// normal groups average only within the same angle-threshold family
// (ported from rebuildAssembly's per-vertex conditional average - a
// position can legitimately hold two different "smooth families" more
// than 88 degrees apart, e.g. a sharp interior crease), colour/tex-weight
// groups are a plain flat average. Scoped to dirtyNormalKeys/dirtyColorKeys
// only - this is the step that makes a dig's cost independent of level
// size, since those sets only ever contain the handful of positions this
// one edit actually touched.
function resolveDirtyGroups() {
    refreshWetSpots();
    const smoothThreshold = Math.cos(88 * Math.PI / 180);
    
    // Optimize normal groups: pre-compute avg normal per group, then smooth against it
    const normalGroupCache = new Map();
    dirtyNormalKeys.forEach(key => {
        const set = normalGroups.get(key);
        if (!set) return;
        const members = Array.from(set);
        
        // Pre-pass: compute average normal for the group
        let avgX = 0, avgY = 0, avgZ = 0;
        for (const i of members) {
            avgX += rawNormal[i * 3];
            avgY += rawNormal[i * 3 + 1];
            avgZ += rawNormal[i * 3 + 2];
        }
        avgX /= members.length; avgY /= members.length; avgZ /= members.length;
        
        // Apply smoothing based on threshold
        for (const i of members) {
            const nx0 = rawNormal[i * 3], ny0 = rawNormal[i * 3 + 1], nz0 = rawNormal[i * 3 + 2];
            let sx = 0, sy = 0, sz = 0;
            let count = 0;
            for (const j of members) {
                const nx1 = rawNormal[j * 3], ny1 = rawNormal[j * 3 + 1], nz1 = rawNormal[j * 3 + 2];
                if (nx0 * nx1 + ny0 * ny1 + nz0 * nz1 >= smoothThreshold) {
                    sx += nx1; sy += ny1; sz += nz1;
                    count++;
                }
            }
            if (count === 0) {
                finalNormal[i * 3] = nx0; finalNormal[i * 3 + 1] = ny0; finalNormal[i * 3 + 2] = nz0;
            } else {
                const len = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
                finalNormal[i * 3] = sx / len; finalNormal[i * 3 + 1] = sy / len; finalNormal[i * 3 + 2] = sz / len;
            }
        }
    });
    
    dirtyColorKeys.forEach(key => {
        const set = colorGroups.get(key);
        if (!set) return;
        const members = Array.from(set);
        let r = 0, g = 0, b = 0;
        const w = new Array(6).fill(0);
        for (const i of members) {
            r += rawColor[i * 3]; g += rawColor[i * 3 + 1]; b += rawColor[i * 3 + 2];
            for (let c = 0; c < 6; c++) w[c] += rawTexW[i * 6 + c];
        }
        r /= members.length; g /= members.length; b /= members.length;
        for (let c = 0; c < 6; c++) w[c] /= members.length;
        // How new this point is: inside (or on) a fresh cell. By position, so
        // the rim around a hole stays dry.
        let smooth = 0, wet = 0;
        if (sandFresh.size) {
            const i = members[0] * 3, reach = cubeSize * 0.5 + 0.35;
            for (const [key, age] of sandFresh) {
                const c = key.split(',');
                // Round seen from above: a square patch made round holes look square.
                if (Math.abs(position[i + 1] - c[1] * cubeSize) > reach
                    || Math.hypot(position[i] - c[0] * cubeSize, position[i + 2] - c[2] * cubeSize) > reach) continue;
                smooth = Math.max(smooth, 1 - age);
                wet = Math.max(wet, 1 - Math.max(0, age - 0.15) / 0.65);
            }
        }
        for (const i of members) {
            finalColor[i * 3] = r; finalColor[i * 3 + 1] = g; finalColor[i * 3 + 2] = b;
            finalTexWA[i * 4] = w[0]; finalTexWA[i * 4 + 1] = w[1]; finalTexWA[i * 4 + 2] = w[2]; finalTexWA[i * 4 + 3] = w[3];
            finalTexWB[i * 4] = w[4]; finalTexWB[i * 4 + 1] = w[5]; finalTexWB[i * 4 + 2] = smooth; finalTexWB[i * 4 + 3] = wet;
        }
    });
    dirtyNormalKeys = new Set();
    dirtyColorKeys = new Set();
}

// addPolygon equivalent: normal/diagonal-pick/fan-triangulation logic
// ported verbatim from the editor, but instead of pushing into a throwaway
// `builder` it computes the triangle's colour/tex-weight inline (see the
// module header - this replaces the editor's separate "overwrite every
// triangle from voxelColors/voxelBlockType after the fact" pass, since
// colorByVoxel is unconditionally true for this live level, that overwrite
// pass is equivalent to just computing it once, right here) and calls
// allocTriangle per resulting triangle.
function addPolygon(pts, baseColor, vx, vy, vz, referenceNormal = null, radiusFeature = null) {
    if (pts.length < 3) return;
    const normal = new THREE.Vector3();
    for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        normal.x += (p1.y - p2.y) * (p1.z + p2.z);
        normal.y += (p1.z - p2.z) * (p1.x + p2.x);
        normal.z += (p1.x - p2.x) * (p1.y + p2.y);
    }
    if (normal.lengthSq() < 0.0001) {
        if (referenceNormal) normal.copy(referenceNormal);
        else normal.set(0, 1, 0);
    } else normal.normalize();
    if (referenceNormal && normal.dot(referenceNormal) < 0) { pts.reverse(); normal.negate(); }

    const offset = normal.clone().multiplyScalar(explodeFactor * 0.45); // explodeFactor is always 0 in-game, kept for parity
    const shiftedPts = pts.map(p => p.clone().add(offset));

    if (radiusFeature) {
        let feature = radiusFeatureCatalog.get(radiusFeature.key);
        if (!feature) {
            feature = {
                key: radiusFeature.key,
                owner: `${vx},${vy},${vz}`,
                type: radiusFeature.type,
                center: radiusFeature.center.clone(),
                axis: radiusFeature.axis ? radiusFeature.axis.clone() : null,
                radialAxis: radiusFeature.radialAxis.clone(),
                vertexKeys: new Set()
            };
            radiusFeatureCatalog.set(feature.key, feature);
        }
        shiftedPts.forEach(point => feature.vertexKeys.add(vertKey(point.x, point.y, point.z)));
    }

    const triPts = shiftedPts.length === 4
        ? pickQuadDiagonalOrder(shiftedPts[0], shiftedPts[1], shiftedPts[2], shiftedPts[3], normal)
        : shiftedPts;

    const key = `${vx},${vy},${vz}`;
    const blockType = voxelBlockType.get(key);
    const blockWeights = blockType ? getBlockTypeTexWeights(blockType, hasVoxel(vx, vy + 1, vz), normal.y, growthOf(key)) : null;
    const texW6 = new Array(6).fill(0);
    if (blockWeights) {
        for (const [slot, w] of blockWeights) if (w > 0) texW6[slot] += w;
    } else {
        const slot = voxelTexSlot.get(key);
        if (slot !== undefined && texturePalette[slot]) texW6[slot] = 1;
    }
    const vcol = getVoxelColor(vx, vy, vz);

    for (let i = 1; i < triPts.length - 1; i++) {
        allocTriangle(vx, vy, vz, triPts[0], triPts[i], triPts[i + 1], normal, vcol, texW6);
    }
}

// ============================================================
// Face / edge / corner walk - ported from rebuildAssembly, restricted to
// iterate over a given list of voxel coordinates (instead of always
// `voxels.forEach`) so the SAME code serves both the one-time full build
// and an incremental dig's localized re-walk. Every `hasVoxel`/neighbour
// lookup inside still reads the live, already-updated global `voxels` Map
// regardless of which coordinates this call is iterating, so boundary
// faces toward a freshly-dug hole come out correct automatically.
// ============================================================
function walkVoxelList(coords) {
    _projCache = new Map();
    _projCacheHits = 0; _projCacheMisses = 0;
    const voxelCoreMap = new Map();
    const voxelCores = [];
    coords.forEach(({ x: vx, y: vy, z: vz }) => {
        const key = `${vx},${vy},${vz}`;
        if (!hasVoxel(vx, vy, vz) || voxelCoreMap.has(key)) return;
        const S = cubeSize, B = S / 2 - bevelRadius;
        const core = {
            cx: vx * S, cy: vy * S, cz: vz * S,
            px: hasVoxel(vx + 1, vy, vz) ? S / 2 : B, nx: hasVoxel(vx - 1, vy, vz) ? S / 2 : B,
            py: hasVoxel(vx, vy + 1, vz) ? S / 2 : B, ny: hasVoxel(vx, vy - 1, vz) ? S / 2 : B,
            pz: hasVoxel(vx, vy, vz + 1) ? S / 2 : B, nz: hasVoxel(vx, vy, vz - 1) ? S / 2 : B
        };
        voxelCoreMap.set(key, core);
        voxelCores.push(core);
    });
    // For the one-time full build(), `coords` IS every voxel in the level, so
    // this `voxelCores` is identical to what the editor's rebuildAssembly
    // passed into projectToSDF for edge subdivision. For an incremental dig,
    // `coords` is only the 27-voxel neighbourhood - narrower than the
    // editor's own (always-global) list - but projectToSDF's edge-level call
    // never uses smoothK (plain hard min, see the `else if (d < minDist)`
    // branch below), and a hard min over signed distances is decided by
    // whichever voxel is PHYSICALLY closest to the point being projected;
    // for a point on/near one edge, that is always one of its own Chebyshev-1
    // neighbours, all of which are in `coords` here. A voxel elsewhere in the
    // level could only win that argmin by being closer than a local voxel,
    // which is geometrically impossible at any terrain scale this builds.

    const emittedEdges = new Set(), emittedCorners = new Set();
    const boundaryCache = new Map();
    const whiteColor = new THREE.Color(0xffffff); // colorByVoxel always overrides this - see addPolygon

    coords.forEach(({ x: vx, y: vy, z: vz }) => {
        if (!hasVoxel(vx, vy, vz)) return;
        DIRS.forEach(D => {
            if (hasVoxel(vx + D.x, vy + D.y, vz + D.z)) return;
            let U = new THREE.Vector3();
            if (Math.abs(D.x) > 0.5) U.set(0, 1, 0); else if (Math.abs(D.y) > 0.5) U.set(0, 0, 1); else U.set(1, 0, 0);
            const V = new THREE.Vector3().crossVectors(D, U).round();

            const selfKey = `${vx},${vy},${vz}`;
            if (!_walkOwnerFilter || _walkOwnerFilter.has(selfKey)) {
                const p1 = getFaceVertex(vx, vy, vz, D, U, V), p2 = getFaceVertex(vx, vy, vz, D, U.clone().negate(), V);
                const p3 = getFaceVertex(vx, vy, vz, D, U.clone().negate(), V.clone().negate()), p4 = getFaceVertex(vx, vy, vz, D, U, V.clone().negate());
                addPolygon([p1, p2, p3, p4], whiteColor, vx, vy, vz);
            }

            [U, V, U.clone().negate(), V.clone().negate()].forEach(E => {
                const bE = hasVoxel(vx + E.x, vy + E.y, vz + E.z), bED = hasVoxel(vx + E.x + D.x, vy + E.y + D.y, vz + E.z + D.z);
                let isConcave = false;
                if (!bE) { /* convex, keep going */ } else if (bE && bED) isConcave = true; else return;
                // A concave edge is reachable from both voxels it joins. Only
                // the smaller key emits it, so its owner never depends on walk
                // order - otherwise a dig re-emitted edges still owned (and
                // kept) by a voxel outside its region: two copies, z-fighting.
                if (isConcave && `${vx + E.x + D.x},${vy + E.y + D.y},${vz + E.z + D.z}` < selfKey) return;
                // Context-ring voxels (incremental walk) are walked only so the
                // corners being rebuilt find their neighbours' edge midpoints in
                // boundaryCache - their own triangles were never removed.
                const emit = !_walkOwnerFilter || _walkOwnerFilter.has(selfKey);
                if (!emit && bevelDetail === 1) return;

                let edgeKey = `${vx},${vy},${vz}_${D.x},${D.y},${D.z}`;
                let f2 = isConcave ? `${vx + E.x + D.x},${vy + E.y + D.y},${vz + E.z + D.z}_${-E.x},${-E.y},${-E.z}` : `${vx},${vy},${vz}_${E.x},${E.y},${E.z}`;
                edgeKey = [edgeKey, f2].sort().join('||');
                if (emittedEdges.has(edgeKey)) return;
                emittedEdges.add(edgeKey);

                const axis = new THREE.Vector3().crossVectors(D, E).round();
                const p1a = getFaceVertex(vx, vy, vz, D, E, axis), p1b = getFaceVertex(vx, vy, vz, D, E, axis.clone().negate());
                let p2a, p2b;
                if (!isConcave) {
                    p2a = getFaceVertex(vx, vy, vz, E, D, axis.clone().negate()); p2b = getFaceVertex(vx, vy, vz, E, D, axis);
                } else {
                    p2a = getFaceVertex(vx + E.x + D.x, vy + E.y + D.y, vz + E.z + D.z, E.clone().negate(), D.clone().negate(), axis.clone().negate());
                    p2b = getFaceVertex(vx + E.x + D.x, vy + E.y + D.y, vz + E.z + D.z, E.clone().negate(), D.clone().negate(), axis);
                }
                if (!(p1a && p1b && p2a && p2b)) return;

                const edgeCenter = p1a.clone().add(p1b).add(p2a).add(p2b).multiplyScalar(0.25);
                const edgeRadialAxis = D.clone().add(E).normalize();
                if (edgeRadialAxis.lengthSq() < 1e-8) edgeRadialAxis.set(0, 1, 0);
                const edgeFeature = { key: `edge:${edgeKey}`, type: 'edge', center: edgeCenter, axis: axis.clone(), radialAxis: edgeRadialAxis };

                const segments = Math.pow(2, bevelDetail - 1);
                const isInvertedEdge = isConcave ? shapeInvertConfig.concaveEdge : shapeInvertConfig.edge;
                const edgePlane = new THREE.Plane().setFromCoplanarPoints(p1a, p2b, p1b);

                if (segments > 1 && explodeFactor === 0) {
                    const profileA = [p1a], profileB = [p1b];
                    for (let i = 1; i < segments; i++) {
                        const t = i / segments;
                        const flatA = p1a.clone().lerp(p2b, t), flatB = p1b.clone().lerp(p2a, t);
                        const flatMid = flatA.clone().lerp(flatB, 0.5);
                        const projMid = projectToSDF(flatMid, voxelCores);
                        const off = projMid.clone().sub(flatMid);
                        profileA.push(flatA.clone().add(off));
                        profileB.push(flatB.clone().add(off));
                    }
                    profileA.push(p2b); profileB.push(p2a);

                    if (isInvertedEdge && edgePlane && edgePlane.normal.lengthSq() > 0.001) {
                        const reflect = (p) => {
                            const ref = new THREE.Vector3();
                            edgePlane.projectPoint(p, ref);
                            return ref.clone().multiplyScalar(2).sub(p);
                        };
                        for (let i = 0; i < profileA.length; i++) { profileA[i] = reflect(profileA[i]); profileB[i] = reflect(profileB[i]); }
                    }
                    cacheAllMidpoints(profileA, boundaryCache);
                    cacheAllMidpoints(profileB, boundaryCache);
                    if (emit) for (let i = 0; i < segments; i++) {
                        addPolygon([profileA[i], profileB[i], profileB[i + 1], profileA[i + 1]], whiteColor, vx, vy, vz, null, edgeFeature);
                    }
                } else if (emit) {
                    addPolygon([p1a, p1b, p2a, p2b], whiteColor, vx, vy, vz, null, edgeFeature);
                }
            });
        });
    });

    const corners = new Set();
    coords.forEach(({ x: vx, y: vy, z: vz }) => {
        if (!hasVoxel(vx, vy, vz)) return;
        if (_walkOwnerFilter && !_walkOwnerFilter.has(`${vx},${vy},${vz}`)) return;
        for (let dx of [-0.5, 0.5]) for (let dy of [-0.5, 0.5]) for (let dz of [-0.5, 0.5]) corners.add(`${vx + dx},${vy + dy},${vz + dz}`);
    });

    corners.forEach(cornerKey => {
        const [cx, cy, cz] = cornerKey.split(',').map(Number), presentVoxels = [];
        for (let dx of [-0.5, 0.5]) for (let dy of [-0.5, 0.5]) for (let dz of [-0.5, 0.5]) {
            const sx = Math.floor(cx + dx), sy = Math.floor(cy + dy), sz = Math.floor(cz + dz);
            if (hasVoxel(sx, sy, sz)) presentVoxels.push({ x: sx, y: sy, z: sz, key: `${sx},${sy},${sz}` });
        }
        // Buried corner: all eight cells round it are solid, so every
        // member's getFaceVertex toward it returns null (its face is
        // covered) and nothing is emitted - skip the connectivity search
        // and the eight lookups straight away. Most corners of a dig's
        // 5x5x5 region are buried ones.
        if (presentVoxels.length === 8) return;

        const visited = new Set(), components = [];
        presentVoxels.forEach(node => {
            if (visited.has(node.key)) return;
            const comp = [], queue = [node];
            visited.add(node.key);
            while (queue.length > 0) {
                const curr = queue.shift();
                comp.push(curr);
                presentVoxels.forEach(other => {
                    if (!visited.has(other.key) && areConnected(curr, other, cx, cy, cz)) { visited.add(other.key); queue.push(other); }
                });
            }
            components.push(comp);
        });

        components.forEach(comp => {
            const uniqueCornerKey = `${cx},${cy},${cz}[${comp.map(v => v.key).sort().join('|')}]`;
            if (emittedCorners.has(uniqueCornerKey)) return;
            emittedCorners.add(uniqueCornerKey);
            // Owned by comp[0]. Outside an incremental region its triangles
            // were never removed, so emitting again would duplicate them.
            if (_walkOwnerFilter && !_walkOwnerFilter.has(comp[0].key)) return;

            const compCores = comp.map(m => voxelCoreMap.get(m.key)).filter(Boolean);
            let cornerPts = [];
            comp.forEach(member => {
                const cD = new THREE.Vector3(Math.sign(cx - member.x), 0, 0), cU = new THREE.Vector3(0, Math.sign(cy - member.y), 0), cV = new THREE.Vector3(0, 0, Math.sign(cz - member.z));
                [[cD, cU, cV], [cU, cD, cV], [cV, cD, cU]].forEach(([nD, nU, nV]) => {
                    const pt = getFaceVertex(member.x, member.y, member.z, nD, nU, nV);
                    if (pt) cornerPts.push(pt);
                });
            });
            if (cornerPts.length < 3) return;

            const uniquePts = [];
            for (let i = 0; i < cornerPts.length; i++) {
                let dup = false;
                for (let j = 0; j < uniquePts.length; j++) if (cornerPts[i].distanceToSquared(uniquePts[j]) < 0.0001) { dup = true; break; }
                if (!dup) uniquePts.push(cornerPts[i]);
            }
            cornerPts = uniquePts;
            if (cornerPts.length < 3) return;

            let center = new THREE.Vector3();
            cornerPts.forEach(p => center.add(p));
            center.divideScalar(cornerPts.length);

            const voxelCentroid = new THREE.Vector3();
            comp.forEach(m => voxelCentroid.add(new THREE.Vector3(m.x, m.y, m.z).multiplyScalar(cubeSize)));
            voxelCentroid.multiplyScalar(1 / comp.length);

            let averageDir = new THREE.Vector3();
            cornerPts.forEach(p => averageDir.add(p.clone().sub(voxelCentroid)));
            averageDir.normalize();
            if (averageDir.lengthSq() < 0.001) averageDir = center.clone().sub(voxelCentroid).normalize();
            if (averageDir.lengthSq() < 0.001) averageDir.set(0, 1, 0);
            const cornerFeature = {
                key: `corner:${uniqueCornerKey}`,
                type: 'corner',
                center: center.clone(),
                axis: null,
                radialAxis: averageDir.clone()
            };

            const up = Math.abs(averageDir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
            const right = new THREE.Vector3().crossVectors(up, averageDir).normalize();
            const forward = new THREE.Vector3().crossVectors(averageDir, right).normalize();
            cornerPts.sort((a, b) => {
                const va = a.clone().sub(center), vb = b.clone().sub(center);
                return Math.atan2(va.dot(forward), va.dot(right)) - Math.atan2(vb.dot(forward), vb.dot(right));
            });

            if (cornerPts.length === 4) {
                const toUV = p => { const v = p.clone().sub(center); return [v.dot(right), v.dot(forward)]; };
                const uv = cornerPts.map(toUV);
                const cross2 = (ax, ay, bx, by) => ax * by - ay * bx;
                const oppositeSides = (o1, o2, refA, refB) => {
                    const ex = refB[0] - refA[0], ey = refB[1] - refA[1];
                    const s1 = cross2(ex, ey, o1[0] - refA[0], o1[1] - refA[1]);
                    const s2 = cross2(ex, ey, o2[0] - refA[0], o2[1] - refA[1]);
                    return (s1 > 0) !== (s2 > 0);
                };
                const diag02Valid = oppositeSides(uv[1], uv[3], uv[0], uv[2]);
                const diag13Valid = oppositeSides(uv[0], uv[2], uv[1], uv[3]);
                let useDiag02;
                if (diag02Valid && diag13Valid) useDiag02 = cornerPts[0].distanceTo(cornerPts[2]) <= cornerPts[1].distanceTo(cornerPts[3]);
                else useDiag02 = diag02Valid;
                if (!useDiag02) cornerPts = [cornerPts[1], cornerPts[2], cornerPts[3], cornerPts[0]];
            }

            let hasDiag = false;
            for (let i = 0; i < comp.length && !hasDiag; i++) for (let j = i + 1; j < comp.length; j++) if (getManhattanDist(comp[i], comp[j]) === 3) { hasDiag = true; break; }

            let isExtrusionCorner = false;
            if (hasDiag && comp.length === 5) {
                let maxNeighborsInCluster = 0;
                for (let i = 0; i < comp.length; i++) {
                    let localNeighbors = 0;
                    for (let j = 0; j < comp.length; j++) if (i !== j && getManhattanDist(comp[i], comp[j]) === 1) localNeighbors++;
                    if (localNeighbors > maxNeighborsInCluster) maxNeighborsInCluster = localNeighbors;
                }
                if (maxNeighborsInCluster >= 3) isExtrusionCorner = true;
            }

            let activeKey = 'corner';
            if (hasDiag) {
                if (comp.length === 5) activeKey = isExtrusionCorner ? 'extrusionCorner' : 'complexSaddle';
                else if (comp.length === 4) activeKey = 'saddleConcaveCorner';
                else activeKey = 'concaveCorner';
            } else {
                if (comp.length === 4) activeKey = 'threeWay';
                else if (comp.length === 3) activeKey = 'innerCorner';
                else if (comp.length === 2) activeKey = 'creaseCorner';
                else activeKey = 'corner';
            }
            const isInverted = shapeInvertConfig[activeKey];
            const cornerSmoothK = (activeKey === 'complexSaddle') ? bevelRadius * 1.1 : 0;

            if (bevelDetail > 1 && explodeFactor === 0) {
                const subdivisionDepth = bevelDetail - 1;
                if (activeKey === 'corner' && cornerPts.length === 3) {
                    const cornerMember = comp[0];
                    const axisD = new THREE.Vector3(Math.sign(cx - cornerMember.x), 0, 0);
                    const axisU = new THREE.Vector3(0, Math.sign(cy - cornerMember.y), 0);
                    const axisV = new THREE.Vector3(0, 0, Math.sign(cz - cornerMember.z));
                    const memberWorld = new THREE.Vector3(cornerMember.x, cornerMember.y, cornerMember.z).multiplyScalar(cubeSize);
                    const Bshrunk = cubeSize / 2 - bevelRadius;
                    const sphereCenter = memberWorld.clone().add(axisD.clone().multiplyScalar(Bshrunk)).add(axisU.clone().multiplyScalar(Bshrunk)).add(axisV.clone().multiplyScalar(Bshrunk));
                    const gridN = Math.pow(2, Math.max(0, subdivisionDepth - 1)) + 1;
                    const dPt = getFaceVertex(cornerMember.x, cornerMember.y, cornerMember.z, axisD, axisU, axisV);
                    const uPt = getFaceVertex(cornerMember.x, cornerMember.y, cornerMember.z, axisU, axisD, axisV);
                    const vPt = getFaceVertex(cornerMember.x, cornerMember.y, cornerMember.z, axisV, axisD, axisU);
                    buildSpherifiedCornerCap(sphereCenter, bevelRadius, axisD, axisU, axisV, gridN, whiteColor, cornerMember.x, cornerMember.y, cornerMember.z, averageDir, boundaryCache, compCores, cornerSmoothK, dPt, uPt, vPt, cornerFeature);
                } else if (cornerPts.length >= 5 && activeKey !== 'innerCorner' && activeKey !== 'extrusionCorner' && subdivisionDepth < 2) {
                    const projCenterN = center.clone();
                    const n = cornerPts.length;
                    const bcMidN = [];
                    for (let i = 0; i < n; i++) {
                        const A = cornerPts[i], B = cornerPts[(i + 1) % n];
                        const cachedMid = boundaryCache.get(boundaryEdgeKey(A, B));
                        bcMidN.push(cachedMid || A.clone().add(B).multiplyScalar(0.5));
                    }
                    for (let i = 0; i < n; i++) {
                        const bcPrev = bcMidN[(i - 1 + n) % n], bcNext = bcMidN[i];
                        addPolygon([bcPrev, cornerPts[i], bcNext, projCenterN], whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, cornerFeature);
                    }
                } else if (cornerPts.length === 3) {
                    const plane = new THREE.Plane().setFromCoplanarPoints(cornerPts[0], cornerPts[1], cornerPts[2]);
                    subdivideTriangle(cornerPts[0], cornerPts[1], cornerPts[2], subdivisionDepth, whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, compCores, plane, isInverted, boundaryCache, undefined, cornerSmoothK, cornerFeature);
                } else if (cornerPts.length === 4) {
                    const sharedPlane4 = new THREE.Plane().setFromNormalAndCoplanarPoint(averageDir.clone(), center);
                    subdivideTriangle(cornerPts[0], cornerPts[1], cornerPts[2], subdivisionDepth, whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, compCores, sharedPlane4, isInverted, boundaryCache, undefined, cornerSmoothK, cornerFeature);
                    subdivideTriangle(cornerPts[0], cornerPts[2], cornerPts[3], subdivisionDepth, whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, compCores, sharedPlane4, isInverted, boundaryCache, undefined, cornerSmoothK, cornerFeature);
                } else {
                    const n = cornerPts.length;
                    const apex = projectToSDF(center.clone(), compCores, cornerSmoothK);
                    const sharedPlaneN = new THREE.Plane().setFromNormalAndCoplanarPoint(averageDir.clone(), center);
                    for (let i = 0; i < n; i++) subdivideTriangle(apex, cornerPts[i], cornerPts[(i + 1) % n], subdivisionDepth, whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, compCores, sharedPlaneN, isInverted, boundaryCache, undefined, cornerSmoothK, cornerFeature);
                }
            } else {
                if (cornerPts.length === 3) addPolygon([cornerPts[0], cornerPts[1], cornerPts[2]], whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, cornerFeature);
                else if (cornerPts.length === 4) addPolygon([cornerPts[0], cornerPts[1], cornerPts[2], cornerPts[3]], whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, cornerFeature);
                else {
                    const projCenter = center.clone();
                    for (let i = 0; i < cornerPts.length; i++) addPolygon([projCenter, cornerPts[i], cornerPts[(i + 1) % cornerPts.length]], whiteColor, comp[0].x, comp[0].y, comp[0].z, averageDir, cornerFeature);
                }
            }
        });
    });
}

// Every coordinate within Chebyshev distance r of (x,y,z).
function neighborhood(x, y, z, r) {
    const out = [];
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) out.push({ x: x + dx, y: y + dy, z: z + dz });
    return out;
}

// Incremental re-mesh around one edited voxel. The REGION (distance 2) is
// stripped and re-emitted: a feature the edit changes touches a voxel next to
// it, so its owner can be two cells out. At subdivision > 1 a CONTEXT ring
// (distance 3) is walked too, emitting nothing, so the region's border sees
// the same SDF cores and cached edge midpoints a full build would.
function remeshAround(x, y, z, editVoxel) {
    const region = neighborhood(x, y, z, 2);
    const regionKeys = new Set();
    region.forEach(({ x: rx, y: ry, z: rz }) => { const rk = `${rx},${ry},${rz}`; regionKeys.add(rk); removeTrianglesOwnedBy(rk); });
    editVoxel();
    dropRegionFeatures(regionKeys);
    _walkOwnerFilter = regionKeys;
    try { walkVoxelList(bevelDetail > 1 ? neighborhood(x, y, z, 3) : region); }
    finally { _walkOwnerFilter = null; }
    if (radiusRange || radiusFeatureRadii.size) {
        const nearKeys = new Set(neighborhood(x, y, z, 4).map(c => `${c.x},${c.y},${c.z}`));
        if (!radiusRange) inheritMissingRadii(regionKeys, nearKeys);
        applyRadiusFeatureTransform(regionKeys, nearKeys);
    }
    resolveDirtyGroups();
    syncGeometry(false);
}

// ============================================================
// Terrain data generator - ported from voxel_terrain_gen.js's
// generateArchipelagoLevel, minus every scene/DOM side effect (no
// bevelRadius/colorByVoxel globals to flip, no rebuildAssembly/
// recenterCamera/addIslandWaterPlane/showToast calls - those belonged to
// the editor's own preset button, not to mesh data). Returns plain Maps
// for build() to consume; the voxel GRID coordinates this produces are
// identical regardless of cubeSize (cubeSize only scales how a grid
// coordinate maps to a WORLD position, inside walkVoxelList/getFaceVertex
// above), so this needed no change for the 2.0->3.0 scale decision.
// ============================================================
function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
export const WATER_LEVEL = 1;

export function generateArchipelagoVoxelData(opts) {
    opts = opts || {};
    const seed = opts.seed !== undefined ? opts.seed : 4242;
    const R = opts.R || 15; // Reduced from 17 to 15 for faster generation
    
    const _genStart = performance.now();

    const outVoxels = new Map();
    const outBlockType = new Map();
    const outTexSlot = new Map();

    const rng = mulberry32(seed);

    const PLATEAU_THRESHOLD = 0.5;
    function plateauMask(x, z) {
        return Math.sin(x * 0.1 + 3.1) * Math.cos(z * 0.12 - 2.4) + Math.sin((x - z) * 0.065 + 1.0) * 0.55;
    }
    function mainLandHeight(x, z) {
        const dist = Math.sqrt(x * x + z * z);
        const edge = Math.max(0, Math.min(1, (R - dist) / 3.5));
        if (edge <= 0) return 0;
        if (plateauMask(x, z) > PLATEAU_THRESHOLD) return Math.max(0, Math.round((WATER_LEVEL + 2) * edge));
        const hills = 1.7 * Math.sin(x * 0.4 + 1.1) * Math.cos(z * 0.33 + 0.6)
                    + 1.0 * Math.sin(x * 0.24 - 0.5) * Math.cos(z * 0.38 + 2.0)
                    + 0.5 * Math.sin((x + z) * 0.2 + 0.4);
        const jitter = (rng() - 0.5) * 0.5;
        return Math.max(0, Math.round((WATER_LEVEL + 1.3 + hills + jitter) * edge));
    }

    const heightAt = new Map();
    for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) heightAt.set(`${x},${z}`, mainLandHeight(x, z));

    const NUM_SATELLITE_ISLANDS = 4; // Reduced from 6 to 4 for 33% fewer satellite islands
    for (let i = 0; i < NUM_SATELLITE_ISLANDS; i++) {
        const angle = (i / NUM_SATELLITE_ISLANDS) * Math.PI * 2 + rng() * 0.5;
        const ringDist = R + 6 + rng() * 7;
        const cx = Math.round(Math.cos(angle) * ringDist), cz = Math.round(Math.sin(angle) * ringDist);
        const ir = 2 + Math.floor(rng() * 3);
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

    let hillKey = null, hillH = -1;
    heightAt.forEach((h, key) => {
        const [hx] = key.split(',').map(Number);
        if (hx > -R * 0.25) return;
        if (h > hillH) { hillH = h; hillKey = key; }
    });
    const [hillX, hillZ] = hillKey.split(',').map(Number);
    const tunnelZ = hillZ;
    const tunnelXStart = hillX - 4, tunnelXEnd = hillX + 1;
    for (let x = tunnelXStart - 1; x <= tunnelXEnd + 1; x++) {
        for (let dz = -1; dz <= 1; dz++) {
            const key = `${x},${tunnelZ + dz}`;
            heightAt.set(key, Math.max(heightAt.get(key) || 0, 5));
        }
    }
    const caveFloorY = 1, caveCeilY = 2;
    const caveTunnelKeys = new Set();
    const caveWallKeys = new Set();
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
    caveWallKeys.add(`${tunnelXStart - 1},${caveFloorY},${tunnelZ}`);
    caveWallKeys.add(`${tunnelXStart - 1},${caveCeilY},${tunnelZ}`);

    const pathKeys = new Set();
    const pathHeight = caveFloorY;
    for (let x = tunnelXEnd + 2; x <= 0; x++) {
        for (let dz = -1; dz <= 1; dz++) {
            const key = `${x},${tunnelZ + dz}`;
            pathKeys.add(key);
            heightAt.set(key, pathHeight);
        }
    }

    let maxIslandDist = R;
    heightAt.forEach((h, colKey) => {
        if (h <= 0) return;
        const [x, z] = colKey.split(',').map(Number);
        maxIslandDist = Math.max(maxIslandDist, Math.sqrt(x * x + z * z));
        const isBeach = h <= WATER_LEVEL + 1;
        const isPathCol = pathKeys.has(colKey);
        for (let y = 0; y <= h; y++) {
            const vKey = `${x},${y},${z}`;
            if (caveTunnelKeys.has(vKey)) continue;
            outVoxels.set(vKey, true);
            if (caveWallKeys.has(vKey)) outTexSlot.set(vKey, STONE_SLOT);
            else if (isPathCol && y === h) outTexSlot.set(vKey, STONE_SLOT);
            else if (isBeach) outTexSlot.set(vKey, SAND_SLOT);
            else outBlockType.set(vKey, 'soil');
        }
    });

    const _genEnd = performance.now();
    const genMs = (_genEnd - _genStart).toFixed(0);
    console.log(`terrain gen: ${genMs}ms  voxels=${outVoxels.size}  blockTypes=${outBlockType.size}  texSlots=${outTexSlot.size}`);
    
    return { voxels: outVoxels, voxelBlockType: outBlockType, voxelTexSlot: outTexSlot, maxIslandDist };
}

// ============================================================
// Public API
// ============================================================

// The generator leaves lakes as holes straight down to the seabed: twice the
// depth of the sea's edge, and a six-unit wall to get out of. This gives each
// enclosed lake a one-cube sand shelf round its shore; the middle stays deep.
// Applied to the data after generation, so the worker's copy of the generator
// needs no matching change. Returns the number of cubes added.
export function addLakeShallows(data) {
    const land = new Set();
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const key of data.voxels.keys()) {
        const [x, , z] = key.split(',').map(Number);
        land.add(x + ',' + z);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    // Empty columns reachable from outside are the sea; the rest are lakes.
    x0--; x1++; z0--; z1++;
    const sea = new Set([x0 + ',' + z0]);
    const queue = [[x0, z0]];
    while (queue.length) {
        const [x, z] = queue.pop();
        for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
            const k = nx + ',' + nz;
            if (nx < x0 || nx > x1 || nz < z0 || nz > z1 || sea.has(k) || land.has(k)) continue;
            sea.add(k);
            queue.push([nx, nz]);
        }
    }
    let added = 0;
    for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
            if (land.has(x + ',' + z) || sea.has(x + ',' + z)) continue;
            let shore = false;
            for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (land.has((x + dx) + ',' + (z + dz))) shore = true;
            if (!shore) continue;
            const key = `${x},0,${z}`;
            data.voxels.set(key, true);
            data.voxelTexSlot.set(key, SAND_SLOT);
            added++;
        }
    }
    return added;
}

// One-time full build from a fresh voxel dataset (the shape
// generateArchipelagoVoxelData returns). Equivalent to calling
// rebuildAssembly() once in the editor - walks every voxel.
export function build(voxelData) {
    voxels.clear(); voxelBlockType.clear(); voxelTexSlot.clear(); voxelColors.clear();
    voxelData.voxels.forEach((v, k) => voxels.set(k, v));
    voxelData.voxelBlockType.forEach((v, k) => voxelBlockType.set(k, v));
    voxelData.voxelTexSlot.forEach((v, k) => voxelTexSlot.set(k, v));

    // Reset the persistent store entirely - this IS the one O(level size)
    // pass, same as the editor's own full rebuild, but it only ever runs
    // once, at level load.
    triCount = 0; freeSlots.length = 0;
    triOwner.length = 0; voxelToTriangles.clear();
    normalGroups.clear(); colorGroups.clear();
    dirtyNormalKeys = new Set(); dirtyColorKeys = new Set();
    radiusFeatureCatalog = new Map();

    growCapacity(voxels.size * 8);

    const allCoords = Array.from(voxels.keys()).map(k => {
        const [x, y, z] = k.split(',').map(Number);
        return { x, y, z };
    });
    const _b0 = performance.now();
    walkVoxelList(allCoords);
    const _b1 = performance.now();
    applyRadiusFeatureTransform();
    const _b1b = performance.now();
    resolveDirtyGroups();
    const _b2 = performance.now();
    syncGeometry(true);
    const _b3 = performance.now();

    const walkMs = (_b1-_b0).toFixed(0);
    const radiusMs = (_b1b-_b1).toFixed(0);
    const resolveMs = (_b2-_b1b).toFixed(0);
    const syncMs = (_b3-_b2).toFixed(0);
    const totalMs = (_b3-_b0).toFixed(0);
    console.log(`build breakdown: walk ${walkMs}ms  radius ${radiusMs}ms  resolve ${resolveMs}ms  sync ${syncMs}ms  total ${totalMs}ms  voxels=${voxels.size}  tris=${triCount}  features=${radiusFeatureCatalog.size}  proj hits/misses=${_projCacheHits}/${_projCacheMisses}`);
    return mesh;
}

// Removes one voxel and incrementally patches the live mesh. Returns false
// (no-op) if there is nothing there or it isn't destructible - callers
// should check isDestructible() themselves before showing a "Dig" prompt,
// but this stays safe to call unconditionally too.
// Many voxels at once (terrain streaming): same strip-and-re-emit as
// remeshAround, over the union of every changed cell's neighbourhood.
export function updateVoxels(removes, adds) {
    // The changes arrive as one compact patch (a tile, or a strip of tiles), so
    // their bounding box stands in for the union of every neighbourhood -
    // building that union cost a quarter of a streamed tile. Call separately
    // for patches that are far apart, or the box swallows what lies between.
    const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const list of [removes, adds]) {
        for (const c of list) {
            for (const a of ['x', 'y', 'z']) { if (c[a] < lo[a]) lo[a] = c[a]; if (c[a] > hi[a]) hi[a] = c[a]; }
        }
    }
    const cellsWithin = (r) => {
        const out = new Map();
        for (let x = lo.x - r; x <= hi.x + r; x++) for (let y = lo.y - r; y <= hi.y + r; y++) for (let z = lo.z - r; z <= hi.z + r; z++) {
            out.set(`${x},${y},${z}`, { x, y, z });
        }
        return out;
    };
    const region = cellsWithin(2);
    const regionKeys = new Set(region.keys());
    regionKeys.forEach(removeTrianglesOwnedBy);
    for (const { key } of removes) {
        voxels.delete(key); voxelBlockType.delete(key); voxelTexSlot.delete(key); voxelColors.delete(key);
        grassGrowth.delete(key);
    }
    for (const a of adds) {
        voxels.set(a.key, true);
        if (a.type) voxelBlockType.set(a.key, a.type);
        if (a.slot !== undefined) voxelTexSlot.set(a.key, a.slot);
    }
    dropRegionFeatures(regionKeys);
    _walkOwnerFilter = regionKeys;
    try { walkVoxelList(Array.from((bevelDetail > 1 ? cellsWithin(3) : region).values())); }
    finally { _walkOwnerFilter = null; }
    if (radiusRange) applyRadiusFeatureTransform(regionKeys, new Set(cellsWithin(4).keys()));
    resolveDirtyGroups();
    // Frees the old GPU buffers; syncGeometry makes new attributes every
    // time, and streaming does this over and over.
    geometry.dispose();
    syncGeometry(false);
}

export function removeVoxel(x, y, z) {
    const key = `${x},${y},${z}`;
    if (!voxels.has(key)) return false;
    const t0 = performance.now();
    remeshAround(x, y, z, () => {
        voxels.delete(key); voxelBlockType.delete(key); voxelTexSlot.delete(key); voxelColors.delete(key);
        grassGrowth.delete(key);
        const belowKey = `${x},${y - 1},${z}`;
        if (voxelBlockType.get(belowKey) === 'soil') grassGrowth.set(belowKey, 0);
        sandFresh.set(key, 0);
    });
    console.log(`dig ${key}: ${(performance.now() - t0).toFixed(1)}ms`);
    return true;
}

export function addVoxel(x, y, z, blockType, texSlot) {
    const key = `${x},${y},${z}`;
    if (voxels.has(key)) return false;
    const t0 = performance.now();
    remeshAround(x, y, z, () => {
        voxels.set(key, true);
        if (blockType) voxelBlockType.set(key, blockType);
        if (texSlot !== undefined) voxelTexSlot.set(key, texSlot);
        if (blockType === 'soil') grassGrowth.set(key, 0);
        if (texSlot === SAND_SLOT) sandFresh.set(key, 0);
    });
    console.log(`place ${key}: ${(performance.now() - t0).toFixed(1)}ms`);
    return true;
}

export function getVoxelType(x, y, z) {
    const key = `${x},${y},${z}`;
    if (!voxels.has(key)) return null;
    if (voxelBlockType.get(key) === 'soil') return 'soil';
    const slot = voxelTexSlot.get(key);
    if (slot === STONE_SLOT) return 'rock';
    if (slot === SAND_SLOT) return 'sand';
    return 'other';
}
export function isDestructible(x, y, z) {
    const t = getVoxelType(x, y, z);
    return t === 'soil' || t === 'rock';
}

// Maps a THREE.Mesh raycast hit's faceIndex back to the voxel that
// triangle belongs to. faceIndex is a plain ordinal into the index buffer
// (three.js's documented raycast contract - acceleratedRaycast/three-mesh-
// bvh preserves this, it does not renumber triangles), and since this
// mesh's index buffer is always literally [0,1,2,3,...] (every triangle
// owns 3 never-reused vertex slots - see the module header), faceIndex*3
// is exactly the global vertex index of that triangle's first corner,
// i.e. faceIndex IS the triangle slot.
export function grassTexture() { return texturePalette[GRASS_SLOT]; }
export function sandTexture() { return texturePalette[SAND_SLOT]; }
export function voxelTexture(kind) { return texturePalette[TEX_SLOT_KINDS.indexOf(kind)]; }
// The average colour of one of the terrain's textures ('grass', 'dirt',
// 'stone', 'sand'), as the terrain shader sees it.
export function elementColor(kind) {
    const tex = texturePalette[TEX_SLOT_KINDS.indexOf(kind)];
    const img = tex.image;
    const data = img.getContext('2d').getImageData(0, 0, img.width, img.height).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
    const n = (data.length / 4) * 255;
    return new THREE.Color().setRGB(r / n, g / n, b / n, tex.colorSpace || THREE.LinearSRGBColorSpace);
}
export function surfaceKind(key) {
    const slot = voxelTexSlot.get(key);
    return slot === SAND_SLOT ? 'sand' : slot === STONE_SLOT ? 'stone' : 'soil';
}
// Earth under a tree that stands on sand. Only fully enclosed voxels are
// retyped: they have no faces yet, so nothing visibly changes until a dig.
export function soilUnder(x, y, z) {
    for (let yy = y - 1; yy >= 0; yy--) {
        const k = `${x},${yy},${z}`;
        if (!voxels.has(k)) continue;
        const enclosed = hasVoxel(x + 1, yy, z) && hasVoxel(x - 1, yy, z) && hasVoxel(x, yy, z + 1)
            && hasVoxel(x, yy, z - 1) && hasVoxel(x, yy + 1, z) && (yy === 0 || hasVoxel(x, yy - 1, z));
        if (!enclosed) continue;
        voxelTexSlot.delete(k);
        voxelBlockType.set(k, 'soil');
    }
}
export function voxelAtTriangle(faceIndex) {
    const key = triOwner[faceIndex];
    if (!key) return null;
    const [x, y, z] = key.split(',').map(Number);
    return { x, y, z };
}

function recomputeSoilTexW(key) {
    const set = voxelToTriangles.get(key);
    if (!set) return;
    if (voxelBlockType.get(key) !== 'soil') {
        // Sand: nothing to repaint, but its points need resolving again.
        for (const slot of set) for (let c = 0; c < 3; c++) dirtyColorKeys.add(colorKeyAt(slot * 3 + c));
        return;
    }
    const [vx, vy, vz] = key.split(',').map(Number);
    const above = hasVoxel(vx, vy + 1, vz);
    const g = growthOf(key);
    for (const slot of set) {
        for (let c = 0; c < 3; c++) {
            const idx = slot * 3 + c;
            for (let ch = 0; ch < 6; ch++) rawTexW[idx * 6 + ch] = 0;
            for (const [s, w] of getBlockTypeTexWeights('soil', above, rawNormal[idx * 3 + 1], g)) rawTexW[idx * 6 + s] += w;
            dirtyColorKeys.add(colorKeyAt(idx));
        }
    }
}

// Texture refresh is throttled: a full tex-weight upload every frame would
// cost far more than the slow fade it shows.
const GROWTH_REFRESH_SECONDS = 0.5;
const SPROUT_AT = 0.5;
let _growthRefreshAccum = 0;
const _growthDirty = new Set();
export function tickGrassGrowth(dt, secondsToGrow) {
    if (!geometry || (grassGrowth.size === 0 && sandFresh.size === 0 && _growthDirty.size === 0)) return null;
    for (const [key, age] of sandFresh) {
        const next = Math.min(1, age + dt / 45);
        if (next >= 1) sandFresh.delete(key); else sandFresh.set(key, next);
        // The faces to repaint belong to the cell and its neighbours.
        const [x, y, z] = key.split(',').map(Number);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
            const k = `${x + a},${y + b},${z + c}`;
            if (voxels.has(k)) _growthDirty.add(k);
        }
    }
    const rate = dt / Math.max(0.1, secondsToGrow);
    let sprouted = null;
    for (const [key, g] of grassGrowth) {
        if (!voxels.has(key)) { grassGrowth.delete(key); continue; }
        const ng = Math.min(1, g + rate);
        if (g < SPROUT_AT && ng >= SPROUT_AT) (sprouted || (sprouted = [])).push(key);
        if (ng >= 1) grassGrowth.delete(key); else grassGrowth.set(key, ng);
        _growthDirty.add(key);
    }
    _growthRefreshAccum += dt;
    if (_growthRefreshAccum >= GROWTH_REFRESH_SECONDS && _growthDirty.size) {
        _growthRefreshAccum = 0;
        _growthDirty.forEach(recomputeSoilTexW);
        _growthDirty.clear();
        resolveDirtyGroups();
        const a = geometry.attributes.texWeightsA, b = geometry.attributes.texWeightsB;
        if (a.array === finalTexWA && b.array === finalTexWB) { a.needsUpdate = true; b.needsUpdate = true; }
        else {
            geometry.setAttribute('texWeightsA', new THREE.BufferAttribute(finalTexWA, 4));
            geometry.setAttribute('texWeightsB', new THREE.BufferAttribute(finalTexWB, 4));
        }
    }
    return sprouted;
}

export function getMesh() { return mesh; }

export function setCubeSize(size) { cubeSize = size; }
export function setBevelRadius(r) { bevelRadius = r; }
export function setBevelDetail(d) { bevelDetail = Math.max(1, Math.min(3, Math.round(d))); }

// Tears down the mesh and resets all geometry state so the next build()
// call starts completely fresh (used when changing cubeSize or seed).
export function disposeMesh() {
    if (mesh) {
        if (mesh.parent) mesh.parent.remove(mesh);
        if (geometry) geometry.dispose();
    }
    mesh = null;
    geometry = null;
    triCount = 0;
    freeSlots.length = 0;
    triOwner.length = 0;
    voxelToTriangles.clear();
    normalGroups.clear();
    colorGroups.clear();
    dirtyNormalKeys = new Set();
    dirtyColorKeys = new Set();
    triCapacity = INITIAL_TRI_CAPACITY;
    vertCapacity = triCapacity * 3;
    position    = new Float32Array(vertCapacity * 3);
    rawNormal   = new Float32Array(vertCapacity * 3);
    finalNormal = new Float32Array(vertCapacity * 3);
    rawColor    = new Float32Array(vertCapacity * 3);
    finalColor  = new Float32Array(vertCapacity * 3);
    rawTexW     = new Float32Array(vertCapacity * 6);
    finalTexWA  = new Float32Array(vertCapacity * 4);
    finalTexWB  = new Float32Array(vertCapacity * 4);
    indexArr    = new Uint32Array(vertCapacity);
    for (let i = 0; i < vertCapacity; i++) indexArr[i] = i;
    voxels.clear(); voxelBlockType.clear(); voxelTexSlot.clear(); voxelColors.clear();
    radiusFeatureCatalog = new Map();
}

// Bounds over the DRAWN vertices only. three's computeBoundingBox/Sphere walk
// the whole attribute, i.e. the buffer's full capacity (98k vertices on
// Forest linear (voxel) against 24k drawn) - that was 18ms of every dig's
// re-mesh on a desktop, several times that on a phone, and the slots past
// the draw range hold whatever a removed triangle left there, so the box
// could even be wrong. Same box/sphere the stock calls give for the drawn part.
const _bbCenter = new THREE.Vector3();
function computeDrawnBounds() {
    const n = triCount * 3, p = position;
    if (!geometry.boundingBox) geometry.boundingBox = new THREE.Box3();
    if (!geometry.boundingSphere) geometry.boundingSphere = new THREE.Sphere();
    const box = geometry.boundingBox;
    if (n === 0) { box.makeEmpty(); geometry.boundingSphere.set(_bbCenter.set(0, 0, 0), 0); return; }
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n * 3; i += 3) {
        const x = p[i], y = p[i + 1], z = p[i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    box.min.set(x0, y0, z0); box.max.set(x1, y1, z1);
    box.getCenter(_bbCenter);
    let r2 = 0;
    for (let i = 0; i < n * 3; i += 3) {
        const dx = p[i] - _bbCenter.x, dy = p[i + 1] - _bbCenter.y, dz = p[i + 2] - _bbCenter.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d > r2) r2 = d;
    }
    geometry.boundingSphere.set(_bbCenter, Math.sqrt(r2));
}

function syncGeometry(isFirstBuild) {
    if (isFirstBuild || !geometry) {
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(finalNormal, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(finalColor, 3));
        geometry.setAttribute('texWeightsA', new THREE.BufferAttribute(finalTexWA, 4));
        geometry.setAttribute('texWeightsB', new THREE.BufferAttribute(finalTexWB, 4));
        geometry.setIndex(new THREE.BufferAttribute(indexArr, 1));
        mesh = new THREE.Mesh(geometry, triplanarMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
    } else {
        // A capacity grow reallocated the typed arrays - the OLD
        // BufferAttribute objects are still pointing at the old (now
        // orphaned) arrays, so they must be reassigned, not just flagged.
        // Always recreate BufferAttribute objects so THREE.js treats them as
        // fresh uploads. needsUpdate=true alone is unreliable after the first
        // render: the renderer may have already incremented the internal
        // version and skipped a re-upload. Recreating costs a few JS objects
        // but guarantees the GPU sees the new data every time.
        const indexGrew = geometry.index.array !== indexArr;
        geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(finalNormal, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(finalColor, 3));
        geometry.setAttribute('texWeightsA', new THREE.BufferAttribute(finalTexWA, 4));
        geometry.setAttribute('texWeightsB', new THREE.BufferAttribute(finalTexWB, 4));
        if (indexGrew) geometry.setIndex(new THREE.BufferAttribute(indexArr, 1));
    }
    geometry.setDrawRange(0, triCount * 3);
    computeDrawnBounds();
    // The BVH (three-mesh-bvh, see game_js.js) is lazily rebuilt by
    // ensureBoundsTrees() whenever geometry.boundsTree is falsy - disposing
    // it here is what makes that happen again after this edit, instead of
    // raycasting/colliding against stale geometry.
    if (geometry.boundsTree) geometry.disposeBoundsTree();
}
