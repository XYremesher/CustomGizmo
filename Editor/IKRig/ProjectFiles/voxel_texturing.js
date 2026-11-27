// Per-voxel colour + triplanar texture system for voxel_roundcube_pro.html.
//
// Plain classic script (no import/export), loaded via <script src="...">
// right before the main inline <script> - matching the rest of this
// project's convention (game_js.js, multiplayer.js, remote_avatar.js etc:
// no build step, separate files sharing one global scope). Every top-level
// `let`/`const`/`function` declared here lands in the SAME shared
// script-scope the main inline script runs in, exactly like they were one
// file, so the main script freely reads/calls everything below with no
// prefix - just like before this file was split out.
//
// What the main script (voxel_roundcube_pro.html) consumes from here:
//   state:  colorByVoxel, blendRadius, voxelColors, activeTexSlot,
//           voxelTexSlot, activeBlockType, voxelBlockType, texturePalette,
//           TEX_SLOT_COUNT, triplanarMaterial
//   calls:  getVoxelColor(x,y,z), diffuseAcrossMesh(...),
//           updateTriplanarUniforms(), getBlockTypeTexWeights(type, aboveFilled, normalY)
// Adding a new directional block type (beyond "Soil"): add its name to the
// getBlockTypeTexWeights dispatcher below (returning [[slot, weight], ...]
// pairs that sum to roughly 1) and a matching radio option in the HTML's
// "Block Types" group - nothing in the main script needs to change, since
// its rebuildAssembly loop already calls getBlockTypeTexWeights generically
// for whatever voxelBlockType a voxel has. A type with NO directional
// logic (like "Rock") doesn't need an entry here at all - see Rock's own
// comment below.
// This file in turn expects `THREE` (loaded earlier) and `document` (DOM)
// to exist, and reaches into a handful of DOM ids (voxel-color-toggle,
// blend-radius-slider, tex-slot-radio/.tex-slot-file/tex-thumb-N, tex-scale-slider)
// that the main HTML defines - it must be loaded AFTER that markup exists in
// the page (i.e. near the end of <body>, same place the main script sits),
// but its own top-level code only touches THREE/document/canvas APIs
// immediately; everything that reaches into the main script's own state
// (rebuildAssembly, guideMat, ...) only runs from inside an event callback,
// which fires well after every script tag has finished loading - so the
// two files' relative <script> order does not actually matter for
// correctness, only that both come after the sidebar HTML they reference.

// Per-voxel ("Colour By Voxel") painting. Keyed the same way as
// `voxels` itself. An unpainted voxel still gets its own distinct
// colour (a deterministic hash of its coordinates -> hue), so the
// mode is useful the moment it's switched on rather than starting
// all-grey; painting with the Paint tool overrides that default one
// voxel at a time.
let colorByVoxel = false;
// World-unit radius for the extra cross-voxel diffusion pass below
// (0 = off, exactly today's position-only merge). See
// diffuseAcrossMesh's comment for why a fixed-iteration/topological
// smoothing isn't used instead.
let blendRadius = 0;
const voxelColors = new Map();
function defaultVoxelColor(x, y, z) {
    const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453) % 1;
    return new THREE.Color().setHSL(h, 0.65, 0.58);
}
function getVoxelColor(x, y, z) {
    const key = `${x},${y},${z}`;
    return voxelColors.get(key) || defaultVoxelColor(x, y, z);
}

