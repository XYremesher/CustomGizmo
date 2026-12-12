export function buildVoxelOccupancyVolume(voxels) {
    const cells = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const key of voxels.keys()) {
        const [x, y, z] = key.split(',').map(Number);
        cells.push([x, y, z]);
        minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    if (!cells.length) minX = minY = minZ = maxX = maxY = maxZ = 0;
    const sizeX = maxX - minX + 1;
    const sizeY = maxY - minY + 1;
    const sizeZ = maxZ - minZ + 1;
    const data = new Uint8Array(sizeX * sizeY * sizeZ);
    for (const [x, y, z] of cells) {
        data[(x - minX) + sizeX * ((y - minY) + sizeY * (z - minZ))] = 255;
    }
    return { data, min: [minX, minY, minZ], size: [sizeX, sizeY, sizeZ] };
}

// Which points count as inside solid terrain. The mask exists to hide water/seabed that lies
// inside solid terrain (visible when the cave effects make terrain see-through),
// and it must never remove anything in AIR, or the player sees a hole.
//
// History, because each earlier version failed differently:
// - Nearest + whole cube: the mesh is BEVELLED, so its surface sits inside the
//   cube at every convex edge/corner, and the mask cut water away in the sliver
//   of air between cube and bevel.
// - Linear filtering + threshold 0.5 (c38d223): trilinear occupancy bulges INTO
//   empty cells at concave corners. In the empty cell beside an inner bend the
//   value is 1-(1-u)(1-v), above 0.5 over a curved region running half a cell
//   (1.5 world units) along each wall - the arch-shaped holes where a dug notch
//   meets the water. Measured on the water plane: 0 m^2 of holes on the
//   undug island, 3.5 m^2 (seabed 7.2 m^2) after digging one notch.
// - Nearest + a flat 0.3 inset behind every exposed face (f07632b): no holes,
//   but the inset band is water INSIDE the wall, and wherever the cave effects
//   make a wall see-through (the player cut, a dug trench seen from behind)
//   that band showed as water inside the voxel.
//
// Now: a point is masked when its NEAREST cell is solid, unless it lies where
// the bevel has cut the mesh away - so holes in air are impossible by
// construction and nothing is shown inside a wall except those slivers. With
// d = distance in from an EXPOSED face (empty neighbour) and r the bevel:
// - a flat face is the cube face itself, so only d < FACE_EPSILON is let
//   through (vertex rounding, the water's own waves);
// - a convex edge is chamfered on the line d1 + d2 = r (the chamfer meets each
//   face r from the edge);
// - a convex corner on the plane d1 + d2 + d3 = 2r.
// BEVEL_MARGIN is added to both, for vertex welding and the mesh's radius tear
// correction. Measured band left inside walls: none on faces, a wedge of
// r + margin ~ 0.28 along convex edges only.
export const ISLAND_MASK_FACE_EPSILON = 0.05;
export const ISLAND_MASK_BEVEL_MARGIN = 0.1;

// JS mirror of the shader's islandInsideVoxel(), for tests. p is in terrain-
// local world units, bevel the largest bevel radius on the mesh.
export function insideInsetVoxel(has, p, cubeSize, bevel) {
    const q = p.map(v => v / cubeSize);
    const cell = q.map(v => Math.floor(v + 0.5));
    if (!has(cell[0], cell[1], cell[2])) return false;
    const d = [], exposed = [];
    for (let axis = 0; axis < 3; axis++) {
        const local = q[axis] - cell[axis];
        const n = cell.slice();
        n[axis] += local < 0 ? -1 : 1;
        exposed[axis] = !has(n[0], n[1], n[2]);
        d[axis] = (0.5 - Math.abs(local)) * cubeSize;
    }
    const reach = bevel + ISLAND_MASK_BEVEL_MARGIN;
    for (let a = 0; a < 3; a++) {
        if (!exposed[a]) continue;
        if (d[a] < ISLAND_MASK_FACE_EPSILON) return false;
        for (let b = a + 1; b < 3; b++) if (exposed[b] && d[a] + d[b] < reach) return false;
    }
    if (exposed[0] && exposed[1] && exposed[2] && d[0] + d[1] + d[2] < 2 * bevel + ISLAND_MASK_BEVEL_MARGIN) return false;
    return true;
}

