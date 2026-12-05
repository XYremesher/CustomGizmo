// The voxel version of the linear forest (see forestLinearWidth/
// forestLinearLength in game_js.js, and isLinearForest()): a long, narrow
// strip instead of a free-roam island, walked lengthwise through real trees.
// No story here - no companions, no chasm to jump, no end-of-level star -
// the same way Island Cave is a sandbox version of the mesh forest rather
// than a retelling of it. Dig it, build on it, walk its length.
//
// Built the same way island_cave_voxel_level.js builds its island: a plain
// rectangular slab (no SDF, the shape IS the rectangle already) with a
// shore ring one cube lower around the outside so the edge steps down to
// the sea instead of ending in a cliff. Trees are scattered onto it by
// game_js.js after this returns (scatterVoxelTrees, the same call the
// authored voxel ground already uses) - this module only builds terrain,
// water and the spawn point.

// Half-extents in cubes. At cubeSize 3 this is ~45m x 177m, matching the
// real linear forest's 44 x 176 footprint (window.forestLinearWidth/Length)
// to within rounding to a whole number of cubes.
const HALF_W = 7;
const HALF_L = 29;
const TOP = 1;          // the grass/soil layer
const SAND_TOP = 0;     // top of the sand core, one cube under the grass
const BOTTOM = -2;       // same floor as the island, so lift/water line up
const SEED = 91024;

function createVoxelData(voxelBuilder) {
    const data = { voxels: new Map(), voxelBlockType: new Map(), voxelTexSlot: new Map() };
    for (let x = -HALF_W; x <= HALF_W; x++) {
        for (let z = -HALF_L; z <= HALF_L; z++) {
            for (let y = BOTTOM; y <= TOP; y++) {
                const key = `${x},${y},${z}`;
                data.voxels.set(key, true);
                if (y <= SAND_TOP) data.voxelTexSlot.set(key, voxelBuilder.SAND_SLOT);
                else data.voxelBlockType.set(key, 'soil');
            }
        }
    }
    addShoreRing(data, voxelBuilder);
    return data;
}

// A ring of sand one cube lower than the strip's own top (SAND_TOP, not
// TOP), outside the rectangle: the main slab's edge is otherwise a sheer
// wall straight into the sea (the same flaw the island had before its own
// shore ring - see addShoreRing there). The rectangle's corners are
// rounded by testing distance-outside rather than a second box, so the
// ring doesn't come out with square elbows at the four corners.
// window.forestVoxelShoreWidth overrides the width (0 = none). Kaan:
// "levelin dışını çevreleyen bi alçakta voksel olsun. orda bolca reeds
// olsun" - widened from the original 1 (barely a sliver) to a real
// surrounding low band, wide enough to actually read as marshy ground and
// hold "bolca" (plenty of) reeds rather than a thin line of them.
function addShoreRing(data, voxelBuilder) {
    const width = Math.max(0, Math.round(globalThis.forestVoxelShoreWidth ?? 4));
    if (!width) return;
    for (let x = -HALF_W - width; x <= HALF_W + width; x++) {
        for (let z = -HALF_L - width; z <= HALF_L + width; z++) {
            if (x >= -HALF_W && x <= HALF_W && z >= -HALF_L && z <= HALF_L) continue;
            const dx = Math.max(0, Math.abs(x) - HALF_W);
            const dz = Math.max(0, Math.abs(z) - HALF_L);
            if (Math.hypot(dx, dz) > width + 0.5) continue;
            for (let y = BOTTOM; y <= SAND_TOP; y++) {
                const key = `${x},${y},${z}`;
                data.voxels.set(key, true);
                data.voxelTexSlot.set(key, voxelBuilder.SAND_SLOT);
            }
        }
    }
}

