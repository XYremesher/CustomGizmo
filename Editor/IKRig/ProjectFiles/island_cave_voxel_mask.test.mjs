import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildVoxelOccupancyVolume } from './island_cave_voxel_mask.js';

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
