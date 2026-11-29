// Top-down pixel map of whatever voxels are loaded: PX x PX pixels per column.
// Colour says what the surface is, brightness how high it is, and a dark or
// light edge marks each step so terraces read as relief. North (-z) is up
// unless eastUp is asked for.

const COLORS = { sand: [214, 190, 128], soil: [96, 150, 72], stone: [136, 134, 146], dirt: [146, 106, 70] };
const SEA = [38, 110, 160];

// voxels: Map "x,y,z"; kindOf(key) -> 'sand'|'soil'|'stone'; isBare(key) -> dirt;
// waterLayer: columns topping out below it are under water;
// domes: tree canopy chunks [{x,z,r}], lowest first; target: {x,z} or null;
// player: {x,z,heading} - all in grid units.
// eastUp turns the view so +x points up the screen (the way stages advance).
// span: show only a span x span window of columns around the player.
// version: anything that changes when the voxels do; columns are re-read then.
let cache = null;
function columns(voxels, eastUp, version) {
    if (cache && cache.version === version && cache.eastUp === eastUp) return cache;
    // Sheet coordinates (u right, v down) of each column -> [top y, x, z].
    const tops = new Map();
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const key of voxels.keys()) {
        const [x, y, z] = key.split(',').map(Number);
        const u = eastUp ? z : x, v = eastUp ? -x : z;
        const col = u + ',' + v;
        const t = tops.get(col);
        if (!t) tops.set(col, [y, x, z]);
        else if (y > t[0]) t[0] = y;
        if (u < u0) u0 = u; if (u > u1) u1 = u;
        if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    cache = { version, eastUp, tops, u0, u1, v0, v1 };
    return cache;
}

