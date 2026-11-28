// Top-down pixel map of whatever voxels are loaded: PX x PX pixels per column.
// Colour says what the surface is, brightness how high it is, and a dark or
// light edge marks each step so terraces read as relief. North (-z) is up.

const PX = 6;
const COLORS = { sand: [214, 190, 128], soil: [96, 150, 72], stone: [136, 134, 146], dirt: [146, 106, 70] };
const SEA = [38, 110, 160];

// voxels: Map "x,y,z"; kindOf(key) -> 'sand'|'soil'|'stone'; isBare(key) -> dirt;
// waterLayer: columns topping out below it are under water;
// domes: tree canopy chunks [{x,z,r}], lowest first; target: {x,z} or null;
// player: {x,z,heading} - all in grid units.
export function drawVoxelMap(canvas, { voxels, kindOf, isBare, waterLayer, domes, target, player }) {
    const tops = new Map();
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const key of voxels.keys()) {
        const [x, y, z] = key.split(',').map(Number);
        const col = x + ',' + z;
        const t = tops.get(col);
        if (t === undefined || y > t) tops.set(col, y);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (!tops.size) return;
    const w = (x1 - x0 + 1) * PX, h = (z1 - z0 + 1) * PX;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const top = (x, z) => tops.get(x + ',' + z) ?? -1;

    for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
            const y = top(x, z);
            let base = SEA, light = 1;
            const wet = y < waterLayer;
            if (y >= 0) {
                const key = `${x},${y},${z}`;
                const kind = isBare(key) ? 'dirt' : kindOf(key);
                if (wet) base = [58, 150, 190];
                else { base = COLORS[kind]; light = Math.min(1.45, 0.72 + 0.09 * y); }
            }
            // Steps: lit from the north-west.
            const drop = (nx, nz) => (wet ? 0 : Math.sign(y - Math.max(top(nx, nz), Math.ceil(waterLayer) - 1)));
            const north = drop(x, z - 1), west = drop(x - 1, z), south = drop(x, z + 1), east = drop(x + 1, z);
            for (let i = 0; i < PX; i++) {
                for (let j = 0; j < PX; j++) {
                    let f = light;
                    if ((j === 0 && north > 0) || (i === 0 && west > 0)) f *= 1.3;
                    if ((j === PX - 1 && south > 0) || (i === PX - 1 && east > 0)) f *= 0.55;
                    const o = (((z - z0) * PX + j) * w + (x - x0) * PX + i) * 4;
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
    const px = gx => Math.round((gx - x0 + 0.5) * PX), pz = gz => Math.round((gz - z0 + 0.5) * PX);
    const disc = (x, z, r, color) => {
        ctx.fillStyle = color;
        // Row by row rather than arc(), so the edges stay hard pixels.
        for (let dy = -r; dy <= r; dy++) {
            const half = Math.floor(Math.sqrt(r * r + r * 0.8 - dy * dy));
            ctx.fillRect(x - half, z + dy, half * 2 + 1, 1);
        }
    };
    // Each canopy chunk as a lit hemisphere: rim, body, highlight to the NW.
    for (const t of domes) {
        const x = px(t.x), z = pz(t.z), r = Math.max(4, Math.round(t.r * PX * 0.7));
        disc(x, z, r + 1, '#0f2a18');
        disc(x, z, r, '#2f6b36');
        disc(x - Math.round(r * 0.2), z - Math.round(r * 0.2), Math.round(r * 0.65), '#438a45');
        disc(x - Math.round(r * 0.35), z - Math.round(r * 0.35), Math.max(1, Math.round(r * 0.28)), '#6fb35c');
    }
    if (target) {
        // Clamped to the sheet, so an off-map target still shows which way.
        const x = Math.max(9, Math.min(w - 10, px(target.x))), z = Math.max(9, Math.min(h - 10, pz(target.z)));
        disc(x, z, 9, '#201400');
        disc(x, z, 7, '#ffd24a');
        disc(x, z, 4, '#201400');
        disc(x, z, 2, '#ffd24a');
    }

    // Player: a square with a stub pointing where they face.
    const x = px(player.x), z = pz(player.z);
    const dx = Math.sin(player.heading), dz = Math.cos(player.heading);
    ctx.fillStyle = '#fff'; ctx.fillRect(x - 7, z - 7, 15, 15);
    ctx.fillStyle = '#e02020'; ctx.fillRect(x - 5, z - 5, 11, 11);
    for (let s = 7; s <= 16; s++) ctx.fillRect(Math.round(x + dx * s) - 2, Math.round(z + dz * s) - 2, 5, 5);
}