// Widens the colour/texture-weight blend between voxels by actual
// WORLD DISTANCE rather than triangle count. The base per-position
// merge (posGroupsCol in rebuildAssembly) only pools vertices that
// are exactly coincident, so the visible transition band is as wide
// as whatever triangle happens to sit across a seam - a few
// millimetres on a finely subdivided corner, a whole face-width on a
// coarse flat quad. A fixed number of "hop to the next vertex"
// smoothing passes would still inherit that same inconsistency
// (a hop covers a different real distance everywhere), so this
// instead runs a bounded Dijkstra from every position-group out to
// `radius` world units along the mesh's own edges, and averages
// every group reached with a linear 1-d/radius falloff. That makes
// the band's WIDTH consistent everywhere once the groups are
// further than one triangle apart, regardless of local triangle
// size - which is exactly the "sharp here, long there" complaint
// this exists to fix.
//
// Mutates `colorArr`/`texWeightArr` in place; `groupList` is an
// array of raw-vertex-index arrays (one group per coincident
// position, e.g. Array.from(posGroupsCol.values())).
function diffuseAcrossMesh(groupList, vertices, indices, colorArr, texWeightArr, texSlotCount, radius) {
    if (radius <= 0 || groupList.length === 0) return;
    const G = groupList.length;
    const groupOf = new Map();
    const groupPos = new Array(G);
    for (let g = 0; g < G; g++) {
        const i0 = groupList[g][0];
        groupPos[g] = { x: vertices[i0 * 3], y: vertices[i0 * 3 + 1], z: vertices[i0 * 3 + 2] };
        for (const idx of groupList[g]) groupOf.set(idx, g);
    }
    const preColor = new Array(G), preTex = new Array(G);
    for (let g = 0; g < G; g++) {
        const i0 = groupList[g][0];
        preColor[g] = [colorArr[i0 * 3], colorArr[i0 * 3 + 1], colorArr[i0 * 3 + 2]];
        const tw = new Array(texSlotCount);
        for (let c = 0; c < texSlotCount; c++) tw[c] = texWeightArr[i0 * texSlotCount + c];
        preTex[g] = tw;
    }
    const adjacency = new Array(G);
    for (let g = 0; g < G; g++) adjacency[g] = new Map();
    const triCount = indices.length / 3;
    for (let t = 0; t < triCount; t++) {
        const ia = indices[t * 3], ib = indices[t * 3 + 1], ic = indices[t * 3 + 2];
        const edges = [[ia, ib], [ib, ic], [ic, ia]];
        for (const [a, b] of edges) {
            const ga = groupOf.get(a), gb = groupOf.get(b);
            if (ga === undefined || gb === undefined || ga === gb) continue;
            const pa = groupPos[ga], pb = groupPos[gb];
            const dx = pa.x - pb.x, dy = pa.y - pb.y, dz = pa.z - pb.z;
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (!adjacency[ga].has(gb) || dist < adjacency[ga].get(gb)) adjacency[ga].set(gb, dist);
            if (!adjacency[gb].has(ga) || dist < adjacency[gb].get(ga)) adjacency[gb].set(ga, dist);
        }
    }
    const postColor = new Array(G), postTex = new Array(G);
    for (let g = 0; g < G; g++) {
        // Bounded Dijkstra from g, radius-limited. Local to each
        // node's own neighbourhood, so the linear-scan priority
        // queue below stays small (not O(G)) even for a large mesh.
        const dist = new Map([[g, 0]]);
        const visited = new Set();
        const queue = [[0, g]];
        while (queue.length) {
            let minIdx = 0;
            for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[minIdx][0]) minIdx = i;
            const [d, node] = queue.splice(minIdx, 1)[0];
            if (visited.has(node)) continue;
            visited.add(node);
            if (d > radius) continue;
            adjacency[node].forEach((edgeDist, neighbor) => {
                const nd = d + edgeDist;
                if (nd > radius) return;
                if (!dist.has(neighbor) || nd < dist.get(neighbor)) {
                    dist.set(neighbor, nd);
                    queue.push([nd, neighbor]);
                }
            });
        }
        let r = 0, gg = 0, b = 0, wSum = 0;
        const tw = new Array(texSlotCount).fill(0);
        dist.forEach((d, node) => {
            if (d > radius) return;
            const w = 1 - d / radius;
            if (w <= 0) return;
            r += preColor[node][0] * w; gg += preColor[node][1] * w; b += preColor[node][2] * w;
            for (let c = 0; c < texSlotCount; c++) tw[c] += preTex[node][c] * w;
            wSum += w;
        });
        if (wSum < 1e-6) { postColor[g] = preColor[g]; postTex[g] = preTex[g]; }
        else {
            postColor[g] = [r / wSum, gg / wSum, b / wSum];
            postTex[g] = tw.map(v => v / wSum);
        }
    }
    for (let g = 0; g < G; g++) {
        const [r, gg, b] = postColor[g];
        const tw = postTex[g];
        for (const i of groupList[g]) {
            colorArr[i * 3] = r; colorArr[i * 3 + 1] = gg; colorArr[i * 3 + 2] = b;
            for (let c = 0; c < texSlotCount; c++) texWeightArr[i * texSlotCount + c] = tw[c];
        }
    }
}

