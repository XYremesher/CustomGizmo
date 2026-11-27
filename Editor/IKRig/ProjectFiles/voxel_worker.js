// Web Worker for async voxel mesh building
// Keeps main thread responsive during generation + mesh build

// Copy of voxel_mesh_builder.js functions needed in worker
// This runs entirely in worker thread - no DOM access

let meshBuildInProgress = false;

self.onmessage = async (e) => {
    const { type, data } = e.data;
    
    if (type === 'generateAndBuild') {
        try {
            const startTime = performance.now();
            
            // Phase 1: Generate terrain (can be heavy)
            console.log('[Worker] Starting terrain generation...');
            const genStart = performance.now();
            const archipelagoData = generateArchipelagoVoxelData(data.opts);
            const genEnd = performance.now();
            console.log(`[Worker] Terrain gen: ${(genEnd - genStart).toFixed(0)}ms, voxels=${archipelagoData.voxels.size}`);
            
            // Note: Mesh building (walkVoxelList, etc.) is NOT done in worker
            // because it requires three.js objects and GPU memory uploads.
            // Worker only does data generation, then returns to main thread.
            
            const endTime = performance.now();
            
            self.postMessage({
                success: true,
                type: 'generationComplete',
                data: {
                    archipelagoData: serializeArchipelagoData(archipelagoData),
                    generationTime: endTime - startTime,
                    timestamp: Date.now()
                }
            });
        } catch (err) {
            self.postMessage({
                success: false,
                error: err.message,
                stack: err.stack
            });
        }
    }
};

// Serialize Maps to transferable format
function serializeArchipelagoData(data) {
    return {
        voxels: Array.from(data.voxels.keys()),
        voxelBlockType: Object.fromEntries(data.voxelBlockType),
        voxelTexSlot: Object.fromEntries(data.voxelTexSlot),
        maxIslandDist: data.maxIslandDist
    };
}

// ============================================================
// Terrain Generation - copy from main thread's voxel_mesh_builder.js
// ============================================================

function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const WATER_LEVEL = 1;
const STONE_SLOT = 2;
const SAND_SLOT = 4;

function generateArchipelagoVoxelData(opts) {
    opts = opts || {};
    const seed = opts.seed !== undefined ? opts.seed : 4242;
    const R = opts.R || 15;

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

    const NUM_SATELLITE_ISLANDS = 4;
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
    
    if (!hillKey) {
        // Fallback if no suitable hill found
        let maxH = 0;
        heightAt.forEach((h, key) => {
            if (h > maxH) { maxH = h; hillKey = key; }
        });
    }

    const [hillX, hillZ] = hillKey ? hillKey.split(',').map(Number) : [0, 0];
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

    return { voxels: outVoxels, voxelBlockType: outBlockType, voxelTexSlot: outTexSlot, maxIslandDist };
}