// bevelRadius: () => the mesh's largest bevel radius, re-read on every edit.
export function createIslandCaveVoxelMask(
    THREE, terrain, overlay, water, skyMesh, playerGroup, voxels, cubeSize, bevelRadius = () => 0.18, onlyMaterials = null, floorMaterials = []) {
    const floors = new Set(floorMaterials);
    function createOccupancyTexture(volume) {
        const texture = new THREE.Data3DTexture(volume.data, volume.size[0], volume.size[1], volume.size[2]);
        texture.format = THREE.RedFormat;
        texture.type = THREE.UnsignedByteType;
        // Read with texelFetch, one exact cell at a time - see insideInsetVoxel.
        texture.minFilter = texture.magFilter = THREE.NearestFilter;
        texture.wrapS = texture.wrapT = texture.wrapR = THREE.ClampToEdgeWrapping;
        texture.unpackAlignment = 1;
        texture.needsUpdate = true;
        return texture;
    }
    let volume = buildVoxelOccupancyVolume(voxels);
    let occupancyTexture = createOccupancyTexture(volume);
    const uniforms = {
        uIslandMaskVoxels: { value: occupancyTexture },
        uIslandMaskInverse: { value: new THREE.Matrix4() },
        uIslandMaskGridMin: { value: new THREE.Vector3(...volume.min) },
        uIslandMaskGridSize: { value: new THREE.Vector3(...volume.size) },
        uIslandMaskVoxelSize: { value: cubeSize },
        uIslandMaskBevel: { value: bevelRadius() },
        uIslandMaskEnabled: { value: terrain.geometry.drawRange.count > 0 ? 1 : 0 }
    };
    const declarations = `
        precision highp sampler3D;
        varying vec3 vIslandMaskWorld;
        uniform mat4 uIslandMaskInverse;
        uniform sampler3D uIslandMaskVoxels;
        uniform vec3 uIslandMaskGridMin, uIslandMaskGridSize;
        uniform float uIslandMaskVoxelSize, uIslandMaskBevel;
        uniform float uIslandMaskEnabled;
        bool islandSolid(ivec3 c) {
            if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, ivec3(uIslandMaskGridSize)))) return false;
            return texelFetch(uIslandMaskVoxels, c, 0).r > 0.5;
        }
        // Mirrors insideInsetVoxel() in JS - keep the two identical.
        bool islandInsideVoxel() {
            if (uIslandMaskEnabled < 0.5) return false;
            vec3 q = (uIslandMaskInverse * vec4(vIslandMaskWorld, 1.0)).xyz / uIslandMaskVoxelSize;
            vec3 nearest = floor(q + 0.5);
            ivec3 c = ivec3(nearest - uIslandMaskGridMin);
            if (!islandSolid(c)) return false;
            vec3 local = q - nearest;
            ivec3 s = ivec3(local.x < 0.0 ? -1 : 1, local.y < 0.0 ? -1 : 1, local.z < 0.0 ? -1 : 1);
            bvec3 open = bvec3(!islandSolid(c + ivec3(s.x, 0, 0)),
                               !islandSolid(c + ivec3(0, s.y, 0)),
                               !islandSolid(c + ivec3(0, 0, s.z)));
            vec3 d = (0.5 - abs(local)) * uIslandMaskVoxelSize;
            // Unexposed axes never qualify: push their distance out of reach.
            vec3 e = mix(vec3(1e4), d, vec3(open));
            if (min(e.x, min(e.y, e.z)) < ${ISLAND_MASK_FACE_EPSILON.toFixed(3)}) return false;
            float reach = uIslandMaskBevel + ${ISLAND_MASK_BEVEL_MARGIN.toFixed(3)};
            if (e.x + e.y < reach || e.y + e.z < reach || e.x + e.z < reach) return false;
            if (e.x + e.y + e.z < 2.0 * uIslandMaskBevel + ${ISLAND_MASK_BEVEL_MARGIN.toFixed(3)}) return false;
            return true;
        }
        // Floors (seabed, the ground model under the platform): they lie at
        // or just BELOW the lowest voxel layer, so the inside test alone
        // never fires for most of them and the cut showed them running under
        // the whole island. Anything inside rock or with a voxel directly
        // above it is under rock and never meant to be seen.
        bool islandUnderVoxel() {
            if (uIslandMaskEnabled < 0.5) return false;
            if (islandInsideVoxel()) return true;
            vec3 q = (uIslandMaskInverse * vec4(vIslandMaskWorld, 1.0)).xyz / uIslandMaskVoxelSize;
            return islandSolid(ivec3(floor(q + vec3(0.5, 1.0, 0.5)) - uIslandMaskGridMin));
        }`;
    const vertexPosition = `
        vec4 islandMaskPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
            islandMaskPosition = instanceMatrix * islandMaskPosition;
        #endif
        vIslandMaskWorld = (modelMatrix * islandMaskPosition).xyz;`;
    const patched = new Map();
    const warned = new Set();
    const excluded = new Set([terrain, overlay, skyMesh]);
    let active = true;
    let maskEnabled = true;

    function patch(material) {
        const existing = patched.get(material);
        if (existing && material.onBeforeCompile === existing.compile) return;
        if (material.isShaderMaterial && material !== water.material) {
            if (!warned.has(material)) {
                console.warn('[Island Cave] Voxel masking does not support this custom shader material:', material);
                warned.add(material);
            }
            return;
        }
        const previous = material.onBeforeCompile;
        const previousKey = material.customProgramCacheKey;
        const state = existing ? existing.state : { enabled: true };
        const compile = function (shader, renderer) {
            previous.call(this, shader, renderer);
            if (!active || !state.enabled) return;
            if (shader.vertexShader.includes('varying vec3 vIslandMaskWorld;')) return;
            Object.assign(shader.uniforms, uniforms);
            if (material === water.material) {
                shader.vertexShader = shader.vertexShader
                    .replace('varying vec2 vUv;', 'varying vec2 vUv;\nvarying vec3 vIslandMaskWorld;')
                    .replace('gl_Position =', 'vIslandMaskWorld = (modelMatrix * vec4(pos, 1.0)).xyz;\n gl_Position =');
                shader.fragmentShader = shader.fragmentShader
                    .replace('varying vec2 vUv;', `varying vec2 vUv;\n${declarations}`)
                    .replace('void main() {', 'void main() {\nif (islandInsideVoxel()) discard;');
            } else {
                if (!shader.vertexShader.includes('#include <project_vertex>')
                    || !shader.fragmentShader.includes('#include <clipping_planes_fragment>')) {
                    throw new Error('[Island Cave] Material shader does not support voxel masking.');
                }
                shader.vertexShader = shader.vertexShader
                    .replace('#include <common>', '#include <common>\nvarying vec3 vIslandMaskWorld;')
                    .replace('#include <project_vertex>', `#include <project_vertex>\n${vertexPosition}`);
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <common>', `#include <common>\n${declarations}`)
                    .replace('#include <clipping_planes_fragment>',
                        `#include <clipping_planes_fragment>\nif (${floors.has(material) ? 'islandUnderVoxel()' : 'islandInsideVoxel()'}) discard;`);
            }
        };
        const cacheKey = () => `${previousKey.call(material)}${active && state.enabled ? (floors.has(material) ? '|islandVoxelFloor' : '|islandVoxelMask') : ''}`;
        material.onBeforeCompile = compile;
        material.customProgramCacheKey = cacheKey;
        material.needsUpdate = true;
        patched.set(material, { previous, previousKey, compile, cacheKey, state });
    }

    function restore(material, entry) {
        const { previous, previousKey, compile, cacheKey, state } = entry;
        state.enabled = false;
        if (material.onBeforeCompile === compile) material.onBeforeCompile = previous;
        else console.warn('[Island Cave] A voxel-masked material was modified before cleanup:', material);
        if (material.customProgramCacheKey === cacheKey) material.customProgramCacheKey = previousKey;
        material.needsUpdate = true;
        patched.delete(material);
    }

    function updateOccupancyTexture() {
        const nextVolume = buildVoxelOccupancyVolume(voxels);
        const sameSize = volume.size.every((size, axis) => size === nextVolume.size[axis]);
        if (sameSize) {
            occupancyTexture.image.data = nextVolume.data;
            occupancyTexture.needsUpdate = true;
        } else {
            occupancyTexture.dispose();
            occupancyTexture = createOccupancyTexture(nextVolume);
            uniforms.uIslandMaskVoxels.value = occupancyTexture;
        }
        volume = nextVolume;
        uniforms.uIslandMaskGridMin.value.set(...volume.min);
        uniforms.uIslandMaskGridSize.value.set(...volume.size);
    }

    return {
        isEnabled() {
            return maskEnabled;
        },
        setEnabled(enabled) {
            maskEnabled = !!enabled;
            uniforms.uIslandMaskEnabled.value = maskEnabled && terrain.geometry.drawRange.count > 0 ? 1 : 0;
        },
        geometryChanged() {
            const geometry = terrain.geometry;
            updateOccupancyTexture();
            uniforms.uIslandMaskBevel.value = bevelRadius();
            uniforms.uIslandMaskEnabled.value = maskEnabled && geometry.drawRange.count > 0 ? 1 : 0;
        },
        update(scene) {
            uniforms.uIslandMaskInverse.value.copy(terrain.matrixWorld).invert();
            // onlyMaterials: mask just these (the plain voxel levels pass
            // water + seabed). Every patched material gains a discard and up
            // to four 3D-texture reads per fragment, and a discard anywhere
            // in a shader turns off early depth rejection on phone GPUs -
            // patching the whole scene made walking stutter there, while the
            // only thing a voxel level actually needs hidden inside rock is
            // the sea plane running under the islands.
            if (onlyMaterials) {
                onlyMaterials.forEach(material => { if (material) patch(material); });
                return;
            }
            const playerMaterials = new Set();
            playerGroup.traverse(object => {
                if (!object.isMesh) return;
                const materials = Array.isArray(object.material) ? object.material : [object.material];
                materials.forEach(material => playerMaterials.add(material));
            });
            playerMaterials.forEach(material => {
                const entry = patched.get(material);
                if (entry) restore(material, entry);
            });
            scene.traverse(object => {
                if (!object.isMesh || excluded.has(object)) return;
                const materials = Array.isArray(object.material) ? object.material : [object.material];
                materials.forEach(material => {
                    if (!playerMaterials.has(material)) patch(material);
                });
            });
        },
        dispose() {
            active = false;
            patched.forEach((entry, material) => restore(material, entry));
            occupancyTexture.dispose();
        }
    };
}
