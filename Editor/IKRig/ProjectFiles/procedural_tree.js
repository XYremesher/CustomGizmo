// Standalone port of the pure tree-generation code from
// Trees/stylized_procedural_tree_generator.html (no UI, no DOM sliders, no
// localStorage) - for trying that generator's trees inside the actual game
// instead of only the generator's own page. Visual-only experiment: trees
// built here are NOT pushed to collidables, do not get isTreeCollider, and
// have no dig/stump/ragdoll wiring - see CLAUDE.md's "Ragdoll vs trees" notes
// before ever making these solid.
import * as THREE from 'three';

function mulberry32(a) {
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function mergeBufferGeometries(geometries) {
    let totalVerts = 0;
    let totalIndices = 0;
    for (const g of geometries) {
        totalVerts += g.attributes.position.count;
        totalIndices += g.index ? g.index.count : g.attributes.position.count;
    }
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const colors = new Float32Array(totalVerts * 3);
    const indices = new Uint32Array(totalIndices);

    let vOffset = 0;
    let iOffset = 0;
    for (const g of geometries) {
        const pos = g.attributes.position.array;
        const norm = g.attributes.normal.array;
        const uv = g.attributes.uv ? g.attributes.uv.array : null;
        const col = g.attributes.color ? g.attributes.color.array : null;
        const count = g.attributes.position.count;

        positions.set(pos, vOffset * 3);
        normals.set(norm, vOffset * 3);
        if (uv) uvs.set(uv, vOffset * 2);
        if (col) {
            colors.set(col, vOffset * 3);
        } else {
            colors.fill(1, vOffset * 3, (vOffset + count) * 3);
        }

        if (g.index) {
            const idx = g.index.array;
            for (let i = 0; i < idx.length; i++) indices[iOffset + i] = idx[i] + vOffset;
            iOffset += idx.length;
        } else {
            for (let i = 0; i < count; i++) indices[iOffset + i] = i + vOffset;
            iOffset += count;
        }
        vOffset += count;
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
    return merged;
}

function computeStylizedSmoothNormals(geometry, maxAngleDeg = 55, sphericalBlend = 0, centerY = 2.0) {
    const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
    const pos = nonIndexed.attributes.position;
    const triCount = pos.count / 3;
    const cosThreshold = Math.cos(THREE.MathUtils.degToRad(maxAngleDeg));

    const faceNormals = new Array(triCount);
    const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pC = new THREE.Vector3();
    const cb = new THREE.Vector3(), ab = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
        const i = t * 3;
        pA.fromBufferAttribute(pos, i);
        pB.fromBufferAttribute(pos, i + 1);
        pC.fromBufferAttribute(pos, i + 2);
        cb.subVectors(pC, pB);
        ab.subVectors(pA, pB);
        cb.cross(ab).normalize();
        faceNormals[t] = cb.clone();
    }

    const vertMap = new Map();
    for (let v = 0; v < pos.count; v++) {
        const key = `${Math.round(pos.getX(v) * 10000)}_${Math.round(pos.getY(v) * 10000)}_${Math.round(pos.getZ(v) * 10000)}`;
        let list = vertMap.get(key);
        if (!list) { list = []; vertMap.set(key, list); }
        list.push({ vIdx: v, triIdx: Math.floor(v / 3) });
    }

    const normals = new Float32Array(pos.count * 3);
    const sum = new THREE.Vector3();
    const radial = new THREE.Vector3();

    vertMap.forEach(entries => {
        for (let i = 0; i < entries.length; i++) {
            const { vIdx, triIdx } = entries[i];
            const fnA = faceNormals[triIdx];
            sum.copy(fnA);
            for (let j = 0; j < entries.length; j++) {
                if (i === j) continue;
                const fnB = faceNormals[entries[j].triIdx];
                if (fnA.dot(fnB) >= cosThreshold) sum.add(fnB);
            }
            sum.normalize();
            if (sphericalBlend > 0) {
                radial.set(pos.getX(vIdx), (pos.getY(vIdx) - centerY) * 0.85 + 0.4, pos.getZ(vIdx)).normalize();
                sum.lerp(radial, sphericalBlend).normalize();
            }
            normals[vIdx * 3] = sum.x;
            normals[vIdx * 3 + 1] = sum.y;
            normals[vIdx * 3 + 2] = sum.z;
        }
    });

    nonIndexed.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    return nonIndexed;
}

function drawSeamlessLeaf(ctx, x, y, w, h, rot, fillStyle, size, shape = 'round') {
    for (const ox of [-size, 0, size]) {
        const lx = x + ox;
        if (lx < -h * 2 || lx > size + h * 2) continue;
        ctx.save();
        ctx.translate(lx, y);
        ctx.rotate(rot);
        ctx.fillStyle = fillStyle;
        if (shape === 'needle') {
            ctx.translate(0, h * 0.5);
            for (let n = -1; n <= 1; n++) {
                ctx.save();
                ctx.rotate(n * 0.26);
                ctx.beginPath();
                ctx.moveTo(-w * 0.14, 0);
                ctx.lineTo(0, -h * 1.08);
                ctx.lineTo(w * 0.14, 0);
                ctx.closePath();
                ctx.fill();
                ctx.restore();
            }
        } else if (shape === 'long') {
            ctx.beginPath();
            ctx.moveTo(0, h * 0.55);
            ctx.quadraticCurveTo(-w * 0.5, h * 0.1, -w * 0.22, -h * 0.15);
            ctx.quadraticCurveTo(-w * 0.1, -h * 0.45, 0, -h * 0.58);
            ctx.quadraticCurveTo(w * 0.1, -h * 0.45, w * 0.22, -h * 0.15);
            ctx.quadraticCurveTo(w * 0.5, h * 0.1, 0, h * 0.55);
            ctx.fill();
        } else if (shape === 'maple') {
            ctx.beginPath();
            ctx.moveTo(0, h * 0.5);
            ctx.lineTo(-w * 0.22, h * 0.12);
            ctx.lineTo(-w * 0.62, h * 0.1);
            ctx.lineTo(-w * 0.34, -h * 0.1);
            ctx.lineTo(-w * 0.5, -h * 0.48);
            ctx.lineTo(-w * 0.1, -h * 0.22);
            ctx.lineTo(0, -h * 0.58);
            ctx.lineTo(w * 0.1, -h * 0.22);
            ctx.lineTo(w * 0.5, -h * 0.48);
            ctx.lineTo(w * 0.34, -h * 0.1);
            ctx.lineTo(w * 0.62, h * 0.1);
            ctx.lineTo(w * 0.22, h * 0.12);
            ctx.closePath();
            ctx.fill();
        } else {
            ctx.beginPath();
            ctx.moveTo(0, h * 0.52);
            ctx.bezierCurveTo(-w, h * 0.15, -w * 0.85, -h * 0.35, 0, -h * 0.55);
            ctx.bezierCurveTo(w * 0.85, -h * 0.35, w, h * 0.15, 0, h * 0.52);
            ctx.fill();
        }
        ctx.restore();
    }
}

function paintDomeTexture(canvas, texScale = 1.0, fringeGap = 1.0, leafSpin = 1.0, shape = 'round', fringeTilt = 0) {
    const domeSize = canvas.width;
    const dCtx = canvas.getContext('2d');
    const texRand = mulberry32(421);
    dCtx.clearRect(0, 0, domeSize, domeSize);

    const s = Math.max(0.45, Math.min(6.0, texScale));
    const densityMult = Math.min(2.4, Math.max(0.35, 1 / (s * s)));
    const waveFreq = Math.max(4, Math.round(10 / s / 2) * 2);
    const baseLine = 442;

    const baseGrad = dCtx.createLinearGradient(0, 0, 0, baseLine + 12);
    baseGrad.addColorStop(0, '#eef4ef');
    baseGrad.addColorStop(0.68, '#cfdcd3');
    baseGrad.addColorStop(1, '#a7bbb0');
    dCtx.fillStyle = baseGrad;
    dCtx.beginPath();
    dCtx.moveTo(0, 0);
    dCtx.lineTo(domeSize, 0);
    dCtx.lineTo(domeSize, baseLine);
    for (let x = domeSize; x >= 0; x -= 8) {
        const wave = Math.sin((x / domeSize) * Math.PI * waveFreq) * (9 * Math.min(1.5, s))
                   + Math.cos((x / domeSize) * Math.PI * waveFreq * 2) * (4 * Math.min(1.5, s));
        dCtx.lineTo(x, baseLine + wave);
    }
    dCtx.closePath();
    dCtx.fill();

    const layers = [
        { count: Math.round(240 * densityMult), col: '#b3c4b9', wMin: 16 * s, wMax: 28 * s, hMin: 26 * s, hMax: 44 * s, yMax: baseLine - 8 },
        { count: Math.round(280 * densityMult), col: '#d8e6dc', wMin: 14 * s, wMax: 24 * s, hMin: 22 * s, hMax: 38 * s, yMax: baseLine - 12 },
        { count: Math.round(220 * densityMult), col: '#ffffff', wMin: 11 * s, wMax: 20 * s, hMin: 18 * s, hMax: 32 * s, yMax: baseLine - 22 }
    ];
    const poleMargin = Math.max(16, 22 * s);
    layers.forEach(layer => {
        for (let i = 0; i < layer.count; i++) {
            const x = texRand() * domeSize;
            const y = poleMargin + texRand() * (layer.yMax - poleMargin);
            const w = layer.wMin + texRand() * (layer.wMax - layer.wMin);
            const h = layer.hMin + texRand() * (layer.hMax - layer.hMin);
            const rot = (texRand() - 0.5) * 2.2 * leafSpin;
            drawSeamlessLeaf(dCtx, x, y, w, h, rot, layer.col, domeSize, shape);
        }
    });

    const skirtCount = Math.max(6, Math.min(160, Math.round(72 / (s * fringeGap))));
    for (let i = 0; i < skirtCount; i++) {
        const x = (i / skirtCount) * domeSize + (texRand() - 0.5) * 8 * s;
        const waveY = baseLine + Math.sin((x / domeSize) * Math.PI * waveFreq) * (9 * Math.min(1.5, s));
        const w = (15 + texRand() * 11) * s;
        const h = Math.min(62, (28 + texRand() * 22) * s);
        const y = waveY + h * 0.24;
        const rot = fringeTilt + (texRand() - 0.5) * 0.6 * leafSpin + (shape === 'needle' ? Math.PI : 0);
        const shade = i % 3 === 0 ? '#bdd0c3' : (i % 3 === 1 ? '#dce9df' : '#f4faf5');
        drawSeamlessLeaf(dCtx, x, y, w, h, rot, shade, domeSize, shape);
    }
}

function paintSprigTexture(canvas, shape) {
    const N = canvas.width;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, N, N);
    const sprigLeaves = [
        { x: N * 0.36, y: N * 0.62, w: 34, h: 66, rot: -0.78, col: '#bfd1c5' },
        { x: N * 0.64, y: N * 0.60, w: 34, h: 66, rot: 0.75,  col: '#c5d6cb' },
        { x: N * 0.33, y: N * 0.42, w: 36, h: 72, rot: -0.45, col: '#dce9e0' },
        { x: N * 0.67, y: N * 0.41, w: 36, h: 72, rot: 0.48,  col: '#e2efe6' },
        { x: N * 0.5,  y: N * 0.30, w: 40, h: 86, rot: 0.02,  col: '#ffffff' }
    ];
    sprigLeaves.forEach(lf => drawSeamlessLeaf(ctx, lf.x, lf.y, lf.w, lf.h, lf.rot, lf.col, N, shape));
}

