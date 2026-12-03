import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildVoxelOccupancyVolume, insideInsetVoxel, ISLAND_MASK_FACE_EPSILON } from './island_cave_voxel_mask.js';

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
const R = 0.18; // the island's largest bevel radius

test('never masks anything inside an empty cell, even at an inner bend', () => {
    // c38d223's trilinear mask removed ~0.9 m^2 here per bend; must be zero now.
    for (let x = -1.5; x <= 1.5; x += 0.05) {
        for (let z = -1.5; z <= 1.5; z += 0.05) {
            assert.equal(insideInsetVoxel(hasBend, [x, 0, z], 3, R), false, `masked air at ${x},${z}`);
        }
    }
});

test('masks the whole wall behind a flat face except a hairline', () => {
    // Cell (1,0,0)'s -x face is exposed and sits at x = 1.5; z = -0.5 is mid-face.
    assert.equal(insideInsetVoxel(hasBend, [1.5 + ISLAND_MASK_FACE_EPSILON / 2, 0, -0.5], 3, R), false);
    for (let x = 1.5 + ISLAND_MASK_FACE_EPSILON + 0.01; x < 4.2; x += 0.05) { // 4.5 is the cell's own far (exposed) face
        assert.equal(insideInsetVoxel(hasBend, [x, 0, -0.5], 3, R), true, `water shown inside wall at x=${x}`);
    }
});

test('masks the solid side of an inner bend completely', () => {
    // Concave edges are not bevelled: the corner cell's faces meet the air cell's
    // corner exactly, so nothing behind them may show.
    for (let x = 1.55; x < 4.2; x += 0.1) for (let z = 1.55; z < 4.2; z += 0.1) { // short of the far convex edges
        assert.equal(insideInsetVoxel(hasBend, [x, 0, z], 3, R), true, `shown at ${x},${z}`);
    }
});

test('lets the bevel chamfer of a lone convex block through', () => {
    const one = (x, y, z) => x === 0 && y === 0 && z === 0;
    const h = 1.5;
    for (let x = 0; x <= h; x += 0.02) for (let y = 0; y <= h; y += 0.02) for (let z = 0; z <= h; z += 0.02) {
        const cutByBevel = x + y > 2 * h - R || y + z > 2 * h - R || x + z > 2 * h - R || x + y + z > 3 * h - 2 * R;
        if (cutByBevel) assert.equal(insideInsetVoxel(one, [x, y, z], 3, R), false, `masked bevel air at ${x},${y},${z}`);
    }
});
