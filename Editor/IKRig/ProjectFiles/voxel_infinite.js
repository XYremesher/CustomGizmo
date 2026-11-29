// Endless voxel terrain: a square window of tiles streamed around the player
// into voxel_mesh_builder's one mesh. No three.js and no scene access here -
// game_js.js owns the water, grass and controls - so it can be run in node.
//
// The terrain is a pure function of (x, z): walking back finds the same land,
// and the only thing remembered is what the player dug or placed.

export const TILE = 4;              // columns per tile side
export const STONE_FROM = 6;        // layers this high and up are rock
const SAND_REACH = 4;               // highest layer a sand patch can reach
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
    // "x,z" -> Map(y -> 'soil' | null). Pass the same one to a new world and
    // the digs come back with it.
    const edits = opts.edits || new Map();
    let loadedLast = false;

    // Sand or earth is a patchwork, not a contour line: the sea floor is sand,
    // and above it the share falls with height (layer 1 nearly all, 2 mostly,
    // 3 a quarter), in patches a few cubes across.
    const sandy = (x, z, h) => h === 0
        || (h <= SAND_REACH && (noise(x, z, 9, seed + 5) - 0.5) * 1.8 + (2.5 - h) * 0.28 > 0);
    const natural = (x, z, h, y) => (y >= STONE_FROM ? 'stone' : sandy(x, z, h) ? 'sand' : 'soil');
    // ...and as built: cave walls are rock.
    const kindAt = (x, y, z, h) => {
        const c = caveFor(stageOf(x));
        return c && c.rock.has(`${x},${y},${z}`) ? 'stone' : natural(x, z, h, y);
    };

    // Surface of a column whether or not it is loaded: {y, kind}, or null.
    function columnTop(x, z) {
        const h = terrain(x, z);
        const mine = edits.get(`${x},${z}`);
        let y = h, low = 0;
        if (mine) mine.forEach((v, ey) => { if (v && ey > y) y = ey; if (ey < low) low = ey; });
        for (; y >= low; y--) {
            if (mine && mine.has(y)) { if (mine.get(y)) return { y, kind: mine.get(y) }; }
            else if (y >= 0 && y <= h && !carved(x, y, z)) return { y, kind: kindAt(x, y, z, h) };
        }
        return null;
    }

    // ---- Stage features (opts.features): a trail, some streams and caves ----
    const stageSpan = 2 * radius + 1;     // tiles
    const stageOf = x => Math.floor((Math.floor(x / TILE) + radius) / stageSpan);
    const stageX = s => [(s * stageSpan - radius) * TILE, (s * stageSpan + radius) * TILE + TILE - 1];

    // Every third stage is cut in two by a stream you wade across. Its banks
    // step down one cube per column, so both sides stay climbable.
    const hasStream = s => !!opts.features && s >= 0 && s % 3 === 1;
    function streamCentre(s, z) {
        const [x0, x1] = stageX(s);
        return (x0 + x1) / 2 + 4 * Math.sin(z / 9 + s * 2.3);
    }
    const streamDistance = (x, z) => {
        const s = stageOf(x);
        return hasStream(s) ? Math.abs(x - streamCentre(s, z)) : Infinity;
    };
    const STREAM_HALF = 1.3;
    const inStream = (x, z) => streamDistance(x, z) <= STREAM_HALF;
    // Every other stage has a cave, and a hill raised for it: the natural
    // terrain is mostly too low to hold one. A cone one cube per column, so it
    // is climbable like everything else.
    const hasCave = s => !!opts.features && s >= 0 && s % 2 === 0;
    const mounds = new Map();
    function moundFor(s) {
        if (!hasCave(s)) return null;
        let m = mounds.get(s);
        if (m) return m;
        const [x0, x1] = stageX(s);
        // Off to one side of the way through, and clear of any stream.
        const x = Math.round(x0 + (x1 - x0) * (hasStream(s) ? 0.2 : 0.62));
        const z = (hash(s, 5, seed) < 0.5 ? -1 : 1) * (9 + Math.floor(hash(s, 6, seed) * 6));
        m = { x, z, top: Math.max(2, heightAt(x, z, seed)) + 4 };
        mounds.set(s, m);
        return m;
    }
    // The ground as built: noise, the cave hill, then the stream cut into it.
    function terrain(x, z) {
        let h = heightAt(x, z, seed);
        if (!opts.features) return h;
        const m = moundFor(stageOf(x));
        if (m) h = Math.max(h, Math.floor(m.top + 0.6 - Math.hypot(x - m.x, z - m.z)));
        const d = streamDistance(x, z);
        // The bed is the sea floor, so the sea itself fills it.
        if (d <= STREAM_HALF) return 0;
        return d === Infinity ? h : Math.min(h, 1 + Math.floor(d - STREAM_HALF));
    }

    // The tunnel into that hill: floor on dry ground, a roof from the second
    // column in.
    const caves = new Map();              // stage -> null | { open:Set, rock:Set, mouth }
    function caveFor(s) {
        if (!hasCave(s)) return null;
        if (caves.has(s)) return caves.get(s);
        const m = moundFor(s);
        const found = [];
        for (let x = m.x - 12; x <= m.x + 12; x++) {
            for (let z = m.z - 12; z <= m.z + 12; z++) {
                if (streamDistance(x, z) < 9) continue;
                const f = terrain(x, z);
                if (f < 1 || f > 7) continue;
                for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    if (terrain(x + dx, z + dz) !== f + 1) continue;
                    let n = 2;
                    while (n <= 7 && terrain(x + dx * n, z + dz * n) >= f + 2) n++;
                    const back = terrain(x - dx, z - dz);
                    const inward = (m.x - x) * dx + (m.z - z) * dz > 0;
                    if (n - 2 >= 2 && back <= f && inward) found.push({ x, z, dx, dz, f, len: n - 1 });
                }
            }
        }
        let cave = null;
        if (found.length) {
            found.sort((a, b) => b.len - a.len);
            const best = found.filter(c => c.len === found[0].len);
            const c = best[Math.floor(hash(s, 17, seed) * best.length)];
            const open = new Set(), rock = new Set();
            // Two wide where the hill allows it, so the camera has room.
            const sx = -c.dz, sz = c.dx;
            for (let k = 1; k <= c.len; k++) {
                const x = c.x + c.dx * k, z = c.z + c.dz * k;
                open.add(`${x},${c.f + 1},${z}`);
                if (terrain(x + sx, z + sz) >= c.f + (k > 1 ? 2 : 1)) open.add(`${x + sx},${c.f + 1},${z + sz}`);
            }
            open.forEach(key => {
                const [x, y, z] = key.split(',').map(Number);
                for (let ax = -1; ax <= 1; ax++) for (let ay = -1; ay <= 1; ay++) for (let az = -1; az <= 1; az++) {
                    const k = `${x + ax},${y + ay},${z + az}`;
                    if (!open.has(k)) rock.add(k);
                }
            });
            cave = { open, rock, mouth: { x: c.x + c.dx, z: c.z + c.dz, dx: c.dx, dz: c.dz, floor: c.f, len: c.len } };
        }
        caves.set(s, cave);
        return cave;
    }
    const carved = (x, y, z) => { const c = caveFor(stageOf(x)); return !!c && c.open.has(`${x},${y},${z}`); };

    // ---- Paths ----
    // Many walks across each stage - in to the gate, to the cave, to places
    // that were worth a visit. Each prefers ground already trodden, so they
    // merge; the more walks share a stretch, the wider it is.
    const trails = new Map();             // stage -> Map("x,z" -> { bits, use })
    let trailStart = null;
    const linkBit = (dx, dz) => (dx > 0 ? 1 : dx < 0 ? 2 : dz > 0 ? 4 : 8);
    const SPOTS = 7;                      // places visited per stage

    // Costs are in "cubes of running": at 8 units/s a cube takes under half a
    // second; pulling up a ledge takes about three of those, dropping off one
    // half of one, and wading is slower. `direct` is the way through - the
    // quickest, nothing else. Other walks wander and favour old tracks.
    const CLIMB_COST = 3.2, DROP_COST = 0.5, WADE_COST = 4;
    function walk(from, to, x0, x1, z0, z1, cells, direct = false) {
        const start = `${from[0]},${from[1]}`, goal = `${to[0]},${to[1]}`;
        const best = new Map([[start, 0]]), came = new Map();
        const heap = [[0, from[0], from[1]]];
        const pop = () => {
            const top = heap[0], last = heap.pop();
            if (heap.length) {
                let i = 0;
                heap[0] = last;
                for (;;) {
                    let c = i * 2 + 1;
                    if (c >= heap.length) break;
                    if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
                    if (heap[c][0] >= heap[i][0]) break;
                    [heap[i], heap[c]] = [heap[c], heap[i]];
                    i = c;
                }
            }
            return top;
        };
        const push = item => {
            heap.push(item);
            for (let i = heap.length - 1; i > 0;) {
                const p = (i - 1) >> 1;
                if (heap[p][0] <= heap[i][0]) break;
                [heap[i], heap[p]] = [heap[p], heap[i]];
                i = p;
            }
        };
        while (heap.length) {
            const [cost, x, z] = pop();
            const here = `${x},${z}`;
            if (here === goal) break;
            if (cost > best.get(here)) continue;
            const h = terrain(x, z);
            for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
                if (nx < x0 || nx > x1 || nz < z0 || nz > z1) continue;
                const nh = terrain(nx, nz), key = `${nx},${nz}`;
                let step = 1 + Math.max(0, nh - h) * CLIMB_COST + Math.max(0, h - nh) * DROP_COST
                    + (nh === 0 ? WADE_COST : 0);
                // The tiny amount on a direct walk only breaks ties.
                step += hash(nx, nz, seed + 7) * (direct ? 0.02 : 0.45);
                if (!direct && cells.has(key)) step *= 0.55;
                const next = cost + step;
                if (best.has(key) && best.get(key) <= next) continue;
                best.set(key, next);
                came.set(key, here);
                push([next, nx, nz]);
            }
        }
        const route = [goal];
        while (came.has(route[route.length - 1])) route.push(came.get(route[route.length - 1]));
        return route[route.length - 1] === start ? route : [];
    }

    function trailFor(s) {
        let cells = trails.get(s);
        if (cells) return cells;
        const [x0, x1] = stageX(s);
        const z0 = -radius * TILE, z1 = radius * TILE + TILE - 1;
        cells = new Map();
        const touch = key => {
            let c = cells.get(key);
            if (!c) cells.set(key, c = { bits: 0, use: 0 });
            return c;
        };
        const link = (key, nx, nz) => {
            const [x, z] = key.split(',').map(Number);
            touch(key).bits |= linkBit(nx - x, nz - z);
        };
        const tread = (from, to, weight, direct) => {
            const route = walk(from, to, x0, x1, z0, z1, cells, direct);
            for (let i = 0; i < route.length; i++) {
                touch(route[i]).use += weight;
                if (!i) continue;
                const a = route[i - 1].split(',').map(Number), b = route[i].split(',').map(Number);
                link(route[i - 1], b[0], b[1]);
                link(route[i], a[0], a[1]);
            }
        };
        const entry = s === 0 && trailStart ? trailStart : [x0, 0];
        const exit = [x1, 0];
        tread(entry, exit, 7, true);      // the way through, walked most
        const spots = [];
        const cave = caveFor(s);
        if (cave) spots.push([cave.mouth.x - cave.mouth.dx, cave.mouth.z - cave.mouth.dz]);
        for (let i = 0; spots.length < SPOTS && i < 60; i++) {
            const x = x0 + 4 + Math.floor(hash(s, i, seed + 11) * (x1 - x0 - 8));
            const z = z0 + 5 + Math.floor(hash(s, i, seed + 12) * (z1 - z0 - 10));
            if (terrain(x, z) > 0) spots.push([x, z]);
        }
        spots.forEach((p, i) => {
            const popular = i === 0 && cave ? 3 : 1;
            tread(entry, p, popular);
            if (i % 2 === 0) tread(p, exit, popular);
            else tread(p, spots[(i + 1) % spots.length], 1);
        });
        // Across the border: out to the next stage, and in from the last.
        link(`${exit[0]},${exit[1]}`, exit[0] + 1, exit[1]);
        if (s > 0) link(`${entry[0]},${entry[1]}`, entry[0] - 1, entry[1]);
        trails.set(s, cells);
        return cells;
    }
    const trailCell = (x, z) => {
        const s = stageOf(x);
        return opts.features && s >= 0 && !inStream(x, z) ? trailFor(s).get(`${x},${z}`) : undefined;
    };
    const trailBits = (x, z) => { const c = trailCell(x, z); return c ? c.bits : 0; };
    // 0..1: how worn. One walk is a faint thread, a dozen is the full width.
    const trailUse = (x, z) => { const c = trailCell(x, z); return c ? Math.min(1, Math.sqrt(c.use / 14)) : 0; };

    function columnVoxels(x, z, out) {
        const h = terrain(x, z);
        const mine = edits.get(`${x},${z}`);
        const push = (y, kind) => out.push({
            key: `${x},${y},${z}`, x, y, z,
            type: kind === 'soil' ? 'soil' : undefined,
            slot: kind === 'sand' ? builder.SAND_SLOT : kind === 'stone' ? builder.STONE_SLOT : undefined,
        });
        for (let y = 0; y <= h; y++) {
            if ((mine && mine.has(y)) || carved(x, y, z)) continue;
            push(y, kindAt(x, y, z, h));
        }
        if (mine) mine.forEach((v, y) => { if (v) push(y, v); });
    }

    function tileColumns(tx, tz, fn) {
        for (let dx = 0; dx < TILE; dx++) for (let dz = 0; dz < TILE; dz++) fn(tx * TILE + dx, tz * TILE + dz);
    }

    // Highest filled layer, or -1.
    function topOf(x, z) {
        const mine = edits.get(`${x},${z}`);
        let y = terrain(x, z);
        if (mine) mine.forEach((v, ey) => { if (v && ey > y) y = ey; });
        while (y >= 0 && !builder.voxels.has(`${x},${y},${z}`)) y--;
        return y;
    }

    function apply(loadList, unloadList) {
        const adds = [], removes = [];
        for (const t of unloadList) {
            tileColumns(t.tx, t.tz, (x, z) => {
                const mine = edits.get(`${x},${z}`);
                let top = terrain(x, z);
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
        loaded, TILE, radius, topOf, tileColumns, columnTop,
        // Where stage 0's trail begins (set before anything is built).
        setTrailStart(x, z) { trailStart = [x, z]; trails.delete(0); },
        trailBits, trailUse, inStream, hasStream, streamCentre, stageX,
        caveMouth: s => { const c = caveFor(s); return c ? c.mouth : null; },
        height: terrain,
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
