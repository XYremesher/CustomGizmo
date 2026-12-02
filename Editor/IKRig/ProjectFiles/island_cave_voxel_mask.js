import { MeshBVHUniformStruct, shaderStructs, shaderIntersectFunction } from 'three-mesh-bvh';

export function createIslandCaveVoxelMask(THREE, terrain, overlay, water, skyMesh, playerGroup) {
    const bvh = new MeshBVHUniformStruct();
    bvh.updateFrom(terrain.geometry.boundsTree);
    terrain.geometry.computeBoundingBox();
    const uniforms = {
        uIslandMaskBvh: { value: bvh },
        uIslandMaskInverse: { value: new THREE.Matrix4() },
        uIslandMaskMin: { value: terrain.geometry.boundingBox.min.clone() },
        uIslandMaskMax: { value: terrain.geometry.boundingBox.max.clone() },
        uIslandMaskEnabled: { value: terrain.geometry.drawRange.count > 0 ? 1 : 0 }
    };
    const declarations = `
        precision highp usampler2D;
        precision highp isampler2D;
        varying vec3 vIslandMaskWorld;
        uniform mat4 uIslandMaskInverse;
        uniform vec3 uIslandMaskMin, uIslandMaskMax;
        uniform float uIslandMaskEnabled;
        ${shaderStructs}
        uniform BVH uIslandMaskBvh;
        ${shaderIntersectFunction}
        bool islandInsideVoxel() {
            if (uIslandMaskEnabled < 0.5) return false;
            vec3 p = (uIslandMaskInverse * vec4(vIslandMaskWorld, 1.0)).xyz;
            if (any(lessThan(p, uIslandMaskMin)) || any(greaterThan(p, uIslandMaskMax))) return false;
            uvec4 faceIndices = uvec4(0u);
            vec3 faceNormal = vec3(0.0), barycoord = vec3(0.0);
            float side = 0.0, distance = 0.0;
            return bvhIntersectFirstHit(uIslandMaskBvh, p, normalize(vec3(0.742, 0.539, 0.399)),
                faceIndices, faceNormal, barycoord, side, distance) && side < 0.0;
        }`;
    const vertexPosition = `
        vec4 islandMaskPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
            islandMaskPosition = instanceMatrix * islandMaskPosition;
        #endif
        vIslandMaskWorld = (modelMatrix * islandMaskPosition).xyz;`;
    const patched = new Map();
    const warned = new Set();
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
            uniforms.uIslandMaskEnabled.value = maskEnabled && geometry.drawRange.count > 0 ? 1 : 0;
            if (!uniforms.uIslandMaskEnabled.value) return;
            if (!geometry.boundsTree) geometry.computeBoundsTree({ indirect: true });
            geometry.computeBoundingBox();
            uniforms.uIslandMaskMin.value.copy(geometry.boundingBox.min);
            uniforms.uIslandMaskMax.value.copy(geometry.boundingBox.max);
            bvh.updateFrom(geometry.boundsTree);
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
                if (!object.isMesh || object === terrain || object === overlay || object === skyMesh) return;
                const materials = Array.isArray(object.material) ? object.material : [object.material];
                materials.forEach(material => {
                    if (!playerMaterials.has(material)) patch(material);
                });
            });
        },
        dispose() {
            active = false;
            patched.forEach((entry, material) => restore(material, entry));
            bvh.dispose();
        }
    };
}