// Triplanar texture palette: 6 slots (Grass, Dirt, Stone, Wood, Sand,
// Brick), each pre-filled with a procedurally generated pixel-art
// texture (see generateProceduralTexture below) and optionally
// replaceable by an uploaded image. A voxel painted with a slot
// active gets that slot's texture instead of (really: blended with,
// at its seams) the flat colour. The geometry itself is never
// touched by any of this - only the material and a per-vertex
// blend-weight attribute - so it carries zero risk to the
// already-verified corner/edge/face triangulation.
const TEX_SLOT_COUNT = 6;
const TEX_SLOT_KINDS = ['grass', 'dirt', 'stone', 'wood', 'sand', 'brick'];
const GRASS_SLOT = TEX_SLOT_KINDS.indexOf('grass');
const DIRT_SLOT = TEX_SLOT_KINDS.indexOf('dirt');
const STONE_SLOT = TEX_SLOT_KINDS.indexOf('stone');
const WOOD_SLOT = TEX_SLOT_KINDS.indexOf('wood');
const SAND_SLOT = TEX_SLOT_KINDS.indexOf('sand');
const BRICK_SLOT = TEX_SLOT_KINDS.indexOf('brick');
const texturePalette = new Array(TEX_SLOT_COUNT).fill(null);
let activeTexSlot = -1;
const voxelTexSlot = new Map();

// Block TYPES, layered on top of the flat "paint this voxel with one raw
// slot" system above: a block type can pick a DIFFERENT slot per triangle
// (not just per voxel), using whatever per-triangle context rebuildAssembly
// already has to hand (is the neighbour in a given direction solid, which
// way this triangle's own face normal points). `voxelBlockType` is only
// ever written for voxels that need this per-triangle logic - "Rock" has
// none (it's simply painted with the Stone raw slot directly, so it never
// appears here at all), "Soil" is the one example so far.
let activeBlockType = null; // null | 'soil' (paired with activeTexSlot: exactly one of the two is active at a time)
const voxelBlockType = new Map();

// Soil: grass on whichever triangles face upward AND have nothing stacked
// directly above the voxel (so a buried soil voxel - another voxel sitting
// on top of it - shows no grass at all, exactly like a covered dirt block),
// dirt everywhere else. `normalY` is read straight from the triangle's own
// un-smoothed normal (builder.normals), so a rounded top edge blends from
// grass to dirt continuously across the bevel instead of Minecraft's hard
// per-face cut - fitting this tool's rounded-corner look rather than
// fighting it. Returns [[slot, weight], ...] for the caller to add into its
// per-vertex weight accumulator; returns null for any blockType this
// function doesn't know about, so the caller's existing plain-slot
// (voxelTexSlot) path is the fallback for everything else.
function getBlockTypeTexWeights(blockType, aboveFilled, normalY) {
    if (blockType === 'soil') {
        const grassW = aboveFilled ? 0 : Math.max(0, normalY);
        return [[GRASS_SLOT, grassW], [DIRT_SLOT, 1 - grassW]];
    }
    return null;
}

const blankTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
blankTexture.needsUpdate = true;

