import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { RagdollPhysics } from './ragdoll_physics.js';
import { LegIK } from './leg_ik.js';
import { ASSET_BASE } from './asset_base.js';

const BASE_URL = ASSET_BASE;
// Enemy body model - same mixamorig: bone names as StickMan.fbx (same
// export pipeline, confirmed in the file), so the SAME REMOTE_ANIMS clip
// set below plays on it unmodified. An FBX, not the Skeleton.glb this
// started as: the GLB loaded T-posed (nothing actually bound the mixer's
// clips to it) and facing a different way at its root, and a from-scratch
// scale measured off the GLB's own accessor data was a guess with no
// known-good number to check it against. This FBX came from the same
// place StickMan.fbx did, so it gets the exact same proven loader path
// below (including the 0.0065 scale) with nothing bespoke for it at all.
export const ENEMY_MODEL_PATH = BASE_URL + 'Character/Skeleton/skeleton1.fbx';
// skeleton1.fbx's own texture reference is broken - it records an absolute
// path from whatever machine exported it (ends in
// "...\Skeleton\textures\packed\Untitled", no extension, and that folder
// never shipped with the FBX) - so FBXLoader can't resolve it and the
// mesh's material.map comes back unset, which is the "all black" bug:
// MeshToonMaterial with a map that never loaded renders as if map were a
// black texture, same as a 404'd image would. The actual image DOES exist,
// just embedded in Skeleton.glb (the same model, exported differently)
// instead of alongside the FBX - extracted from there once and committed
// as a normal PNG. Loaded explicitly below rather than trusting the FBX's
// own (broken) resolution of it.
export const ENEMY_TEXTURE_PATH = BASE_URL + 'Character/Skeleton/skeleton_diffuse.png';

const REMOTE_ANIMS = [
    { name: 'idle', file: 'Animations/Locomotion/Idle.fbx' },
    { name: 'walk', file: 'Animations/Locomotion/Walking.fbx' },
    // Strafes, so companions and bots can circle a target the way the player
    // does instead of moonwalking in the forward cycle. The two RUN files are
    // authored the opposite way round from the walks - the same crossed
    // mapping ClimbGame.html documents.
    { name: 'strafe_left_walk', file: 'Animations/Locomotion/StrafeLeftWalk.fbx' },
    { name: 'strafe_right_walk', file: 'Animations/Locomotion/StrafeRightWalk.fbx' },
    { name: 'strafe_left_run', file: 'Animations/Locomotion/StrafeRunRight.fbx' },
    { name: 'strafe_right_run', file: 'Animations/Locomotion/StrafeRunLeft.fbx' },
    // Walking backward. strafeStateFor can return this for a companion or a
    // bot backing off, and it was never in this list - so the request found no
    // action, fadeToAction returned early, and whatever was playing stayed on
    // while the body slid backwards. The player has loaded it all along.
    { name: 'walk_backward', file: 'Animations/Locomotion/WalkingBackwards.fbx' },
    { name: 'run', file: 'Animations/Locomotion/Running.fbx' },
    { name: 'jump_start', file: 'Animations/Jumping/JumpStart.fbx' },
    { name: 'fall', file: 'Animations/Jumping/JumpMidAir.fbx' },
    { name: 'land', file: 'Animations/Jumping/Landing.fbx' },
    { name: 'hang_idle', file: 'Animations/Climbing/Hanging%20Idle.fbx' },
    // Sideways shimmy clips - same two the local Character loads. Without
    // them a companion moving along a ledge slid in the idle hang pose,
    // which reads as being dragged rather than climbing.
    { name: 'hang_left', file: 'Animations/Climbing/Moving%20While%20Hanging%20Left.fbx' },
    { name: 'hang_right', file: 'Animations/Climbing/Moving%20While%20Hanging%20Right.fbx' },
    { name: 'climb', file: 'Animations/Climbing/Freehang%20Climb.fbx' },
    { name: 'push', file: 'Animations/Interactions/Push.fbx' },
    { name: 'pull', file: 'Animations/Interactions/Pull.fbx' },
    { name: 'carry_start', file: 'Animations/Interactions/Carry_Start.fbx' },
    { name: 'carry', file: 'Animations/Interactions/Carry.fbx' },
    { name: 'throw', file: 'Animations/Interactions/Throw.fbx' },
    { name: 'punch_left', file: 'Combat/Punch_Left.fbx' },
    { name: 'punch_right', file: 'Combat/Punch_Right.fbx' },
    { name: 'punch_combo', file: 'Combat/Punch_Combo.fbx' },
    { name: 'punch_charge', file: 'Combat/Punch_Charge.fbx' },
    { name: 'punch_walk', file: 'Combat/PunchWalk.fbx' },
    { name: 'standup_front', file: 'Animations/Jumping/StandUp_Front.fbx' },
    { name: 'standup_back', file: 'Animations/Jumping/StandUp_Back.fbx' },
    { name: 'slide', file: 'Animations/Locomotion/Slide.fbx' },
    { name: 'runup', file: 'Animations/Locomotion/RunUp.fbx' },
    { name: 'stop_sliding', file: 'Animations/Locomotion/StopSliding.fbx' }
];

// punch_walk deliberately excluded - see the matching comment in
// ClimbGame.html's setupActionProperties, it needs to loop for a sustained
// walk cycle instead of freezing after one stride.
const ONE_SHOT_ANIMS = new Set(['jump_start', 'climb', 'land', 'throw', 'carry_start', 'punch_left', 'punch_right', 'punch_combo', 'punch_charge_hold', 'punch_charge_punch', 'standup_front', 'standup_back', 'stop_sliding']);
const UPPER_SPLIT_ANIMS = ['punch_left', 'punch_right', 'punch_combo'];
const LOWER_SPLIT_ANIMS = ['idle', 'walk', 'run', 'punch_walk',
    'strafe_left_walk', 'strafe_right_walk', 'strafe_left_run', 'strafe_right_run'];

// Every avatar used to fetch and PARSE the whole animation set for itself.
// The browser caches the bytes, but not the parse - so seven characters meant
// seven full FBX parses of every clip, which is most of the loading screen.
//
// The promise is cached, not just the result, so avatars built at the same
// moment share one load rather than racing to do it separately. Sharing the
// clip object across mixers is safe: an AnimationClip is data, and
// mixer.clipAction builds its own per-mixer action from it. processClip
// mutates the clip in place but is idempotent - the second call finds minTime
// already 0 and does nothing - so running it per avatar over a shared clip
// still lands on the same result.
const _sharedAnimLoads = new Map();
function loadSharedAnim(loader, url) {
    let p = _sharedAnimLoads.get(url);
    if (!p) { p = loader.loadAsync(url); _sharedAnimLoads.set(url, p); }
    return p;
}

// Same one-fetch-shared-by-every-avatar idea as loadSharedAnim, for a body
// model's texture override (see ENEMY_TEXTURE_PATH) - every bot sharing one
// Texture object is fine, same as every mixer sharing one AnimationClip.
const _textureLoader = new THREE.TextureLoader();
const _sharedTextures = new Map();
function loadSharedTexture(url) {
    let tex = _sharedTextures.get(url);
    if (!tex) {
        tex = _textureLoader.load(url);
        tex.colorSpace = THREE.SRGBColorSpace;
        // Default flipY (true) is left alone - this gets used on the FBX
        // mesh's own UVs (FBXLoader's convention, same as every other
        // texture this game loads), even though the image file itself was
        // pulled out of the GLB export of the same model.
        _sharedTextures.set(url, tex);
    }
    return tex;
}

function processClip(clip) {
    let minTime = Infinity;
    clip.tracks.forEach(track => { if (track.times.length > 0) minTime = Math.min(minTime, track.times[0]); });
    if (minTime > 0 && minTime !== Infinity) {
        clip.tracks.forEach(track => { for (let i = 0; i < track.times.length; i++) track.times[i] -= minTime; });
        clip.duration -= minTime;
    }
    return clip;
}

