// Endless voxel terrain: a square window of tiles streamed around the player
// into voxel_mesh_builder's one mesh. No three.js and no scene access here -
// game_js.js owns the water, grass and controls - so it can be run in node.
//
// The terrain is a pure function of (x, z): walking back finds the same land,
// and the only thing remembered is what the player dug or placed.

export const TILE = 4;              // columns per tile side
export const STONE_FROM = 6;        // layers this high and up are rock
const SAND_TO = 2;                  // beaches and sea floor
const RAMP_CELLS = 160;             // distance over which mountains reach full height

function hash(x, z, seed) {
    let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// Smooth value noise, 0..1. Its steepest slope is 1.5 / scale per column.
function noise(x, z, scale, seed) {
    const fx = x / scale, fz = z / scale, ix = Math.floor(fx), iz = Math.floor(fz);
    const s = t => t * t * (3 - 2 * t);
    const u = s(fx - ix), v = s(fz - iz);
    const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Top layer of a column. The amplitudes are small against their scales on
// purpose: neighbouring columns never differ by more than one cube, which is
// one ledge grab, so no part of the world is a dead end. Going outwards the
// mountain term fades in, so the land climbs the further you travel.
export function heightAt(x, z, seed) {
    const far = Math.min(1, Math.hypot(x, z) / RAMP_CELLS);
    const land = noise(x, z, 14, seed) * 3.6 - 0.4;
    const m = Math.max(0, noise(x, z, 38, seed + 1) - 0.35) / 0.65;
    return Math.max(0, Math.round(land + m * (2 + 7 * far)));
}

export function createInfiniteWorld(builder, opts = {}) {
    const seed = opts.seed ?? 9137;
    const radius = opts.radius ?? 4;          // tiles each side of the player's
    const loaded = new Map();                 // "tx,tz" -> { tx, tz }
    const edits = new Map();                  // "x,z" -> Map(y -> 'soil' | null)
    let loadedLast = false;

    function columnVoxels(x, z, out) {
        const h = heightAt(x, z, seed);
        const mine = edits.get(`${x},${z}`);
        const push = (y, kind) => out.push({
            key: `${x},${y},${z}`, x, y, z,
            type: kind === 'soil' ? 'soil' : undefined,
            slot: kind === 'sand' ? builder.SAND_SLOT : kind === 'stone' ? builder.STONE_SLOT : undefined,
        });
        for (let y = 0; y <= h; y++) {
            if (mine && mine.has(y)) continue;
            push(y, h <= SAND_TO ? 'sand' : y >= STONE_FROM ? 'stone' : 'soil');
        }
        if (mine) mine.forEach((v, y) => { if (v) push(y, v); });
    }

    function tileColumns(tx, tz, fn) {
        for (let dx = 0; dx < TILE; dx++) for (let dz = 0; dz < TILE; dz++) fn(tx * TILE + dx, tz * TILE + dz);
    }

    // Highest filled layer, or -1.
    function topOf(x, z) {
        const mine = edits.get(`${x},${z}`);
        let y = heightAt(x, z, seed);
        if (mine) mine.forEach((v, ey) => { if (v && ey > y) y = ey; });
        while (y >= 0 && !builder.voxels.has(`${x},${y},${z}`)) y--;
        return y;
    }

    function apply(loadList, unloadList) {
        const adds = [], removes = [];
        for (const t of unloadList) {
            tileColumns(t.tx, t.tz, (x, z) => {
                const mine = edits.get(`${x},${z}`);
                let top = heightAt(x, z, seed);
                if (mine) mine.forEach((v, y) => { top = Math.max(top, y); });
                for (let y = Math.min(0, ...(mine ? mine.keys() : [])); y <= top; y++) {
                    const k = `${x},${y},${z}`;
                    if (builder.voxels.has(k)) removes.push({ key: k, x, y, z });
                }
            });
            loaded.delete(`${t.tx},${t.tz}`);
        }
        for (const t of loadList) {
            tileColumns(t.tx, t.tz, (x, z) => columnVoxels(x, z, adds));
            loaded.set(`${t.tx},${t.tz}`, t);
        }
        if (adds.length || removes.length) builder.updateVoxels(removes, adds);
    }

    return {
        loaded, TILE, radius, topOf, tileColumns,
        height: (x, z) => heightAt(x, z, seed),
        // Call every frame with the player's grid column. Streams at most one
        // tile in OR out per call, so the cost is spread over frames; `all` fills the whole window at once for the first build.
        // Returns true if the mesh changed.
        update(x, z, all = false) {
            const cx = Math.floor(x / TILE), cz = Math.floor(z / TILE);
            const missing = [];
            for (let tx = cx - radius; tx <= cx + radius; tx++) {
                for (let tz = cz - radius; tz <= cz + radius; tz++) {
                    if (!loaded.has(`${tx},${tz}`)) missing.push({ tx, tz, d: (tx - cx) ** 2 + (tz - cz) ** 2 });
                }
            }
            missing.sort((a, b) => a.d - b.d);
            // One tile of slack, so pacing on a border doesn't thrash.
            const stale = [...loaded.values()]
                .filter(t => Math.max(Math.abs(t.tx - cx), Math.abs(t.tz - cz)) > radius + 1)
                .sort((a, b) => Math.hypot(b.tx - cx, b.tz - cz) - Math.hypot(a.tx - cx, a.tz - cz));
            let load = missing, unload = stale;
            if (!all) {
                // Take turns, so neither queue grows while the other drains.
                const dropNow = stale.length && (loadedLast || !missing.length);
                load = dropNow ? [] : missing.slice(0, 1);
                unload = dropNow ? stale.slice(0, 1) : [];
                loadedLast = !dropNow;
            }
            if (!load.length && !unload.length) return false;
            apply(load, unload);
            return true;
        },
        // The whole window around (x, z) in one full build - much cheaper than
        // update() when nothing is there yet.
        fill(x, z) {
            const cx = Math.floor(x / TILE), cz = Math.floor(z / TILE);
            const data = { voxels: new Map(), voxelBlockType: new Map(), voxelTexSlot: new Map() };
            const adds = [];
            loaded.clear();
            for (let tx = cx - radius; tx <= cx + radius; tx++) {
                for (let tz = cz - radius; tz <= cz + radius; tz++) {
                    tileColumns(tx, tz, (px, pz) => columnVoxels(px, pz, adds));
                    loaded.set(`${tx},${tz}`, { tx, tz });
                }
            }
            for (const a of adds) {
                data.voxels.set(a.key, true);
                if (a.type) data.voxelBlockType.set(a.key, a.type);
                if (a.slot !== undefined) data.voxelTexSlot.set(a.key, a.slot);
            }
            builder.build(data);
        },
        // Load and/or drop specific tiles, for callers that stream themselves.
        stream: apply,
        // Remember a dig (kind null) or a placed block.
        recordEdit(x, y, z, kind) {
            const k = `${x},${z}`;
            let mine = edits.get(k);
            if (!mine) edits.set(k, mine = new Map());
            mine.set(y, kind);
        },
    };
}
