const NEIGHBORS = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0],
    [0, -1, 0], [0, 0, 1], [0, 0, -1]
];

// A roof higher than this above an air cell means open sky, not a cave.
export const MAX_ROOF_HEIGHT = 6;

export function findCaveRegions(voxels, maxRoof = MAX_ROOF_HEIGHT) {
    const columns = new Map();
    for (const key of voxels.keys()) {
        const [x, y, z] = key.split(',').map(Number);
        const columnKey = `${x},${z}`;
        const column = columns.get(columnKey);
        if (column) {
            column.min = Math.min(column.min, y);
            column.max = Math.max(column.max, y);
        } else {
            columns.set(columnKey, { x, z, min: y, max: y });
        }
    }

    // Candidate air cells have a roof above them; the floor may be missing,
    // so the search is bounded by the lowest voxel of the whole structure.
    let lowest = Infinity;
    for (const { min } of columns.values()) lowest = Math.min(lowest, min);
    const remaining = new Set();
    for (const { x, z, min, max } of columns.values()) {
        for (let y = lowest; y < max; y++) {
            const key = `${x},${y},${z}`;
            if (voxels.has(key)) continue;
            let roofed = false;
            for (let h = 1; h <= maxRoof && y + h <= max; h++) {
                if (voxels.has(`${x},${y + h},${z}`)) { roofed = true; break; }
            }
            if (!roofed) continue;
            // Without a floor, only air beside a wall counts, so the cave
            // does not continue past the unsupported end of a bridge.
            const hasWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => voxels.has(`${x + dx},${y},${z + dz}`));
            if (y > min || hasWall) remaining.add(key);
        }
    }

    const byCell = new Map();
    const regions = [];
    while (remaining.size) {
        const first = remaining.values().next().value;
        const cells = new Set([first]);
        const queue = [first];
        const portals = [];
        remaining.delete(first);
        const region = { cells, portals };
        regions.push(region);
        for (let i = 0; i < queue.length; i++) {
            const key = queue[i];
            byCell.set(key, region);
            const [x, y, z] = key.split(',').map(Number);
            for (const [dx, dy, dz] of NEIGHBORS) {
                const next = `${x + dx},${y + dy},${z + dz}`;
                if (remaining.delete(next)) {
                    cells.add(next);
                    queue.push(next);
                } else if (dy === 0 && !voxels.has(next) && !cells.has(next)) {
                    portals.push({ x: x + dx * 0.5, y, z: z + dz * 0.5, direction: dx || dz * 2 });
                }
            }
        }
    }
    // Air under a lone overhang has no side walls, so it is not a cave.
    const isEnclosed = region => {
        for (const key of region.cells) {
            const [x, y, z] = key.split(',').map(Number);
            let walls = 0;
            for (const [dx, dy, dz] of NEIGHBORS) {
                if (!dy && voxels.has(`${x + dx},${y},${z + dz}`)) walls++;
            }
            if (walls >= 2) return true;
        }
        return false;
    };
    for (let i = regions.length - 1; i >= 0; i--) {
        if (isEnclosed(regions[i])) continue;
        // Open air under an overhang still hides the player, but has no walls to open windows in.
        regions[i].portals = [];
    }
    return { regions, byCell };
}