// Deliberately a self-contained ShaderMaterial rather than patching
// MeshStandardMaterial via onBeforeCompile: triplanar sampling needs
// world position/normal varyings and a custom per-vertex blend-weight
// attribute, and writing those against three.js's own internal PBR
// shader chunks (named/structured per three.js version) is a much
// easier way to silently break lighting than just shading it directly
// here. Lighting is therefore a simple two-directional-light + ambient
// Lambert approximation of the scene's actual lights (dirLight1,
// dirLight2, the AmbientLight above) rather than full PBR - shadows
// are not received (would need three's shadow-map GLSL chunks too),
// only cast, which needs no special handling on this material.
//
// Vertex attributes can't be arrays in GLSL ES 1.00, so the 6
// per-slot blend weights ride in two vec4 attributes (A = slots
// 0-3, B = slots 4-5 with the spare .zw left at 0).
//
// The 6 textures are likewise NOT a GLSL sampler array - an earlier
// version tried `uniform sampler2D textures[6];` indexed by a `for`
// loop variable, which several WebGL1 drivers (notably ANGLE/D3D on
// Windows) refuse to link unless every sampler-array index is a
// literal constant, not a loop variable - the shader silently fails
// to compile/link, and three.js then renders nothing for that mesh
// (which is exactly why only the separately-built wireframe stayed
// visible: it's a different, unrelated material that still compiled
// fine). Six explicitly named uniforms (tex0..tex5) with the loop
// unrolled into 6 literal `if` blocks sidesteps the whole class of
// driver bug, at the cost of the repetition below.
const triplanarMaterial = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
        tex0: { value: blankTexture }, tex1: { value: blankTexture }, tex2: { value: blankTexture },
        tex3: { value: blankTexture }, tex4: { value: blankTexture }, tex5: { value: blankTexture },
        hasTex0: { value: 0 }, hasTex1: { value: 0 }, hasTex2: { value: 0 },
        hasTex3: { value: 0 }, hasTex4: { value: 0 }, hasTex5: { value: 0 },
        texScale: { value: 0.5 },
        lightDir1: { value: new THREE.Vector3(12, 22, 16).normalize() },
        lightColor1: { value: new THREE.Color(0xffffff).multiplyScalar(1.1) },
        lightDir2: { value: new THREE.Vector3(-12, -8, -12).normalize() },
        lightColor2: { value: new THREE.Color(0x38bdf8).multiplyScalar(0.6) },
        ambientColor: { value: new THREE.Color(0xffffff).multiplyScalar(0.45) },
    },
    vertexShader: `
        attribute vec3 color;
        attribute vec4 texWeightsA;
        attribute vec4 texWeightsB;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vVertColor;
        varying vec4 vTexWeightsA;
        varying vec4 vTexWeightsB;
        void main() {
            vVertColor = color;
            vTexWeightsA = texWeightsA;
            vTexWeightsB = texWeightsB;
            vec4 worldPos4 = modelMatrix * vec4(position, 1.0);
            vWorldPos = worldPos4.xyz;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * worldPos4;
        }
    `,
    fragmentShader: `
        uniform sampler2D tex0, tex1, tex2, tex3, tex4, tex5;
        uniform float hasTex0, hasTex1, hasTex2, hasTex3, hasTex4, hasTex5;
        uniform float texScale;
        uniform vec3 lightDir1, lightColor1;
        uniform vec3 lightDir2, lightColor2;
        uniform vec3 ambientColor;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vVertColor;
        varying vec4 vTexWeightsA;
        varying vec4 vTexWeightsB;

        vec3 triplanar(sampler2D tex, vec3 pos, vec3 n, float scale) {
            vec3 bw = abs(n);
            bw = bw / (bw.x + bw.y + bw.z + 0.00001);
            vec3 cx = texture2D(tex, pos.yz * scale).rgb;
            vec3 cy = texture2D(tex, pos.xz * scale).rgb;
            vec3 cz = texture2D(tex, pos.xy * scale).rgb;
            return cx * bw.x + cy * bw.y + cz * bw.z;
        }

        void main() {
            vec3 n = normalize(vWorldNormal);
            vec3 texSum = vec3(0.0);
            float wUsed = 0.0;
            if (hasTex0 > 0.5) { texSum += triplanar(tex0, vWorldPos, n, texScale) * vTexWeightsA.x; wUsed += vTexWeightsA.x; }
            if (hasTex1 > 0.5) { texSum += triplanar(tex1, vWorldPos, n, texScale) * vTexWeightsA.y; wUsed += vTexWeightsA.y; }
            if (hasTex2 > 0.5) { texSum += triplanar(tex2, vWorldPos, n, texScale) * vTexWeightsA.z; wUsed += vTexWeightsA.z; }
            if (hasTex3 > 0.5) { texSum += triplanar(tex3, vWorldPos, n, texScale) * vTexWeightsA.w; wUsed += vTexWeightsA.w; }
            if (hasTex4 > 0.5) { texSum += triplanar(tex4, vWorldPos, n, texScale) * vTexWeightsB.x; wUsed += vTexWeightsB.x; }
            if (hasTex5 > 0.5) { texSum += triplanar(tex5, vWorldPos, n, texScale) * vTexWeightsB.y; wUsed += vTexWeightsB.y; }
            wUsed = min(wUsed, 1.0);
            vec3 baseColor = texSum + vVertColor * (1.0 - wUsed);

            float diff1 = max(dot(n, lightDir1), 0.0);
            float diff2 = max(dot(n, lightDir2), 0.0);
            vec3 lit = baseColor * (ambientColor + lightColor1 * diff1 + lightColor2 * diff2);
            gl_FragColor = vec4(lit, 1.0);
        }
    `,
});
function updateTriplanarUniforms() {
    for (let i = 0; i < TEX_SLOT_COUNT; i++) {
        const tex = texturePalette[i];
        triplanarMaterial.uniforms['tex' + i].value = tex || blankTexture;
        triplanarMaterial.uniforms['hasTex' + i].value = tex ? 1 : 0;
    }
}