export function drawVoxelMap(canvas, { voxels, kindOf, isBare, waterLayer, domes, target, player, eastUp = false, span = 0, version, mark = 1, px: PX = 6, lines = null, pick = null, trail = null, stream = null, mouths = null }) {
    const c = columns(voxels, eastUp, version);
    const { tops } = c;
    if (!tops.size) return;
    // Grid position -> sheet position.
    const turn = p => (eastUp ? { u: p.z, v: -p.x } : { u: p.x, v: p.z });
    const me = turn(player);
    let { u0, u1, v0, v1 } = c;
    if (span) {
        u0 = Math.round(me.u) - (span >> 1); u1 = u0 + span - 1;
        v0 = Math.round(me.v) - (span >> 1); v1 = v0 + span - 1;
    }
    const w = (u1 - u0 + 1) * PX, h = (v1 - v0 + 1) * PX;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const top = (u, v) => { const t = tops.get(u + ',' + v); return t ? t[0] : -1; };

    for (let u = u0; u <= u1; u++) {
        for (let v = v0; v <= v1; v++) {
            const t = tops.get(u + ',' + v);
            const y = t ? t[0] : -1;
            let base = SEA, light = 1;
            const wet = y < waterLayer;
            if (y >= 0) {
                const key = `${t[1]},${y},${t[2]}`;
                const kind = isBare(key) ? 'dirt' : kindOf(key);
                if (wet) base = [58, 150, 190];
                else { base = COLORS[kind]; light = Math.min(1.45, 0.72 + 0.09 * y); }
            }
            // Steps: lit from the top left of the sheet.
            const drop = (nu, nv) => (wet ? 0 : Math.sign(y - Math.max(top(nu, nv), Math.ceil(waterLayer) - 1)));
            const north = drop(u, v - 1), west = drop(u - 1, v), south = drop(u, v + 1), east = drop(u + 1, v);
            for (let i = 0; i < PX; i++) {
                for (let j = 0; j < PX; j++) {
                    let f = light;
                    if ((j === 0 && north > 0) || (i === 0 && west > 0)) f *= 1.3;
                    if ((j === PX - 1 && south > 0) || (i === PX - 1 && east > 0)) f *= 0.55;
                    const o = (((v - v0) * PX + j) * w + (u - u0) * PX + i) * 4;
                    d[o] = Math.min(255, base[0] * f);
                    d[o + 1] = Math.min(255, base[1] * f);
                    d[o + 2] = Math.min(255, base[2] * f);
                    d[o + 3] = 255;
                }
            }
        }
    }
    ctx.putImageData(img, 0, 0);

    // A column's pixels start at its low edge, so its centre is half a cell in.
    const px = u => Math.round((u - u0 + 0.5) * PX), pz = v => Math.round((v - v0 + 0.5) * PX);
    const disc = (x, z, r, color) => {
        ctx.fillStyle = color;
        // Row by row rather than arc(), so the edges stay hard pixels.
        for (let dy = -r; dy <= r; dy++) {
            const half = Math.floor(Math.sqrt(r * r + r * 0.8 - dy * dy));
            ctx.fillRect(x - half, z + dy, half * 2 + 1, 1);
        }
    };
    const cellRect = (c, size, color) => {
        const at = turn(c), edge = Math.max(1, Math.round(PX * size));
        ctx.fillStyle = color;
        ctx.fillRect(px(at.u) - (edge >> 1), pz(at.v) - (edge >> 1), edge, edge);
    };
    for (const c of stream || []) cellRect(c, 1, '#3a96be');
    for (const c of trail || []) cellRect(c, 0.2 + 0.55 * c.use, '#a8784a');
    for (const c of mouths || []) {
        cellRect(c, 2, '#e8e4f0');
        cellRect(c, 1.4, '#1c1722');
    }
    // Each canopy chunk as a lit hemisphere: rim, body, highlight to the NW.
    for (const t of domes) {
        const at = turn(t), x = px(at.u), z = pz(at.v), r = Math.max(Math.ceil(PX * 0.65), Math.round(t.r * PX * 0.7));
        disc(x, z, r + 1, '#0f2a18');
        disc(x, z, r, '#2f6b36');
        disc(x - Math.round(r * 0.2), z - Math.round(r * 0.2), Math.round(r * 0.65), '#438a45');
        disc(x - Math.round(r * 0.35), z - Math.round(r * 0.35), Math.max(1, Math.round(r * 0.28)), '#6fb35c');
    }
    // mark shrinks the markers, for when the sheet is zoomed on screen.
    const m = v => Math.max(1, Math.round(v * mark));
    // Where one stage ends and the next begins, with the new one's number.
    for (const line of lines || []) {
        const at = turn({ x: line.x, z: 0 });
        const y = pz(at.v);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        for (let x = 0; x < w; x += PX * 2) ctx.fillRect(x, y, PX, Math.max(1, PX >> 2));
        ctx.font = `bold ${PX * 4}px monospace`;
        ctx.fillStyle = '#201400'; ctx.fillText(line.label, 5, y - 3);
        ctx.fillStyle = '#fff'; ctx.fillText(line.label, 4, y - 4);
    }
    if (pick) {
        const at = turn(pick), x = px(at.u), z = pz(at.v);
        disc(x, z, m(10), '#ffffff');
        disc(x, z, m(8), '#1590d0');
        disc(x, z, m(3), '#ffffff');
    }
    if (target) {
        // Clamped to the sheet, so an off-map target still shows which way.
        const at = turn(target);
        const x = Math.max(9, Math.min(w - 10, px(at.u))), z = Math.max(9, Math.min(h - 10, pz(at.v)));
        disc(x, z, m(9), '#201400');
        disc(x, z, m(7), '#ffd24a');
        disc(x, z, m(4), '#201400');
        disc(x, z, m(2), '#ffd24a');
    }

    // Player: a square with a stub pointing where they face.
    const x = px(me.u), z = pz(me.v);
    const face = turn({ x: Math.sin(player.heading), z: Math.cos(player.heading) });
    const dx = face.u, dz = face.v;
    ctx.fillStyle = '#fff'; ctx.fillRect(x - m(7), z - m(7), m(7) * 2 + 1, m(7) * 2 + 1);
    ctx.fillStyle = '#e02020'; ctx.fillRect(x - m(5), z - m(5), m(5) * 2 + 1, m(5) * 2 + 1);
    for (let s = m(7); s <= m(16); s++) ctx.fillRect(Math.round(x + dx * s) - m(2), Math.round(z + dz * s) - m(2), m(2) * 2 + 1, m(2) * 2 + 1);
    return { u0, v0, px: PX };
}