// Mirrors Character's upper/lower track split in the HTML file: while carrying,
// legs keep playing the normal movement clip and only the upper body (spine/
// arms/hands) is overridden by the carry pose, so the two clips must animate
// disjoint track sets to run on the mixer at the same time without fighting.
function isUpperBodyTrack(trackName) {
    const lowerName = trackName.toLowerCase();
    const upperKeywords = ['spine', 'neck', 'head', 'shoulder', 'arm', 'forearm', 'hand', 'finger', 'clavicle', 'chest'];
    const lowerKeywords = ['upleg', 'leg', 'foot', 'toe', 'hips', 'pelvis'];
    if (lowerKeywords.some(k => lowerName.includes(k))) return false;
    return upperKeywords.some(k => lowerName.includes(k));
}

function makeLowerBodyClip(originalClip) {
    const tracks = originalClip.tracks.filter(t => !isUpperBodyTrack(t.name)).map(t => t.clone());
    return new THREE.AnimationClip(originalClip.name + '_lower', originalClip.duration, tracks);
}

function makeUpperBodyClip(originalClip) {
    const tracks = originalClip.tracks.filter(t => isUpperBodyTrack(t.name)).map(t => t.clone());
    return new THREE.AnimationClip(originalClip.name + '_upper', originalClip.duration, tracks);
}

const _stabQuat = new THREE.Quaternion();
const _stabQuat2 = new THREE.Quaternion();
const _ragdollRayOrigin = new THREE.Vector3();
const _ragdollDownVec = new THREE.Vector3(0, -1, 0);
const _ragdollRaycaster = new THREE.Raycaster();
const _recoilEuler = new THREE.Euler();
const _recoilQOffset = new THREE.Quaternion();
const _recoilScratchQuat = new THREE.Quaternion();
const _recoilIdentity = new THREE.Quaternion();

// Foot IK (leg_ik.js's applyLegIK) scratch - a separate Raycaster from
// _ragdollRaycaster above even though both just cast straight down, so a
// stray call from one path can never clobber the other's in-flight query.
const _footRaycaster = new THREE.Raycaster();
const _footTargetL = new THREE.Vector3();
const _footTargetR = new THREE.Vector3();
const _groundRayOrigin = new THREE.Vector3();
const _footWorldPosScratch = new THREE.Vector3();
const _footRayOriginScratch = new THREE.Vector3();

// A deliberately minimal, physics-free stand-in for another player's Character.
// It only knows how to move toward the latest network sample and play the
// matching animation clip - no ledge/ragdoll/combat logic at all.
export class RemoteAvatar {
    constructor(scene, threeTone, id, opts) {
        this.id = id;
        this.scene = scene;
        // opts.modelPath swaps the body model (see ENEMY_MODEL_PATH) -
        // everything below (bone lookups, ragdoll particles, animations)
        // is unchanged either way, since it all resolves bones by NAME
        // rather than assuming a specific file. FBX only - same loader,
        // same scale, same everything StickMan.fbx already uses.
        const modelPath = (opts && opts.modelPath) || (BASE_URL + 'Character/StickMan.fbx');
        // opts.texturePath overrides whatever map the body model's own
        // material resolved to (see ENEMY_TEXTURE_PATH's comment on why
        // skeleton1.fbx needs this). null for the default StickMan body,
        // which never had a texture to begin with.
        const texturePathOverride = (opts && opts.texturePath) || null;
        this.group = new THREE.Group();
        scene.add(this.group);

        this.mixer = null;
        this.actions = {};
        this.activeAction = null;
        this.activeUpperAction = null;
        this.isLoaded = false;
        // Animation LOD. Two bounds, not one:
        //   freezeDistance     - always animate this close, on screen or not.
        //                        Something just off the edge of the view can be
        //                        in shot a frame later, and a body frozen at
        //                        the moment it enters is a visible pop.
        //   farFreezeDistance  - never animate past this, on screen or not. A
        //                        character this far off is a few pixels tall.
        // Between the two it comes down to whether it is actually in frame -
        // see `onScreen`, set from the frustum game_js.js already builds for
        // shadow culling.
        //
        // It used to be distance alone at 18, which is nothing: bots give up a
        // chase at 70 from the player and the camera sits up to 20 further
        // back again, so a bot could be plainly on screen, still walking to a
        // wander target, and frozen - which reads as sliding with no
        // animation. The near bound is now 25 and the frustum covers the rest.
        this.freezeDistance = 25;
        this.freezeDistanceSq = this.freezeDistance * this.freezeDistance;
        this.farFreezeDistance = 95;
        this.farFreezeDistanceSq = this.farFreezeDistance * this.farFreezeDistance;
        // Assumed visible until something says otherwise, so an avatar nobody
        // has culled yet (a fresh remote player, say) animates rather than
        // standing frozen until the first cull pass reaches it.
        this.onScreen = true;

        this.targetPos = new THREE.Vector3();
        this.targetQuat = new THREE.Quaternion();
        this.hasTarget = false;
        this.stateName = 'idle';
        this.carryUpper = false;
        this.punchStepping = false;
        this._punchSplitLatch = null;   // see updateAnimation's split latch

        this.spine = null;
        this.spine1 = null;
        this.neck = null;
        this.stabilizeWeight = 0.0;
        this.lastSpineWorld = null;
        this.lastSpine1World = null;
        this.lastNeckWorld = null;
        this.lastGroupQuat = null;

        this.leftHandBone = null;
        this.rightHandBone = null;
        this.heldMesh = null;
        this._leftHandPos = new THREE.Vector3();
        this._rightHandPos = new THREE.Vector3();
        this._handMid = new THREE.Vector3();

        this.hitFlashUniforms = [];
        this.hitFlashTimer = 0;
        this.hitFlashDuration = 0.15;
        this.hitFlashStrength = 1.0;

        // Set via setColor() once a broadcast tells us this player's assigned
        // color (see MultiplayerClient) - stored even before the model loads
        // so the very first material created already uses it, not the
        // fallback blue, if the color arrives first.
        this.bodyMaterials = [];
        this.bodyMeshes = [];
        this.bodyColor = null;

        // Cosmetic-only mirrors of CombatController's swing-particle/charge-glow
        // effects in the HTML file: the local puncher already sends its punch
        // animation state (punch_left/right/combo/punch_charge_hold/punch_charge_punch,
        // see game_js.js's networkStateName), so this avatar can reproduce the same
        // particle timing purely from its own mixer clock, no extra network data needed.
        this.chargeEffect = null;
        this._pendingChargeMature = false;
        this._lastPunchAnim = null;
        this._punchHitFlags = [false, false, false, false, false];
        // Mirrors CombatController's punchTimer/chargeDuration maturity
        // tracking (ClimbGame.html) instead of reading time off whichever of
        // punch_charge_hold/punch_walk clip is currently active - punch_walk
        // loops (has to, for a sustained walk cycle), so its own .time
        // cycles back to 0 repeatedly and would make the energy ball reset
        // every stride if read directly. Counts up for as long as stateName
        // is either charge-hold variant, carrying over across a mid-charge
        // switch between them the same way the real puncher's own does.
        this._chargeElapsed = 0;
        this._chargeDuration = 1;
        this._wasChargeHoldState = false;

        // Ragdoll runs the same RagdollPhysics module Character uses, mixed into
        // this class below - triggered by a lightweight one-shot network event
        // (velocity + intensity, see MultiplayerClient._applyRagdollEvent), never
        // by streaming joint positions. Each client simulates it independently.
        this.hips = null;
        this.rootBone = null;
        this.isRagdoll = false;
        this.ragdollParticles = [];
        this.ragdollConstraints = [];
        this.ragdollLinks = [];
        this.ragdollTimer = 0;
        this.ragdollMaxTime = 2.5;
        this.currentRagdollIntensity = 'high';
        this.standUpDirection = 'none';
        this.isStandingUp = false;
        this.standUpFinished = false;
        this.standupStartTime = 0.20;
        this.standupSpeed = 1.2;
        this.standupCrossfade = 0.45;
        this.ragdollPoseDuration = 0.15;
        this._standupCorrectionPos = null;
        this._standupCorrectionQuat = null;

        // Lightweight "flinch" reaction for non-ragdoll hits (low/medium/medium_high
        // intensity), also from RagdollPhysics: a decaying rotational impulse on
        // spine/spine1/neck, no particles or floor collision involved.
        this.recoilRotation = new THREE.Vector3();
        this.recoilVelocity = new THREE.Vector3();
        this.defaultSpineQuat = null;
        this.defaultSpine1Quat = null;
        this.defaultNeckQuat = null;
        // hitTwistAngle/Velocity: RagdollPhysics.applyProceduralRecoil
        // writes to these unconditionally (`this.hitTwistVelocity += ...`)
        // - undefined here would silently corrupt them to NaN on the
        // first hit. Not currently read anywhere in this file (no fbxModel
        // whole-body twist for remote avatars yet), but harmless/cheap to
        // keep valid for whenever that changes.
        this.hitTwistAngle = 0;
        this.hitTwistVelocity = 0;
        // Hit-recovery stagger step - mirrors Character's own fields in
        // ClimbGame.html exactly (same RagdollPhysics.applyProceduralRecoil
        // populates both), so a hit hard enough to stagger the local player
        // also staggers a remote avatar the same way. Was missing entirely
        // here before, which silently no-opped the whole recovery-step
        // block in applyProceduralRecoil (it's guarded on
        // `this.hitRecoveryDir` being truthy) - remote players and the AI
        // bot recoiled (spine bend) but never actually stepped from a hit.
        this.hitRecoveryTimer = 0;
        this.hitRecoveryDir = new THREE.Vector3();
        this.hitRecoveryAnimState = 'walk';
        this.hitRecoveryStrength = 12.0;
        // How much of the stagger step this particular blow gets to cover,
        // 0..1 - see the combo hold in applyProceduralRecoil. A separate
        // field from hitRecoveryStrength because that one is read through a
        // clamp with a floor of 0.5, so scaling it can never damp a step by
        // more than half - which is not enough to keep a combo's target in
        // reach. 1 is "no damping", which is what a single blow gets.
        this.hitRecoveryPush = 1;

        const loader = new FBXLoader();
        const onBodyLoaded = (object) => {
            this.fbxModel = object;
            object.scale.setScalar(0.0065);

            object.traverse((child) => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                    if (child.material) {
                        // Carried over from whatever this mesh arrived with -
                        // StickMan's own materials never had one (flat colour
                        // per slot is the whole look), but the skeleton body
                        // does, and color here MULTIPLIES it rather than
                        // replacing it: the bone texture still reads as bone,
                        // just tinted toward this bot's type colour instead
                        // of painted flat. map stays null exactly like
                        // before for anything that didn't have one.
                        const origMap = texturePathOverride ? loadSharedTexture(texturePathOverride) : (child.material.map || null);
                        const mainMat = new THREE.MeshToonMaterial({ color: this.bodyColor !== null ? this.bodyColor : 0x66aaff, gradientMap: threeTone, map: origMap });
                        this.bodyMaterials.push(mainMat);
                        this.bodyMeshes.push(child);
                        const rimUniform = { value: 0.0 };
                        mainMat.onBeforeCompile = (shader) => {
                            shader.uniforms.rimIntensity = rimUniform;
                            shader.vertexShader = shader.vertexShader
                                .replace(
                                    '#include <common>',
                                    `#include <common>
                                    varying vec3 vRimNormal;
                                    varying vec3 vRimViewDir;`
                                )
                                .replace(
                                    '#include <project_vertex>',
                                    `#include <project_vertex>
                                    vRimNormal = normalize(transformedNormal);
                                    vRimViewDir = normalize(-mvPosition.xyz);`
                                );
                            shader.fragmentShader = shader.fragmentShader
                                .replace(
                                    '#include <common>',
                                    `#include <common>
                                    uniform float rimIntensity;
                                    varying vec3 vRimNormal;
                                    varying vec3 vRimViewDir;`
                                )
                                .replace(
                                    '#include <dithering_fragment>',
                                    `#include <dithering_fragment>
                                    float rimFactor = 1.0 - max(dot(normalize(vRimNormal), normalize(vRimViewDir)), 0.0);
                                    rimFactor = pow(rimFactor, 2.0) * rimIntensity;
                                    gl_FragColor.rgb += vec3(1.0) * rimFactor;`
                                );
                        };
                        child.material = mainMat;
                        this.hitFlashUniforms.push(rimUniform);
                    }
                }
                if (child.isBone) {
                    const name = child.name.toLowerCase();
                    if (name.includes('spine1')) this.spine1 = child;
                    else if (name.includes('spine')) this.spine = child;
                    if (name.includes('neck')) this.neck = child;
                    if (name.includes('lefthand')) this.leftHandBone = child;
                    if (name.includes('righthand')) this.rightHandBone = child;
                    if (name.includes('hips') || name.includes('pelvis')) this.hips = child;
                    if (name.includes('root')) this.rootBone = child;
                }
            });