function paintLongLeafTexture(canvas) {
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const r = mulberry32(8821);
    const n = 10;
    for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const cy = h * (0.05 + t * 0.92);
        const cx = w * 0.5 + (r() - 0.5) * w * 0.22 * (0.3 + t * 0.7);
        const sc = 1 - t * 0.1;
        const lw = w * 0.56 * sc;
        const lh = (h / n) * 1.5 * sc;
        const rot = (r() - 0.5) * 0.35;
        const shade = i % 2 === 0 ? '#dce9e0' : '#cde3d2';
        drawSeamlessLeaf(ctx, cx, cy, lw, lh, rot, shade, w, 'long');
    }
}

function paintBarkTexture(canvas, kind) {
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d');
    const r = mulberry32(kind.length * 977 + 613);

    if (kind === 'scale') {
        ctx.fillStyle = '#6b6b6b';
        ctx.fillRect(0, 0, w, h);
        const rows = 9;
        for (let row = 0; row < rows; row++) {
            const cy = (row + 0.5) * (h / rows);
            const scaleW = w / (5 + (row % 2));
            const offsetX = (row % 2) * scaleW * 0.5;
            const n = Math.ceil(w / scaleW) + 2;
            for (let i = -1; i <= n; i++) {
                const cx = i * scaleW + offsetX;
                const sw = scaleW * (0.94 + r() * 0.1);
                const sh = (h / rows) * (1.15 + r() * 0.15);
                const bright = Math.round(90 + r() * 50);
                ctx.fillStyle = `rgb(${bright},${bright},${bright})`;
                ctx.beginPath();
                ctx.ellipse(cx, cy, sw * 0.5, sh * 0.5, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = 'rgba(40,40,40,0.55)';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
        }
    } else if (kind === 'ring') {
        ctx.fillStyle = '#9a9a9a';
        ctx.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += 5) {
            ctx.strokeStyle = `rgba(60,60,60,${0.08 + r() * 0.1})`;
            ctx.lineWidth = 1 + r();
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x + (r() - 0.5) * 6, h);
            ctx.stroke();
        }
        const ringCount = 14;
        for (let i = 0; i < ringCount; i++) {
            const y = (i + 0.5) * (h / ringCount) + (r() - 0.5) * 6;
            ctx.strokeStyle = `rgba(55,55,55,${0.55 + r() * 0.25})`;
            ctx.lineWidth = 3 + r() * 3;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y + (r() - 0.5) * 4);
            ctx.stroke();
        }
    } else if (kind === 'smooth') {
        ctx.fillStyle = '#a0a0a0';
        ctx.fillRect(0, 0, w, h);
        const n = 90;
        for (let i = 0; i < n; i++) {
            const x = r() * w, y = r() * h;
            const lw = 10 + r() * 22;
            ctx.strokeStyle = `rgba(40,40,40,${0.2 + r() * 0.28})`;
            ctx.lineWidth = 1.5 + r();
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + lw, y + (r() - 0.5) * 4);
            ctx.stroke();
        }
    } else if (kind === 'groove') {
        ctx.fillStyle = '#787878';
        ctx.fillRect(0, 0, w, h);
        const grooves = 24;
        for (let i = 0; i < grooves; i++) {
            const x0 = (i / grooves) * w + (r() - 0.5) * 6;
            ctx.strokeStyle = `rgba(35,35,35,${0.4 + r() * 0.3})`;
            ctx.lineWidth = 4 + r() * 5;
            ctx.beginPath();
            let cx = x0;
            ctx.moveTo(cx, 0);
            for (let y = 0; y <= h; y += h / 8) {
                cx += (r() - 0.5) * 10;
                ctx.lineTo(cx, y);
            }
            ctx.stroke();
        }
    } else {
        ctx.fillStyle = '#8a8a8a';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 160; i++) {
            const x = r() * w, y = r() * h;
            const bright = Math.round(95 + r() * 50);
            ctx.fillStyle = `rgba(${bright},${bright},${bright},${0.12 + r() * 0.1})`;
            ctx.beginPath();
            ctx.ellipse(x, y, 6 + r() * 14, 4 + r() * 10, r() * Math.PI, 0, Math.PI * 2);
            ctx.fill();
        }
        const cracks = 16;
        for (let i = 0; i < cracks; i++) {
            const x0 = (i / cracks) * w + (r() - 0.5) * 10;
            ctx.strokeStyle = `rgba(32,32,32,${0.4 + r() * 0.3})`;
            ctx.lineWidth = 2 + r() * 3;
            ctx.beginPath();
            let cx = x0;
            ctx.moveTo(cx, 0);
            for (let y = 0; y <= h; y += h / 10) {
                cx += (r() - 0.5) * 14;
                ctx.lineTo(cx, y);
            }
            ctx.stroke();
        }
    }
}

