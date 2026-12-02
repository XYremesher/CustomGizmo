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

export function createIslandCaveVoxelMask(
    THREE, terrain, overlay, water, skyMesh, playerGroup, voxels, cubeSize, excludedObjects = []) {
    function createOccupancyTexture(volume) {
        const texture = new THREE.Data3DTexture(volume.data, volume.size[0], volume.size[1], volume.size[2]);
        texture.format = THREE.RedFormat;
        texture.type = THREE.UnsignedByteType;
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
        uIslandMaskEnabled: { value: terrain.geometry.drawRange.count > 0 ? 1 : 0 }
    };
    const declarations = `
        precision highp sampler3D;
        varying vec3 vIslandMaskWorld;
        uniform mat4 uIslandMaskInverse;
        uniform sampler3D uIslandMaskVoxels;
        uniform vec3 uIslandMaskGridMin, uIslandMaskGridSize;
        uniform float uIslandMaskVoxelSize;
        uniform float uIslandMaskEnabled;
        bool islandInsideVoxel() {
            if (uIslandMaskEnabled < 0.5) return false;
            vec3 p = (uIslandMaskInverse * vec4(vIslandMaskWorld, 1.0)).xyz;
            vec3 cell = floor(p / uIslandMaskVoxelSize + 0.5) - uIslandMaskGridMin;
            if (any(lessThan(cell, vec3(0.0))) || any(greaterThanEqual(cell, uIslandMaskGridSize))) return false;
            vec3 uvw = (cell + 0.5) / uIslandMaskGridSize;
            return texture(uIslandMaskVoxels, uvw).r > 0.5;
        }`;
    const vertexPosition = `
        vec4 islandMaskPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
            islandMaskPosition = instanceMatrix * islandMaskPosition;
        #endif
        vIslandMaskWorld = (modelMatrix * islandMaskPosition).xyz;`;
    const patched = new Map();
    const warned = new Set();
    const excluded = new Set([terrain, overlay, skyMesh, ...excludedObjects]);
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