            // Same bone-name fallback chains as Character's `keyBones` setup in
            // the HTML file, kept as one-off lookups (only run once per avatar)
            // rather than folded into the traverse above so the preference order
            // (e.g. "LeftArm" over "LeftShoulder") matches exactly.
            const findBone = (name) => {
                let res = null;
                object.traverse((child) => { if (child.isBone && !res && child.name.toLowerCase().includes(name)) res = child; });
                return res;
            };

            // Leg IK chain, used by applyLegIK (leg_ik.js) to plant each
            // foot on the actual ground under it - same bone-name
            // resolution and world-distance measurement Character uses in
            // the HTML file (see its own matching comment for why WORLD
            // positions, not local .position.length(), are required here:
            // the model's raw FBX units need converting to this game's
            // meter-ish scale, and a local offset would be off by that
            // scale factor).
            this.lThighBone = findBone('leftupleg');
            this.lKneeBone = findBone('leftleg');
            this.lFootBone = findBone('leftfoot');
            this.rThighBone = findBone('rightupleg');
            this.rKneeBone = findBone('rightleg');
            this.rFootBone = findBone('rightfoot');
            object.updateMatrixWorld(true);
            const boneWorldDist = (a, b) => {
                if (!a || !b) return 0;
                const pa = new THREE.Vector3(), pb = new THREE.Vector3();
                a.getWorldPosition(pa); b.getWorldPosition(pb);
                return pa.distanceTo(pb);
            };
            this.lUpperLegLen = boneWorldDist(this.lThighBone, this.lKneeBone);
            this.lLowerLegLen = boneWorldDist(this.lKneeBone, this.lFootBone);
            this.rUpperLegLen = boneWorldDist(this.rThighBone, this.rKneeBone);
            this.rLowerLegLen = boneWorldDist(this.rKneeBone, this.rFootBone);

            const keyBones = [
                { id: 'hips', bone: this.hips, radius: 0.18 },
                { id: 'spine', bone: this.spine1 || this.spine, radius: 0.22 },
                { id: 'head', bone: findBone('head'), radius: 0.45 },
                { id: 'lShoulder', bone: findBone('leftarm') || findBone('leftshoulder'), radius: 0.1 },
                { id: 'lElbow', bone: findBone('leftforearm'), radius: 0.08 },
                { id: 'lHand', bone: this.leftHandBone, radius: 0.07 },
                { id: 'rShoulder', bone: findBone('rightarm') || findBone('rightshoulder'), radius: 0.1 },
                { id: 'rElbow', bone: findBone('rightforearm'), radius: 0.08 },
                { id: 'rHand', bone: this.rightHandBone, radius: 0.07 },
                { id: 'lThigh', bone: findBone('leftupleg'), radius: 0.12 },
                { id: 'lKnee', bone: findBone('leftleg'), radius: 0.1 },
                { id: 'lFoot', bone: findBone('leftfoot') || findBone('lefttoe'), radius: 0.09 },
                { id: 'rThigh', bone: findBone('rightupleg'), radius: 0.12 },
                { id: 'rKnee', bone: findBone('rightleg'), radius: 0.1 },
                { id: 'rFoot', bone: findBone('rightfoot') || findBone('righttoe'), radius: 0.09 }
            ];
            keyBones.forEach((kb) => {
                if (kb.bone) {
                    this.ragdollParticles.push({
                        id: kb.id, bone: kb.bone, pos: new THREE.Vector3(), oldPos: new THREE.Vector3(), radius: kb.radius
                    });
                }
            });

            this.group.add(object);
            this.mixer = new THREE.AnimationMixer(object);
            this.mixer.addEventListener('finished', (e) => {
                if (e.action === this.actions['standup_front'] || e.action === this.actions['standup_back']) {
                    this.standUpFinished = true;
                }
            });

            const makeAction = (name, clip) => {
                const action = this.mixer.clipAction(clip);
                if (ONE_SHOT_ANIMS.has(name)) {
                    action.setLoop(THREE.LoopOnce);
                    action.clampWhenFinished = true;
                }
                this.actions[name] = action;
            };

