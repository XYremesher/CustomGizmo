// An on-device speed test, triggered by tapping the bottom-right FPS counter
// a second time (while it's already expanded) - see fpsCounterEl's handler
// in game_js.js. No standalone button anymore; this just owns the results
// box and the run() function that fills it.
// Turns one thing off at a time, measures, puts it back, and shows a table -
// a desktop can't tell what a phone's graphics chip finds expensive.
import * as THREE from 'three';

const SETTLE = 2000, MEASURE = 3000; // ms per row

export function createPerfTest(game) {
    const box = document.createElement('pre');
    box.style.cssText = 'position:fixed;left:50%;top:54px;transform:translateX(-50%);z-index:100000;display:none;'
        + 'margin:0;padding:10px 14px;font:13px/1.45 monospace;border-radius:8px;background:rgba(0,0,0,.85);color:#fff;';
    document.body.appendChild(box);
    box.addEventListener('pointerdown', e => { e.stopPropagation(); box.style.display = 'none'; });

    let running = false;
    async function run() {
        if (running) return;
        running = true;
        box.style.display = 'block';
        const lines = ['Stand still, ~1 minute...', '', 'what is off        FPS   script ms'];
        const show = () => { box.textContent = lines.join('\n'); };
        const ambush = window.ambushChance;
        window.ambushChance = 0;
        show();
        await sleep(8000);
        for (const [name, apply] of rows(game)) {
            lines[0] = name + '...';
            show();
            const undo = apply();
            if (!undo) continue; // nothing of that kind here
            await sleep(SETTLE);
            const m = await measure();
            undo();
            lines.push(name.padEnd(17) + m.fps.toFixed(0).padStart(5) + m.script.toFixed(1).padStart(10));
        }
        window.ambushChance = ambush;
        const s = game.renderer.domElement;
        lines.push('', `${s.width}x${s.height} px, ratio ${game.renderer.getPixelRatio()}, enemies ${game.bots().length}`,
            'Screenshot this. Tap to close.');
        show();
        running = false;
    }
    return { run, get running() { return running; } };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Frames per second, and how long the page's own code runs in each frame.
function measure() {
    return new Promise(resolve => {
        const real = window.requestAnimationFrame;
        let spent = 0;
        const stamps = new Set();
        window.requestAnimationFrame = cb => real.call(window, t => {
            const a = performance.now();
            cb(t);
            spent += performance.now() - a;
            stamps.add(t);
        });
        setTimeout(() => {
            window.requestAnimationFrame = real;
            const first = Math.min(...stamps), last = Math.max(...stamps), n = stamps.size;
            resolve({ fps: n > 1 ? (n - 1) * 1000 / (last - first) : 0, script: spent / Math.max(1, n) });
        }, MEASURE);
    });
}

// Each row: [name, apply]; apply returns how to undo it, or null to skip.
function rows(game) {
    const { renderer, scene } = game;
    const recompile = () => scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); });
    // Layers, not .visible: the game sets .visible on some of these itself.
    const hide = list => {
        const meshes = list.filter(Boolean);
        if (!meshes.length) return null;
        const masks = meshes.map(m => m.layers.mask);
        meshes.forEach(m => m.layers.set(5));
        return () => meshes.forEach((m, i) => { m.layers.mask = masks[i]; });
    };
    const shadows = () => {
        renderer.shadowMap.enabled = false;
        recompile();
        return () => { renderer.shadowMap.enabled = true; renderer.shadowMap.needsUpdate = true; recompile(); };
    };
    const pixelate = () => {
        const toggle = document.getElementById('toggle-pixel-effect');
        if (!toggle || !toggle.checked) return null;
        const set = on => { toggle.checked = on; toggle.dispatchEvent(new Event('change')); };
        set(false);
        return () => set(true);
    };
    const ratio = () => {
        const was = window.maxPixelRatio;
        if (renderer.getPixelRatio() <= 1) return null;
        const set = v => { window.maxPixelRatio = v; game.applyResolution(); };
        set(1);
        return () => set(was);
    };
    const ground = () => {
        const mesh = game.ground();
        if (!mesh) return null;
        const was = mesh.material, plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
        mesh.material = plain;
        return () => { mesh.material = was; plain.dispose(); };
    };
    const voxelMask = () => {
        const effects = game.islandCaveEffects();
        if (!effects || !effects.isVoxelMaskEnabled()) return null;
        effects.setVoxelMaskEnabled(false);
        return () => effects.setVoxelMaskEnabled(true);
    };
    const enemies = () => {
        const groups = game.bots().map(b => b.group);
        if (!groups.length) return null;
        groups.forEach(g => { g.visible = false; });
        return () => groups.forEach(g => { g.visible = true; });
    };
    const together = (...parts) => () => {
        const undo = parts.map(p => p()).filter(Boolean);
        return () => undo.reverse().forEach(u => u());
    };
    return [
        ['nothing', () => () => {}],
        ['shadows', shadows],
        ['pixelate', pixelate],
        ['high resolution', ratio],
        ['ground shader', ground],
        ['voxel mask', voxelMask],
        ['water', () => hide(game.water())],
        ['grass + pebbles', () => hide(game.decor())],
        ['enemies drawn', enemies],
        ['shad+pix+ground', together(shadows, pixelate, ground)],
        ['nothing (again)', () => () => {}],
    ];
}