// ---- Procedural pixel-art textures (Minecraft-style blocks) ----
// Each generator draws onto a small canvas by hand (no external
// image assets) and hands back a THREE.CanvasTexture with nearest-
// neighbour filtering, so tiling stays crisp and blocky under the
// triplanar projection rather than blurring like a photo texture
// would. 32x32 is large enough to read as a pattern once tiled by
// Tex Scale, small enough to stay unmistakably "pixel art".
function makeProcCanvas() {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 32;
    return c;
}
function canvasToTexture(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
}
function mixHex(hex, amt) {
    // amt in [-1,1]: negative darkens toward black, positive lightens toward white
    const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
    const t = amt < 0 ? 0 : 255;
    const f = Math.abs(amt);
    const mr = Math.round(r + (t - r) * f), mg = Math.round(g + (t - g) * f), mb = Math.round(b + (t - b) * f);
    return `rgb(${mr},${mg},${mb})`;
}
function generateProceduralTexture(kind) {
    const canvas = makeProcCanvas();
    const ctx = canvas.getContext('2d');
    const N = canvas.width;
    const px = (x, y, hex, jitter) => {
        ctx.fillStyle = mixHex(hex, (Math.random() * 2 - 1) * jitter);
        ctx.fillRect(x, y, 1, 1);
    };
    if (kind === 'grass') {
        const base = 0x5a9c3f;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.22);
        for (let i = 0; i < 40; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0;
            ctx.fillStyle = mixHex(base, Math.random() > 0.5 ? 0.25 : -0.3);
            ctx.fillRect(x, y, 1, 1 + ((Math.random() * 2) | 0));
        }
    } else if (kind === 'dirt') {
        const base = 0x6b4a2f;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.18);
        for (let i = 0; i < 26; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0, s = 1 + ((Math.random() * 3) | 0);
            ctx.fillStyle = mixHex(base, -0.2 - Math.random() * 0.2);
            ctx.fillRect(x, y, s, s);
        }
    } else if (kind === 'stone') {
        const base = 0x8a8a8a;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.14);
        for (let i = 0; i < 20; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0;
            ctx.fillStyle = mixHex(base, -0.25);
            ctx.fillRect(x, y, 1 + ((Math.random() * 2) | 0), 1);
        }
        for (let i = 0; i < 5; i++) {
            const x = (Math.random() * N) | 0, y = (Math.random() * N) | 0, len = 3 + ((Math.random() * 5) | 0);
            ctx.strokeStyle = mixHex(base, -0.35);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y + (Math.random() > 0.5 ? 1 : -1)); ctx.stroke();
        }
    } else if (kind === 'wood') {
        const base = 0xa97c50;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.1);
        const plankH = 8;
        for (let y = 0; y < N; y += plankH) {
            ctx.fillStyle = mixHex(base, -0.3);
            ctx.fillRect(0, y, N, 1);
        }
        for (let p = 0; p < N / plankH; p++) {
            for (let i = 0; i < 4; i++) {
                const gx = (Math.random() * N) | 0;
                ctx.strokeStyle = mixHex(base, -0.18);
                ctx.beginPath(); ctx.moveTo(gx, p * plankH); ctx.lineTo(gx, p * plankH + plankH); ctx.stroke();
            }
        }
    } else if (kind === 'sand') {
        const base = 0xdbc67e;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) px(x, y, base, 0.1);
    } else if (kind === 'brick') {
        const base = 0xa33b2d, mortar = 0x9a8d7c;
        ctx.fillStyle = mixHex(base, 0); ctx.fillRect(0, 0, N, N);
        const brickH = 8, brickW = 16;
        ctx.fillStyle = mortar;
        for (let y = 0; y < N; y += brickH) ctx.fillRect(0, y, N, 1);
        for (let row = 0; row < N / brickH; row++) {
            const offset = (row % 2 === 0) ? 0 : brickW / 2;
            for (let x = -brickW; x < N + brickW; x += brickW) ctx.fillRect(x + offset, row * brickH, 1, brickH);
        }
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const d = ctx.getImageData(x, y, 1, 1).data;
            if (d[0] === (base >> 16 & 255) && d[1] === (base >> 8 & 255) && d[2] === (base & 255)) px(x, y, base, 0.15);
        }
    }
    return canvasToTexture(canvas);
}
TEX_SLOT_KINDS.forEach((kind, i) => {
    const tex = generateProceduralTexture(kind);
    texturePalette[i] = tex;
    const thumb = document.getElementById('tex-thumb-' + i);
    if (thumb) thumb.style.backgroundImage = `url(${tex.image.toDataURL()})`;
});