function createBranchLimb(points, radii, radialSegs, baseColor, grassColor, isMainTrunk) {
    const rings = points.length;
    const positions = [];
    const uvs = [];
    const colors = [];
    const indices = [];

    const cBase = new THREE.Color(baseColor);
    const cDark = cBase.clone().multiplyScalar(0.75);
    const cGrass = new THREE.Color(grassColor);
    const up = new THREE.Vector3(0, 1, 0);

    const tangents = [];
    for (let r = 0; r < rings; r++) {
        const tan = new THREE.Vector3();
        if (r < rings - 1) tan.subVectors(points[r + 1], points[r]).normalize();
        else tan.subVectors(points[r], points[r - 1]).normalize();
        tangents.push(tan);
    }

    let normal = new THREE.Vector3().crossVectors(tangents[0], up);
    if (normal.lengthSq() < 0.001) normal.set(1, 0, 0);
    normal.normalize();
    let binormal = new THREE.Vector3().crossVectors(tangents[0], normal).normalize();

    for (let r = 0; r < rings; r++) {
        if (r > 0) {
            const axis = new THREE.Vector3().crossVectors(tangents[r - 1], tangents[r]);
            if (axis.lengthSq() > 1e-10) {
                const angle = Math.acos(THREE.MathUtils.clamp(tangents[r - 1].dot(tangents[r]), -1, 1));
                const q = new THREE.Quaternion().setFromAxisAngle(axis.normalize(), angle);
                normal.applyQuaternion(q);
                binormal.applyQuaternion(q);
            }
        }

        const p = points[r];
        const rad = radii[r];
        const t = r / (rings - 1);

        for (let s = 0; s <= radialSegs; s++) {
            const u = s / radialSegs;
            const theta = u * Math.PI * 2;
            const flute = isMainTrunk ? (1 + Math.sin(theta * 5) * 0.08 * (1 - t)) : 1;
            const cos = Math.cos(theta) * rad * flute;
            const sin = Math.sin(theta) * rad * flute;

            const vx = p.x + normal.x * cos + binormal.x * sin;
            const vy = p.y + normal.y * cos + binormal.y * sin;
            const vz = p.z + normal.z * cos + binormal.z * sin;

            positions.push(vx, vy, vz);
            uvs.push(u, t);

            const vCol = cBase.clone();
            if (isMainTrunk && t < 0.22) {
                const blend = 1 - (t / 0.22);
                vCol.lerp(cGrass, blend * 0.72);
            } else {
                vCol.lerp(cDark, t * 0.35);
            }
            colors.push(vCol.r, vCol.g, vCol.b);
        }
    }

    const stride = radialSegs + 1;
    for (let r = 0; r < rings - 1; r++) {
        for (let s = 0; s < radialSegs; s++) {
            const a = r * stride + s;
            const b = a + stride;
            const c = a + 1;
            const d = b + 1;
            indices.push(a, c, b);
            indices.push(c, d, b);
        }
    }

    const topPt = points[rings - 1];
    const topCenterIdx = positions.length / 3;
    positions.push(topPt.x, topPt.y, topPt.z);
    uvs.push(0.5, 1.0);
    colors.push(cDark.r, cDark.g, cDark.b);
    const lastRingStart = (rings - 1) * stride;
    for (let s = 0; s < radialSegs; s++) {
        indices.push(lastRingStart + s, lastRingStart + s + 1, topCenterIdx);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function facetSurfaceOutset(wSeg, hSeg, depthFrac) {
    const halfLong = Math.PI / Math.max(3, wSeg);
    const halfLat = (depthFrac * Math.PI) / (2 * Math.max(3, hSeg));
    const sagitta = Math.max(1 - Math.cos(halfLong), 1 - Math.cos(halfLat));
    return 1.01 + sagitta * 1.15;
}

function createStylizedDome(radius, squashY, depthFrac, wSeg, hSeg, colTop, colBot, rand, skirt = true, holeFrac = 0, uRepeat = 3.0) {
    const phiLen = Math.PI * depthFrac;
    const phiStart = Math.PI * Math.min(holeFrac, depthFrac * 0.98);
    const rows = Math.max(2, Math.round(hSeg * (1 - phiStart / phiLen)));
    const geo = new THREE.SphereGeometry(radius, wSeg, rows, 0, Math.PI * 2, phiStart, phiLen - phiStart);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const colors = new Float32Array(pos.count * 3);

    const cTop = new THREE.Color(colTop);
    const cBot = new THREE.Color(colBot);
    const tmp = new THREE.Color();

    const minY = radius * Math.cos(phiLen);
    const maxY = radius;
    const noisePhase = rand() * 6;

    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);

        const ny = Math.max(0, Math.min(1, (y - minY) / (maxY - minY)));
        const nv = 1 - Math.acos(Math.max(-1, Math.min(1, y / radius))) / phiLen;
        const noise = 1 + (Math.sin(x * 3.1 + noisePhase) * Math.cos(z * 3.1) * 0.08 * (1 - ny * 0.5));
        x *= noise;
        z *= noise;

        if (skirt && ny < 0.32) {
            const skirtT = (0.32 - ny) / 0.32;
            const flare = 1 + skirtT * 0.24;
            x *= flare;
            z *= flare;
        }

        y *= squashY;

        if (skirt && ny < 0.16) {
            y -= Math.sin(Math.atan2(z, x) * 6) * 0.07 * radius;
        }

        pos.setXYZ(i, x, y, z);

        const u = uv.getX(i);
        uv.setXY(i, u * uRepeat, nv);

        const shade = Math.pow(ny, 0.72);
        tmp.copy(cBot).lerp(cTop, shade);
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
}

function createLongLeafGeometry() {
    const geo = new THREE.PlaneGeometry(0.4, 2.4);
    geo.translate(0, 1.08, 0);
    return geo;
}

function createPalmFrondGeometry() {
    const segsY = 7;
    const geo = new THREE.PlaneGeometry(0.95, 1.8, 2, segsY);
    geo.translate(0, 0.9, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const t = y / 1.8;
        const archZ = t * 1.15;
        const droopY = y - Math.pow(t, 2.2) * 0.75;
        const vFoldZ = -Math.abs(x) * 0.18;
        pos.setXYZ(i, x, droopY, archZ + vFoldZ);
    }
    geo.computeVertexNormals();
    return geo;
}

// ---- Constants mirrored from the generator ----
const TRUNK_BASE_FLARE = 1.38;
const GRASS_CLEARANCE_MARGIN = 0.4;
const TWIG_BASE_SIZE = 0.6;
const FROND_BASE_SIZE = 2.0;
const LEAF_SHAPES = ['round', 'long', 'needle', 'maple'];
const LEAF_SHAPE_BY_PRESET = { oak: 'round', sakura: 'round', willow: 'long', pine: 'needle', autumn: 'maple' };
const BARK_KINDS = ['furrow', 'scale', 'smooth', 'ring', 'groove'];
const BARK_KIND_BY_PRESET = { oak: 'furrow', pine: 'scale', sakura: 'smooth', palm: 'ring', willow: 'groove', autumn: 'furrow' };

export const TREE_PRESETS = {
    oak:    { seed: 652, foliageMode: 'blob',   height: 3.3, radius: 0.30, bend: 0.44, branches: 2, blobs: 3, canopyScale: 1.30, squash: 0.83, domeDepth: 0.72, domeLift: 0,     domeBottom: 0,    domeBranchPull: 1,    dome2Depth: 0.22, dome2Bottom: 0,    dome2Scale: 1.02, dome2Hollow: 0.80, dome2TexScale: 2.3, dome2FringeGap: 3.3, dome2FringeTilt: 0.9,  dome2Shadow: false, texScale: 1.0, fringeGap: 3.0, fringeTilt: 0.0,  leafRot: 0.2, leafDistrib: 0.0, leafCards: 75,  cardScale: 0.67, twigCards: 0,  twigScale: 1.00, colorTop: '#5aa469', colorBottom: '#245943', colorTrunk: '#6b3e2e' },
    pine:   { seed: 651, foliageMode: 'hybrid', height: 5.2, radius: 0.32, bend: 0.53, branches: 3, blobs: 3, canopyScale: 1.40, squash: 1.02, domeDepth: 0.62, domeLift: -0.2,  domeBottom: 0.35, domeBranchPull: 0.1,  dome2Depth: 0.58, dome2Bottom: 0.8,  dome2Scale: 1.09, dome2Hollow: 0.35, dome2TexScale: 1.3, dome2FringeGap: 1.4, dome2FringeTilt: 0.0,  dome2Shadow: true,  texScale: 2.0, fringeGap: 1.5, fringeTilt: 0.1,  leafRot: 0.7, leafDistrib: 1.0, leafCards: 40,  cardScale: 0.79, twigCards: 0,  twigScale: 0.52, colorTop: '#3d8259', colorBottom: '#193d2e', colorTrunk: '#523224' },
    sakura: { seed: 455, foliageMode: 'blob',   height: 2.9, radius: 0.22, bend: 0.2,  branches: 5, blobs: 2, canopyScale: 1.43, squash: 0.54, domeDepth: 0.76, domeLift: -0.3,  domeBottom: 0.2,  domeBranchPull: 1,    dome2Depth: 0.54, dome2Bottom: 0.8,  dome2Scale: 1.04, dome2Hollow: 0.45, dome2TexScale: 2.1, dome2FringeGap: 4.4, dome2FringeTilt: 0.0,  dome2Shadow: true,  texScale: 1.0, fringeGap: 3.0, fringeTilt: -0.2, leafRot: 1.2, leafDistrib: 0.0, leafCards: 140, cardScale: 0.57, twigCards: 0,  twigScale: 0.60, colorTop: '#f48fb1', colorBottom: '#ad3b67', colorTrunk: '#4e3636' },
    // palm's branches:2 is dead data - foliageMode 'cards' always forces branchCount to 0
    // in buildProceduralTree below (palms are a bare trunk + frond cards, not limbs).
    // Kaan: "palmiyeler ... çok uzun olmasınlar" - was 7.5, far taller than
    // every other preset (pine, the next tallest, is 5.2); dropped to be in
    // the same range as the rest.
    palm:   { seed: 403, foliageMode: 'cards',  height: 4.8, radius: 0.30, bend: 0.55, branches: 2, blobs: 5, canopyScale: 1.55, squash: 0.65, domeDepth: 0.76, domeLift: 0,     domeBottom: 0,    domeBranchPull: 0.65, dome2Depth: 0,    dome2Bottom: 0.8,  dome2Scale: 1.06, dome2Hollow: 0.90, dome2TexScale: 1.0, dome2FringeGap: 1.0, dome2FringeTilt: 0.0,  dome2Shadow: true,  texScale: 1.0, fringeGap: 1.0, fringeTilt: 0.0,  leafRot: 0.9, leafDistrib: 0.0, leafCards: 15,  cardScale: 0.31, twigCards: 8,  twigScale: 0.78, colorTop: '#6ab04c', colorBottom: '#2d5a27', colorTrunk: '#7c583c' },
    willow: { seed: 969, foliageMode: 'hybrid', height: 5,   radius: 0.37, bend: 0.31, branches: 2, blobs: 6, canopyScale: 1.40, squash: 0.87, domeDepth: 0.92, domeLift: -0.6,  domeBottom: 0.65, domeBranchPull: 1,    dome2Depth: 0.92, dome2Bottom: 1.45, dome2Scale: 1.00, dome2Hollow: 0.60, dome2TexScale: 2.5, dome2FringeGap: 2.7, dome2FringeTilt: -0.1, dome2Shadow: true,  texScale: 1.2, fringeGap: 1.9, fringeTilt: 0.0,  leafRot: 2.5, leafDistrib: 0.0, leafCards: 50,  cardScale: 0.85, twigCards: 80, twigScale: 1.00, colorTop: '#78b159', colorBottom: '#356634', colorTrunk: '#5c4433' },
    autumn: { seed: 962, foliageMode: 'blob',   height: 4.5, radius: 0.28, bend: 0.17, branches: 2, blobs: 4, canopyScale: 2.15, squash: 0.96, domeDepth: 0.88, domeLift: -1.5,  domeBottom: 0.55, domeBranchPull: 0.65, dome2Depth: 0.92, dome2Bottom: 1.3,  dome2Scale: 1.02, dome2Hollow: 0.30, dome2TexScale: 1.7, dome2FringeGap: 3.1, dome2FringeTilt: 0.0,  dome2Shadow: true,  texScale: 2.2, fringeGap: 1.6, fringeTilt: 1.5,  leafRot: 1.1, leafDistrib: 0.0, leafCards: 140, cardScale: 1.19, twigCards: 0,  twigScale: 0.51, colorTop: '#e67e22', colorBottom: '#8e2818', colorTrunk: '#593728' }
};

const DEFAULTS = { detail: 1, wind: 0.45, wireframe: false };

// Real per-vertex wind shader for foliage, lifted from game_js.js's own grass-wind
// onBeforeCompile hook (same dot()-based world phase, same instance-rotation undo)
// rather than reinvented - requested as "shader hareketi", as opposed to the
// standalone generator's own whole-group rigid rotation sway. Trunks are NOT
// swayed (bark material never gets this hook) - only foliage.
//
// Two geometry cases, both handled like grass's own two branches:
//  - dome/frond/longLeaf meshes are plain (non-instanced) Meshes whose vertices
//    already carry WORLD-style height above the trunk base baked straight in
//    (dGeo.translate(cx, cy, cz) etc. below), so position.y alone is the sway
//    weight and the #else branch (no instancing) applies.
//  - the surface leaf cards (sprigMaterialByShape, surfaceLeafGeo), the long
//    leaves and the palm fronds are all InstancedMesh - EACH instance carries
//    its own random rotation on the dome/branch surface, so pushing
//    transformed.x/z directly would send every card fluttering a different
//    way once instanceMatrix rotates it back. The #ifdef USE_INSTANCING
//    branch undoes that per-instance turn via the same dot-product projection
//    grass uses for its own per-tuft cards, so every card flutters toward the
//    SAME world direction regardless of its own spin.
//
// Kaan: "kubbeyle yaprak kıpırtısı iç içe geçmeye sebep oluyor beraber aynı
// etkiyi almalılar" - a card and the patch of dome it sits on were NOT
// getting the same effect, for two separate reasons, both fixed below:
//  1. WEIGHT: surfaceLeafGeo is a plain, CENTERED PlaneGeometry(1,1)
//     (-0.5..0.5), so `position.y` (the quad's own local vertex offset) is
//     nowhere close to the leaf's actual height on the tree - a leaf dummy-
//     placed near the TOP of a 5m pine and one near the bottom both read
//     "roughly up to 0.5" and swayed by nearly the same amount, while the
//     dome surface right under them swings a lot less near its base than
//     near its crown. `instanceMatrix[3]` is the baked instance translation
//     (dummy.position before scale/rotation), which for every one of these
//     InstancedMeshes (surfaceInstanced, longLeafInstanced, twigInstanced)
//     IS that true local height above the trunk base - the same quantity
//     the dome's own vertex.y already is. Reading it from there instead
//     makes every instanced type use the exact same strength as the domes,
//     scaled by the exact same real height, so they move together.
//  2. PHASE: the noise phase is sampled from world XZ so neighbouring trees
//     (and, within one tree, neighbouring blobs) don't all sway in lockstep.
//     The dome correctly uses `modelMatrix[3].xz` - the mesh's true world
//     position. The leaf-card branch used `instanceMatrix[3].xz` alone, which
//     is the instance's position BEFORE the tree group's own world transform
//     - correct only for a tree sitting exactly at the world origin. Once
//     trees are scattered across a level (game_js.js's clump placement:
//     arbitrary x/z, random Y rotation, random uniform scale), that left
//     each tree's leaf cards swaying with an essentially random phase offset
//     from its own dome - sometimes swinging the opposite way at the same
//     instant, which is exactly what reads as cards poking through the dome.
//     `modelMatrix * instanceMatrix[3]` is the instance's correct world
//     position (instanceMatrix[3] is already a proper affine translation,
//     i.e. instanceMatrix * vec4(0,0,0,1)), bringing it back in sync with
//     the dome's own phase.
const _treeWindUniforms = {
    uTreeWindOn: { value: 1 },
    uTreeWindStrength: { value: 0.012 },
    uTreeWindScale: { value: 0.1 },
    uTreeWindTime: { value: 0 },
};
function applyTreeWind(mat) {
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTreeWindOn = _treeWindUniforms.uTreeWindOn;
        shader.uniforms.uTreeWindStrength = _treeWindUniforms.uTreeWindStrength;
        shader.uniforms.uTreeWindScale = _treeWindUniforms.uTreeWindScale;
        shader.uniforms.uTreeWindTime = _treeWindUniforms.uTreeWindTime;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
                uniform float uTreeWindOn;
                uniform float uTreeWindStrength;
                uniform float uTreeWindScale;
                uniform float uTreeWindTime;`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
                if (uTreeWindOn > 0.5) {
                    #ifdef USE_INSTANCING
                        vec2 _twWorld = (modelMatrix * instanceMatrix[3]).xz;
                        float _twHeight = instanceMatrix[3].y;
                    #else
                        vec2 _twWorld = modelMatrix[3].xz;
                        float _twHeight = position.y;
                    #endif
                    float _twPhase = dot(_twWorld, vec2(uTreeWindScale, uTreeWindScale * 0.7)) + uTreeWindTime;
                    float _twNoise = sin(_twPhase) * 0.6 + sin(_twPhase * 1.7 + 1.3) * 0.4;
                    // abs(): dome/frond/card baked height is already >=0 above
                    // the trunk base, but kept as abs() rather than max(.,0.)
                    // in case any future geometry carries a small negative dip.
                    float _twWeight = abs(_twHeight) * uTreeWindStrength;
                    #ifdef USE_INSTANCING
                        vec3 _twX = instanceMatrix[0].xyz, _twZ = instanceMatrix[2].xyz;
                        vec3 _twPush = vec3(1.0, 0.0, 0.6) * _twNoise * _twWeight * length(instanceMatrix[1].xyz);
                        transformed.x += dot(_twX, _twPush) / max(dot(_twX, _twX), 1e-6);
                        transformed.z += dot(_twZ, _twPush) / max(dot(_twZ, _twZ), 1e-6);
                    #else
                        transformed.x += _twNoise * _twWeight;
                        transformed.z += _twNoise * _twWeight * 0.6;
                    #endif
                }`);
        // Cancels DoubleSide's automatic backface normal flip - same fix as
        // grassMats' own onBeforeCompile and the real Tree.glb canopy's 'leave'/
        // 'TreeLeaveBunch' material. Without it, every one of these DoubleSide
        // dome/card/frond meshes lights its FRONT and BACK faces as if each were
        // its own separately-lit surface: whichever side of a curved dome or
        // card faces away from the camera gets its normal flipped back toward
        // the camera and comes out shaded like it's lit from the opposite way
        // it actually is - "tersten görününce yanlış" - patchy, reads as if the
        // whole canopy were lit from underneath on one side. None of these
        // materials use a normal map, so the plain one-line replacement (no
        // tbn/getTangentFrame rebuild) is enough.
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <normal_fragment_begin>',
            'vec3 normal = normalize( vNormal );'
        );
    };
    // onBeforeCompile is not part of three's program cache key - see grass's own
    // 'grass-wind' key, which exists for exactly this reason (its comment calls
    // out this very tree-leaf "shape" as the collision risk). Without this, one
    // of these tree foliage materials could get cached against a differently-
    // hooked (or unhooked) material elsewhere that happens to share the same
    // map+vertexColors+alphaTest+DoubleSide "shape", silently dropping the sway.
    // Shared by both strength variants - the strength VALUE is bound per-material
    // via shader.uniforms above, not baked into this compiled program's source.
    mat.customProgramCacheKey = () => 'tree-wind';
}
// Called from the game's own animate() loop with clock.elapsedTime, exactly like
// _grassWindUniforms.uGrassWindTime - keeps every already-compiled tree material
// in sync since shader.uniforms.X above links the SAME object, not a copy.
export function updateProceduralTreeWind(elapsedTime, speed = 0.8) {
    _treeWindUniforms.uTreeWindTime.value = elapsedTime * speed;
}