export function buildForestLinearVoxelLevel({ THREE, voxelBuilder, levelGroup, collidables, char, star,
    threeTone, waterBody, linkWaterMeshToBody, applyShorelineFoam, applyVoxelFoam, setBuildButtonShown, windowObject }) {
    const cubeSize = 3 / (windowObject.voxelSubdiv || 1);
    if (voxelBuilder.getMesh()) voxelBuilder.disposeMesh();
    voxelBuilder.setCubeSize(cubeSize);
    voxelBuilder.setBevelRadius(windowObject.voxelBevelRadius ?? 0.18);
    voxelBuilder.setRadiusRange(windowObject.voxelRadiusMin ?? 0.12, windowObject.voxelRadiusMax ?? 0.18,
        windowObject.voxelRadiusSeed ?? SEED);
    voxelBuilder.setBevelDetail(windowObject.voxelBevelDetail ?? 1);

    const voxelData = createVoxelData(voxelBuilder);
    voxelBuilder.build(voxelData);
    applyVoxelFoam();

    const terrain = voxelBuilder.getMesh();
    terrain.castShadow = true;
    terrain.receiveShadow = true;
    terrain.userData.groundSampleSpread = 0.5;
    terrain.userData.softObstacle = true;
    terrain.userData.isVoxelDigMesh = true;
    if (typeof terrain.geometry.computeBoundsTree === 'function') terrain.geometry.computeBoundsTree({ indirect: true });

    const root = new THREE.Group();
    root.add(terrain);
    root.updateMatrixWorld(true);
    const initialBounds = new THREE.Box3().setFromObject(root);
    const lift = 2 - initialBounds.min.y;
    root.position.y = lift;
    root.updateMatrixWorld(true);
    levelGroup.add(root);
    collidables.push(terrain);

    waterBody.uniforms.uFoamEnabled.value = 1;
    waterBody.uniforms.uWaveAmplitude.value = windowObject.voxelWaveAmplitude || 0.07;
    // Kaan: "suyu bi voksel yükseltir misin?" - raised by one full cube.
    const waterY = lift - 0.78 * cubeSize + cubeSize;
    waterBody.uniforms.uWaterLevel.value = waterY;
    voxelBuilder.setGroundWaterY(waterY);
    windowObject._voxelWaterY = waterY;

    // Sea and seabed to the horizon, same discs the island uses (and the
    // same override, windowObject.islandSeaRadius).
    const seaRadius = windowObject.islandSeaRadius || 900;
    const water = new THREE.Mesh(new THREE.CircleGeometry(seaRadius, 128), waterBody.waterMaterial);
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, waterY, 0);
    levelGroup.add(water);
    linkWaterMeshToBody(water, waterBody);

    const seabed = new THREE.Mesh(
        new THREE.CircleGeometry(seaRadius, 128),
        new THREE.MeshToonMaterial({ color: 0xc9b27c, gradientMap: threeTone })
    );
    seabed.rotation.x = -Math.PI / 2;
    seabed.position.set(0, waterY - 0.5 * cubeSize - 0.02, 0);
    seabed.receiveShadow = true;
    seabed.userData.softObstacle = true;
    levelGroup.add(seabed);
    collidables.push(seabed);

    applyShorelineFoam(voxelBuilder.triplanarMaterial);
    if (char.bodyMaterials) {
        char.bodyMaterials.forEach(material => applyShorelineFoam(material, {
            objScale: windowObject.charFoamScale,
            trackGlobal: 'charFoamScale'
        }));
    }

    // Spawn at the near end (-Z), facing up the strip (+Z) - the same
    // "entrance" side the mesh linear forest is walked in from.
    const bounds = new THREE.Box3().setFromObject(root);
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const spawnX = 0, spawnZ = (-HALF_L + 2) * cubeSize;
    raycaster.set(new THREE.Vector3(spawnX, bounds.max.y + 5, spawnZ), down);
    const spawnHit = raycaster.intersectObject(terrain, false)[0];
    char.group.position.set(spawnX, spawnHit ? spawnHit.point.y + 0.52 : lift + 0.52, spawnZ);
    char.group.rotation.y = 0;
    if (windowObject.resetPlayerMomentum) windowObject.resetPlayerMomentum();

    star.visible = false;
    windowObject.jumpButtonEnabled = true;
    windowObject.punchButtonEnabled = true;
    setBuildButtonShown(true);
}