            Promise.all(REMOTE_ANIMS.map(anim =>
                loadSharedAnim(loader, BASE_URL + anim.file)
                    .then(animObj => {
                        if (animObj.animations.length === 0) return;
                        if (anim.name === 'punch_charge') {
                            const holdClip = processClip(animObj.animations[0]);
                            const swingClip = processClip(animObj.animations[1] || animObj.animations[0]);
                            makeAction('punch_charge_hold', holdClip);
                            makeAction('punch_charge_punch', swingClip);
                            makeAction('punch_charge_hold_upper', makeUpperBodyClip(holdClip));
                            makeAction('punch_charge_punch_upper', makeUpperBodyClip(swingClip));
                            return;
                        }
                        const clip = processClip(animObj.animations[0]);
                        makeAction(anim.name, clip);
                        if (LOWER_SPLIT_ANIMS.includes(anim.name)) {
                            makeAction(anim.name + '_lower', makeLowerBodyClip(clip));
                        } else if (anim.name === 'carry') {
                            makeAction('carry_upper', makeUpperBodyClip(clip));
                        }
                        // Punches get an upper-only variant too, so a companion
                        // can walk INTO a swing instead of sliding forward with
                        // its feet planted. Only `carry` had one before, which
                        // is why every punch here was full-body.
                        if (UPPER_SPLIT_ANIMS.includes(anim.name)) {
                            makeAction(anim.name + '_upper', makeUpperBodyClip(clip));
                        }
                    })
                    .catch(err => console.error('RemoteAvatar: failed to load anim', anim.name, err))
            )).then(() => {
                this.isLoaded = true;
                this.fadeToAction('idle', 0);
            });
        };
        loader.load(modelPath, onBodyLoaded, undefined,
            (err) => console.error('RemoteAvatar: failed to load body model', modelPath, err));
    }

    fadeToAction(name, duration = 0.2) {
        const action = this.actions[name];
        if (!action || this.activeAction === action) return;
        const previous = this.activeAction;
        this.activeAction = action;
        if (previous) {
            if (duration <= 0) previous.stop();
            else previous.fadeOut(duration);
        }
        action.reset().setEffectiveWeight(1);
        if (duration > 0) action.fadeIn(duration);
        action.play();
    }

    fadeToUpperAction(name, duration = 0.2) {
        const action = this.actions[name];
        if (!action || this.activeUpperAction === action) return;
        const previous = this.activeUpperAction;
        this.activeUpperAction = action;
        if (previous) {
            if (duration <= 0) previous.stop();
            else previous.fadeOut(duration);
        }
        action.reset().setEffectiveWeight(1);
        if (duration > 0) action.fadeIn(duration);
        action.play();
    }

    stopUpperAction(duration = 0.2) {
        if (this.activeUpperAction) {
            if (duration <= 0) this.activeUpperAction.stop();
            else this.activeUpperAction.fadeOut(duration);
            this.activeUpperAction = null;
        }
    }

    setColor(hexColor) {
        this.bodyColor = hexColor;
        this.bodyMaterials.forEach(m => m.color.setHex(hexColor));
        this.bodyMeshes.forEach(mesh => { if (mesh.userData.phongMat) mesh.userData.phongMat.color.setHex(hexColor); });
    }

    // Mirrors Character.setDynamicShading in the HTML file - remote players
    // (and the AI bot, which is also a RemoteAvatar) are "dynamic" for the
    // Phong/Lambert shading test the same way the local player is.
    setDynamicShading(enabled) {
        this.bodyMeshes.forEach((mesh, i) => {
            if (enabled) {
                if (!mesh.userData.phongMat) {
                    const src = this.bodyMaterials[i];
                    mesh.userData.phongMat = new THREE.MeshPhongMaterial({ color: src.color.clone(), map: src.map || null, shininess: 30 });
                }
                mesh.material = mesh.userData.phongMat;
            } else {
                mesh.material = this.bodyMaterials[i];
            }
        });
    }

    spawnSwingParticle() {
        if (!window.spawnPunchSpeedParticle) return;
        const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
        const pos = new THREE.Vector3();

        if (this.leftHandBone && this.rightHandBone) {
            const leftPos = new THREE.Vector3();
            const rightPos = new THREE.Vector3();
            this.leftHandBone.getWorldPosition(leftPos);
            this.rightHandBone.getWorldPosition(rightPos);
            const leftReach = leftPos.clone().sub(this.group.position).dot(forward);
            const rightReach = rightPos.clone().sub(this.group.position).dot(forward);
            pos.copy(leftReach >= rightReach ? leftPos : rightPos);
        } else if (this.leftHandBone) {
            this.leftHandBone.getWorldPosition(pos);
        } else if (this.rightHandBone) {
            this.rightHandBone.getWorldPosition(pos);
        } else {
            return;
        }

        window.spawnPunchSpeedParticle(pos, forward);
    }

    startChargeEffect() {
        if (this.chargeEffect || !window.gameScene) return;

        const glowGeo = new THREE.SphereGeometry(0.18, 12, 12);
        const glowMat = new THREE.MeshBasicMaterial({
            color: 0xffee44,
            transparent: true,
            opacity: 0.8,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });
        const glow = new THREE.Mesh(glowGeo, glowMat);
        window.gameScene.add(glow);

        // Bigger, softer yellow aura around the (now orange-red) core once
        // mature - only shown then, see updateChargeEffect.
        const outerGlowGeo = new THREE.SphereGeometry(0.18, 12, 12);
        const outerGlowMat = new THREE.MeshBasicMaterial({
            color: 0xffee44,
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });
        const outerGlow = new THREE.Mesh(outerGlowGeo, outerGlowMat);
        outerGlow.visible = false;
        window.gameScene.add(outerGlow);

        const streakGeo = new THREE.BoxGeometry(0.04, 0.04, 0.5);
        const streakMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: window.chargeStreakOpacity !== undefined ? window.chargeStreakOpacity : 0.3,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });

        const streaks = [];
        for (let i = 0; i < 8; i++) {
            const mesh = new THREE.Mesh(streakGeo, streakMat);
            window.gameScene.add(mesh);
            const streak = { mesh };
            this.resetStreak(streak);
            streak.progress = Math.random();
            streaks.push(streak);
        }

        this.chargeEffect = { glow, outerGlow, streaks, streakGeo, streakMat, time: 0 };
    }

    resetStreak(streak) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos((Math.random() * 2) - 1);
        streak.dir = new THREE.Vector3(
            Math.sin(phi) * Math.cos(theta),
            Math.sin(phi) * Math.sin(theta),
            Math.cos(phi)
        );
        const baseRadius = window.chargeStreakBaseRadius !== undefined ? window.chargeStreakBaseRadius : 0.55;
        const radiusSpread = window.chargeStreakRadiusSpread !== undefined ? window.chargeStreakRadiusSpread : 0.5;
        streak.radius = baseRadius + Math.random() * radiusSpread;
        streak.progress = 0;
        streak.speed = 0.8 + Math.random() * 0.6;
    }

    updateChargeEffect(delta) {
        if (!this.chargeEffect || !this.rightHandBone) return;
        const handPos = new THREE.Vector3();
        this.rightHandBone.getWorldPosition(handPos);

        this.chargeEffect.time += delta;
        this.chargeEffect.glow.position.copy(handPos);

        // Mirrors CombatController's punchTimer/chargeDuration in the HTML
        // file (see the comment on _chargeElapsed in the constructor for why
        // it's not read off the active clip's own time - punch_walk loops).
        const growthT = Math.min(1, this._chargeElapsed / (this._chargeDuration || 1));
        const isMature = growthT >= 1.0;
        let growth, pulse;
        if (isMature) {
            growth = 1.3;
            pulse = 1.0 + Math.sin(this.chargeEffect.time * 14) * 0.18;
        } else {
            growth = 0.4 + 0.6 * growthT;
            pulse = 1.0 + Math.sin(this.chargeEffect.time * 10) * 0.15;
        }
        this.chargeEffect.glow.scale.setScalar(growth * pulse);
        if (isMature !== this.chargeEffect.isMature) {
            this.chargeEffect.glow.material.color.setHex(isMature ? 0xff4400 : 0xffee44);
            this.chargeEffect.isMature = isMature;
        }
        this.chargeEffect.outerGlow.visible = isMature;
        if (isMature) {
            this.chargeEffect.outerGlow.position.copy(handPos);
            this.chargeEffect.outerGlow.scale.setScalar(2.2 * pulse);
        }
        this.chargeEffect.streakMat.opacity = window.chargeStreakOpacity !== undefined ? window.chargeStreakOpacity : 0.3;

        const streakPos = new THREE.Vector3();
        this.chargeEffect.streaks.forEach(streak => {
            streak.progress += streak.speed * delta;
            if (streak.progress >= 1) this.resetStreak(streak);

            const dist = streak.radius * (1 - streak.progress);
            streakPos.copy(handPos).addScaledVector(streak.dir, dist);
            streak.mesh.position.copy(streakPos);
            streak.mesh.lookAt(handPos);
            streak.mesh.scale.set(1, 1, 1 - streak.progress * 0.3);
        });
    }

    stopChargeEffect() {
        if (!this.chargeEffect) return;
        window.gameScene.remove(this.chargeEffect.glow);
        this.chargeEffect.glow.geometry.dispose();
        this.chargeEffect.glow.material.dispose();
        window.gameScene.remove(this.chargeEffect.outerGlow);
        this.chargeEffect.outerGlow.geometry.dispose();
        this.chargeEffect.outerGlow.material.dispose();
        this.chargeEffect.streaks.forEach(s => window.gameScene.remove(s.mesh));
        this.chargeEffect.streakGeo.dispose();
        this.chargeEffect.streakMat.dispose();
        this.chargeEffect = null;
    }

    // Mirrors CombatController.update()'s hit-frame-window particle spawning,
    // driven off this avatar's own mixer clock instead of a local punchTimer -
    // stateName/action.time already advance in lockstep with the exact same
    // clips the puncher's own client is playing, so the swing-particle timing
    // matches without needing extra network events per punch.
    updatePunchEffects(delta) {
        const stateName = this.stateName;
        const isChargeHoldState = stateName === 'punch_charge_hold' || stateName === 'punch_walk';

        if (isChargeHoldState) {
            if (!this._wasChargeHoldState) {
                // Just started charging (from some other state) - fresh
                // timer. Switching between punch_charge_hold and punch_walk
                // (this avatar's own stateName may flip between them exactly
                // like the real puncher's does) does NOT hit this branch,
                // since isChargeHoldState was already true last frame too -
                // that's what keeps _chargeElapsed running continuously
                // across the switch instead of resetting.
                this._chargeElapsed = 0;
                const holdClip = this.actions['punch_charge_hold'] && this.actions['punch_charge_hold'].getClip();
                this._chargeDuration = holdClip ? holdClip.duration : 1;
            }
            this._chargeElapsed += delta;
            this.startChargeEffect();
            this.updateChargeEffect(delta);
        } else if (this.chargeEffect) {
            // chargeEffect.isMature tracked whether this avatar's own
            // punch_charge_hold clip reached its last frame (same synced
            // animation clock as the real puncher) - stashed here since
            // chargeEffect itself is gone by the time the hit-frame-window
            // check below (once punch_charge_punch actually reaches it) is
            // ready to spawn the projectile.
            this._pendingChargeMature = this.chargeEffect.isMature;
            this.stopChargeEffect();
        }
        this._wasChargeHoldState = isChargeHoldState;

        if (stateName !== this._lastPunchAnim) {
            this._punchHitFlags = [false, false, false, false, false];
            this._lastPunchAnim = stateName;
        }

        const action = this.actions[stateName];
        if (!action) return;
        const duration = action.getClip().duration;
        const normalizedTime = action.time / duration;

        if (stateName === 'punch_left' || stateName === 'punch_right' || stateName === 'punch_charge_punch') {
            const hitStart = stateName === 'punch_charge_punch'
                ? (window.chargePunchHitTime !== undefined ? window.chargePunchHitTime : 0.35)
                : (window.punchHitTime !== undefined ? window.punchHitTime : 0.35);
            const hitEnd = hitStart + 0.2;
            if (normalizedTime >= hitStart && normalizedTime <= hitEnd && !this._punchHitFlags[0]) {
                this.spawnSwingParticle();
                // Only a fully-matured hold earns the projectile - mirrors the
                // isMatureCharge gate in the puncher's own detectMeleeHits.
                if (stateName === 'punch_charge_punch' && this._pendingChargeMature && window.spawnChargeAttackProjectile && this.rightHandBone) {
                    const handPos = new THREE.Vector3();
                    this.rightHandBone.getWorldPosition(handPos);
                    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
                    window.spawnChargeAttackProjectile(handPos, fwd, this.id);
                }
                this._punchHitFlags[0] = true;
            }
        } else if (stateName === 'punch_combo') {
            const comboHitTimes = [window.comboHit1Time !== undefined ? window.comboHit1Time : 0.15, 0.32, 0.48, 0.65, 0.82];
            for (let i = 0; i < 5; i++) {
                if (normalizedTime >= comboHitTimes[i] && normalizedTime <= (comboHitTimes[i] + 0.15) && !this._punchHitFlags[i]) {
                    this.spawnSwingParticle();
                    this._punchHitFlags[i] = true;
                }
            }
        }
    }

    triggerHitFlash(strength = 1.0) {
        this.hitFlashTimer = this.hitFlashDuration;
        this.hitFlashStrength = THREE.MathUtils.clamp(strength, 0, 3);
    }

    updateHitFlash(delta) {
        if (this.hitFlashTimer > 0) {
            this.hitFlashTimer -= delta;
            const flashT = (Math.max(0, this.hitFlashTimer) / this.hitFlashDuration) * this.hitFlashStrength;
            this.hitFlashUniforms.forEach(u => { u.value = flashT; });
        } else {
            this.hitFlashUniforms.forEach(u => { u.value = 0; });
        }
    }

    setNetworkState(pos, quat, stateName, carryUpper) {
        if (pos) this.targetPos.set(pos[0], pos[1], pos[2]);
        if (quat) this.targetQuat.set(quat[0], quat[1], quat[2], quat[3]);
        this.hasTarget = true;
        if (stateName) this.stateName = stateName;
        this.carryUpper = !!carryUpper;
    }

    // While ragdolling/standing up, RagdollPhysics moves the hips bone within
    // local space and leaves this.group frozen at wherever the ragdoll started
    // (only beginStandUp snaps the group back, once it's over) - so anything
    // that needs "where is this avatar's body right now" (melee hit-detection,
    // shooter-corridor blocking) has to read the hips' world position during
    // that window instead of the stale group position, or it'll check against
    // a spot the visible body may have fallen/rolled well away from.
    getHitReferencePoint(out = new THREE.Vector3()) {
        if ((this.isRagdoll || this.isStandingUp) && this.hips) {
            this.hips.getWorldPosition(out);
            return out;
        }
        out.copy(this.group.position);
        out.y += 1.0;
        return out;
    }

    // Called when the real player's own beginStandUp reports where/which way
    // it actually ended up facing. Blended in (not snapped) in
    // _applyPendingStandupCorrection once this avatar's own local ragdoll flag
    // flips off, whichever order this correction and that avatar's own
    // beginStandUp happen to land in.
    setStandupOrientation(pos, quat) {
        this._standupCorrectionPos = pos;
        this._standupCorrectionQuat = quat;
        this._standupCorrectionTarget = null;
        this._standupCorrectionTargetQuat = null;
    }

    _applyPendingStandupCorrection(delta) {
        if (!this._standupCorrectionQuat || this.isRagdoll) return;

        if (!this._standupCorrectionTarget) {
            this._standupCorrectionTarget = new THREE.Vector3().fromArray(this._standupCorrectionPos);
            this._standupCorrectionTargetQuat = new THREE.Quaternion().fromArray(this._standupCorrectionQuat);
        }

        // Ease toward the real result over a few frames instead of an instant
        // set() - the independent local sim can end up a little off in position
        // too (not just facing), and snapping there in one frame reads as a pop.
        const t = Math.min(1, delta * 6);
        this.group.position.lerp(this._standupCorrectionTarget, t);
        this.group.quaternion.slerp(this._standupCorrectionTargetQuat, t);

        if (this.group.position.distanceTo(this._standupCorrectionTarget) < 0.01) {
            this._standupCorrectionPos = null;
            this._standupCorrectionQuat = null;
            this._standupCorrectionTarget = null;
            this._standupCorrectionTargetQuat = null;
        }
    }

    update(delta) {
        if (!this.isLoaded) return;

        const cameraPos = window.gameCamera && window.gameCamera.position ? window.gameCamera.position : null;
        let shouldFreeze = false;
        if (cameraPos) {
            const d2 = this.group.position.distanceToSquared(cameraPos);
            shouldFreeze = d2 > this.farFreezeDistanceSq ||
                           (d2 > this.freezeDistanceSq && !this.onScreen);
        }
        if (shouldFreeze) {
            // Distant companions and bots keep their last pose but stop doing
            // heavy mixer/IK work. This is the same idea as a simple LOD: their
            // animation state is effectively frozen until the camera gets close.
            if (this.chargeEffect) this.stopChargeEffect();
            if (this.mixer) this.mixer.update(0);
            return;
        }

        this._applyPendingStandupCorrection(delta);

        // Runs every frame regardless of ragdoll/standup, same as Character's
        // own updateHitFlash call in game_js.js's main loop - it used to live
        // inside the branch below and freeze mid-flash for the whole ragdoll
        // duration (the decay timer never ticked down while ragdolling), only
        // resuming - and looking like a fresh flash - once standup finished.
        this.updateHitFlash(delta);

        // Ragdoll/standup own the group+bone transforms entirely (RagdollPhysics
        // moves the hips bone in local space, not this.group), so the network
        // position lerp and normal state-driven animation are skipped for their
        // whole duration - exactly like Character's own animate() dispatch.
        if (this.isRagdoll) {
            if (this.chargeEffect) this.stopChargeEffect();
            // Mixer FIRST, solver second, so the solver always has the last
            // word on the bones.
            //
            // initRagdoll stops every action, and the restore that a stopped
            // action triggers does not happen at stop() - it happens on the
            // next tick. With the tick at the END of this branch, that restore
            // landed on top of the pose the solver had just written, so the
            // first frame of every knockdown rendered the bind pose: a single
            // frame of T before the ragdoll appeared. Ticking first means the
            // restore is overwritten the same frame it happens.
            if (this.mixer) this.mixer.update(delta);
            const floorY = this._ragdollFloorY();
            this.updateRagdoll(delta, window.collidables || [], floorY);
            const hipsP = this.getParticle('hips');
            // See the matching comment in game_js.js: ragdoll's per-frame
            // displacement is capped, so a hit from up high can still be well
            // above the floor once ragdollMaxTime elapses - keep falling
            // (capped-speed but continuous) until actually near the ground,
            // rather than letting the standup crossfade paper over a real
            // height gap as an unnaturally slow float down.
            const nearFloor = !hipsP || (hipsP.pos.y - floorY) < 1.0;
            // knockedOutT holds it down. Set when a bot is put down twice in
            // quick succession (see noteBotKnockdown in game_js.js), it keeps
            // the ragdoll simulating instead of standing up - so it settles
            // and STAYS in the pose it landed in for as long as it is out.
            //
            // Gated here rather than by cancelling the stand-up afterwards:
            // beginStandUp snaps the group back under the hips and starts a
            // crossfade, so anything that lets it start has already moved the
            // character out of the pose it fell in.
            const heldDown = this.knockedOutT > 0;
            // A knocked-out body lies there for 30 seconds, and the verlet
            // solver runs 20 iterations against every nearby collidable the
            // whole time - for a pose that stopped changing after the first
            // second. Once it has settled, freeze it: keep the particles
            // exactly where they are and skip the sim entirely. The visual is
            // identical (that is the point - it holds the pose it landed in)
            // and the cost goes to zero.
            //
            // The mixer is NOT ticked here, and that is the whole point of the
            // branch rather than an oversight. initRagdoll stops every action,
            // so nothing is playing - and a tick with nothing playing is
            // exactly when three.js restores each binding's original state,
            // which for a freshly loaded model is the BIND pose. The solver
            // had been overwriting that every frame; stop the solver and keep
            // ticking, and the body snaps to a T-pose while lying there.
            //
            // It survived a long time because knockedOutT was only set for a
            // bot put down twice in quick succession. Holding a downed
            // COMPANION here until the player comes to pick it up sends every
            // knockdown through it.
            if (heldDown && this.ragdollTimer > this.ragdollMaxTime + 1.0) {
                return;
            }
            if (!heldDown && this.ragdollTimer > this.ragdollMaxTime && (nearFloor || this.ragdollTimer > this.ragdollMaxTime + 5.0)) {
                // beginStandUp starts the stand-up action and crossfades from
                // a captured pose, so the mixer DOES have something to play
                // from here on - and it has to be ticked for that first frame
                // or the standup begins a frame late. The tick at the top of
                // the branch covered the frames before this one.
                this.beginStandUp(hipsP ? Math.max(0, hipsP.pos.y - 0.5) : 0);
                if (this.mixer) this.mixer.update(0);
            }
            return;
        }
        if (this.isStandingUp) {
            if (this.chargeEffect) this.stopChargeEffect();
            if (this.updateStandUp(delta)) {
                this.fadeToAction('idle', 0.3);
                // The sender stops broadcasting position while ragdolled/standing
                // up, so targetPos/targetQuat are still whatever they were right
                // before the hit - re-sync them to where we actually just stood
                // up, otherwise the lerp below (resuming next frame) would yank
                // the avatar back toward that stale pre-hit spot for a moment.
                this.targetPos.copy(this.group.position);
                this.targetQuat.copy(this.group.quaternion);
            }
            if (this.mixer) this.mixer.update(delta);
            return;
        }

        // Undo last frame's recoil-offset multiply before the mixer recomputes
        // this frame's pose, otherwise the repeated quaternion.multiply calls
        // in applyRecoilVisual would permanently drift the bones over time.
        // Gated on the offset actually having been applied - applyRecoilVisual
        // skips itself while there is no recoil, and the stored defaults go
        // stale the moment it does.
        if (this._recoilApplied) {
            if (this.spine && this.defaultSpineQuat) this.spine.quaternion.copy(this.defaultSpineQuat);
            if (this.spine1 && this.defaultSpine1Quat) this.spine1.quaternion.copy(this.defaultSpine1Quat);
            if (this.neck && this.defaultNeckQuat) this.neck.quaternion.copy(this.defaultNeckQuat);
        }

        if (this.hasTarget) {
            const t = Math.min(1, delta * 12);
            this.group.position.lerp(this.targetPos, t);
            this.group.quaternion.slerp(this.targetQuat, t);
        }
        if (this.mixer) this.mixer.update(delta);

        // Hit-recovery stagger step: counts down the same field
        // RagdollPhysics.applyProceduralRecoil set (shared with the local
        // Character via the same mixin - this is the only place that
        // actually decrements it for a RemoteAvatar, same as
        // game_js.js's movement block does for the local player). While
        // active, force the 'walk' clip regardless of whatever state the
        // network/AI logic asked for, so the legs visibly step through
        // the stumble instead of freezing on the pre-hit pose for its
        // ~0.35s duration - real remote players' own position already
        // reflects their real stagger via the ordinary network lerp
        // above (their owning client computed it), this only needed to
        // stop the ANIMATION from ignoring that. The AI bot's own
        // position stagger is driven separately, from game_js.js's
        // updateAiBot (RemoteAvatar has no wander/physics of its own to
        // pause here).
        if (this.hitRecoveryTimer > 0) this.hitRecoveryTimer -= delta;
        const hitRecoveryDuration = window.hitRecoveryDuration !== undefined ? window.hitRecoveryDuration : 0.35;
        const hitRecoveryStepActive = this.hitRecoveryTimer > 0 && this.hitRecoveryTimer <= hitRecoveryDuration;

        // The hit-recovery step forces the walk cycle, because a stagger is
        // something you do on your FEET. On a wall it means nothing - and it
        // was overriding the shimmy clips, so a companion that had been hit at
        // some point slid along a ledge playing a walk cycle in mid-air.
        //
        // Hanging and climbing keep their own clip; the recovery step still
        // runs underneath, it just stops choosing the animation.
        const onWall = this.stateName === 'hang_idle' || this.stateName === 'hang_left' ||
            this.stateName === 'hang_right' || this.stateName === 'climb';
        let animName = (hitRecoveryStepActive && !onWall)
            ? 'walk'
            : (this.actions[this.stateName] ? this.stateName : 'idle');

        // Walking into a punch: legs from the walk cycle, arms from the swing.
        // punchStepping is set by whoever drives this avatar (see the
        // companion's punch block) - it is only true while it is actually
        // closing the last step, so a punch thrown standing still stays the
        // authored full-body clip.
        //
        // Latched for the whole attack, not sampled per frame. The driver
        // stops stepping the moment it is in range, which is usually PART WAY
        // THROUGH the string - and switching then swaps the arms from
        // punch_combo_upper to the full-body punch_combo, a different action.
        // That one is LoopOnce/clampWhenFinished, so it fades in either
        // restarted from frame 0 or frozen on the clamped last frame, mid
        // swing: the hands snap somewhere that has nothing to do with where
        // the punch was going. The charge did it again across hold->swing.
        // Deciding once at the start keeps one continuous upper action from
        // wind-up to follow-through; only the LEGS change when it plants.
        const isPunch = animName.indexOf('punch_') === 0;
        if (!isPunch) this._punchSplitLatch = null;
        else if (this._punchSplitLatch === null) this._punchSplitLatch = !!this.punchStepping;

        // window.agentPunchSplit gates the whole thing, and it is OFF.
        //
        // The split was meant to let an agent walk INTO a swing: arms from the
        // punch, legs from a stride. Three rounds of trying to make it hold
        // together (which lower clip, latching it against mid-swing changes,
        // matching the player's fade times) all failed the same way, because
        // the premise is wrong - the spine rides in the lower clip, so the
        // arms are always posed against hips the animator never paired them
        // with, and there is no lower clip that makes that come out right.
        //
        // Full authored clip, every punch, for everyone. It is what the player
        // plays and it is what these clips were made for. The cost is that a
        // bot's feet stay planted while it punches; the step-in code still
        // moves it, so it slides slightly. That is a smaller, duller flaw than
        // arms swinging to places nobody posed.
        const stepUpper = window.agentPunchSplit && this._punchSplitLatch &&
            !this.carryUpper && !onWall
            ? this.actions[animName + '_upper'] && (animName + '_upper')
            : null;
        // punch_walk's legs, not the civilian walk's.
        //
        // The upper clip carries no hips - they come from whatever is playing
        // underneath - so the arms are posed relative to THAT stride. Over the
        // ordinary walk cycle, whose hips swing for a stroll rather than a
        // fight, a punch ends up thrown at the wrong angle. punch_walk is the
        // combat-stance stride the charge hold already uses, and the player's
        // own split picks it for the same reason.
        //
        // Held for the whole attack, like the upper half. Swapping the legs to
        // idle when the feet planted was a mid-swing change of exactly the
        // kind the latch above exists to prevent: the spine rides in the LOWER
        // clip, so idle's upright torso cancelled the punch's twist and the
        // arms landed somewhere nobody posed them.
        const stepLower = this.actions['punch_walk_lower'] ? 'punch_walk_lower'
            : (this.actions['walk_lower'] ? 'walk_lower' : null);
        // A punch is a snap, not a transition. The player enters its charge
        // release at 0.05 and its jabs at 0.1-0.15 (playPunchPose); at the
        // flat 0.2 used for everything else, 40% of the 0.5s charge swing was
        // spent blending out of the wind-up, which is why a companion's charge
        // looked soft next to the player's. Legs keep the slow blend - those
        // really are transitions.
        const punchFade = animName === 'punch_charge_punch' ? 0.05 : isPunch ? 0.12 : 0.15;
        if (stepUpper && stepLower) {
            this.fadeToAction(stepLower, 0.2);
            this.fadeToUpperAction(stepUpper, punchFade);
        } else {
            if (this.carryUpper && this.actions[animName + '_lower']) animName += '_lower';
            this.fadeToAction(animName, isPunch ? punchFade : 0.2);
            if (this.carryUpper) this.fadeToUpperAction('carry_upper', 0.2);
            else this.stopUpperAction(0.2);
        }

        this.updatePunchEffects(delta);
        this.updateCarryStabilize(delta);
        this.updateHeldMesh();

        this.updateRecoil(delta);
        this.applyRecoilVisual();

        // Plants each foot on the ground actually under it instead of
        // wherever the animation clip alone leaves it - runs after the
        // mixer/state selection above so it's working from this frame's
        // already-posed skeleton, same relative ordering as Character's own
        // legIK call in game_js.js's movement block.
        this.updateFootIK();
    }

    // Mirrors game_js.js's own isOnSlopeSurface/isOnBumpTerrain gating and
    // legIKWeight formula for the local player's applyLegIK call - see its
    // own comment there for why those specific conditions/thresholds. This
    // avatar has no continuous ground-follow physics of its own (it just
    // lerps toward network samples), so "on a slope/bump" is read fresh
    // from a single raycast under the group's own position each frame
    // rather than a cached groundNormal.
    updateFootIK() {
        if (!this.fbxModel || !this.lFootBone || !this.rFootBone) return;
        // Skip while playing a state that already has its own dedicated
        // foot motion the correction would fight - 'runup' is the local
        // player's own networked state name while isClimbingSlope is true,
        // hang_idle/climb cover the ledge-grab/mantle states (none of which
        // this avatar should be foot-planting during).
        if (this.stateName === 'runup' || this.stateName === 'hang_idle' || this.stateName === 'climb') return;

        _groundRayOrigin.copy(this.group.position);
        _groundRayOrigin.y += 1.0;
        _footRaycaster.set(_groundRayOrigin, _ragdollDownVec);
        const centerHits = _footRaycaster.intersectObjects(window.collidables || []);
        if (centerHits.length === 0) return;
        const groundNormal = centerHits[0].face.normal.clone().transformDirection(centerHits[0].object.matrixWorld);

        const leftHit = this._computeFootIKTarget(this.lFootBone, _footTargetL);
        const rightHit = this._computeFootIKTarget(this.rFootBone, _footTargetR);

        const isOnSlopeSurface = groundNormal.y < 0.995;
        const isOnBumpTerrain = (leftHit && leftHit.userData && leftHit.userData.isDecorativeBump)
            || (rightHit && rightHit.userData && rightHit.userData.isDecorativeBump);
        if (!isOnSlopeSurface && !isOnBumpTerrain) return;

        // No continuous effectiveMoveMag on a RemoteAvatar (only a named
        // state) - approximates game_js.js's own
        // clamp(1.0 - effectiveMoveMag, 0.35, 1.0) weight formula (full
        // correction at rest, faded out while moving fast so the run
        // clip's own foot-lift still shows through) using the closest
        // matching states.
        const legIKWeight = this.stateName === 'run' ? 0.35 : (this.stateName === 'walk' ? 0.65 : 1.0);
        this.applyLegIK(leftHit ? _footTargetL : null, rightHit ? _footTargetR : null, legIKWeight);
    }

    _computeFootIKTarget(footBone, targetVec) {
        footBone.getWorldPosition(_footWorldPosScratch);
        _footRayOriginScratch.copy(_footWorldPosScratch);
        _footRayOriginScratch.y += 0.6;
        _footRaycaster.set(_footRayOriginScratch, _ragdollDownVec);
        const hits = _footRaycaster.intersectObjects(window.collidables || []);
        if (hits.length > 0 && Math.abs(hits[0].point.y - _footWorldPosScratch.y) < 0.6) {
            targetVec.copy(hits[0].point);
            return hits[0].object;
        }
        return null;
    }

    // Mirrors Character's recoil-offset block in the HTML file: captures the
    // current (post carry-stabilize) pose as this frame's "default", then
    // multiplies a decaying rotational offset (from RagdollPhysics.updateRecoil)
    // on top, purely visual - no bone stays permanently rotated.
    applyRecoilVisual() {
        if (!this.spine) return;

        // Nothing to lean, nothing to do - and "nothing to do" is not free
        // here. The three updateMatrixWorld(true) calls below each rebuild the
        // world matrix of their bone AND everything under it, so spine covers
        // the arms and hands, spine1 covers them again and neck covers the
        // head: most of the skeleton, three times over, every frame, for every
        // companion and bot on screen. Recoil is zero almost all of that time.
        //
        // The test is exact rather than approximate because updateRecoil snaps
        // both values to zero once they fall under RECOIL_ZERO_EPS.
        //
        // _recoilApplied tells the restore at the top of update() whether
        // there is an offset to undo. Skipping without it would leave the
        // stored default from the last frame recoil ran, and that stale pose
        // would be copied back over the bones on every later frame.
        if (this.recoilRotation.lengthSq() === 0) { this._recoilApplied = false; return; }
        this._recoilApplied = true;

        if (!this.defaultSpineQuat) this.defaultSpineQuat = new THREE.Quaternion();
        this.defaultSpineQuat.copy(this.spine.quaternion);
        if (this.spine1) {
            if (!this.defaultSpine1Quat) this.defaultSpine1Quat = new THREE.Quaternion();
            this.defaultSpine1Quat.copy(this.spine1.quaternion);
        }
        if (this.neck) {
            if (!this.defaultNeckQuat) this.defaultNeckQuat = new THREE.Quaternion();
            this.defaultNeckQuat.copy(this.neck.quaternion);
        }

        _recoilEuler.set(this.recoilRotation.x, this.recoilRotation.y, this.recoilRotation.z);
        _recoilQOffset.setFromEuler(_recoilEuler);

        _recoilScratchQuat.slerpQuaternions(_recoilIdentity, _recoilQOffset, 0.3);
        this.spine.quaternion.multiply(_recoilScratchQuat);
        this.spine.updateMatrixWorld(true);

        if (this.spine1) {
            _recoilScratchQuat.slerpQuaternions(_recoilIdentity, _recoilQOffset, 0.5);
            this.spine1.quaternion.multiply(_recoilScratchQuat);
            this.spine1.updateMatrixWorld(true);
        }
        if (this.neck) {
            _recoilScratchQuat.slerpQuaternions(_recoilIdentity, _recoilQOffset, 0.2);
            this.neck.quaternion.multiply(_recoilScratchQuat);
            this.neck.updateMatrixWorld(true);
        }
    }

    _ragdollFloorY() {
        const hipsP = this.getParticle('hips');
        if (window.voxelRagdoll && window.voxelRagdoll.active()) return window.voxelRagdoll.floor(hipsP ? hipsP.pos : this.group.position);
        _ragdollRayOrigin.copy(hipsP ? hipsP.pos : this.group.position);
        _ragdollRayOrigin.y += 0.5;
        _ragdollRaycaster.set(_ragdollRayOrigin, _ragdollDownVec);
        // recursive = true - THREE.Group (the lock, the StarKey) has no
        // geometry of its own, so without this a companion/bot standing on
        // either was invisible to this ray. See ragdoll_physics.js's own
        // copy of this fix for the fuller story (a knocked-down body reading
        // one of those groups' box instead was launching into the air).
        const hits = _ragdollRaycaster.intersectObjects(window.collidables || [], true);
        // Skip tree canopies, same as every other ground read in the game -
        // a knockback arcing a body up near canopy height (routine right at
        // a tree's base) hit the canopy first and reported ITS top as the
        // floor, standing the bot back up in the treetop.
        //
        // Skip the StarKey too, by ancestry (its child clones carry no
        // flags of their own) - see ragdoll_physics.js's own copy of this
        // for why: a thrown key sits at chest/head height for its whole
        // flight, and this ray reading it as the floor right when a bot it
        // just hit starts ragdolling is what launched that bot into the
        // air. The lock stays a valid floor - it is fixed in place, never
        // thrown, always at a sensible resting height.
        for (let i = 0; i < hits.length; i++) {
            if (hits[i].object.userData.isTreeCollider) continue;
            let _anc = hits[i].object, _isKeyHit = false;
            while (_anc) { if (_anc.userData && _anc.userData.isKey) { _isKeyHit = true; break; } _anc = _anc.parent; }
            if (_isKeyHit) continue;
            return hits[i].point.y;
        }
        // -Infinity, not 0, when there is nothing below: the solver clamps to
        // this plane, and answering "the floor is at the world origin" for a
        // body falling through open space snaps it back up to zero.
        return -Infinity;
    }

    // Positions the held carryable from this avatar's own hand bones every
    // frame (60fps, driven by the already-smoothed group transform + mixer)
    // instead of snapping it to raw 10Hz network samples, which ticked/stuttered.
    updateHeldMesh() {
        if (!this.heldMesh) return;

        if (this.leftHandBone && this.rightHandBone) {
            this.leftHandBone.getWorldPosition(this._leftHandPos);
            this.rightHandBone.getWorldPosition(this._rightHandPos);
            this._handMid.addVectors(this._leftHandPos, this._rightHandPos).multiplyScalar(0.5);
            this._handMid.y += 0.5;
        } else {
            const fwd = this._leftHandPos.set(0, 0, 1).applyQuaternion(this.group.quaternion);
            this._handMid.copy(this.group.position).addScaledVector(fwd, 0.15);
            this._handMid.y += 2.95;
        }

        this.heldMesh.position.copy(this._handMid);
        this.heldMesh.quaternion.copy(this.group.quaternion);
    }

    // Mirrors Character's carry-stabilize pass in the HTML file: without it the
    // spine/neck just play the raw carry_upper clip and visibly sway whenever
    // the body turns, since nothing holds their world-space orientation steady.
    updateCarryStabilize(delta) {
        if (!this.spine) return;

        if (!this.carryUpper) {
            this.stabilizeWeight = 0.0;
            this.lastSpineWorld = null;
            this.lastSpine1World = null;
            this.lastNeckWorld = null;
            this.lastGroupQuat = null;
            return;
        }

        const spineBlend = (typeof window.spineBlendValue === 'number') ? window.spineBlendValue : 1.0;

        // lastSpineWorld etc. is a low-pass filter on the bone's world
        // orientation: every frame it blends toward "current" by (1-damp) and
        // keeps (damp) of its old self. If the cache is allowed to update
        // while recoil has *any* meaningful leftover bend, it permanently
        // absorbs a sliver of that bend into its "resting" reference - and
        // once damping strengthens back up, it actively holds the pose at
        // that tainted reference instead of the clean animated one, so it
        // never fully lets go (and each subsequent hit adds another sliver on
        // top). A softer threshold or a continuous falloff both still sample
        // "current" while recoil is non-trivial, so they still taint the
        // cache, just more gradually. Only treating recoil as "gone" once
        // it's near-zero, and keeping the cache frozen (not updated at all)
        // until then, is what actually stops the drift.
        const recoilMag = this.recoilRotation.length() + this.recoilVelocity.length();
        const RECOIL_SETTLE_THRESHOLD = 0.01;
        if (recoilMag > RECOIL_SETTLE_THRESHOLD) {
            this.stabilizeWeight = 0.0;
            this.lastSpineWorld = null;
            this.lastSpine1World = null;
            this.lastNeckWorld = null;
            this.lastGroupQuat = null;
            return;
        }
        this.stabilizeWeight = THREE.MathUtils.lerp(this.stabilizeWeight, 1.0, 5.0 * delta);
        const activeDampFactor = spineBlend * 0.85 * this.stabilizeWeight;

        if (!this.lastGroupQuat) this.lastGroupQuat = this.group.quaternion.clone();
        const groupDeltaQuat = this.group.quaternion.clone().multiply(this.lastGroupQuat.clone().invert());

        const applyDamping = (bone, key) => {
            if (!bone) return;
            if (!this[key]) this[key] = bone.getWorldQuaternion(new THREE.Quaternion());
            else this[key].premultiply(groupDeltaQuat);

            bone.getWorldQuaternion(_stabQuat);
            _stabQuat.slerp(this[key], activeDampFactor);

            const parentWorld = bone.parent.getWorldQuaternion(_stabQuat2);
            bone.quaternion.copy(parentWorld.invert().multiply(_stabQuat));
            bone.updateMatrixWorld(true);

            this[key].copy(_stabQuat);
        };

        applyDamping(this.spine, 'lastSpineWorld');
        applyDamping(this.spine1, 'lastSpine1World');
        applyDamping(this.neck, 'lastNeckWorld');

        this.lastGroupQuat.copy(this.group.quaternion);
    }

    dispose() {
        this.scene.remove(this.group);
        if (this.mixer) this.mixer.stopAllAction();
        if (this.chargeEffect) this.stopChargeEffect();
    }
}

Object.assign(RemoteAvatar.prototype, RagdollPhysics);
Object.assign(RemoteAvatar.prototype, LegIK);