// Lazily built once (textures + materials are shared across every tree instance,
// exactly like the generator's own page-load-time setup) and cached here.
let assets = null;
function getAssets() {
    if (assets) return assets;

    // texScale/fringeGap/fringeTilt/leafRot genuinely change the PAINTED pattern
    // (dot density, fringe trim gap, its tilt, the leaf-sprite spin inside it) -
    // unlike color, which is per-vertex and can share one neutral texture across
    // a whole leaf "shape". Baking these per SHAPE instead of per PRESET (as a
    // first pass did) silently dropped every preset's own tuned texScale/
    // fringeGap/dome2* values in favor of one shared generic pattern - matches
    // the generator's own repaintDomeTexture(which) call signature exactly:
    // dome1 -> paintDomeTexture(canvas, texScale, fringeGap, leafRot, shape, fringeTilt)
    // dome2 -> paintDomeTexture(canvas, texScale*dome2TexScale, dome2FringeGap, leafRot, shape, dome2FringeTilt)
    const domeTexByPreset = {};
    const dome2TexByPreset = {};
    Object.keys(TREE_PRESETS).forEach(presetName => {
        const p = TREE_PRESETS[presetName];
        if (p.foliageMode === 'cards') return; // palm: no dome mesh is ever built for it
        const shape = LEAF_SHAPE_BY_PRESET[presetName] || 'round';

        const canvas1 = document.createElement('canvas');
        canvas1.width = 512; canvas1.height = 512;
        paintDomeTexture(canvas1, p.texScale, p.fringeGap, p.leafRot, shape, p.fringeTilt);
        const tex1 = new THREE.CanvasTexture(canvas1);
        tex1.wrapS = THREE.RepeatWrapping;
        tex1.wrapT = THREE.ClampToEdgeWrapping;
        domeTexByPreset[presetName] = { canvas: canvas1, tex: tex1 };

        const canvas2 = document.createElement('canvas');
        canvas2.width = 512; canvas2.height = 512;
        paintDomeTexture(canvas2, p.texScale * p.dome2TexScale, p.dome2FringeGap, p.leafRot, shape, p.dome2FringeTilt);
        const tex2 = new THREE.CanvasTexture(canvas2);
        tex2.wrapS = THREE.RepeatWrapping;
        tex2.wrapT = THREE.ClampToEdgeWrapping;
        dome2TexByPreset[presetName] = { canvas: canvas2, tex: tex2 };
    });

    const sprigTexByShape = {};
    LEAF_SHAPES.forEach(shape => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        paintSprigTexture(canvas, shape);
        sprigTexByShape[shape] = { canvas, tex: new THREE.CanvasTexture(canvas) };
    });

    const longLeafCanvas = document.createElement('canvas');
    longLeafCanvas.width = 160;
    longLeafCanvas.height = 320;
    paintLongLeafTexture(longLeafCanvas);
    const longLeafTex = new THREE.CanvasTexture(longLeafCanvas);

    const barkTexByKind = {};
    BARK_KINDS.forEach(kind => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        paintBarkTexture(canvas, kind);
        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(3, 4);
        barkTexByKind[kind] = { canvas, tex };
    });

    const frondCanvas = document.createElement('canvas');
    frondCanvas.width = 256;
    frondCanvas.height = 512;
    const fCtx = frondCanvas.getContext('2d');
    fCtx.clearRect(0, 0, 256, 512);
    fCtx.strokeStyle = '#d4e8c1';
    fCtx.lineWidth = 6;
    fCtx.beginPath();
    fCtx.moveTo(128, 508);
    fCtx.lineTo(128, 16);
    fCtx.stroke();
    const pairs = 20;
    for (let i = 0; i < pairs; i++) {
        const t = i / (pairs - 1);
        const y = 485 - t * 455;
        const span = Math.sin(Math.pow(t, 0.72) * Math.PI) * 116 + 14;
        const droop = (1 - t) * 28;
        fCtx.fillStyle = i % 2 === 0 ? '#ffffff' : '#e6f5ea';
        fCtx.beginPath();
        fCtx.moveTo(128, y);
        fCtx.quadraticCurveTo(128 - span * 0.55, y - 10, 128 - span, y + droop);
        fCtx.quadraticCurveTo(128 - span * 0.55, y + 6, 128, y + 9);
        fCtx.fill();
        fCtx.beginPath();
        fCtx.moveTo(128, y);
        fCtx.quadraticCurveTo(128 + span * 0.55, y - 10, 128 + span, y + droop);
        fCtx.quadraticCurveTo(128 + span * 0.55, y + 6, 128, y + 9);
        fCtx.fill();
    }
    const frondTex = new THREE.CanvasTexture(frondCanvas);

    const trunkMaterialByKind = {};
    BARK_KINDS.forEach(kind => {
        trunkMaterialByKind[kind] = new THREE.MeshLambertMaterial({
            map: barkTexByKind[kind].tex, vertexColors: true, wireframe: false
        });
    });
    const foliageMaterialByPreset = {};
    const foliage2MaterialByPreset = {};
    const sprigMaterialByShape = {};
    Object.keys(domeTexByPreset).forEach(presetName => {
        foliageMaterialByPreset[presetName] = new THREE.MeshLambertMaterial({
            map: domeTexByPreset[presetName].tex, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, wireframe: false
        });
        foliage2MaterialByPreset[presetName] = new THREE.MeshLambertMaterial({
            map: dome2TexByPreset[presetName].tex, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, wireframe: false
        });
        applyTreeWind(foliageMaterialByPreset[presetName]);
        applyTreeWind(foliage2MaterialByPreset[presetName]);
    });
    LEAF_SHAPES.forEach(shape => {
        sprigMaterialByShape[shape] = new THREE.MeshLambertMaterial({
            map: sprigTexByShape[shape].tex, alphaTest: 0.45, side: THREE.DoubleSide, wireframe: false
        });
        applyTreeWind(sprigMaterialByShape[shape]);
    });
    const longLeafMaterial = new THREE.MeshLambertMaterial({ map: longLeafTex, alphaTest: 0.42, side: THREE.DoubleSide, wireframe: false });
    const palmFrondMaterial = new THREE.MeshLambertMaterial({ map: frondTex, alphaTest: 0.42, side: THREE.DoubleSide, wireframe: false });
    applyTreeWind(longLeafMaterial);
    applyTreeWind(palmFrondMaterial);

    assets = {
        trunkMaterialByKind, foliageMaterialByPreset, foliage2MaterialByPreset, sprigMaterialByShape,
        longLeafMaterial, palmFrondMaterial,
        longLeafGeo: createLongLeafGeometry(),
        palmFrondGeo: createPalmFrondGeometry(),
        surfaceLeafGeo: new THREE.PlaneGeometry(1, 1)
    };
    return assets;
}

