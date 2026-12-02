import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { findCaveRegions } from './island_cave_regions.js';

function tunnel() {
    const voxels = new Map();
    for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
            for (let z = 0; z <= 4; z++) {
                if (x !== 0 || y !== 0) voxels.set(`${x},${y},${z}`, true);
            }
        }
    }
    return voxels;
}

test('finds both openings of a connected tunnel', () => {
    const result = findCaveRegions(tunnel());
    assert.equal(result.regions.length, 1);
    assert.equal(result.regions[0].cells.size, 5);
    assert.deepEqual(result.regions[0].portals.map(p => [p.z, p.direction]).sort((a, b) => a[0] - b[0]),
        [[-0.5, -2], [4.5, 2]]);
});

test('voxel edits split and reconnect cave regions', () => {
    const voxels = tunnel();
    voxels.set('0,0,2', true);
    let result = findCaveRegions(voxels);
    assert.equal(result.regions.length, 2);
    assert.notEqual(result.byCell.get('0,0,0'), result.byCell.get('0,0,4'));
    voxels.delete('0,0,2');
    result = findCaveRegions(voxels);
    assert.equal(result.byCell.get('0,0,0'), result.byCell.get('0,0,4'));
});

test('a removed roof is no longer classified as covered cave', () => {
    const voxels = tunnel();
    voxels.delete('0,1,2');
    const result = findCaveRegions(voxels);
    assert.equal(result.byCell.has('0,0,2'), false);
    assert.equal(result.regions.length, 2);
});

test('a sealed chamber has no openings', () => {
    const voxels = tunnel();
    voxels.set('0,0,-1', true);
    voxels.set('0,0,5', true);
    const result = findCaveRegions(voxels);
    assert.equal(result.byCell.get('0,0,2').portals.length, 0);
});

test('open air under an overhang is a region without openings', () => {
    const voxels = new Map();
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) voxels.set(`${x},1,${z}`, true);
    voxels.set('1,0,1', true);
    const result = findCaveRegions(voxels);
    assert.ok(result.byCell.has('0,0,1'));
    assert.equal(result.byCell.get('0,0,1').portals.length, 0);
});
