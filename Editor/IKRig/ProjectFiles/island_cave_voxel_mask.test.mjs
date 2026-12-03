import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildVoxelOccupancyVolume, insideInsetVoxel, ISLAND_MASK_INSET } from './island_cave_voxel_mask.js';

test('builds a compact occupancy volume with x as the fastest axis', () => {
    const volume = buildVoxelOccupancyVolume(new Map([
        ['-2,3,5', true],
        ['0,4,6', true]
    ]));
    const index = (x, y, z) => x + volume.size[0] * (y + volume.size[1] * z);

    assert.deepEqual(volume.min, [-2, 3, 5]);
    assert.deepEqual(volume.size, [3, 2, 2]);
    assert.equal(volume.data[index(0, 0, 0)], 255);
    assert.equal(volume.data[index(2, 1, 1)], 255);
    assert.equal(volume.data[index(1, 0, 0)], 0);
});

test('represents an empty voxel map with one unoccupied cell', () => {
    const volume = buildVoxelOccupancyVolume(new Map());

    assert.deepEqual(volume.min, [0, 0, 0]);
    assert.deepEqual(volume.size, [1, 1, 1]);
    assert.deepEqual(Array.from(volume.data), [0]);
});

// An inner bend: three solid cells around one empty cell (2D, a tall wall).
const bend = new Set(['1,0,0', '0,0,1', '1,0,1']);
const hasBend = (x, y, z) => bend.has(`${x},${y},${z}`);

test('never masks anything inside an empty cell, even at an inner bend', () => {
    // c38d223's trilinear mask removed ~0.9 m^2 here per bend; must be zero now.
    for (let x = -1.5; x <= 1.5; x += 0.05) {
        for (let z = -1.5; z <= 1.5; z += 0.05) {
            assert.equal(insideInsetVoxel(hasBend, [x, 0, z], 3), false, `masked air at ${x},${z}`);
        }
    }
});

test('masks deep inside a wall but leaves the inset band behind an exposed face', () => {
    assert.equal(insideInsetVoxel(hasBend, [3, 0, 3], 3), true);
    // 0.1 behind the exposed -x face of cell (1,0,0), whose face is at x=1.5.
    assert.equal(insideInsetVoxel(hasBend, [1.6, 0, -0.5], 3), false);
    assert.equal(insideInsetVoxel(hasBend, [1.5 + ISLAND_MASK_INSET + 0.05, 0, -0.5], 3), true);
});

test('covers the bevel chamfer on a lone convex block for the island radius range', () => {
    const one = (x, y, z) => x === 0 && y === 0 && z === 0;
    const r = 0.18, h = 1.5; // largest island bevel radius, half cube
    for (let x = 0; x <= h; x += 0.02) for (let y = 0; y <= h; y += 0.02) for (let z = 0; z <= h; z += 0.02) {
        const cutByBevel = x + y > 2 * h - r || y + z > 2 * h - r || x + z > 2 * h - r || x + y + z > 3 * h - 2 * r;
        if (cutByBevel) assert.equal(insideInsetVoxel(one, [x, y, z], 3), false, `masked bevel air at ${x},${y},${z}`);
    }
});