export function trunkFootprintRadius(cfg) {
    return cfg.radius * TRUNK_BASE_FLARE + GRASS_CLEARANCE_MARGIN;
}

// presetName: one of TREE_PRESETS' keys. overrides: optional partial cfg (e.g. { seed }).
// seedOffset: lets several independent trees share one base seed without matching shapes.
export function buildProceduralTree(presetName, overrides = {}, seedOffset = 0) {
    const basePreset = TREE_PRESETS[presetName] || TREE_PRESETS.oak;
    const cfg = Object.assign({}, DEFAULTS, basePreset, { preset: presetName }, overrides);
    const a = getAssets();
    const { trunkMaterialByKind, foliageMaterialByPreset, foliage2MaterialByPreset, sprigMaterialByShape,
        longLeafMaterial, palmFrondMaterial, longLeafGeo, palmFrondGeo, surfaceLeafGeo } = a;

    const rand = mulberry32(cfg.seed + seedOffset);
    const group = new THREE.Group();

    const radialSegs = cfg.detail === 0 ? 6 : (cfg.detail === 1 ? 8 : 12);
    const domeW = cfg.detail === 0 ? 8 : (cfg.detail === 1 ? 12 : 16);
    const domeH = cfg.detail === 0 ? 6 : (cfg.detail === 1 ? 9 : 13);

    const trunkGeos = [];
    const mainRings = 9;
    const mainPts = [];
    const mainRadii = [];
    const bendX = (rand() - 0.5) * cfg.bend * 1.6;
    const bendZ = (rand() - 0.5) * cfg.bend * 1.6;
    const rootFlareAmount = cfg.radius * (TRUNK_BASE_FLARE - 1);

    for (let i = 0; i < mainRings; i++) {
        const t = i / (mainRings - 1);
        const curve = Math.pow(t, 1.6);
        const sinkY = i === 0 ? -cfg.radius * 0.15 : 0;
        mainPts.push(new THREE.Vector3(bendX * curve, t * cfg.height + sinkY, bendZ * curve));
        const flareT = Math.pow(Math.max(0, 1 - t / 0.22), 2);
        mainRadii.push(Math.max(0.05, cfg.radius * (1 - t * 0.62) + rootFlareAmount * flareT));
    }
    trunkGeos.push(createBranchLimb(mainPts, mainRadii, radialSegs, cfg.colorTrunk, '#6d9452', true));

    const topTrunk = mainPts[mainPts.length - 1];
    const branchTips = [{ pos: topTrunk.clone(), dir: new THREE.Vector3(bendX * 0.25, 1, bendZ * 0.25).normalize() }];
    const twigAnchors = [{ pos: topTrunk.clone() }];

    const maxBranchSpread = cfg.blobs === 1 ? cfg.canopyScale * 0.34 : cfg.canopyScale * 0.72;
    const branchHeightFactor = cfg.blobs === 1 ? 0.40 : 0.58;

    const branchCount = cfg.foliageMode === 'cards' ? 0 : cfg.branches;
    for (let b = 0; b < branchCount; b++) {
        const startT = 0.46 + (b / Math.max(1, cfg.branches)) * 0.34;
        const idx = Math.min(mainRings - 2, Math.floor(startT * (mainRings - 1)));
        const startPt = mainPts[idx].clone().lerp(mainPts[idx + 1], 0.5);

        const angle = (b / Math.max(1, cfg.branches)) * Math.PI * 2 + (rand() - 0.5) * 0.65;
        const rawLen = cfg.height * (0.34 + rand() * 0.16) * branchHeightFactor;
        const dir = new THREE.Vector3(
            Math.cos(angle) * (cfg.blobs === 1 ? 0.52 : 0.85),
            cfg.preset === 'willow' ? 0.45 : (cfg.blobs === 1 ? 1.15 : 0.72 + rand() * 0.3),
            Math.sin(angle) * (cfg.blobs === 1 ? 0.52 : 0.85)
        ).normalize();

        const midPt = startPt.clone().addScaledVector(dir, rawLen * 0.52);
        const endPt = startPt.clone().addScaledVector(dir, rawLen);

        const horizDist = Math.hypot(endPt.x - topTrunk.x, endPt.z - topTrunk.z);
        if (horizDist > maxBranchSpread) {
            const ratio = maxBranchSpread / horizDist;
            endPt.x = topTrunk.x + (endPt.x - topTrunk.x) * ratio;
            endPt.z = topTrunk.z + (endPt.z - topTrunk.z) * ratio;
            midPt.lerpVectors(startPt, endPt, 0.5);
        }

        const bRad = cfg.radius * 0.42;
        trunkGeos.push(createBranchLimb([startPt, midPt, endPt], [bRad, bRad * 0.65, bRad * 0.30],
            Math.max(5, radialSegs - 2), cfg.colorTrunk, '#6d9452', false));

        branchTips.push({ pos: endPt.clone(), dir: dir.clone() });
        twigAnchors.push({ pos: midPt.clone() });
        twigAnchors.push({ pos: endPt.clone() });
    }

    const rawTrunkGeo = mergeBufferGeometries(trunkGeos);
    const mergedTrunkGeo = computeStylizedSmoothNormals(rawTrunkGeo, 55, 0);
    const barkKind = BARK_KIND_BY_PRESET[cfg.preset] || 'furrow';
    const trunkMesh = new THREE.Mesh(mergedTrunkGeo, trunkMaterialByKind[barkKind]);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    // Kaan: "climb için gereken teçhizatı da eski ağaçlarla kurabilir misin?
    // gövde kubbe yaprak biliyor o hep" - named so game_js.js's placement
    // code can tag just this mesh collidable/climbable the same way it
    // tags the real Tree.glb's own trunk ('TreeBody'), leaving the dome/
    // leaf-card/frond meshes purely cosmetic exactly like the old tree's
    // own 'leave' material.
    trunkMesh.name = 'ProcTreeTrunk';
    group.add(trunkMesh);

    const useDomes = cfg.foliageMode !== 'cards';
    const domeGeos = [];
    const domeData = [];

    const domeLift = cfg.domeLift || 0;
    const domeBottom = cfg.domeBottom || 0;
    const domeDepthEff = Math.max(0.08, cfg.domeDepth * (1 - domeBottom * 0.55));
    const domeHEff = Math.max(3, Math.round(domeH * (domeDepthEff / cfg.domeDepth)));

    const useDome2 = (cfg.dome2Depth || 0) > 0;
    const dome2DepthEff = useDome2 ? Math.max(0.08, cfg.dome2Depth * (1 - (cfg.dome2Bottom || 0) * 0.55)) : 0;
    const dome2HEff = Math.max(3, Math.round(domeH * (dome2DepthEff / cfg.domeDepth)));
    let dome2BotCol = null;
    if (useDome2) {
        const cosMain = Math.cos(Math.PI * domeDepthEff);
        const nyRim = Math.max(0, Math.min(1, (Math.cos(Math.PI * dome2DepthEff) - cosMain) / (1 - cosMain)));
        dome2BotCol = new THREE.Color(cfg.colorBottom).lerp(new THREE.Color(cfg.colorTop), Math.pow(nyRim, 0.72));
    }
    const dome2Geos = [];

    const dome1HoleFrac = useDome2 ? dome2DepthEff * (cfg.dome2Hollow || 0) : 0;
    const dome1Covered = dome1HoleFrac >= domeDepthEff * 0.98;

    if (useDomes) {
        for (let i = 0; i < cfg.blobs; i++) {
            let cx, cy, cz, r;
            if (cfg.preset === 'pine') {
                const t = i / Math.max(1, cfg.blobs - 1);
                r = cfg.canopyScale * (1.12 - t * 0.72);
                const trIdx = Math.min(mainPts.length - 1, Math.floor((0.35 + t * 0.65) * (mainPts.length - 1)));
                const refPt = mainPts[trIdx];
                let pullX = refPt.x, pullZ = refPt.z, pullY = null;
                const pull = cfg.domeBranchPull || 0;
                if (pull > 0 && branchTips.length > 1) {
                    const tip = branchTips[1 + (i % (branchTips.length - 1))];
                    pullX = refPt.x * (1 - pull) + tip.pos.x * pull;
                    pullZ = refPt.z * (1 - pull) + tip.pos.z * pull;
                    pullY = tip.pos.y;
                }
                cx = pullX + (rand() - 0.5) * 0.14;
                cy = cfg.height * (0.36 + t * 0.68);
                if (pullY !== null) cy = cy * (1 - pull) + pullY * pull;
                cz = pullZ + (rand() - 0.5) * 0.14;
            } else if (i === 0) {
                r = cfg.canopyScale * (cfg.blobs === 1 ? 1.15 : 0.92);
                cx = topTrunk.x;
                cy = topTrunk.y + r * 0.25 * cfg.squash;
                cz = topTrunk.z;
            } else {
                const tip = branchTips.length > 1
                    ? branchTips[1 + ((i - 1) % (branchTips.length - 1))]
                    : branchTips[0];
                const ang = ((i - 1) / Math.max(1, cfg.blobs - 1)) * Math.PI * 2 + rand() * 0.5;
                const dist = cfg.canopyScale * (0.38 + rand() * 0.22);
                r = cfg.canopyScale * (0.64 + rand() * 0.22);
                const pull = cfg.domeBranchPull;
                cx = tip.pos.x * pull + topTrunk.x * (1 - pull) + Math.cos(ang) * dist * 0.55;
                cy = Math.max(topTrunk.y - 0.1, tip.pos.y + (rand() - 0.3) * 0.25);
                cz = tip.pos.z * pull + topTrunk.z * (1 - pull) + Math.sin(ang) * dist * 0.55;
            }

            cy += domeLift;

            const phaseDraw = rand();
            const domePhase = () => phaseDraw;
            const blobURepeat = Math.max(1.0, Math.min(5.0, 3.0 * (r / Math.max(0.3, cfg.canopyScale))));
            if (!dome1Covered) {
                const dGeo = createStylizedDome(r, cfg.squash, domeDepthEff, domeW, domeHEff, cfg.colorTop, cfg.colorBottom, domePhase, true, dome1HoleFrac, blobURepeat);
                dGeo.translate(cx, cy, cz);
                domeGeos.push(dGeo);
            }
            if (useDome2) {
                const capGeo = createStylizedDome(r * cfg.dome2Scale, cfg.squash, dome2DepthEff, Math.round(domeW * 1.5), dome2HEff, cfg.colorTop, dome2BotCol, domePhase, false, 0, blobURepeat);
                capGeo.translate(cx, cy, cz);
                dome2Geos.push(capGeo);
            }
            domeData.push({ cx, cy, cz, r, squash: cfg.squash });
        }
    }

    const leafShape = LEAF_SHAPE_BY_PRESET[cfg.preset] || 'round';

    let mergedDomeGeo = null;
    if (domeGeos.length > 0) {
        const rawDomeGeo = mergeBufferGeometries(domeGeos);
        mergedDomeGeo = computeStylizedSmoothNormals(rawDomeGeo, 55, 0.22, topTrunk.y);
        const foliageMesh = new THREE.Mesh(mergedDomeGeo, foliageMaterialByPreset[cfg.preset]);
        foliageMesh.castShadow = true;
        foliageMesh.receiveShadow = true;
        // Kaan: "kubbenin üstüne çıkamadım" - the dome is the SOLID blob
        // shape (as opposed to the surface leaf cards, twigs etc., which
        // stay cosmetic), the same role the real Tree.glb's own
        // 'TreeLeaveBunch' canopy chunks play: named so game_js.js's
        // placement code gives it the same collidable/climbable tagging
        // as the trunk.
        foliageMesh.name = 'ProcTreeDome';
        group.add(foliageMesh);
    }

    let mergedDome2Geo = null;
    if (dome2Geos.length > 0) {
        mergedDome2Geo = computeStylizedSmoothNormals(mergeBufferGeometries(dome2Geos), 55, 0.22, topTrunk.y);
        const foliage2Mesh = new THREE.Mesh(mergedDome2Geo, foliage2MaterialByPreset[cfg.preset]);
        foliage2Mesh.castShadow = cfg.dome2Shadow !== false;
        foliage2Mesh.receiveShadow = true;
        foliage2Mesh.name = 'ProcTreeDome';
        group.add(foliage2Mesh);
    }

    const capOutside = (cfg.dome2Scale || 1) >= 1;
    const leafHi1 = Math.min(0.68, domeDepthEff * 0.85);
    const leafLo1 = !useDome2 ? 0 : (capOutside ? dome2DepthEff : dome1HoleFrac);
    const leafHi2 = capOutside ? Math.min(0.68, dome2DepthEff * 0.85)
                               : Math.min(0.68, dome2DepthEff * 0.85, dome1HoleFrac);
    const dome1LeavesShow = !dome1Covered && leafHi1 > leafLo1;

    let surfaceInstanced = null;
    const surfaceRequested = useDomes ? cfg.leafCards : 0;
    const surfaceCount1 = dome1LeavesShow ? surfaceRequested : 0;
    const surfaceCount2 = useDome2 && leafHi2 > 0 ? surfaceRequested : 0;
    const surfaceCount = surfaceCount1 + surfaceCount2;
    if (!dome1LeavesShow) for (let i = 0; i < surfaceRequested * 4; i++) rand();
    if (surfaceCount > 0 && domeData.length > 0) {
        surfaceInstanced = new THREE.InstancedMesh(surfaceLeafGeo, sprigMaterialByShape[leafShape], surfaceCount);
        const dummy = new THREE.Object3D();
        const cTop = new THREE.Color(cfg.colorTop);
        const cBot = new THREE.Color(cfg.colorBottom);
        const leafColor = new THREE.Color();

        const dome1SurfaceOutset = facetSurfaceOutset(domeW, domeHEff, domeDepthEff);
        const dome2SurfaceOutset = facetSurfaceOutset(Math.round(domeW * 1.5), dome2HEff, dome2DepthEff);
        // Kaan: "kubbelerin içte kalan yüzeylerinde yaprak olmasın ya da bu
        // yapraklar yüzeye konsun" - every preset has multiple blobs (oak 3,
        // pine 3, sakura 2, palm 5, willow 6, autumn 4), and they overlap
        // their neighbours by design to read as one lumpy canopy. A leaf
        // placed on blob A's own dome surface can land INSIDE blob B's
        // volume - a facet that's buried in the overlap rather than resting
        // on the canopy's true outer skin. Instead of rejecting those spots
        // (which would just thin out the leaves exactly where the canopy
        // looks fullest), push the candidate further out along its own
        // outward normal and recheck, same idea as the dome-surface outset
        // a few lines up but against every OTHER blob of the same layer
        // rather than against the facet count.
        const clearOfSiblingBlobs = (px, py, pz, dome, radiusMul) => {
            for (const d of domeData) {
                if (d === dome) continue;
                const dx = px - d.cx, dy = (py - d.cy) / dome.squash, dz = pz - d.cz;
                const rad = d.r * radiusMul * 0.97;
                if (dx * dx + dy * dy + dz * dz < rad * rad) return false;
            }
            return true;
        };
        const placeSurfaceLeaf = (idx, dome, radiusMul, lo, hi, rng, outset) => {
            const theta = rng() * Math.PI * 2;
            const r_phi = rng();
            const phi_lo = Math.PI * lo, phi_hi = Math.PI * hi;
            const phi_u = phi_lo + r_phi * (phi_hi - phi_lo);
            const cosLo = Math.cos(phi_lo), cosHi = Math.cos(phi_hi);
            const phi_a = Math.acos(Math.max(-1, Math.min(1, cosLo + r_phi * (cosHi - cosLo))));
            const phi = phi_u + (phi_a - phi_u) * (cfg.leafDistrib || 0);

            const nx = Math.sin(phi) * Math.cos(theta);
            const ny = Math.cos(phi);
            const nz = Math.sin(phi) * Math.sin(theta);

            let rr = dome.r * radiusMul * outset;
            let px = dome.cx + nx * rr;
            let py = dome.cy + ny * rr * dome.squash;
            let pz = dome.cz + nz * rr;
            if (domeData.length > 1) {
                for (let guard = 0; guard < 6 && !clearOfSiblingBlobs(px, py, pz, dome, radiusMul); guard++) {
                    rr *= 1.12;
                    px = dome.cx + nx * rr;
                    py = dome.cy + ny * rr * dome.squash;
                    pz = dome.cz + nz * rr;
                }
            }

            dummy.position.set(px, py, pz);
            dummy.lookAt(px + nx, py + ny * 0.65, pz + nz);
            dummy.rotateZ(rng() * Math.PI);
            dummy.rotateX(0.35);

            const s = cfg.cardScale * (0.75 + rng() * 0.6);
            dummy.scale.set(s, s * 1.25, s);
            dummy.updateMatrix();
            surfaceInstanced.setMatrixAt(idx, dummy.matrix);

            leafColor.copy(cBot).lerp(cTop, Math.max(0.25, 0.55 + ny * 0.45));
            surfaceInstanced.setColorAt(idx, leafColor);
        };

        for (let i = 0; i < surfaceCount1; i++) {
            placeSurfaceLeaf(i, domeData[i % domeData.length], 1, leafLo1, leafHi1, rand, dome1SurfaceOutset);
        }
        const capRand = mulberry32(cfg.seed + seedOffset + 7919);
        for (let i = 0; i < surfaceCount2; i++) {
            placeSurfaceLeaf(surfaceCount1 + i, domeData[i % domeData.length], cfg.dome2Scale, 0, leafHi2, capRand, dome2SurfaceOutset);
        }
        surfaceInstanced.instanceMatrix.needsUpdate = true;
        if (surfaceInstanced.instanceColor) surfaceInstanced.instanceColor.needsUpdate = true;
        group.add(surfaceInstanced);
    }

    let twigInstanced = null;
    let longLeafInstanced = null;
    const isPalm = cfg.preset === 'palm';
    const isWillow = cfg.preset === 'willow';
    const effectiveTwigCount = cfg.foliageMode === 'blob' ? 0 : cfg.twigCards;

    const cTopC = new THREE.Color(cfg.colorTop);
    const cBotC = new THREE.Color(cfg.colorBottom);

    function placeLongLeaf(inst, i, dummy, cardColor) {
        const dome = domeData.length > 0 ? domeData[i % domeData.length] : null;
        const theta = rand() * Math.PI * 2;
        const target = new THREE.Vector3();
        if (dome) {
            const rimR = dome.r * (0.62 + rand() * 0.36);
            const rimYFrac = Math.cos(Math.PI * domeDepthEff) * 0.93;
            target.set(dome.cx + Math.cos(theta) * rimR,
                       dome.cy + dome.r * dome.squash * rimYFrac + (rand() - 0.5) * 0.15,
                       dome.cz + Math.sin(theta) * rimR);
        } else {
            const anchor = twigAnchors[i % twigAnchors.length];
            const radOffset = (0.35 + rand() * 0.75) * cfg.canopyScale;
            target.set(anchor.pos.x + Math.cos(theta) * radOffset, anchor.pos.y - 0.1, anchor.pos.z + Math.sin(theta) * radOffset);
        }

        const s = cfg.twigScale * TWIG_BASE_SIZE * (0.85 + rand() * 0.4);
        dummy.position.copy(target);
        dummy.rotation.set(Math.PI + (rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
        dummy.scale.set(s, s * 1.4, s);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        cardColor.copy(cBotC).lerp(cTopC, 0.45 + rand() * 0.5);
        inst.setColorAt(i, cardColor);
    }

    if (isPalm) {
        if (effectiveTwigCount > 0) {
            twigInstanced = new THREE.InstancedMesh(palmFrondGeo, palmFrondMaterial, effectiveTwigCount);
            const dummy = new THREE.Object3D();
            const cardColor = new THREE.Color();
            for (let i = 0; i < effectiveTwigCount; i++) {
                const ring = i < effectiveTwigCount * 0.6 ? 0 : 1;
                const idxInRing = ring === 0 ? i : i - Math.floor(effectiveTwigCount * 0.6);
                const totalInRing = ring === 0 ? Math.ceil(effectiveTwigCount * 0.6) : Math.floor(effectiveTwigCount * 0.4);
                const theta = (idxInRing / Math.max(1, totalInRing)) * Math.PI * 2 + ring * 0.45 + (rand() - 0.5) * 0.2;

                dummy.position.set(topTrunk.x, topTrunk.y - 0.05, topTrunk.z);
                dummy.rotation.set(0, theta, 0);
                dummy.rotateX(ring === 0 ? (0.35 + rand() * 0.2) : (-0.15 + rand() * 0.2));

                const s = cfg.twigScale * FROND_BASE_SIZE * (0.85 + rand() * 0.35);
                dummy.scale.set(s, s, s);
                dummy.updateMatrix();
                twigInstanced.setMatrixAt(i, dummy.matrix);
                cardColor.copy(cBotC).lerp(cTopC, ring === 0 ? 0.65 : 0.92);
                twigInstanced.setColorAt(i, cardColor);
            }
            twigInstanced.instanceMatrix.needsUpdate = true;
            if (twigInstanced.instanceColor) twigInstanced.instanceColor.needsUpdate = true;
            group.add(twigInstanced);
        }
    } else if (isWillow && effectiveTwigCount > 0) {
        longLeafInstanced = new THREE.InstancedMesh(longLeafGeo, longLeafMaterial, effectiveTwigCount);
        const dummy = new THREE.Object3D();
        const cardColor = new THREE.Color();
        for (let i = 0; i < effectiveTwigCount; i++) placeLongLeaf(longLeafInstanced, i, dummy, cardColor);
        longLeafInstanced.instanceMatrix.needsUpdate = true;
        if (longLeafInstanced.instanceColor) longLeafInstanced.instanceColor.needsUpdate = true;
        group.add(longLeafInstanced);
    }

    const trunkTris = (mergedTrunkGeo.index ? mergedTrunkGeo.index.count : mergedTrunkGeo.attributes.position.count) / 3;
    const geoTris = g => g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0;
    const domeTris = geoTris(mergedDomeGeo) + geoTris(mergedDome2Geo);
    const surfTris = surfaceCount * 2;
    const twigTris = isPalm ? effectiveTwigCount * (palmFrondGeo.index.count / 3)
        : isWillow ? effectiveTwigCount * (longLeafGeo.index.count / 3)
        : 0;
    const totalTris = Math.round(trunkTris + domeTris + surfTris + twigTris);

    return { group, tris: totalTris, windPhase: rand() * Math.PI * 2 };
}
