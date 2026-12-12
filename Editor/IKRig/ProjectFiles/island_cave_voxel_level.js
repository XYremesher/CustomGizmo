import { createIslandCaveVoxelMask } from './island_cave_voxel_mask.js';
import { findCaveRegions } from './island_cave_regions.js';

function sdRoundBox(x, y, z, bx, by, bz, radius) {
    const qx = Math.abs(x) - bx;
    const qy = Math.abs(y) - by;
    const qz = Math.abs(z) - bz;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0))
        + Math.min(Math.max(qx, qy, qz), 0) - radius;
}

function smin(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}

function caveSdf(x, y, z) {
    const room = sdRoundBox(x, y - 1.15, z + 0.35, 1.55, 0.95, 1.50, 0.38);
    const tunnel = sdRoundBox(x, y - 1.08, z - 1.85, 1.12, 0.85, 1.85, 0.32);
    return smin(room, tunnel, 0.35);
}

function terrainSdf(x, y, z) {
    let solid = sdRoundBox(x, y + 0.55, z - 0.5, 4.4, 0.55, 4.4, 0.32);
    const mainHill = sdRoundBox(x, y - 1.65, z + 0.35, 2.55, 1.75, 2.45, 0.52);
    const leftHill = sdRoundBox(x, y - 1.25, z + 0.55, 1.35, 1.35, 1.65, 0.45);
    const rightHill = sdRoundBox(x, y - 1.35, z + 0.45, 1.35, 1.45, 1.75, 0.45);
    solid = smin(solid, mainHill, 0.35);
    solid = smin(solid, leftHill, 0.35);
    solid = smin(solid, rightHill, 0.35);
    return Math.max(solid, -caveSdf(x, y, z));
}

const ISLAND_SCALE = 2;

function createVoxelData(voxelBuilder) {
    const data = {
        voxels: new Map(),
        voxelBlockType: new Map(),
        voxelTexSlot: new Map(),
        maxIslandDist: 0
    };
    const s = ISLAND_SCALE;
    for (let x = -6 * s; x <= 6 * s; x++) {
        for (let y = -2 * s; y <= 5 * s; y++) {
            for (let z = -6 * s; z <= 6 * s; z++) {
                if (terrainSdf(x / s, y / s, z / s) >= 0) continue;
                const key = `${x},${y},${z}`;
                data.voxels.set(key, true);
                data.maxIslandDist = Math.max(data.maxIslandDist, Math.hypot(x, z));
                if (caveSdf(x / s, y / s, z / s) < 0.85) {
                    data.voxelTexSlot.set(key, voxelBuilder.STONE_SLOT);
                } else if (y <= 0) {
                    data.voxelTexSlot.set(key, voxelBuilder.SAND_SLOT);
                } else {
                    data.voxelBlockType.set(key, 'soil');
                }
            }
        }
    }
    addShoreRing(data, voxelBuilder);
    addStairExit(data, voxelBuilder);
    return data;
}

// A ring of sand one cube lower than the island's edge, between it and the
// sea: the edge (layer 0) stood 1.28 cubes over the water as a sheer wall,
// the ring's top (layer -1) is 0.28 cubes over it, so the island steps down
// to the water. Filled down to layer -2 (the island's own bottom, under the
// seabed), so nothing changes the island's lowest point and with it `lift`.
// Width in cubes: window.islandShoreWidth (default 1, 0 = none).
const SHORE_TOP = -1, SHORE_BOTTOM = -2;
function addShoreRing(data, voxelBuilder) {
    const width = Math.max(0, Math.round(globalThis.islandShoreWidth ?? 1));
    if (!width) return;
    const ring = new Set();
    for (const key of data.voxels.keys()) {
        const [x, y, z] = key.split(',').map(Number);
        if (y !== SHORE_TOP) continue;
        for (let dx = -width; dx <= width; dx++) {
            for (let dz = -width; dz <= width; dz++) {
                // Rounded corners: Chebyshev would square them off.
                if (Math.hypot(dx, dz) > width + 0.5) continue;
                const cx = x + dx, cz = z + dz;
                if (!data.voxels.has(`${cx},${SHORE_TOP},${cz}`)) ring.add(`${cx},${cz}`);
            }
        }
    }
    for (const col of ring) {
        const [x, z] = col.split(',').map(Number);
        for (let y = SHORE_BOTTOM; y <= SHORE_TOP; y++) {
            const key = `${x},${y},${z}`;
            if (data.voxels.has(key)) continue;
            data.voxels.set(key, true);
            data.voxelTexSlot.set(key, voxelBuilder.SAND_SLOT);
        }
        data.maxIslandDist = Math.max(data.maxIslandDist, Math.hypot(x, z));
    }
}

// A staircase from the cave floor up through the roof to the top of the hill,
// along the cave's +x wall (cells x 2..3), rising toward the back (-z).
// Cave interior here is z -4..5, y 0..4; the roof is y 5..7 and the floor
// stands in y 0. Each step is one cube higher than the last - a 3 m ledge,
// inside the from-the-ground grab reach (3.5) - so every step is a hang and
// climb. Step column z holds y 0..top; the roof is cut away above each step
// and also over the step before it, because a climb lifts the body straight
// up at the hang spot before stepping on: without that cut the body rises
// into the roof (the too-narrow gap that dropped the player into the rock).
const STAIR_XS = [2, 3];
const STAIR_STEPS = [
    // [z, top cell of the step, roof cells to remove at this z]
    [3, 0, []],
    [2, 1, []],
    [1, 2, []],
    [0, 3, [5]],
    [-1, 4, [5, 6, 7]],
    [-2, 5, [6, 7]],
    [-3, 6, [7]],
    [-4, 7, []],
];
function addStairExit(data, voxelBuilder) {
    for (const x of STAIR_XS) {
        for (const [z, top, open] of STAIR_STEPS) {
            for (let y = 0; y <= top; y++) {
                const key = `${x},${y},${z}`;
                data.voxels.set(key, true);
                data.voxelBlockType.delete(key);
                data.voxelTexSlot.set(key, voxelBuilder.STONE_SLOT);
            }
            for (const y of open) {
                const key = `${x},${y},${z}`;
                data.voxels.delete(key);
                data.voxelBlockType.delete(key);
                data.voxelTexSlot.delete(key);
            }
        }
    }
}

