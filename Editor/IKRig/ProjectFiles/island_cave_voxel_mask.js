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

// How far INSIDE a voxel, measured from each of its exposed faces, the mask
// still lets a surface through. The mask exists to hide water/seabed that lies
// inside solid terrain (visible when the cave effects make terrain see-through),
// and it must never remove anything in AIR, or the player sees a hole.
//
// History, because both earlier versions failed in opposite directions:
// - Nearest + whole cube: the mesh is BEVELLED, so its surface sits inside the
//   cube at every convex edge/corner, and the mask cut water away in the sliver
//   of air between cube and bevel.
// - Linear filtering + threshold 0.5 (c38d223): trilinear occupancy bulges INTO
//   empty cells at concave corners. In the empty cell beside an inner bend the
//   value is 1-(1-u)(1-v), above 0.5 over a curved region running half a cell
//   (1.5 world units) along each wall - the arch-shaped holes where a dug notch
//   meets the water. Measured on the water plane: 0 m^2 of holes on the
//   undug island, 3.5 m^2 (seabed 7.2 m^2) after digging one notch.
//
// Now: a point is masked only if its NEAREST cell is solid AND it is deeper than
// the inset behind every exposed face of that cell. Holes in air are impossible
// by construction. The inset must cover the bevel: a chamfer of radius r cuts
// a convex edge at |x|+|y| = h + (h - r) (h = half cube) and a corner at
// |x|+|y|+|z| = 3h - 2r, so a face inset m keeps the eroded box inside the mesh
// when m >= r/2 (edge) and m >= 2r/3 (corner). The island's radius range tops
// out at 0.18 -> 0.12; 0.3 leaves margin for vertex welding/jitter. The price
// is a 0.3-unit band of water behind a wall face, seen only while that wall is
// see-through.
export const ISLAND_MASK_INSET = 0.3;

// JS mirror of the shader's islandInsideVoxel(), for tests. p is in terrain-
// local world units.
export function insideInsetVoxel(has, p, cubeSize, inset = ISLAND_MASK_INSET) {
    const q = p.map(v => v / cubeSize);
    const cell = q.map(v => Math.floor(v + 0.5));
    if (!has(cell[0], cell[1], cell[2])) return false;
    const limit = 0.5 - inset / cubeSize;
    for (let axis = 0; axis < 3; axis++) {
        const local = q[axis] - cell[axis];
        if (Math.abs(local) <= limit) continue;
        const n = cell.slice();
        n[axis] += Math.sign(local);
        if (!has(n[0], n[1], n[2])) return false;
    }
    return true;
}

export function createIslandCaveVoxelMask(THREE, terrain, overlay, water, skyMesh, playerGroup, voxels, cubeSize) {
    function createOccupancyTexture(volume) {
        const texture = new THREE.Data3DTexture(volume.data, volume.size[0], volume.size[1], volume.size[2]);
        texture.format = THREE.RedFormat;
        texture.type = THREE.UnsignedByteType;
        // Read with texelFetch, one exact cell at a time - see ISLAND_MASK_INSET.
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
        uIslandMaskInset: { value: ISLAND_MASK_INSET },
        uIslandMaskEnabled: { value: terrain.geometry.drawRange.count > 0 ? 1 : 0 }
    };
    const declarations = `
        precision highp sampler3D;
        varying vec3 vIslandMaskWorld;
        uniform mat4 uIslandMaskInverse;
        uniform sampler3D uIslandMaskVoxels;
        uniform vec3 uIslandMaskGridMin, uIslandMaskGridSize;
        uniform float uIslandMaskVoxelSize, uIslandMaskInset;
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
            float limit = 0.5 - uIslandMaskInset / uIslandMaskVoxelSize;
            if (abs(local.x) > limit && !islandSolid(c + ivec3(int(sign(local.x)), 0, 0))) return false;
            if (abs(local.y) > limit && !islandSolid(c + ivec3(0, int(sign(local.y)), 0))) return false;
            if (abs(local.z) > limit && !islandSolid(c + ivec3(0, 0, int(sign(local.z))))) return false;
            return true;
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
                        '#include <clipping_planes_fragment>\nif (islandInsideVoxel()) discard;');
            }
        };
        const cacheKey = () => `${previousKey.call(material)}${active && state.enabled ? '|islandVoxelMask' : ''}`;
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
            uniforms.uIslandMaskEnabled.value = maskEnabled && geometry.drawRange.count > 0 ? 1 : 0;
        },
        update(scene) {
            uniforms.uIslandMaskInverse.value.copy(terrain.matrixWorld).invert();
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
