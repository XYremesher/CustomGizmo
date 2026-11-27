// Minimal character import for voxel_roundcube_pro.html - step one of the
// "game mode" ask: just get the StickMan skin standing in the scene with
// its idle animation playing. No controller, no collision, no voxel-
// breaking yet; those come later once this much is confirmed working.
//
// Plain classic script (no import/export), same shared-scope convention as
// voxel_texturing.js/voxel_terrain_gen.js - reads `scene` (declared by the
// main inline script) directly, with no prefix. It's loaded BEFORE that
// script in the HTML, which is safe here specifically because every piece
// of this file that touches `scene` sits inside an asynchronous loader
// callback (FBXLoader.load's second argument), never at this file's own
// top level - by the time an FBX finishes fetching over the network, the
// main script's synchronous top-level code (including `const scene = ...`)
// has long since finished running. Only the FBXLoader CONSTRUCTOR and the
// `.load(...)` CALL happen immediately, and neither needs `scene` to exist.
//
// Ported from ClimbGame.html's Character class (see that file's
// constructor and clip-loading code) and CharacterSkinTest.html (an
// existing, already-isolated reference for this exact load pattern), down
// to the minimum: base mesh + per-slot skin colours + one looping idle
// clip. The game is three r160/ESM; this editor is r128/global-script
// (THREE.FBXLoader, not an `import`), matching the OrbitControls/
// TransformControls/GLTFExporter CDN pins already in this page's <head>.

const CHARACTER_SCALE = 0.0065; // same constant remote_avatar.js uses for this model
const CHARACTER_MODEL_PATH = '../Character/Character_Clothed/StickMan_skin.fbx';
const CHARACTER_IDLE_ANIM_PATH = '../Animations/Locomotion/Idle.fbx';

// Per-material-slot tint, keyed by FBX material NAME (not array index, so a
// re-export that reorders slots can't scramble the mapping) - copied from
// ClimbGame.html's window.SKIN_MATERIAL_COLORS.
const SKIN_MATERIAL_COLORS = {
    'Material.001': 0x3d3d3d, 'Material.002': 0x333333, 'lambert1': 0x999999,
    'Material.004': 0x494949, 'Material.005': 0xc64039, 'Material.006': 0x338999,
    'Material.007': 0xdd3c40, 'Material.009': 0x333333, 'Material.010': 0xc66e39,
};

let characterModel = null;
let characterMixer = null;
let characterIdleAction = null;
const characterClock = new THREE.Clock();
// Set by teleportCharacterTo if it's called before the FBX finishes loading
// (e.g. the user clicks the Character tool right away) - applied once the
// model actually exists, instead of the hardcoded default spot below.
let pendingCharacterPosition = null;

// The "Add Character" tool (see tool-character in the main script) calls
// this with GRID x/z and `topY` = the grid-y of the VOXEL CLICKED ON (the
// character ends up standing on ITS top surface), or `null` for a click on
// the bare grid plane (stands at the plane's own ground level instead).
// One character total: every call just moves the same model, never spawns
// another - "place it like a voxel, then click elsewhere to teleport it"
// is exactly this function being called again.
function teleportCharacterTo(gx, topY, gz) {
    const worldPos = {
        x: gx * cubeSize,
        y: (topY === null || topY === undefined) ? -1.01 : (topY * cubeSize + cubeSize / 2),
        z: gz * cubeSize,
    };
    if (characterModel) {
        characterModel.position.set(worldPos.x, worldPos.y, worldPos.z);
    } else {
        pendingCharacterPosition = worldPos;
    }
}

function tintCharacterMaterial(mat) {
    const tint = SKIN_MATERIAL_COLORS[mat.name];
    // MeshStandardMaterial here (not the game's MeshToonMaterial+gradientMap)
    // - this editor's own mesh already renders with MeshStandardMaterial, so
    // a plain standard material keeps the character visually consistent
    // with the voxel terrain instead of reading as a flat-shaded cutout
    // next to it. The per-slot colours are the part that actually reads as
    // "the StickMan skin"; the toon shading was a stylistic choice of the
    // game's own look, not load-bearing for recognising the skin.
    return new THREE.MeshStandardMaterial({
        color: tint !== undefined ? tint : (mat.color || 0xffffff),
        roughness: 0.8,
        metalness: 0.0,
        skinning: true,
    });
}

function loadCharacter() {
    const loader = new THREE.FBXLoader();
    loader.load(CHARACTER_MODEL_PATH, (object) => {
        object.scale.setScalar(CHARACTER_SCALE);
        if (pendingCharacterPosition) {
            // The Character tool was already clicked once before this FBX
            // finished fetching - honour that instead of the default spot.
            object.position.set(pendingCharacterPosition.x, pendingCharacterPosition.y, pendingCharacterPosition.z);
        } else {
            // Off to the side of the default demo voxels (which sit right
            // at the origin), standing on the grid plane
            // (gridHelper.position.y = -1.01 in the main script) - likely
            // in view after the default camera/recenterCamera framing, but
            // this is a first pass: nudge freely once you can see it.
            object.position.set(3, -1.01, 0);
        }
        object.traverse((child) => {
            if (!child.isMesh) return;
            child.castShadow = true;
            child.receiveShadow = true;
            if (Array.isArray(child.material)) {
                child.material = child.material.map(tintCharacterMaterial);
            } else if (child.material) {
                child.material = tintCharacterMaterial(child.material);
            }
        });
        characterModel = object;
        scene.add(object);

        characterMixer = new THREE.AnimationMixer(object);
        loader.load(CHARACTER_IDLE_ANIM_PATH, (animObj) => {
            if (!animObj.animations || animObj.animations.length === 0) return;
            characterIdleAction = characterMixer.clipAction(animObj.animations[0]);
            characterIdleAction.play();
        }, undefined, (err) => console.error('Idle animation failed to load:', err));
    }, undefined, (err) => console.error('StickMan skin failed to load:', err));
}
loadCharacter();

// Drives the idle animation forward every frame via its own rAF loop,
// deliberately independent of the main script's animate() - that script
// doesn't need to know this file exists at all for this minimal step, and
// a frame's worth of drift between two separate rAF chains is invisible
// for a standing idle pose.
function tickCharacter() {
    requestAnimationFrame(tickCharacter);
    if (characterMixer) characterMixer.update(characterClock.getDelta());
}
tickCharacter();