export function createCaveEffects(THREE, terrain, root, char, water, seabed, plants, plantObjects, lift, skyMesh, voxelBuilder, renderer, options = {}) {
    const uniforms = {
        uCaveResolution: { value: new THREE.Vector2(1, 1) },
        uCavePlayerScreen: { value: new THREE.Vector2() },
        uCavePlayer: { value: new THREE.Vector3() },
        uCavePlayerDistance: { value: 0 },
        uCaveOcclusion: { value: 0 },
        uCavePlantOcclusion: { value: 0 },
        uCaveHeldTerrain: { value: 0 },
        uCaveOverlay: { value: 0 },
        uCaveWorldToLocal: { value: new THREE.Matrix4() },
        uCavePortals: { value: null },
        uCavePortalCount: { value: 0 },
        uCaveVoxelSize: { value: voxelBuilder.cubeSize },
        uCaveNearEnabled: { value: 0 },
        uCavePortalOpen: { value: 0 },
        uCavePlayerEnabled: { value: 1 },
        uCavePlantsEnabled: { value: 1 },
        uCaveOverlayMask: { value: null },
        uCaveOverlayDrawSize: { value: new THREE.Vector2(1, 1) },
        uCaveOverlayEdgeWidth: { value: 1 }
    };
    // overlay is OFF for now (2026-12-03, Kaan's call): with the camera in the rock
    // behind a cave room, the overlay drew the room but the openings read as
    // closed - the main pass behind them is the rock, not the outdoors. Kept,
    // not deleted; the panel's "Cave overlay" box turns it back on. While it is
    // off, the round player cut (uCaveOcclusion) runs inside caves too.
    const settings = { overlay: false, player: true, near: false, plants: true, radius: 0.27, backface: 0.6,
        insideScale: 1.35, climbMargin: 1.0, heldGap: 0.8, heldDepthPad: 0.5, heldReach: 2.5,
        // Cone cut: a world-space radius coneBase at the player, growing by
        // coneSlope per unit toward the camera, so rock just above a player
        // deep in a pit opens wide while the rock beside them stays.
        coneBase: 0.05, coneSlope: 0.0, coneMax: 0.5,
        // Per-layer cut shape, live-editable from the panel ("Cut layer").
        //   size     - scale on the cone's screen radius
        //   softIn   - fully cut inside this fraction of the radius
        //   softOut  - untouched past this fraction (dither ramp between)
        //   strength - most of a pixel the cut removes at its centre; 1 is
        //              a clean hole, which swallowed small trees whole
        //   baseFill - the object's own bottom this far up is cut less,
        //              ramping in, so tree bases read as solid ground
        // Plants/canopies used to run ~1.4x the rock cut (softness 0.85-1.35
        // at size 1), which read as too big a hole; 0.6 then barely opened a
        // canopy at all, so 0.8.
        cut: {
            terrain: { size: 0.85, softIn: 0.6, softOut: 1.0, strength: 0.85, baseFill: 0.0 },
            plant: { size: 1.0, softIn: 0.85, softOut: 1.35, strength: 0.85, baseFill: 0.0 },
            decor: { size: 0.65, softIn: 0.75, softOut: 1.3, strength: 0.85, baseFill: 0.0 },
            trunk: { size: 0.95, softIn: 1.05, softOut: 2.5, strength: 0.4, baseFill: 1.5 },
            grass: { size: 0.85, softIn: 0.75, softOut: 1.3, strength: 0.75, baseFill: 0.0 },
        },
        // No rock cut while the HEAD is in plain view (looking down into a
        // pit you dug: the rim hides the chest, not the player).
        headCheck: true, headHeight: 1.3,
        // World radius of the plant ray bundle around the player.
        plantProbe: 0.6,
        // How much nearer the camera than the player rock must be before
        // the cut may remove it (while not holding terrain).
        baseMargin: 0.3,
        // Auto cut size: rings of rays around the player find the smallest
        // radius at which the view is clear - how far the occluder reaches
        // past the player on screen. A small tree clears at the first ring,
        // a big canopy or a thick wall only further out. The cut opens to
        // autoFraction of that: opening ALL of it removes the occluder right
        // up to its edge, which is what made small trees vanish. coneBase is
        // the floor and coneMax the ceiling. Only the upper half of each
        // ring is used: the lower half aims into the ground under the player
        // and would always read as blocked.
        auto: true, autoRings: [0.4, 0.8, 1.3, 2.0, 3.0], autoFraction: 0.8,
        // Wider when the first thing in the way is near the camera: it covers
        // more of the screen there. The auto size is multiplied by nearMin
        // for an occluder right at the player, rising to nearMax for one at
        // the camera (linear in hit distance / player distance).
        nearMin: 1.35, nearMax: 5.0,
        // Moves the cut's screen centre up (world units above the chest).
        centerOffset: 0.75 };
    const bayer = `
        float caveBayer(vec2 p) {
            float x = mod(p.x, 4.0), y = mod(p.y, 4.0);
            float hi = mod(2.0 * floor(x * 0.5) + 3.0 * floor(y * 0.5), 4.0);
            float lo = mod(2.0 * mod(x, 2.0) + 3.0 * mod(y, 2.0), 4.0);
            return (4.0 * hi + lo) / 16.0;
        }`;
    uniforms.uCaveRadius = { value: settings.radius };
    const CUT_KINDS = ['terrain', 'plant', 'decor', 'trunk', 'grass'];
    // Per kind: (size, softIn, softOut, strength) and baseFill.
    uniforms.uCaveCutShape = { value: CUT_KINDS.map(() => new THREE.Vector4()) };
    uniforms.uCaveCutFill = { value: CUT_KINDS.map(() => 0) };
    const syncCutUniforms = () => CUT_KINDS.forEach((k, i) => {
        const c = settings.cut[k];
        uniforms.uCaveCutShape.value[i].set(c.size, c.softIn, c.softOut, c.strength);
        uniforms.uCaveCutFill.value[i] = c.baseFill;
    });
    syncCutUniforms();
    uniforms.uCaveConeBase = { value: settings.coneBase };
    uniforms.uCaveConeSlope = { value: settings.coneSlope };
    uniforms.uCaveConeMax = { value: settings.coneMax };
    uniforms.uCaveScreenScale = { value: 1.5 };   // 2 tan(fov / 2), set per frame
    // How much nearer the camera than the player a surface must be before the
    // player cut may remove it. 0.05 normally; settings.climbMargin while
    // holding/climbing terrain, which used to switch the cut off outright -
    // the wall being climbed sits within a unit of the player and must stay,
    // but a big wall between it and the camera should still open.
    uniforms.uCaveDepthMargin = { value: 0.05 };
    // Smoothed scale on the cut radius - see the radius block in update().
    let lastExitGap = 0;
    let cutRadius = settings.radius;
    uniforms.uCaveBackface = { value: settings.backface };
    const declarations = `
        varying vec3 vCaveWorld;
        varying float vCaveBaseY;
        uniform vec4 uCaveCutShape[5];
        uniform float uCaveCutFill[5];
        uniform vec2 uCaveResolution, uCavePlayerScreen;
        uniform vec3 uCavePlayer;
        uniform float uCavePlayerDistance, uCaveOcclusion, uCaveOverlay;
        uniform float uCaveNearEnabled, uCavePlayerEnabled, uCavePlantsEnabled, uCaveRadius;
        uniform float uCavePlantOcclusion, uCaveHeldTerrain, uCaveBackface, uCavePortalOpen, uCaveDepthMargin;
        uniform float uCaveConeBase, uCaveConeSlope, uCaveConeMax, uCaveScreenScale;
        // Screen radius (screen-height units) of the cut at a fragment this
        // far from the camera: the cone's world radius there, never under
        // the per-frame uCaveRadius. Projected at the PLAYER's distance, not
        // the fragment's: per-fragment projection gave the near rim of a pit
        // a bigger circle than the floor behind the player, so the hole sat
        // below the character instead of around it. With growth 0 this is a
        // plain screen circle centred on the player.
        float caveConeRadius(float dist) {
            float worldR = uCaveConeBase + max(uCavePlayerDistance - dist, 0.0) * uCaveConeSlope;
            return min(max(uCaveRadius, worldR / max(uCavePlayerDistance * uCaveScreenScale, 0.001)), max(uCaveConeMax, uCaveRadius));
        }
        uniform mat4 uCaveWorldToLocal;
        uniform sampler2D uCavePortals;
        uniform int uCavePortalCount;
        uniform float uCaveVoxelSize;
        ${bayer}`;
    const nearCut = `
        float caveDistance = distance(cameraPosition, vCaveWorld);
        float caveNear = 1.0 - smoothstep(1.0, 2.3, caveDistance);
        if (uCaveNearEnabled > 0.5 && caveNear > 0.01 && caveNear >= caveBayer(gl_FragCoord.xy)) discard;`;
    // kind: 'terrain' (cut while rock hides the player), 'plant' (while a
    // plant does), 'decor' (canopies, reeds: while either does), 'grass'
    // (grass and flowers, same rule, own settings),
    // 'trunk' (tree trunks: like decor but a smaller, thinner cut - a trunk
    // is narrow, and a big hole in one reads as the tree being broken).
    const playerCut = kind => {
        const occlusion = kind === 'terrain' ? 'uCaveOcclusion'
            : kind === 'plant' ? '(uCavePlantsEnabled > 0.5 ? uCavePlantOcclusion : 0.0)'
            : 'max(uCaveOcclusion, uCavePlantsEnabled > 0.5 ? uCavePlantOcclusion : 0.0)';
        const k = CUT_KINDS.indexOf(kind);
        return `
        if (uCavePlayerEnabled > 0.5 && ${occlusion} > 0.01 && caveDistance < uCavePlayerDistance - uCaveDepthMargin) {
            vec2 diff = (gl_FragCoord.xy - uCavePlayerScreen) / max(uCaveResolution.y, 1.0);
            float d = length(diff);
            vec4 cutShape = uCaveCutShape[${k}];
            float cutFill = uCaveCutFill[${k}];
            float r = caveConeRadius(caveDistance) * cutShape.x;
            float depth = 1.0 - smoothstep(uCavePlayerDistance - uCaveDepthMargin - 0.45, uCavePlayerDistance - uCaveDepthMargin, caveDistance);
            // Only above the chest - 0.25 (feet + 0.3), so the ground in front
            // of the player stays. Grass is cut from the FEET instead: almost
            // all of a tuft is below feet + 0.3, so its hole read as a small
            // patch next to the canopy's.
            float height = ${kind === 'grass' ? 'smoothstep(uCavePlayer.y - 0.75, uCavePlayer.y - 0.5, vCaveWorld.y)' : 'smoothstep(uCavePlayer.y - 0.25, uCavePlayer.y + 0.15, vCaveWorld.y)'}
                * (cutFill > 0.001 ? smoothstep(vCaveBaseY, vCaveBaseY + cutFill, vCaveWorld.y) : 1.0);
            float cut = (1.0 - smoothstep(r * cutShape.y, r * max(cutShape.z, cutShape.y + 0.001), d))
                * cutShape.w * ${occlusion} * height * depth;
            if (cut > 0.01 && cut >= caveBayer(gl_FragCoord.xy)) discard;
        }`;
    };
    const portalCut = `
        if (uCaveOverlay * uCavePortalOpen > 0.01) {
            vec3 origin = (uCaveWorldToLocal * vec4(cameraPosition, 1.0)).xyz;
            vec3 point = (uCaveWorldToLocal * vec4(vCaveWorld, 1.0)).xyz;
            vec3 ray = point - origin;
            float mask = 0.0;
            for (int i = 0; i < uCavePortalCount; i++) {
                vec4 portal = texture2D(uCavePortals, vec2((float(i) + 0.5) / float(uCavePortalCount), 0.5));
                bool alongX = abs(portal.w) < 1.5;
                float component = alongX ? ray.x : ray.z;
                if (component * sign(portal.w) <= 0.001) continue;
                float t = ((alongX ? portal.x : portal.z) - (alongX ? origin.x : origin.z)) / component;
                if (t <= 1.0) continue;
                vec3 hit = origin + ray * t;
                vec2 delta = alongX ? abs(hit.zy - portal.zy) : abs(hit.xy - portal.xy);
                float edge = max(delta.x, delta.y) - uCaveVoxelSize * 0.5;
                mask = max(mask, 1.0 - smoothstep(0.0, 0.1 * uCaveVoxelSize, edge));
                if (mask >= 0.999) break;
            }
            float portalAlpha = mask * uCaveOverlay * uCavePortalOpen;
            if (portalAlpha > 0.01 && portalAlpha >= caveBayer(gl_FragCoord.xy)) discard;
        }`;

    // The projected cave silhouette changes with the camera, so its feather
    // has to be measured in screen space rather than on the mesh's vertices.
    const overlayDeclarations = `
        uniform sampler2D uCaveOverlayMask;
        uniform vec2 uCaveOverlayDrawSize;
        uniform float uCaveOverlayEdgeWidth;
        float caveMaskAt(vec2 uv) {
            if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
            return texture2D(uCaveOverlayMask, uv).r;
        }
        float caveEdgeFade() {
            vec2 uv = gl_FragCoord.xy / uCaveOverlayDrawSize;
            vec2 d = vec2(uCaveOverlayEdgeWidth) / uCaveOverlayDrawSize;
            float coverage = 0.0;
            coverage += caveMaskAt(uv + d * vec2(1.0, 0.0));
            coverage += caveMaskAt(uv + d * vec2(-1.0, 0.0));
            coverage += caveMaskAt(uv + d * vec2(0.0, 1.0));
            coverage += caveMaskAt(uv + d * vec2(0.0, -1.0));
            coverage += caveMaskAt(uv + d * vec2(0.707, 0.707));
            coverage += caveMaskAt(uv + d * vec2(-0.707, 0.707));
            coverage += caveMaskAt(uv + d * vec2(0.707, -0.707));
            coverage += caveMaskAt(uv + d * vec2(-0.707, -0.707));
            return clamp((coverage * 0.125 - 0.35) / 0.65, 0.0, 1.0);
        }`;

    function decorate(material, mode) {
        const previous = material.onBeforeCompile;
        const previousKey = material.customProgramCacheKey;
        material.onBeforeCompile = function (shader, renderer) {
            previous.call(this, shader, renderer);
            Object.assign(shader.uniforms, uniforms);
            if (mode === 'terrain') {
                const foamMask = 'float shorelineMask = (shorelineAbove - shorelineAboveBand) * fFoamOn;';
                if (!shader.fragmentShader.includes(foamMask)) {
                    throw new Error('[Island Cave] Terrain shoreline foam shader layout changed.');
                }
                shader.fragmentShader = shader.fragmentShader.replace(
                    foamMask, `${foamMask}\nif (!gl_FrontFacing) shorelineMask = 0.0;`);
                const lightsInclude = '#include <lights_fragment_begin>';
                const directionalLight = 'getDirectionalLightInfo( directionalLight, directLight );';
                if (!shader.fragmentShader.includes(lightsInclude)
                    || !THREE.ShaderChunk.lights_fragment_begin.includes(directionalLight)) {
                    throw new Error('[Island Cave] Terrain directional light shader layout changed.');
                }
                const lightsChunk = THREE.ShaderChunk.lights_fragment_begin.replace(
                    directionalLight, `${directionalLight}
                    if (!gl_FrontFacing) directLight.color = vec3(0.0);`);
                shader.fragmentShader = shader.fragmentShader.replace(lightsInclude, lightsChunk);
            }
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>
                    varying vec3 vCaveWorld;
                    varying float vCaveBaseY;`)
                .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
                    vec4 cavePosition = vec4(transformed, 1.0);
                    #ifdef USE_INSTANCING
                    cavePosition = instanceMatrix * cavePosition;
                    #endif
                    vCaveWorld = (modelMatrix * cavePosition).xyz;
                    // The mesh's own origin = its base. NOT the instance's:
                    // a tree's leaf cards and willow strands are instances
                    // placed up in the crown, so each one read as standing
                    // at its own base and the base fill kept them uncut.
                    vCaveBaseY = modelMatrix[3].y;`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>\n${declarations}\n${mode === 'overlay' ? overlayDeclarations : ''}`)
                .replace('#include <dithering_fragment>', `#include <dithering_fragment>
                    ${nearCut}
                    ${mode === 'terrain' ? portalCut + playerCut('terrain') : mode === 'plant' ? portalCut + playerCut('plant') : mode === 'decor' || mode === 'trunk' || mode === 'grass' ? playerCut(mode) : ''}
                    ${mode === 'terrain' ? 'if (!gl_FrontFacing) gl_FragColor.rgb *= uCaveBackface;' : ''}
                    ${mode === 'overlay' ? `
                    float caveAlpha = uCaveOverlay * caveEdgeFade();
                    if (caveAlpha <= 0.01 || caveAlpha < caveBayer(gl_FragCoord.xy)) discard;` : ''}`);
            if (mode === 'plant') {
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <common>', '#include <common>\nuniform sampler2D uCaveOverlayMask;\nuniform vec2 uCaveOverlayDrawSize;\nuniform float uCaveOverlayEdgeWidth;')
                    .replace('#include <dithering_fragment>', `#include <dithering_fragment>
                        if (uCaveOverlay > 0.01) {
                            vec2 uv = gl_FragCoord.xy / uCaveResolution;
                            vec2 edge = vec2(uCaveOverlayEdgeWidth * 0.25) / uCaveOverlayDrawSize;
                            float caveMask = texture2D(uCaveOverlayMask, uv).r;
                            caveMask = max(caveMask, texture2D(uCaveOverlayMask, uv + vec2(edge.x, 0.0)).r);
                            caveMask = max(caveMask, texture2D(uCaveOverlayMask, uv - vec2(edge.x, 0.0)).r);
                            caveMask = max(caveMask, texture2D(uCaveOverlayMask, uv + vec2(0.0, edge.y)).r);
                            caveMask = max(caveMask, texture2D(uCaveOverlayMask, uv - vec2(0.0, edge.y)).r);
                            if (caveMask * uCaveOverlay > caveBayer(gl_FragCoord.xy)) discard;
                        }`);
            }
        };
        material.customProgramCacheKey = () => `${previousKey.call(material)}|islandCave:${mode}`;
        material.needsUpdate = true;
    }

    const sourceMaterial = terrain.material;
    terrain.material = sourceMaterial.clone();
    terrain.material.onBeforeCompile = sourceMaterial.onBeforeCompile;
    terrain.material.customProgramCacheKey = sourceMaterial.customProgramCacheKey;
    terrain.material.side = THREE.DoubleSide;
    // The shadow pass would follow it to DoubleSide and draw the whole
    // terrain twice; BackSide is what a FrontSide material casts with, so
    // shadows stay exactly as they were before the cut existed.
    terrain.material.shadowSide = THREE.BackSide;
    decorate(terrain.material, 'terrain');
    Object.values(plants).forEach(material => decorate(material, 'plant'));
    decorate(seabed.material, 'near');

    const waterSource = water.material;
    water.material = waterSource.clone();
    Object.keys(waterSource.uniforms).forEach(key => { water.material.uniforms[key] = waterSource.uniforms[key]; });
    Object.assign(water.material.uniforms, uniforms);
    water.material.vertexShader = water.material.vertexShader
        .replace('varying vec2 vUv;', 'varying vec2 vUv;\nvarying vec3 vCaveWorld;\nvarying float vCaveBaseY;')
        .replace('gl_Position =', 'vCaveWorld = (modelMatrix * vec4(pos, 1.0)).xyz;\n                    vCaveBaseY = modelMatrix[3].y;\n                    gl_Position =');
    water.material.fragmentShader = water.material.fragmentShader
        .replace('varying vec2 vUv;', `varying vec2 vUv;\n${declarations}`)
        .replace('void main() {', `void main() {\n${nearCut}`);
    water.material.needsUpdate = true;

    // Grass, flowers and trees come from the game's shared materials, which
    // other levels use too: each source material gets ONE decorated clone
    // here (onBeforeCompile and userData carried over by reference, since
    // clone() drops the one and deep-copies the other), and only this
    // level's meshes are pointed at it.
    const decorClones = new Map();
    const decorDone = new WeakSet();
    function decorClone(material, mode) {
        const byMode = decorClones.get(material) || new Map();
        decorClones.set(material, byMode);
        let clone = byMode.get(mode);
        if (!clone) {
            clone = material.clone();
            clone.onBeforeCompile = material.onBeforeCompile;
            clone.customProgramCacheKey = material.customProgramCacheKey;
            clone.userData = material.userData;
            decorate(clone, mode);
            byMode.set(mode, clone);
        }
        return clone;
    }
    function decorateDecor(object, occluder) {
        if (decorDone.has(object)) return;
        decorDone.add(object);
        object.traverse(child => {
            if (!child.isMesh || !child.material || child.userData.noDecor) return;
            // Trunks get their own layer: the GLB tree's TreeBody meshes and
            // the procedural trees' ProcTreeTrunk (which used to fall through
            // to 'decor' and be cut like a canopy).
            // Grass and flowers (not occluders) have their own layer too, so
            // a ground cover cut can differ from a canopy cut.
            const mode = child.name.startsWith('TreeBody') || child.name.startsWith('ProcTreeTrunk') ? 'trunk' : occluder ? 'decor' : 'grass';
            child.material = Array.isArray(child.material) ? child.material.map(m => decorClone(m, mode)) : decorClone(child.material, mode);
        });
        // Trees also count as occluders for the plant ray.
        if (occluder) plantObjects.push(object);
        // Reed clumps switch their meshes' raycast off (ground rays must
        // not stand on them), so the plant ray went straight through and a
        // clump hid the player without ever opening. Those are tested
        // against their bounding box instead (see the plant bundle).
        // Only when NONE of its meshes can be hit: a tree switches the
        // raycast off on some parts (leaf cards), and treating the whole
        // tree as its bounding box blocked the view far outside the crown.
        let rayable = 0, rayless = 0;
        object.traverse(child => {
            if (!child.isMesh) return;
            if (child.raycast !== THREE.Mesh.prototype.raycast && child.raycast !== THREE.InstancedMesh.prototype.raycast) rayless++;
            else rayable++;
        });
        if (occluder && rayless && !rayable) plantBoxOnly.add(object);
    }

    let caveRegions = findCaveRegions(voxelBuilder.voxels);
    let activeRegion = null;
    let portalTexture = null;
    let portalData = null;
    let visiblePortalIndices = [];
    const localPlayer = new THREE.Vector3();
    const heldFacing = new THREE.Vector3();
    const heldOffset = new THREE.Vector3();
    const heldGrip = new THREE.Vector3();
    const localCamera = new THREE.Vector3();
    const portalFrustum = new THREE.Frustum();
    const portalProjection = new THREE.Matrix4();
    const portalLocalBox = new THREE.Box3();
    const portalWorldBox = new THREE.Box3();
    const portalCenter = new THREE.Vector3();
    const portalSize = new THREE.Vector3();
    function makeCaveGeometry(region) {
        const sourceGeometry = terrain.geometry;
        const caveGeometry = sourceGeometry.clone();
        const index = sourceGeometry.index;
        const position = sourceGeometry.attributes.position;
        const caveIndices = [];
        const cubeSize = voxelBuilder.cubeSize;
        const end = Math.min(sourceGeometry.drawRange.start + sourceGeometry.drawRange.count, index.count);
        for (let i = sourceGeometry.drawRange.start; region && i + 2 < end; i += 3) {
            const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
            const x = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
            const y = (position.getY(a) + position.getY(b) + position.getY(c)) / 3;
            const z = (position.getZ(a) + position.getZ(b) + position.getZ(c)) / 3;
            const ux = position.getX(b) - position.getX(a);
            const uy = position.getY(b) - position.getY(a);
            const uz = position.getZ(b) - position.getZ(a);
            const vx = position.getX(c) - position.getX(a);
            const vy = position.getY(c) - position.getY(a);
            const vz = position.getZ(c) - position.getZ(a);
            const nx = uy * vz - uz * vy;
            const ny = uz * vx - ux * vz;
            const nz = ux * vy - uy * vx;
            const normalLength = Math.hypot(nx, ny, nz);
            if (!normalLength) continue;
            for (const distance of [0.01, 0.15, 0.35, 0.55, 0.75]) {
                const offset = distance * cubeSize / normalLength;
                const key = `${Math.round((x + nx * offset) / cubeSize)},${Math.round((y + ny * offset) / cubeSize)},${Math.round((z + nz * offset) / cubeSize)}`;
                if (!region.cells.has(key)) continue;
                caveIndices.push(a, b, c);
                break;
            }
        }
        caveGeometry.setIndex(caveIndices);
        caveGeometry.setDrawRange(0, caveIndices.length);
        return caveGeometry;
    }
    const overlayMaterial = sourceMaterial.clone();
    overlayMaterial.onBeforeCompile = sourceMaterial.onBeforeCompile;
    overlayMaterial.customProgramCacheKey = sourceMaterial.customProgramCacheKey;
    overlayMaterial.polygonOffset = true;
    overlayMaterial.polygonOffsetFactor = -1;
    overlayMaterial.polygonOffsetUnits = -1;
    decorate(overlayMaterial, 'overlay');
    const overlay = new THREE.Mesh(makeCaveGeometry(null), overlayMaterial);
    overlay.layers.set(1);
    overlay.receiveShadow = true;
    root.add(overlay);
    const voxelMask = createIslandCaveVoxelMask(
        THREE, terrain, overlay, water, skyMesh, char.group, voxelBuilder.voxels, voxelBuilder.cubeSize,
        () => voxelBuilder.maxBevelRadius(),
        options.maskWaterOnly ? [water.material, seabed.material, ...(options.floorMaterials || [])] : null,
        [seabed.material, ...(options.floorMaterials || [])]);

    const maskTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, stencilBuffer: false });
    const maskMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    function selectRegion(region) {
        if (region && region.portals.length > renderer.capabilities.maxTextureSize) {
            throw new Error('[Island Cave] Too many cave openings for the GPU portal texture.');
        }
        const geometry = makeCaveGeometry(region);
        const portals = region ? region.portals : [];
        portalData = new Float32Array(Math.max(1, portals.length) * 4);
        const texture = new THREE.DataTexture(
            portalData, Math.max(1, portals.length), 1, THREE.RGBAFormat, THREE.FloatType);
        texture.needsUpdate = true;
        overlay.geometry.dispose();
        overlay.geometry = geometry;
        if (portalTexture) portalTexture.dispose();
        portalTexture = texture;
        uniforms.uCavePortals.value = texture;
        uniforms.uCavePortalCount.value = 0;
        visiblePortalIndices = [];
        activeRegion = region;
    }
    function updateVisiblePortals(camera) {
        if (!activeRegion || !portalTexture) {
            uniforms.uCavePortalCount.value = 0;
            return;
        }
        const portals = activeRegion.portals;
        camera.updateMatrixWorld(true);
        root.updateMatrixWorld(true);
        portalProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        portalFrustum.setFromProjectionMatrix(portalProjection);
        const visible = [];
        for (let i = 0; i < portals.length; i++) {
            const portal = portals[i];
            const alongX = Math.abs(portal.direction) < 1.5;
            const plane = alongX ? portal.x : portal.z;
            const cameraAxis = alongX ? localCamera.x : localCamera.z;
            if ((plane - cameraAxis) * portal.direction <= 0) continue;
            portalCenter.set(portal.x, portal.y, portal.z).multiplyScalar(voxelBuilder.cubeSize);
            portalSize.set(voxelBuilder.cubeSize, voxelBuilder.cubeSize, voxelBuilder.cubeSize);
            if (alongX) portalSize.x *= 0.04;
            else portalSize.z *= 0.04;
            portalLocalBox.setFromCenterAndSize(portalCenter, portalSize);
            portalWorldBox.copy(portalLocalBox).applyMatrix4(root.matrixWorld);
            let insideScreen = true;
            for (let planeIndex = 0; planeIndex < 4; planeIndex++) {
                if (!portalFrustum.planes[planeIndex].intersectsBox(portalWorldBox)) {
                    insideScreen = false;
                    break;
                }
            }
            if (insideScreen) visible.push(i);
        }
        // Nearby portals are more likely to match first in the fragment shader.
        visible.sort((a, b) => {
            const pa = portals[a], pb = portals[b];
            const ax = pa.x * voxelBuilder.cubeSize - localCamera.x;
            const ay = pa.y * voxelBuilder.cubeSize - localCamera.y;
            const az = pa.z * voxelBuilder.cubeSize - localCamera.z;
            const bx = pb.x * voxelBuilder.cubeSize - localCamera.x;
            const by = pb.y * voxelBuilder.cubeSize - localCamera.y;
            const bz = pb.z * voxelBuilder.cubeSize - localCamera.z;
            return ax * ax + ay * ay + az * az - (bx * bx + by * by + bz * bz);
        });
        const changed = visible.length !== visiblePortalIndices.length
            || visible.some((index, i) => index !== visiblePortalIndices[i]);
        if (changed) {
            portalData.fill(0);
            visible.forEach((index, i) => {
                const portal = portals[index];
                portalData[i * 4] = portal.x * voxelBuilder.cubeSize;
                portalData[i * 4 + 1] = portal.y * voxelBuilder.cubeSize;
                portalData[i * 4 + 2] = portal.z * voxelBuilder.cubeSize;
                portalData[i * 4 + 3] = portal.direction;
            });
            portalTexture.needsUpdate = true;
            visiblePortalIndices = visible;
        }
        uniforms.uCavePortalCount.value = visible.length;
    }
    selectRegion(null);
    const clearColor = new THREE.Color();
    function drawOverlay(renderer, scene, camera, extras) {
        if (uniforms.uCaveOverlay.value <= 0.01) return;
        const changed = [];
        const cameraMask = camera.layers.mask;
        const background = scene.background;
        const autoClear = renderer.autoClear;
        const shadowAutoUpdate = renderer.shadowMap.autoUpdate;
        const shadowUpdate = renderer.shadowMap.needsUpdate;
        try {
            camera.layers.set(1);
            scene.background = null;
            renderer.autoClear = false;
            renderer.shadowMap.autoUpdate = false;
            renderer.shadowMap.needsUpdate = false;
            scene.traverse(object => {
                if (object.isLight) { changed.push([object, object.layers.mask]); object.layers.enable(1); }
            });
            char.group.traverse(object => { changed.push([object, object.layers.mask]); object.layers.enable(1); });
            // Objects inside the cave were drawn before the overlay, which now covers them.
            extras.forEach(extra => extra.traverse(object => { changed.push([object, object.layers.mask]); object.layers.enable(1); }));
            renderer.clearDepth();
            renderer.render(scene, camera);
        } finally {
            changed.forEach(([object, mask]) => { object.layers.mask = mask; });
            camera.layers.mask = cameraMask;
            scene.background = background;
            renderer.autoClear = autoClear;
            renderer.shadowMap.autoUpdate = shadowAutoUpdate;
            renderer.shadowMap.needsUpdate = shadowUpdate;
        }
    }
    uniforms.uCaveOverlayMask.value = maskTarget.texture;
    const raycaster = new THREE.Raycaster();
    const headPoint = new THREE.Vector3();
    const probeRight = new THREE.Vector3();
    const probeUp = new THREE.Vector3();
    const probeTarget = new THREE.Vector3();
    const probeDirection = new THREE.Vector3();
    const probeSegment = new THREE.Line3();
    const plantCandidates = [];
    const probeHit = new THREE.Vector3();
    const ringTarget = new THREE.Vector3();
    const ringDirection = new THREE.Vector3();
    const RING_ANGLES = [0, Math.PI * 0.25, Math.PI * 0.5, Math.PI * 0.75, Math.PI];
    let autoRadius = 0, autoTick = 0, autoClearRing = -1;
    const lastCamera = new THREE.Vector3();
    const autoBlockers = [];
    let lastNear = 0;
    // Trees do not move (wind sway stays inside these bounds), so measured once.
    const plantSpheres = new WeakMap();
    const plantBoxOnly = new WeakSet();
    const plantBoxes = new WeakMap();
    const plantRayCandidates = [];
    const plantBoxCandidates = [];
    const headDirection = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const player = new THREE.Vector3();
    const screen = new THREE.Vector3();
    const size = new THREE.Vector2();
    return {
        settings,
        lift,
        geometryChanged() {
            voxelMask.geometryChanged();
            caveRegions = findCaveRegions(voxelBuilder.voxels);
            selectRegion(null);
            uniforms.uCaveOverlay.value = 0;
        },
        updateVoxelMask(scene) {
            voxelMask.update(scene);
        },
        isVoxelMaskEnabled() {
            return voxelMask.isEnabled();
        },
        setVoxelMaskEnabled(enabled) {
            voxelMask.setEnabled(enabled);
        },
        isOverlayVisible() {
            return uniforms.uCaveOverlay.value > 0.01;
        },
        decorateDecor,
        _plantObjects: plantObjects,
        // Debug read-out for the player cut (headless checks).
        cutState() {
            return { radius: uniforms.uCaveRadius.value, occlusion: uniforms.uCaveOcclusion.value, margin: uniforms.uCaveDepthMargin.value, exitGap: lastExitGap, autoRadius, autoClearRing, camera: lastCamera, autoBlockers: autoBlockers.slice(), near: lastNear,
                plant: uniforms.uCavePlantOcclusion.value, trees: plantObjects.length, candidates: plantCandidates.length,
                emptyBounds: plantObjects.filter(o => { const sp = plantSpheres.get(o); return sp && sp.radius < 0; }).length };
        },
        update(camera, renderer, delta, renderSize, heldObject) {
            lastCamera.copy(camera.position);
            player.copy(char.group.position);
            uniforms.uCaveWorldToLocal.value.copy(root.matrixWorld).invert();
            localPlayer.copy(player);
            localPlayer.y += 0.55;
            localPlayer.applyMatrix4(uniforms.uCaveWorldToLocal.value);
            const cubeSize = voxelBuilder.cubeSize;
            const cell = `${Math.round(localPlayer.x / cubeSize)},${Math.round(localPlayer.y / cubeSize)},${Math.round(localPlayer.z / cubeSize)}`;
            const region = caveRegions.byCell.get(cell);
            const inCave = !!region;
            if (region && region !== activeRegion) selectRegion(region);
            player.y += 0.55;
            uniforms.uCavePlayer.value.copy(player);
            screen.copy(player);
            screen.y += settings.centerOffset;
            screen.project(camera);
            if (renderSize) size.set(renderSize.width, renderSize.height); else renderer.getDrawingBufferSize(size);
            uniforms.uCaveResolution.value.copy(size);
            uniforms.uCavePlayerScreen.value.set((screen.x * 0.5 + 0.5) * size.x, (screen.y * 0.5 + 0.5) * size.y);
            direction.subVectors(player, camera.position);
            const distance = direction.length();
            uniforms.uCavePlayerDistance.value = distance;
            let occluded = false, plantOccluded = false, portalNeeded = false, blockedView = false, exitGap = 0;
            const holding = heldObject === terrain;
            let heldEntry = -1;
            let firstHit = Infinity;
            if (distance > 0.05) {
                raycaster.set(camera.position, direction.multiplyScalar(1 / distance));
                raycaster.far = distance - 0.05;
                // Terrain is DoubleSide, so the hits include the occluder's far
                // faces: the last one is where the view comes back out of rock.
                const hits = raycaster.intersectObject(terrain, false);
                blockedView = hits.length > 0;
                portalNeeded = blockedView;
                // Hanging on terrain, the rock you hold is right in front of
                // the camera whenever it looks at you from the wall side, and
                // it is not an occluder to cut through: cutting it dithers the
                // very spot you are holding. The ray's last rock run (entry,
                // exit) ends at the player when it is that rock, so it is
                // dropped, and the cut's depth stops in front of its entry.
                // Any other rock further out still gets the cut.
                // "Ends at the player" is tested two ways. Close to it
                // (heldGap) covers views from the wall side; from the side
                // the ray grazes the wall and leaves it metres away, but
                // still ON the wall face the player hangs on - the plane
                // through the hang spot facing back along the character.
                // Dropped from the END, run by run: looking over the ledge
                // from above, the ray can graze the rounded top edge as well
                // as pass through the block, which gives the held rock two
                // (entry, exit) runs, and dropping only the last left the
                // other one to read as an occluder - a cut right beside the
                // hands with nothing else in front. A run is the held rock
                // when its exit is close to the player (heldGap), on the
                // wall face (plane test), or within heldReach of the grip.
                if (holding) {
                    heldFacing.set(0, 0, 1).applyQuaternion(char.group.quaternion).setY(0).normalize();
                    heldGrip.copy(char.group.position).addScaledVector(heldFacing, 0.1).y += 1.85;
                    while (hits.length >= 2) {
                        const exit = hits[hits.length - 1];
                        heldOffset.subVectors(exit.point, char.group.position);
                        const plane = heldOffset.dot(heldFacing);   // + = into the wall
                        const held = distance - exit.distance < settings.heldGap
                            || (plane > -0.3 && plane < 0.6 && heldOffset.y > -2.5 && heldOffset.y < 2.0)
                            || exit.point.distanceTo(heldGrip) < settings.heldReach;
                        if (!held) break;
                        heldEntry = hits[hits.length - 2].distance;
                        hits.length -= 2;
                    }
                }
                const blocked = hits.length > 0;
                exitGap = blocked ? distance - hits[hits.length - 1].distance : 0;
                // Rock hides the chest but the head is in plain view (a pit
                // rim seen from above): you can see where you are, so no cut.
                let headVisible = false;
                if (blocked && !holding && settings.headCheck) {
                    headPoint.copy(char.group.position);
                    headPoint.y += settings.headHeight;
                    headDirection.subVectors(headPoint, camera.position);
                    const headDistance = headDirection.length();
                    if (headDistance > 0.05) {
                        raycaster.set(camera.position, headDirection.multiplyScalar(1 / headDistance));
                        raycaster.far = headDistance - 0.05;
                        headVisible = raycaster.intersectObject(terrain, false).length === 0;
                        // Back to the chest ray for the plant test below.
                        raycaster.set(camera.position, direction);
                        raycaster.far = distance - 0.05;
                    }
                }
                if (!inCave || !settings.overlay) occluded = blocked && !headVisible;
                if (occluded) firstHit = hits[0].distance;
                // Holding something that is not rock = climbing a tree (or a
                // prop): no plant cut, the same rule the old tree dither had
                // (ditherHeld) - otherwise the canopy you are hanging on gets
                // a hole punched right beside your hands.
                const holdingOther = !!heldObject && !holding;
                if (settings.player && settings.plants && !holdingOther) {
                    // A bundle, not one ray: the chest ray only fired once a
                    // canopy covered the middle of the player, so the cut
                    // opened late. Centre, four points plantProbe out across
                    // the view (right/left/up/down), and the head - the
                    // first hit wins, so the cut opens as a tree edges in.
                    probeRight.crossVectors(direction, probeUp.set(0, 1, 0));
                    if (probeRight.lengthSq() < 1e-6) probeRight.set(1, 0, 0);
                    probeRight.normalize();
                    probeUp.crossVectors(probeRight, direction).normalize();
                    const r = settings.plantProbe;
                    // Broad phase: only trees whose bounds come near the
                    // camera-player segment get the six rays (a recursive
                    // raycast over every tree of the level, six times, was
                    // most of this function's cost).
                    plantCandidates.length = 0;
                    probeSegment.set(camera.position, player);
                    for (let i = 0; i < plantObjects.length; i++) {
                        const object = plantObjects[i];
                        let sphere = plantSpheres.get(object);
                        if (!sphere) {
                            sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
                            plantSpheres.set(object, sphere);
                        }
                        probeSegment.closestPointToPoint(sphere.center, true, probeTarget);
                        const reach = sphere.radius + Math.max(r, settings.auto ? settings.autoRings[settings.autoRings.length - 1] : 0) + settings.headHeight;
                        if (probeTarget.distanceToSquared(sphere.center) < reach * reach) plantCandidates.push(object);
                    }
                    plantRayCandidates.length = 0;
                    plantBoxCandidates.length = 0;
                    for (let i = 0; i < plantCandidates.length; i++) {
                        const object = plantCandidates[i];
                        if (!plantBoxOnly.has(object)) { plantRayCandidates.push(object); continue; }
                        let box = plantBoxes.get(object);
                        if (!box) {
                            // The clump's own box, pulled in a little: its
                            // leaf tips splay well past the stalks.
                            box = new THREE.Box3().setFromObject(object);
                            if (box.isEmpty()) continue;
                            const c = box.getCenter(new THREE.Vector3()), h = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
                            h.x *= 0.7; h.z *= 0.7;
                            box.set(c.clone().sub(h), c.clone().add(h));
                            plantBoxes.set(object, box);
                        }
                        plantBoxCandidates.push(box);
                    }
                    for (let i = 0; i < 6 && !plantOccluded && plantCandidates.length; i++) {
                        probeTarget.copy(player);
                        if (i === 1) probeTarget.addScaledVector(probeRight, r);
                        else if (i === 2) probeTarget.addScaledVector(probeRight, -r);
                        else if (i === 3) probeTarget.addScaledVector(probeUp, r);
                        else if (i === 4) probeTarget.addScaledVector(probeUp, -r);
                        else if (i === 5) probeTarget.y += settings.headHeight - 0.55;
                        probeDirection.subVectors(probeTarget, camera.position);
                        const probeDistance = probeDirection.length();
                        if (probeDistance < 0.1) continue;
                        raycaster.set(camera.position, probeDirection.multiplyScalar(1 / probeDistance));
                        raycaster.far = probeDistance - 0.05;
                        for (let b = 0; b < plantBoxCandidates.length && !plantOccluded; b++) {
                            const hit = raycaster.ray.intersectBox(plantBoxCandidates[b], probeHit);
                            const hitDistance = hit ? hit.distanceTo(camera.position) : Infinity;
                            if (hitDistance < raycaster.far) { plantOccluded = true; firstHit = Math.min(firstHit, hitDistance); }
                        }
                        if (!plantOccluded && plantRayCandidates.length) {
                            const plantHits = raycaster.intersectObjects(plantRayCandidates, true);
                            if (plantHits.length) { plantOccluded = true; firstHit = Math.min(firstHit, plantHits[0].distance); }
                        }
                    }
                }
                // Auto cut size (see settings.auto). Every third frame, and
                // only while something is in the way; the probe up/right
                // vectors are rebuilt here since the plant block may not run.
                if (settings.auto && (occluded || plantOccluded) && (autoTick = (autoTick + 1) % 3) === 0) {
                    probeRight.crossVectors(direction, probeUp.set(0, 1, 0));
                    if (probeRight.lengthSq() < 1e-6) probeRight.set(1, 0, 0);
                    probeRight.normalize();
                    probeUp.crossVectors(probeRight, direction).normalize();
                    const rings = settings.autoRings;
                    autoClearRing = rings.length;
                    // A ring counts as open once ANY of its rays is clear - the
                    // nearest way out past the occluder's edge. Needing all
                    // of them meant a tree off to one side never cleared on
                    // that side, and the cut opened at full size before you
                    // were even behind it.
                    for (let ring = 0; ring < rings.length; ring++) {
                        let anyClear = false;
                        for (let a = 0; a < RING_ANGLES.length && !anyClear; a++) {
                            let clear = true;
                            ringTarget.copy(player)
                                .addScaledVector(probeRight, Math.cos(RING_ANGLES[a]) * rings[ring])
                                .addScaledVector(probeUp, Math.sin(RING_ANGLES[a]) * rings[ring]);
                            ringDirection.subVectors(ringTarget, camera.position);
                            const ringDistance = ringDirection.length();
                            if (ringDistance < 0.1) continue;
                            raycaster.set(camera.position, ringDirection.multiplyScalar(1 / ringDistance));
                            // Stop short of the target by the cut's own depth
                            // margin: rock the cut would keep anyway (right at
                            // the player) must not count as being in the way.
                            raycaster.far = ringDistance - Math.max(0.3, settings.baseMargin);
                            if (occluded && raycaster.intersectObject(terrain, false).length) { clear = false; autoBlockers[ring] = 'rock'; }
                            for (let b = 0; b < plantBoxCandidates.length && clear; b++) {
                                const hit = raycaster.ray.intersectBox(plantBoxCandidates[b], probeHit);
                                if (hit && hit.distanceTo(camera.position) < raycaster.far) { clear = false; autoBlockers[ring] = 'box'; }
                            }
                            if (clear && plantRayCandidates.length) {
                                const hits = raycaster.intersectObjects(plantRayCandidates, true);
                                if (hits.length) { clear = false; autoBlockers[ring] = 'mesh'; }
                            }
                            if (clear) anyClear = true;
                        }
                        if (anyClear) { autoClearRing = ring; break; }
                    }
                }
            }
            localCamera.copy(camera.position).applyMatrix4(uniforms.uCaveWorldToLocal.value);
            const cameraCell = `${Math.round(localCamera.x / cubeSize)},${Math.round(localCamera.y / cubeSize)},${Math.round(localCamera.z / cubeSize)}`;
            if (activeRegion && activeRegion.cells.has(cameraCell)) portalNeeded = true;
            updateVisiblePortals(camera);
            // The overlay is only for a view that terrain gets in the way of.
            const overlayNeeded = inCave && (blockedView || voxelBuilder.voxels.has(cameraCell));
            const fade = Math.min(1, delta * 10);
            uniforms.uCavePortalOpen.value += ((portalNeeded ? 1 : 0) - uniforms.uCavePortalOpen.value) * fade;
            uniforms.uCaveOverlay.value += ((settings.overlay && overlayNeeded ? 1 : 0) - uniforms.uCaveOverlay.value) * fade;
            uniforms.uCaveOcclusion.value += ((occluded ? 1 : 0) - uniforms.uCaveOcclusion.value) * fade;
            uniforms.uCavePlantOcclusion.value += ((plantOccluded ? 1 : 0) - uniforms.uCavePlantOcclusion.value) * fade;
            uniforms.uCaveHeldTerrain.value = heldObject === terrain ? 1 : 0;
            // Depth margin: 0.05 normally. Holding terrain, everything from
            // the held rock's entry on is kept (+ heldDepthPad for the face
            // around the ray being nearer at the cut's edge, and the 0.45
            // shader fade); climbMargin if the ray did not cross that rock.
            const marginTarget = !holding ? settings.baseMargin
                : heldEntry >= 0 ? Math.max(settings.climbMargin, distance - heldEntry + settings.heldDepthPad)
                : settings.climbMargin;
            uniforms.uCaveDepthMargin.value += (marginTarget - uniforms.uCaveDepthMargin.value) * fade;
            uniforms.uCaveNearEnabled.value = settings.near ? 1 : 0;
            uniforms.uCavePlayerEnabled.value = settings.player ? 1 : 0;
            uniforms.uCavePlantsEnabled.value = settings.plants ? 1 : 0;
            syncCutUniforms();
            // Cut radius, in screen-height units, by how much rock is in the way:
            // - floor: just the player's silhouette. Its half-extent from the
            //   cut centre (y + 0.55) is ~0.7 units, which on screen is
            //   0.7 / (D * 2tan(fov/2)); the cut is full out to 0.35 r, so
            //   r >= that / 0.35. D=7 -> 0.19, D=13 -> 0.10 (fov 75).
            // - settings.radius once the rock ends far in front of the player
            //   (exitGap, from where the view leaves the rock to the player:
            //   smoothstep 1 -> 8 units) - there is room around the player
            //   worth seeing.
            // - settings.radius * insideScale with the camera inside a voxel,
            //   where everything on screen is rock.
            const halfFov = THREE.MathUtils.degToRad(camera.fov || 75) * 0.5;
            uniforms.uCaveScreenScale.value = 2 * Math.tan(halfFov);
            // Auto size: the first clear ring (+ pad); none clear = past the
            // last ring. Opens fast, closes at half speed so a gap in the
            // leaves does not make the hole flicker.
            let autoTarget = settings.coneBase;
            if (settings.auto && (occluded || plantOccluded) && autoClearRing >= 0) {
                const rings = settings.autoRings;
                const r = autoClearRing < rings.length ? rings[autoClearRing] : rings[rings.length - 1] * 1.3;
                const near = Number.isFinite(firstHit) ? THREE.MathUtils.clamp(1 - firstHit / Math.max(distance, 0.01), 0, 1) : 0;
                lastNear = near;
                autoTarget = Math.max(settings.coneBase, r * settings.autoFraction * THREE.MathUtils.lerp(settings.nearMin, settings.nearMax, near));
            }
            autoRadius += (autoTarget - autoRadius) * (autoTarget > autoRadius ? fade : fade * 0.5);
            if (!settings.auto) autoRadius = settings.coneBase;
            uniforms.uCaveConeBase.value = autoRadius;
            uniforms.uCaveConeSlope.value = settings.coneSlope;
            uniforms.uCaveConeMax.value = settings.coneMax;
            const silhouette = Math.min(settings.radius,
                0.7 / (Math.max(distance, 0.5) * 2 * Math.tan(halfFov) * 0.35));
            const cameraInside = voxelBuilder.voxels.has(cameraCell);
            const room = THREE.MathUtils.smoothstep(exitGap, 1, 8);
            // With auto size the rings do the widening, so the floor stays at
            // the silhouette instead of growing to settings.radius with room.
            const radiusTarget = cameraInside ? settings.radius * settings.insideScale
                : settings.auto ? silhouette
                : silhouette + (settings.radius - silhouette) * room;
            lastExitGap = exitGap;
            cutRadius += (radiusTarget - cutRadius) * fade;
            uniforms.uCaveRadius.value = cutRadius;
            uniforms.uCaveBackface.value = settings.backface;
        },
        prepareMask(renderer, scene, camera) {
            if (uniforms.uCaveOverlay.value <= 0.01) return;
            const cameraMask = camera.layers.mask;
            const background = scene.background;
            const overrideMaterial = scene.overrideMaterial;
            const autoClear = renderer.autoClear;
            const shadowAutoUpdate = renderer.shadowMap.autoUpdate;
            const shadowUpdate = renderer.shadowMap.needsUpdate;
            const renderTarget = renderer.getRenderTarget();
            const clearAlpha = renderer.getClearAlpha();
            renderer.getClearColor(clearColor);
            try {
                camera.layers.set(1);
                scene.background = null;
                renderer.autoClear = false;
                renderer.shadowMap.autoUpdate = false;
                renderer.shadowMap.needsUpdate = false;
                renderer.getDrawingBufferSize(size);
                uniforms.uCaveOverlayDrawSize.value.copy(size);
                uniforms.uCaveOverlayEdgeWidth.value = 16 * renderer.getPixelRatio();
                const width = Math.max(1, Math.ceil(size.x * 0.5));
                const height = Math.max(1, Math.ceil(size.y * 0.5));
                if (maskTarget.width !== width || maskTarget.height !== height) maskTarget.setSize(width, height);
                // Render just the cave overlay before adding the player to its layer.
                scene.overrideMaterial = maskMaterial;
                renderer.setRenderTarget(maskTarget);
                renderer.setClearColor(0x000000, 0);
                renderer.clear();
                renderer.render(scene, camera);
            } finally {
                camera.layers.mask = cameraMask;
                scene.background = background;
                scene.overrideMaterial = overrideMaterial;
                renderer.autoClear = autoClear;
                renderer.shadowMap.autoUpdate = shadowAutoUpdate;
                renderer.shadowMap.needsUpdate = shadowUpdate;
                renderer.setRenderTarget(renderTarget);
                renderer.setClearColor(clearColor, clearAlpha);
            }
        },
        render(renderer, scene, camera, extras = []) {
            drawOverlay(renderer, scene, camera, extras);
        },
        // Draws the interior inside the pixelation pass's own targets, so its
        // depth and normals feed the same edge detection as the rest of the scene.
        renderPixelated(composer, scene, pass, extras = []) {
            if (uniforms.uCaveOverlay.value <= 0.01) { composer.render(); return; }
            const previous = scene.onAfterRender;
            let drawing = false;
            scene.onAfterRender = (renderer, renderedScene, camera) => {
                previous.call(scene, renderer, renderedScene, camera);
                const target = renderer.getRenderTarget();
                if (drawing || (target !== pass.beautyRenderTarget && target !== pass.normalRenderTarget)) return;
                drawing = true;
                const drawSize = uniforms.uCaveOverlayDrawSize.value;
                const savedSize = drawSize.clone();
                const savedEdge = uniforms.uCaveOverlayEdgeWidth.value;
                drawSize.set(target.width, target.height);
                uniforms.uCaveOverlayEdgeWidth.value = savedEdge * target.width / Math.max(1, savedSize.x);
                try {
                    drawOverlay(renderer, renderedScene, camera, extras);
                } finally {
                    drawSize.copy(savedSize);
                    uniforms.uCaveOverlayEdgeWidth.value = savedEdge;
                    drawing = false;
                }
            };
            try {
                composer.render();
            } finally {
                scene.onAfterRender = previous;
            }
        },
        dispose() {
            voxelMask.dispose();
            maskTarget.dispose();
            maskMaterial.dispose();
            portalTexture.dispose();
            overlay.geometry.dispose();
            overlayMaterial.dispose();
            terrain.material.dispose();
            water.material.dispose();
            decorClones.forEach(byMode => byMode.forEach(material => material.dispose()));
        }
    };
}

function addMushroom(THREE, parent, x, y, z, scale, materials) {
    const plant = new THREE.Group();
    plant.position.set(x, y, z);
    plant.scale.setScalar(scale);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.72, 7), materials.stem);
    stem.position.y = 0.12;
    plant.add(stem);
    const cap = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), materials.cap);
    cap.position.y = 0.65;
    plant.add(cap);
    const berry = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), materials.berry);
    berry.position.set(0.18, 0.95, 0.12);
    plant.add(berry);
    parent.add(plant);
    return plant;
}

export function buildIslandCaveVoxelLevel({ THREE, voxelBuilder, levelGroup, collidables, char, star, threeTone,
    waterBody, linkWaterMeshToBody, applyShorelineFoam, applyVoxelFoam, voxelData: savedVoxelData,
    setBuildButtonShown, windowObject, skyMesh, renderer }) {
    if (!renderer.capabilities.isWebGL2) throw new Error('Island Cave voxel masking requires WebGL 2.');
    const cubeSize = 3 / (windowObject.voxelSubdiv || 1);
    const seed = 47291;

    if (voxelBuilder.getMesh()) voxelBuilder.disposeMesh();
    voxelBuilder.setCubeSize(cubeSize);
    voxelBuilder.setBevelRadius(windowObject.voxelBevelRadius ?? 0.18);
    voxelBuilder.setRadiusRange(windowObject.voxelRadiusMin ?? 0.12, windowObject.voxelRadiusMax ?? 0.18,
        windowObject.voxelRadiusSeed ?? seed);
    voxelBuilder.setBevelDetail(windowObject.voxelBevelDetail ?? 1);

    const voxelData = savedVoxelData || createVoxelData(voxelBuilder);
    voxelBuilder.build(voxelData);
    applyVoxelFoam();

    const terrain = voxelBuilder.getMesh();
    const terrainGeometry = terrain.geometry;
    terrain.castShadow = true;
    terrain.receiveShadow = true;
    terrain.userData.groundSampleSpread = 0.5;
    terrain.userData.softObstacle = true;
    terrain.userData.isVoxelDigMesh = true;
    if (typeof terrainGeometry.computeBoundsTree === 'function') terrainGeometry.computeBoundsTree({ indirect: true });

    const root = new THREE.Group();
    root.add(terrain);
    root.updateMatrixWorld(true);
    const initialBounds = new THREE.Box3().setFromObject(root);
    const lift = savedVoxelData ? savedVoxelData.lift : 2 - initialBounds.min.y;
    root.position.y = lift;
    root.updateMatrixWorld(true);
    levelGroup.add(root);
    collidables.push(terrain);

    waterBody.uniforms.uFoamEnabled.value = 1;
    waterBody.uniforms.uWaveAmplitude.value = windowObject.voxelWaveAmplitude || 0.07;
    const waterY = lift - 0.78 * cubeSize;
    waterBody.uniforms.uWaterLevel.value = waterY;
    voxelBuilder.setGroundWaterY(waterY);
    windowObject._voxelWaterY = waterY;

    // Sea and seabed are discs out to the horizon: the camera's far plane is
    // 1000 and the scene fog has swallowed everything well before that, so
    // a 900 radius never shows an edge. The water's foam test reads a
    // CircleGeometry as a circle (uFoamRadius), so the disc needs nothing
    // else. windowObject.islandSeaRadius overrides it.
    const seaRadius = windowObject.islandSeaRadius || 900;
    const water = new THREE.Mesh(
        new THREE.CircleGeometry(seaRadius, 128),
        waterBody.waterMaterial
    );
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

    const bounds = new THREE.Box3().setFromObject(root);
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const normal = new THREE.Vector3();
    const worldScale = cubeSize * ISLAND_SCALE;
    // Spawn on the top of the main hill (island units: its centre is at
    // z -0.35), left of the stair shaft at cells x 2..3.
    const spawnX = -1.0 * worldScale, spawnZ = -0.35 * worldScale;
    raycaster.set(new THREE.Vector3(spawnX, bounds.max.y + 5, spawnZ), down);
    const spawnHit = raycaster.intersectObject(terrain, false)[0];
    char.group.position.set(spawnX, spawnHit ? spawnHit.point.y + 0.52 : lift + 0.52, spawnZ);
    char.group.rotation.y = Math.PI;
    if (windowObject.resetPlayerMomentum) windowObject.resetPlayerMomentum();

    const plants = {
        stem: new THREE.MeshToonMaterial({ color: 0x16a34a, gradientMap: threeTone }),
        cap: new THREE.MeshToonMaterial({ color: 0x5b8c2a, gradientMap: threeTone }),
        berry: new THREE.MeshToonMaterial({ color: 0xf43f5e, gradientMap: threeTone })
    };
    const mushroomSites = [[-3, -2], [2, -3], [3, 0], [-2, 2], [0, -4]];
    const plantObjects = [];
    mushroomSites.forEach(([sx, sz], i) => {
        const x = sx * worldScale, z = sz * worldScale;
        raycaster.set(new THREE.Vector3(x, bounds.max.y + 5, z), down);
        const hits = raycaster.intersectObject(terrain, false);
        if (!hits.length || !hits[0].face) return;
        normal.copy(hits[0].face.normal).transformDirection(terrain.matrixWorld);
        if (normal.y > 0.65) plantObjects.push(addMushroom(THREE, levelGroup, x, hits[0].point.y, z, i > 2 ? 0.8 : 1, plants));
    });

    const effects = createCaveEffects(THREE, terrain, root, char, water, seabed, plants, plantObjects, lift, skyMesh, voxelBuilder, renderer);
    star.visible = false;
    windowObject.jumpButtonEnabled = true;
    windowObject.punchButtonEnabled = true;
    setBuildButtonShown(true);
    return effects;
}