// ---- UI wiring specific to this module (checkboxes/sliders/file inputs) ----
// Everything else (Paint tool switching, the paint colour picker, the
// pointerup handler's voxel placement/painting) stays in the main script,
// since it's shared infrastructure with the Add/Remove tools, not specific
// to colour-by-voxel/texturing.
document.getElementById('voxel-color-toggle').addEventListener('change', e => { colorByVoxel = e.target.checked; rebuildAssembly(); });
const elBlendRadiusVal = document.getElementById('blend-radius-val');
document.getElementById('blend-radius-slider').addEventListener('input', e => {
    blendRadius = parseFloat(e.target.value);
    elBlendRadiusVal.textContent = blendRadius.toFixed(2);
    rebuildAssembly();
});
// Block-preset radios exist in TWO places in the sidebar - the full
// palette under the Paint tool, and the quick 3-preset row shown under the
// Add tool (same `name`/`value`s, see voxel_roundcube_pro.html) - so a
// native radio group only keeps ONE of them in sync (checking one unchecks
// every same-name radio, but never checks the other DOM element sharing
// that value). syncTexSlotRadios mirrors the checked state onto every
// `.tex-slot-radio` with a matching value after any change, from either
// row, so switching tools always shows whichever preset is actually active.
function syncTexSlotRadios(value) {
    document.querySelectorAll('.tex-slot-radio').forEach(r => { r.checked = (r.value === value); });
}
document.querySelectorAll('.tex-slot-radio').forEach(r => {
    r.addEventListener('change', e => {
        const v = e.target.value;
        if (v === 'soil') {
            // Directional block type - handled per-triangle in rebuildAssembly
            // via getBlockTypeTexWeights, not a single raw slot.
            activeBlockType = 'soil';
            activeTexSlot = -1;
        } else if (v === 'rock') {
            // No per-triangle logic needed - Rock IS the Stone raw slot,
            // painted directly, same as picking "Stone" from the list above.
            activeBlockType = null;
            activeTexSlot = STONE_SLOT;
        } else if (v === 'sand') {
            // Same pattern as Rock - Sand IS the Sand raw slot, painted
            // directly, no per-triangle directional logic needed.
            activeBlockType = null;
            activeTexSlot = SAND_SLOT;
        } else {
            activeBlockType = null;
            activeTexSlot = parseInt(v, 10);
        }
        syncTexSlotRadios(v);
    });
});
syncTexSlotRadios('-1'); // initial state: both rows' "Default/None" radio start in sync
document.querySelectorAll('.tex-slot-file').forEach(input => {
    input.addEventListener('change', e => {
        const slot = parseInt(e.target.dataset.slot, 10);
        const file = e.target.files[0];
        if (!file) return;
        const url = URL.createObjectURL(file);
        new THREE.TextureLoader().load(url, (tex) => {
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            if (texturePalette[slot]) texturePalette[slot].dispose();
            texturePalette[slot] = tex;
            document.getElementById('tex-thumb-' + slot).style.backgroundImage = `url(${url})`;
            rebuildAssembly();
        });
    });
});
window.clearTexSlot = function (slot) {
    if (texturePalette[slot]) { texturePalette[slot].dispose(); texturePalette[slot] = null; }
    document.getElementById('tex-thumb-' + slot).style.backgroundImage = '';
    document.querySelectorAll('.tex-slot-file')[slot].value = '';
    rebuildAssembly();
};
document.getElementById('tex-scale-slider').addEventListener('input', e => {
    triplanarMaterial.uniforms.texScale.value = parseFloat(e.target.value);
});

// "Give random paint to all objects in the scene" - Paint tool button.
// Overwrites every existing voxel's colour with a random hue (clearing any
// block type/raw texture slot it had, since those would otherwise outrank
// the flat vertex colour in the shader blend and hide it) and turns on
// Colour By Voxel, since voxelColors is only ever read when that's on.
window.randomPaintAllVoxels = function () {
    if (voxels.size === 0) { showToast('No objects in the scene to paint.', 'error'); return; }
    voxels.forEach((_, key) => {
        voxelColors.set(key, new THREE.Color().setHSL(Math.random(), 0.65, 0.55));
        voxelBlockType.delete(key);
        voxelTexSlot.delete(key);
    });
    if (!colorByVoxel) {
        colorByVoxel = true;
        document.getElementById('voxel-color-toggle').checked = true;
    }
    rebuildAssembly();
    showToast('Random paint given to every object in the scene!');
};
document.getElementById('btn-random-paint-all').addEventListener('click', randomPaintAllVoxels);
