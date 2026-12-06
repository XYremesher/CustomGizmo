// Standalone port of the pure mushroom-generation code from
// Trees/3d_mantar_olu_turucu.html (no UI, no DOM sliders, no localStorage,
// no export/camera/ground/spore code) - same idea as procedural_tree.js's
// own port of the tree generator. Visual-only forest decoration: mushrooms
// built here are NOT pushed to collidables and get no dig/stump wiring.
//
// Kaan asked for mushrooms in the game ("oyuna ve menüye bi kaç tip mantar
// ekleyeceğiz"), then scoped it down to just Shiitake for now ("şimdilik
// sadece şitakeyi alalım") with more species/tuning to follow later ("ben bu
// generatorde biraz bişeyler yapmamızı istiyorum sonra") - so only
// PRESETS.shiitake is carried over, but the rest of the pipeline (spot
// decals, cap profiles, cluster placement) is ported whole, unchanged, the
// same way procedural_tree.js keeps the full tree pipeline rather than
// hand-picking code paths one preset happens to use. Placed both "öbek"
// (cluster) and "tek tek" (single) - both go through buildMushroomCluster
// below, count 1 being the single case.
import * as THREE from 'three';

function mulberry32(a) {
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Her şapka şekli için doğal küme yerleşim parametreleri (generator's
// CAP_CLUSTER_DEFAULTS) - geniş şapkalar büyük mantardan daha uzaklaşır,
// uzun/dar şekiller merkezden dışa doğru eğilerek şapka çakışmasını önler.
const CAP_CLUSTER_DEFAULTS = {
    dome:   { clusterSpread: 1.25, clusterOutward: 0.65, clusterSubScale: 0.62 },
    bell:   { clusterSpread: 1.05, clusterOutward: 0.82, clusterSubScale: 0.65 },
    flat:   { clusterSpread: 1.58, clusterOutward: 0.72, clusterSubScale: 0.58 },
    funnel: { clusterSpread: 1.42, clusterOutward: 0.88, clusterSubScale: 0.60 },
    cone:   { clusterSpread: 0.98, clusterOutward: 0.90, clusterSubScale: 0.66 }
};
function getClusterDefaultsForShape(capType) {
    return CAP_CLUSTER_DEFAULTS[capType] || CAP_CLUSTER_DEFAULTS.dome;
}

const POLY_CONFIGS = {
    ultraLow: { stemRadialSegs: 6,  stemTolerance: 0.08,  capTSegs: 10, capTolerance: 0.06,  rimSegs: 4, ringSegs: 6,  ringSimple: true,  gillSteps: 2, underUSegs: 1, spotSegsW: 6,  spotSegsH: 4 },
    low:      { stemRadialSegs: 8,  stemTolerance: 0.045, capTSegs: 14, capTolerance: 0.032, rimSegs: 5, ringSegs: 8,  ringSimple: true,  gillSteps: 3, underUSegs: 1, spotSegsW: 8,  spotSegsH: 6 },
    medium:   { stemRadialSegs: 14, stemTolerance: 0.02,  capTSegs: 24, capTolerance: 0.015, rimSegs: 6, ringSegs: 14, ringSimple: false, gillSteps: 5, underUSegs: 2, spotSegsW: 10, spotSegsH: 8 },
    high:     { stemRadialSegs: 22, stemTolerance: 0.008, capTSegs: 40, capTolerance: 0.006, rimSegs: 8, ringSegs: 22, ringSimple: false, gillSteps: 8, underUSegs: 3, spotSegsW: 14, spotSegsH: 10 }
};

// Only shiitake for now (Kaan: "şimdilik sadece şitakeyi alalım") - the
// generator's other 9 presets stay in Trees/3d_mantar_olu_turucu.html,
// untouched, ready to add here the same way procedural_tree.js lists its
// six tree presets, if he asks for more later.
export const MUSHROOM_PRESETS = {
    shiitake: {
        capType: 'dome', capRadius: 1.22, capHeight: 0.66, capWave: 0.09, capUmbo: 0.0,
        stemHeight: 1.52, stemRadius: 0.25, stemBulb: 1.05, stemBend: 0.40,
        hasRing: false, capColor: '#451a03', capColor2: '#854d0e', stemColor: '#e7dcc8', stemColor2: '#a68a64',
        useGradient: true, gradientBalance: 0.54, gillColor: '#f5ebd6',
        spotColor: '#f5e6cc', spotColor2: '#d6bfa0', hasSpots: true,
        spotColorMode: 'varied', spotPattern: 'organic', spotCount: 24, spotSize: 0.07,
        spotSoftness: 0.42, spotDensityTop: 0.70, spotDensityMid: 0.90, spotDensityEdge: 0.55,
        gillCount: 24, roughness: 0.58, biolum: false, glowColor: '#d97706'
    }
};

// The subset of the generator's own `state` that isn't preset-specific
// (polyLevel/wireframe/etc are UI debug toggles with no in-game slider -
// kept so createSingleMushroom's param reads don't need guarding).
const MUSHROOM_DEFAULTS = {
    seed: 42,
    clusterSeed: 101,
    // Kaan: "oyunda ultra lowpoly mantarları kullanacaktık" - this default
    // is what the forest decoration (spawnShiitakePatches in game_js.js)
    // actually spawns, and it stays ultraLow. The one-tier-up 'low' bump
    // ("mantarı lowpoly yap, bi tık yükselt") was for the Viewer/bag-icon
    // close-up only - see the explicit polyLevel override in game_js.js's
    // buildViewerItemModel, not this shared default.
    polyLevel: 'ultraLow',
    flatShading: false,
    wireframe: false,
    wireframeOverlay: false,
    spotMode: 'decal',
    gillSegs: 3,
    underSegs: 1,
    clusterAvoidOverlap: true
};

// Every mushroom instance was building its own brand-new MeshStandardMaterial
// for stem/cap/gill/decal (4-5 unique materials each), none shared - unlike
// procedural_tree.js, which caches one material per preset via getAssets().
// A forest with many shiitake patches meant that many never-reused GL
// programs, which is a textbook FPS-tanking pattern (no batching, constant
// program/texture rebinding). In practice every shiitake spawn uses the same
// preset colors (nothing in spawnShiitakePatches overrides stemColor/
// capColor/gillColor/roughness/etc per instance), so one material per
// distinct signature is always correct, not just an approximation.
const _materialCache = new Map();
function getCachedMaterial(kind, key, factory) {
    const cacheKey = kind + '|' + key;
    let mat = _materialCache.get(cacheKey);
    if (!mat) {
        mat = factory();
        _materialCache.set(cacheKey, mat);
    }
    return mat;
}

// ==========================================
// Benek (spot) decal doku + örnekleme yardımcıları
// ==========================================
const _decalTextureCache = new Map();
function getSpotDecalTexture(pattern = 'organic', softness = 0.35) {
    const softKey = Math.round(softness * 20);
    const cacheKey = `${pattern}_${softKey}`;
    if (_decalTextureCache.has(cacheKey)) return _decalTextureCache.get(cacheKey);

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const cx = size / 2;
    const cy = size / 2;
    const baseR = size * 0.36;
    const innerStop = Math.max(0.12, 0.92 - softness * 0.72);
    const midStop = Math.min(0.96, innerStop + (1 - innerStop) * 0.55);

    ctx.clearRect(0, 0, size, size);

    if (pattern === 'dots') {
        const grad = ctx.createRadialGradient(cx, cy, baseR * 0.05, cx, cy, baseR * 1.12);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
        grad.addColorStop(innerStop, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(midStop, 'rgba(255, 255, 255, 0.45)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 1.12, 0, Math.PI * 2);
        ctx.fill();
    } else if (pattern === 'ring') {
        const outerR = baseR * 1.15;
        const innerR = baseR * 0.46;
        const bandMid = (innerR + outerR) * 0.5 / outerR;
        const halfBand = ((outerR - innerR) * 0.5 / outerR) * (1.0 - softness * 0.35);
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, outerR);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
        grad.addColorStop(Math.max(0.05, bandMid - halfBand * 1.35), 'rgba(255, 255, 255, 0.0)');
        grad.addColorStop(Math.max(0.1, bandMid - halfBand * 0.4), 'rgba(255, 255, 255, 0.95)');
        grad.addColorStop(Math.min(0.92, bandMid + halfBand * 0.4), 'rgba(255, 255, 255, 0.95)');
        grad.addColorStop(Math.min(0.99, bandMid + halfBand * 1.35), 'rgba(255, 255, 255, 0.0)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
        ctx.fill();
    } else if (pattern === 'scales') {
        ctx.save();
        ctx.beginPath();
        const corners = 7;
        for (let i = 0; i <= corners; i++) {
            const a = (i / corners) * Math.PI * 2 + 0.35;
            const r = baseR * (0.86 + Math.sin(i * 2.7) * 0.14);
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        const grad = ctx.createRadialGradient(cx, cy, baseR * 0.08, cx, cy, baseR * 1.1);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
        grad.addColorStop(Math.min(0.88, innerStop + 0.1), 'rgba(255, 255, 255, 0.94)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();
    } else if (pattern === 'speckle') {
        const flecks = [
            { x: 0.0, y: 0.0, r: 0.34 },
            { x: -0.42, y: -0.28, r: 0.23 },
            { x: 0.42, y: -0.28, r: 0.22 },
            { x: -0.34, y: 0.34, r: 0.22 },
            { x: 0.34, y: 0.34, r: 0.23 },
            { x: 0.0, y: -0.46, r: 0.18 },
            { x: 0.0, y: 0.46, r: 0.18 }
        ];
        for (const f of flecks) {
            const fx = cx + f.x * baseR;
            const fy = cy + f.y * baseR;
            const fr = f.r * baseR * (1.05 + softness * 0.25);
            const grad = ctx.createRadialGradient(fx, fy, fr * 0.05, fx, fy, fr);
            grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
            grad.addColorStop(innerStop, 'rgba(255, 255, 255, 0.92)');
            grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(fx, fy, fr, 0, Math.PI * 2);
            ctx.fill();
        }
    } else {
        // Organik benek (tam merkezli gradyan) - shiitake uses this one.
        ctx.save();
        ctx.beginPath();
        const steps = 48;
        for (let i = 0; i <= steps; i++) {
            const a = (i / steps) * Math.PI * 2;
            const wobble = 1 + Math.sin(a * 3 + 0.4) * 0.07 + Math.cos(a * 5 - 1.1) * 0.05 + Math.sin(a * 7) * 0.03;
            const r = baseR * wobble;
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();

        const grad = ctx.createRadialGradient(cx, cy, baseR * 0.08, cx, cy, baseR * 1.16);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
        grad.addColorStop(innerStop, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(midStop, 'rgba(240, 240, 240, 0.50)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    _decalTextureCache.set(cacheKey, tex);
    return tex;
}

// Tepe/Orta/Uç yoğunluk parametrelerinden kümülatif olasılık dağılımı (CDF)
// oluşturur; verilen [0..1] örnek değerini şapka üzerindeki u koordinatına çevirir.
function buildRegionalDensitySampler(dTop, dMid, dEdge) {
    const totalWeight = dTop + dMid + dEdge;
    if (totalWeight <= 0.0001) return null;

    const bins = 100;
    const uMin = 0.03;
    const uMax = 0.75;
    const uMid = 0.40;
    const cdf = new Float32Array(bins + 1);
    let sum = 0;

    for (let i = 0; i < bins; i++) {
        const u = uMin + ((i + 0.5) / bins) * (uMax - uMin);
        let zoneW;
        if (u <= uMid) {
            const t = (u - uMin) / (uMid - uMin);
            const s = t * t * (3 - 2 * t);
            zoneW = dTop * (1 - s) + dMid * s;
        } else {
            const t = (u - uMid) / (uMax - uMid);
            const s = t * t * (3 - 2 * t);
            zoneW = dMid * (1 - s) + dEdge * s;
        }
        const areaFactor = 0.22 + u * 0.95;
        sum += Math.max(0, zoneW) * areaFactor;
        cdf[i + 1] = sum;
    }

    if (sum <= 1e-6) return null;
    for (let i = 1; i <= bins; i++) cdf[i] /= sum;

    return function sampleU(p) {
        const target = Math.max(0, Math.min(0.99999, p));
        let lo = 0, hi = bins;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cdf[mid] < target) lo = mid + 1;
            else hi = mid;
        }
        const idx = Math.max(1, lo);
        const c0 = cdf[idx - 1];
        const c1 = cdf[idx];
        const frac = (c1 - c0) > 1e-8 ? (target - c0) / (c1 - c0) : 0.5;
        return uMin + ((idx - 1 + frac) / bins) * (uMax - uMin);
    };
}

// Möller-Trumbore ışın-üçgen kesişimi.
function intersectRayTriangle(orig, dir, a, b, c) {
    const EPS = 1e-7;
    const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
    const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
    const hx = dir.y * e2z - dir.z * e2y;
    const hy = dir.z * e2x - dir.x * e2z;
    const hz = dir.x * e2y - dir.y * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (det > -EPS && det < EPS) return null;
    const invDet = 1.0 / det;
    const sx = orig.x - a.x, sy = orig.y - a.y, sz = orig.z - a.z;
    const u = (sx * hx + sy * hy + sz * hz) * invDet;
    if (u < -1e-4 || u > 1.0001) return null;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
    if (v < -1e-4 || u + v > 1.0001) return null;
    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    if (t <= EPS) return null;
    return t;
}

// N-boyutlu Ramer-Douglas-Peucker eğrilik tabanlı sadeleştirme: düz veya
// sabit yarıçaplı bölümlerdeki gereksiz kenar döngülerini temizler.
function simplifyAdaptiveIndices(pts, tolerance) {
    const n = pts.length;
    if (n <= 2) return pts.map((_, i) => i);
    const dim = pts[0].length;
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const tolSq = tolerance * tolerance;

    function rdp(start, end) {
        if (end - start <= 1) return;
        const a = pts[start];
        const b = pts[end];
        let abLenSq = 0;
        for (let d = 0; d < dim; d++) {
            const diff = b[d] - a[d];
            abLenSq += diff * diff;
        }

        let maxDistSq = -1;
        let maxIdx = -1;
        for (let i = start + 1; i < end; i++) {
            const p = pts[i];
            let t = 0;
            if (abLenSq > 1e-12) {
                let dot = 0;
                for (let d = 0; d < dim; d++) dot += (p[d] - a[d]) * (b[d] - a[d]);
                t = Math.max(0, Math.min(1, dot / abLenSq));
            }
            let distSq = 0;
            for (let d = 0; d < dim; d++) {
                const proj = a[d] + t * (b[d] - a[d]);
                const diff = p[d] - proj;
                distSq += diff * diff;
            }
            if (distSq > maxDistSq) {
                maxDistSq = distSq;
                maxIdx = i;
            }
        }

        if (maxDistSq > tolSq && maxIdx !== -1) {
            keep[maxIdx] = 1;
            rdp(start, maxIdx);
            rdp(maxIdx, end);
        }
    }

    rdp(0, n - 1);
    const result = [];
    for (let i = 0; i < n; i++) {
        if (keep[i]) result.push(i);
    }
    return result;
}

// Sutherland-Hodgman poligon kırpma (Decal projeksiyon kutusu için).
function clipPolyAgainstPlane(poly, axis, limit, keepLess) {
    if (poly.length === 0) return poly;
    const out = [];
    const isInside = p => keepLess ? (p[axis] <= limit) : (p[axis] >= limit);

    for (let i = 0; i < poly.length; i++) {
        const curr = poly[i];
        const prev = poly[(i + poly.length - 1) % poly.length];
        const currIn = isInside(curr);
        const prevIn = isInside(prev);

        if (currIn !== prevIn) {
            const denom = curr[axis] - prev[axis];
            const t = Math.abs(denom) > 1e-8 ? (limit - prev[axis]) / denom : 0.5;
            out.push([
                prev[0] + t * (curr[0] - prev[0]),
                prev[1] + t * (curr[1] - prev[1]),
                prev[2] + t * (curr[2] - prev[2])
            ]);
        }
        if (currIn) out.push(curr);
    }
    return out;
}

// Benek transformlarından (pos, normal, size, rot) mantar şapkasına bakan
// (-normal) eksende imaj projeksiyonu yapan tekil birleştirilmiş Decal
// geometrisi üretir.
function buildProjectedSpotDecals(capGeo, spots) {
    const posAttr = capGeo.attributes.position;
    const idxAttr = capGeo.index;
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

    const tris = [];
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

        vA.fromBufferAttribute(posAttr, i0);
        vB.fromBufferAttribute(posAttr, i1);
        vC.fromBufferAttribute(posAttr, i2);

        e1.subVectors(vB, vA);
        e2.subVectors(vC, vA);
        const n = new THREE.Vector3().crossVectors(e1, e2);
        const len = n.length();
        if (len < 1e-8) continue;
        n.divideScalar(len);

        tris.push({ a: vA.clone(), b: vB.clone(), c: vC.clone(), normal: n });
    }

    const outPositions = [];
    const outNormals = [];
    const outUvs = [];
    const outColors = [];

    const axisX = new THREE.Vector3();
    const axisY = new THREE.Vector3();
    const axisZ = new THREE.Vector3();
    const upRef = new THREE.Vector3();
    const rel = new THREE.Vector3();
    const rayOrig = new THREE.Vector3();
    const rayDir = new THREE.Vector3();
    const projPos = new THREE.Vector3();

    for (const sp of spots) {
        axisZ.copy(sp.normal).normalize();

        projPos.copy(sp.pos);
        const rayOffset = 0.65;
        rayOrig.copy(sp.pos).addScaledVector(axisZ, rayOffset);
        rayDir.copy(axisZ).negate();
        let bestDist = Infinity;
        let hitTri = null;
        let hitT = null;

        for (const tri of tris) {
            if (tri.normal.dot(axisZ) < 0.35) continue;
            const t = intersectRayTriangle(rayOrig, rayDir, tri.a, tri.b, tri.c);
            if (t !== null) {
                const distToExpected = Math.abs(t - rayOffset);
                if (distToExpected < bestDist && distToExpected < 0.55) {
                    bestDist = distToExpected;
                    hitT = t;
                    hitTri = tri;
                }
            }
        }

        if (hitTri !== null && hitT !== null) {
            projPos.copy(rayOrig).addScaledVector(rayDir, hitT);
            axisZ.lerp(hitTri.normal, 0.85).normalize();
        }

        if (Math.abs(axisZ.y) < 0.98) upRef.set(0, 1, 0);
        else upRef.set(1, 0, 0);
        axisX.crossVectors(upRef, axisZ).normalize();
        axisX.applyAxisAngle(axisZ, sp.rot);
        axisY.crossVectors(axisZ, axisX).normalize();

        const halfW = sp.halfW;
        const halfH = sp.halfH;
        const halfD = sp.halfD;

        for (const tri of tris) {
            if (tri.normal.dot(axisZ) < 0.45) continue;

            const pts = [tri.a, tri.b, tri.c];
            const localTri = [];
            let minX = Infinity, maxX = -Infinity;
            let minY = Infinity, maxY = -Infinity;
            let minZ = Infinity, maxZ = -Infinity;

            for (let k = 0; k < 3; k++) {
                rel.subVectors(pts[k], projPos);
                const lx = rel.dot(axisX);
                const ly = rel.dot(axisY);
                const lz = rel.dot(axisZ);
                localTri.push([lx, ly, lz]);
                if (lx < minX) minX = lx;
                if (lx > maxX) maxX = lx;
                if (ly < minY) minY = ly;
                if (ly > maxY) maxY = ly;
                if (lz < minZ) minZ = lz;
                if (lz > maxZ) maxZ = lz;
            }

            if (maxX < -halfW || minX > halfW || maxY < -halfH || minY > halfH || maxZ < -halfD || minZ > halfD) {
                continue;
            }

            let poly = localTri;
            poly = clipPolyAgainstPlane(poly, 0, -halfW, false);
            poly = clipPolyAgainstPlane(poly, 0, halfW, true);
            poly = clipPolyAgainstPlane(poly, 1, -halfH, false);
            poly = clipPolyAgainstPlane(poly, 1, halfH, true);
            poly = clipPolyAgainstPlane(poly, 2, -halfD, false);
            poly = clipPolyAgainstPlane(poly, 2, halfD, true);

            if (poly.length < 3) continue;

            const bias = 0.0025;
            const spCol = sp.color || new THREE.Color(1, 1, 1);
            for (let k = 1; k < poly.length - 1; k++) {
                const triPts = [poly[0], poly[k], poly[k + 1]];
                for (let p = 0; p < 3; p++) {
                    const [lx, ly, lz] = triPts[p];
                    const wx = projPos.x + axisX.x * lx + axisY.x * ly + axisZ.x * lz + tri.normal.x * bias;
                    const wy = projPos.y + axisX.y * lx + axisY.y * ly + axisZ.y * lz + tri.normal.y * bias;
                    const wz = projPos.z + axisX.z * lx + axisY.z * ly + axisZ.z * lz + tri.normal.z * bias;

                    outPositions.push(wx, wy, wz);
                    outNormals.push(tri.normal.x, tri.normal.y, tri.normal.z);
                    outUvs.push(0.5 + lx / (2 * halfW), 0.5 + ly / (2 * halfH));
                    outColors.push(spCol.r, spCol.g, spCol.b);
                }
            }
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(outNormals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(outUvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(outColors, 3));
    return geo;
}

// Ana şapka profilinin (merkezden kenar yuvarlatma başlangıcına kadar,
// s: 0..1) 2D (r, y) koordinatını hesaplar.
function evalRawCapProfile(s, params, rBody, hBody) {
    let res;
    switch (params.capType) {
        case 'dome':
            res = { r: Math.sin(s * Math.PI * 0.46) * rBody, y: Math.cos(s * Math.PI * 0.46) * hBody };
            break;
        case 'bell':
            res = {
                r: Math.pow(s, 0.85) * rBody * (1 + 0.14 * Math.pow(s, 4)),
                y: Math.cos(s * Math.PI * 0.5) * hBody * 1.15 - Math.pow(s, 2.2) * hBody * 0.25
            };
            break;
        case 'flat':
            res = { r: s * rBody, y: (1 - Math.pow(s, 2.8)) * hBody * 0.65 };
            break;
        case 'funnel':
            res = { r: Math.pow(s, 0.78) * rBody, y: Math.pow(s, 1.5) * hBody * 0.95 - (1 - s) * hBody * 0.25 };
            break;
        case 'cone': {
            const k = 0.30;
            const maxD = Math.sqrt(1 + k * k);
            res = { r: s * rBody, y: ((maxD - Math.sqrt(s * s + k * k)) / (maxD - k)) * hBody };
            break;
        }
        default:
            res = { r: Math.sin(s * Math.PI * 0.46) * rBody, y: Math.cos(s * Math.PI * 0.46) * hBody };
    }

    // Tepe Uzantısı / Basık Omuz (Umbo) Modifier.
    const umbo = params.capUmbo || 0;
    if (umbo > 0.001) {
        const shoulder = Math.min(1, Math.max(0, (s - 0.10) / 0.62));
        const shoulderSmooth = shoulder * shoulder * (3 - 2 * shoulder);
        const flattenFactor = 1 - umbo * 0.62 * shoulderSmooth;
        const apexPeak = Math.exp(-Math.pow(s / 0.26, 2)) * hBody * 0.92 * umbo;
        res.y = res.y * flattenFactor + apexPeak;
    }
    return res;
}

// Şapka üst ve kenar (C1 teğetsel radiuslu) yüzey noktasını hesaplar.
// u: 0 (tepe) -> 0.78 (ana gövde sonu) -> 1.0 (alt kenar yuvarlatma sonu)
function evaluateCapSurface(u, theta, params) {
    const uRim = 0.78;
    const filletR = Math.min(params.capRadius, Math.max(0.25, params.capHeight)) * 0.17;
    const rBody = Math.max(0.12, params.capRadius - filletR * 0.55);
    const hBody = params.capHeight;

    let r, y;
    if (u <= uRim) {
        const s = u / uRim;
        const p = evalRawCapProfile(s, params, rBody, hBody);
        r = p.r;
        y = p.y;
    } else {
        const p1 = evalRawCapProfile(1.0, params, rBody, hBody);
        const p0 = evalRawCapProfile(0.985, params, rBody, hBody);
        let tr = p1.r - p0.r;
        let ty = p1.y - p0.y;
        const tLen = Math.hypot(tr, ty) || 1;
        tr /= tLen;
        ty /= tLen;

        const nr = ty;
        const ny = -tr;
        const cr = p1.r + filletR * nr;
        const cy = p1.y + filletR * ny;

        const tArc = (u - uRim) / (1 - uRim);
        const arcAngle = Math.PI * 0.80;
        const phi = tArc * arcAngle;

        r = cr + filletR * (-Math.cos(phi) * nr + Math.sin(phi) * tr);
        y = cy + filletR * (-Math.cos(phi) * ny + Math.sin(phi) * ty);
    }

    const waveAmt = params.capWave || 0;
    if (waveAmt > 0.0001) {
        const wMask = u * u;
        const wave = Math.sin(theta * 5 + 0.4) * 0.55 + Math.cos(theta * 3 - 0.9) * 0.45;
        y += wave * waveAmt * params.capRadius * 0.42 * wMask;
        r += Math.cos(theta * 4 + 0.7) * waveAmt * params.capRadius * 0.12 * wMask;
    }

    r = Math.max(0, r);
    return new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r);
}

// Tek bir mantar (sap, sap yüzüğü, şapka, alt kapak, lameller ve
// decal/3D benekler) üretir.
function createSingleMushroom(params, rng) {
    const grp = new THREE.Group();
    const lod = POLY_CONFIGS[params.polyLevel] || POLY_CONFIGS.low;

    function attachWireOverlay(mesh, parentGrp) {
        if (!params.wireframeOverlay || params.wireframe) return;
        const wireMat = new THREE.MeshBasicMaterial({
            color: '#ffffff', wireframe: true, transparent: true, opacity: 0.22, depthWrite: false
        });
        const wireMesh = new THREE.Mesh(mesh.geometry, wireMat);
        wireMesh.position.copy(mesh.position);
        wireMesh.quaternion.copy(mesh.quaternion);
        wireMesh.scale.copy(mesh.scale);
        wireMesh.userData.isWireOverlay = true;
        parentGrp.add(wireMesh);
    }

    // A. SAP (GÖVDE)
    let bendAngle = rng() * Math.PI * 2;
    if (typeof params.outwardAngle === 'number') {
        const outwardStrength = Math.max(0, Math.min(1, params.outwardBias ?? 0.7));
        const maxJitter = (1 - outwardStrength) * Math.PI;
        bendAngle = params.outwardAngle + (rng() - 0.5) * 2 * maxJitter;
    }
    const bendMag = params.stemBend * params.stemHeight * 0.26;
    const bendX = Math.cos(bendAngle) * bendMag;
    const bendZ = Math.sin(bendAngle) * bendMag;

    function getStemCenter(t) {
        const bend = Math.sin(t * Math.PI * 0.85);
        return new THREE.Vector3(bendX * bend, t * params.stemHeight, bendZ * bend);
    }
    function getStemRadius(t) {
        const bulbFactor = 1 + (params.stemBulb - 1) * Math.exp(-Math.pow(t / 0.28, 2));
        const taper = 1 - 0.18 * t;
        return Math.max(0.03, params.stemRadius * bulbFactor * taper);
    }

    const denseN = 40;
    const denseT = [];
    const densePts4D = [];
    for (let i = 0; i <= denseN; i++) {
        const t = i / denseN;
        const c = getStemCenter(t);
        const r = getStemRadius(t);
        denseT.push(t);
        densePts4D.push([c.x, c.y, c.z, r * 1.4]);
    }
    const keptIdx = simplifyAdaptiveIndices(densePts4D, lod.stemTolerance);
    const stemRings = [];

    const r0 = getStemRadius(0);
    const c0 = getStemCenter(0);
    const baseDrop = Math.min(r0 * 0.42, params.stemHeight * 0.12);
    const baseSteps = (params.polyLevel === 'ultraLow') ? 1 : 2;
    for (let b = baseSteps; b >= 1; b--) {
        const ang = (b / (baseSteps + 1)) * (Math.PI * 0.5);
        const br = r0 * Math.cos(ang);
        const by = c0.y - baseDrop * Math.sin(ang);
        stemRings.push({ center: new THREE.Vector3(c0.x, by, c0.z), radius: br, t: 0, normalY: -Math.sin(ang) });
    }
    for (const idx of keptIdx) {
        const t = denseT[idx];
        stemRings.push({ center: getStemCenter(t), radius: getStemRadius(t), t });
    }

    const radialSegs = lod.stemRadialSegs;
    const stemPositions = [];
    const stemColors = [];
    const stemIndices = [];

    const colStemTop = new THREE.Color(params.stemColor);
    const colStemBot = new THREE.Color(params.useGradient ? params.stemColor2 : params.stemColor);
    const tmpCol = new THREE.Color();

    const bottomCenterIdx = 0;
    stemPositions.push(c0.x, c0.y - baseDrop, c0.z);
    stemColors.push(colStemBot.r, colStemBot.g, colStemBot.b);

    const ringOffset = 1;
    const upVec = new THREE.Vector3(0, 1, 0);
    const refVec = new THREE.Vector3();
    const sideVec = new THREE.Vector3();
    const fwdVec = new THREE.Vector3();
    const tanVec = new THREE.Vector3();

    for (let i = 0; i < stemRings.length; i++) {
        const ring = stemRings[i];
        const tNext = Math.min(1, ring.t + 0.02);
        const tPrev = Math.max(0, ring.t - 0.02);
        tanVec.subVectors(getStemCenter(tNext), getStemCenter(tPrev)).normalize();
        if (tanVec.lengthSq() < 0.001) tanVec.copy(upVec);

        if (Math.abs(tanVec.z) < 0.9) refVec.set(0, 0, 1);
        else refVec.set(1, 0, 0);
        sideVec.crossVectors(tanVec, refVec).normalize();
        fwdVec.crossVectors(tanVec, sideVec).normalize();

        tmpCol.copy(colStemBot).lerp(colStemTop, Math.pow(ring.t, 0.75));
        for (let j = 0; j < radialSegs; j++) {
            const theta = (j / radialSegs) * Math.PI * 2;
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);
            const vx = ring.center.x + (sideVec.x * cosT + fwdVec.x * sinT) * ring.radius;
            const vy = ring.center.y + (sideVec.y * cosT + fwdVec.y * sinT) * ring.radius;
            const vz = ring.center.z + (sideVec.z * cosT + fwdVec.z * sinT) * ring.radius;
            stemPositions.push(vx, vy, vz);
            stemColors.push(tmpCol.r, tmpCol.g, tmpCol.b);
        }
    }

    for (let j = 0; j < radialSegs; j++) {
        const jNext = (j + 1) % radialSegs;
        stemIndices.push(bottomCenterIdx, ringOffset + jNext, ringOffset + j);
    }
    for (let i = 0; i < stemRings.length - 1; i++) {
        const rowA = ringOffset + i * radialSegs;
        const rowB = ringOffset + (i + 1) * radialSegs;
        for (let j = 0; j < radialSegs; j++) {
            const jNext = (j + 1) % radialSegs;
            const a = rowA + j;
            const b = rowA + jNext;
            const c = rowB + jNext;
            const d = rowB + j;
            stemIndices.push(a, b, d);
            stemIndices.push(b, c, d);
        }
    }

    const stemGeo = new THREE.BufferGeometry();
    stemGeo.setAttribute('position', new THREE.Float32BufferAttribute(stemPositions, 3));
    stemGeo.setAttribute('color', new THREE.Float32BufferAttribute(stemColors, 3));
    stemGeo.setIndex(stemIndices);
    stemGeo.computeVertexNormals();

    const stemMat = getCachedMaterial('stem',
        `${params.roughness}|${params.wireframe}|${params.flatShading}|${params.biolum}|${params.glowColor}`,
        () => new THREE.MeshStandardMaterial({
            color: '#ffffff', vertexColors: true, roughness: Math.min(0.95, params.roughness + 0.2), metalness: 0.02,
            wireframe: params.wireframe, flatShading: params.flatShading,
            emissive: params.biolum ? new THREE.Color(params.glowColor) : new THREE.Color('#000000'),
            emissiveIntensity: params.biolum ? 0.18 : 0
        }));
    const stemMesh = new THREE.Mesh(stemGeo, stemMat);
    stemMesh.castShadow = true;
    stemMesh.receiveShadow = true;
    stemMesh.userData.mushroomPart = 'stem';
    grp.add(stemMesh);
    attachWireOverlay(stemMesh, grp);

    // B. SAP YÜZÜĞÜ (shiitake has none - hasRing is false - but kept for
    // other species Kaan may add later).
    if (params.hasRing) {
        const ringT = 0.66;
        const rCenter = getStemCenter(ringT);
        const rBase = getStemRadius(ringT);
        const rTan = new THREE.Vector3().subVectors(getStemCenter(ringT + 0.03), getStemCenter(ringT - 0.03)).normalize();

        const ringProfile = lod.ringSimple
            ? [{ r: rBase * 0.96, y: 0.06 }, { r: rBase * 1.78, y: -0.14 }, { r: rBase * 1.55, y: -0.22 }]
            : [
                { r: rBase * 0.96, y: 0.08 }, { r: rBase * 1.38, y: -0.02 }, { r: rBase * 1.85, y: -0.15 },
                { r: rBase * 1.68, y: -0.24 }, { r: rBase * 1.05, y: -0.14 }
            ];

        const rSegs = lod.ringSegs;
        const rPos = [];
        const rIdx = [];
        for (let i = 0; i < ringProfile.length; i++) {
            const prof = ringProfile[i];
            for (let j = 0; j < rSegs; j++) {
                const th = (j / rSegs) * Math.PI * 2;
                const wave = Math.sin(th * 5) * 0.025 * (i > 0 ? 1 : 0);
                rPos.push(Math.cos(th) * prof.r, prof.y + wave, Math.sin(th) * prof.r);
            }
        }
        for (let i = 0; i < ringProfile.length - 1; i++) {
            for (let j = 0; j < rSegs; j++) {
                const jNext = (j + 1) % rSegs;
                const a = i * rSegs + j;
                const b = i * rSegs + jNext;
                const c = (i + 1) * rSegs + jNext;
                const d = (i + 1) * rSegs + j;
                rIdx.push(a, b, d);
                rIdx.push(b, c, d);
            }
        }
        const ringGeo = new THREE.BufferGeometry();
        ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
        ringGeo.setIndex(rIdx);
        ringGeo.computeVertexNormals();

        const ringMat = getCachedMaterial('ring',
            `${params.stemColor}|${params.wireframe}|${params.flatShading}`,
            () => new THREE.MeshStandardMaterial({
                color: params.stemColor, roughness: 0.72, side: THREE.DoubleSide,
                wireframe: params.wireframe, flatShading: params.flatShading
            }));
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.position.copy(rCenter);
        ringMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), rTan);
        ringMesh.castShadow = true;
        ringMesh.userData.mushroomPart = 'ring';
        grp.add(ringMesh);
        attachWireOverlay(ringMesh, grp);
    }

    // C. ŞAPKA (ADAPTİF + C1 RADİUSLU KENAR)
    const capContainer = new THREE.Group();
    const topCenter = getStemCenter(1.0);
    const topTan = new THREE.Vector3().subVectors(topCenter, getStemCenter(0.92)).normalize();
    const stemTopR = getStemRadius(1.0);

    const uRim = 0.78;
    const bodySamples = 32;
    const bodyPts2D = [];
    for (let i = 0; i <= bodySamples; i++) {
        const u = (i / bodySamples) * uRim;
        const p = evaluateCapSurface(u, 0, { ...params, capWave: 0 });
        bodyPts2D.push([Math.hypot(p.x, p.z), p.y]);
    }
    const keptBodyIdx = simplifyAdaptiveIndices(bodyPts2D, lod.capTolerance);
    const uValues = [];
    for (const idx of keptBodyIdx) {
        const u = (idx / bodySamples) * uRim;
        if (u > 0.001) uValues.push(u);
    }
    if (uValues.length === 0 || uValues[uValues.length - 1] < uRim - 0.001) {
        uValues.push(uRim);
    }
    for (let k = 1; k <= lod.rimSegs; k++) {
        uValues.push(uRim + (k / lod.rimSegs) * (1 - uRim));
    }

    const capTSegs = lod.capTSegs;
    const capPositions = [];
    const capColors = [];
    const capIndices = [];

    const colCapCenter = new THREE.Color(params.capColor);
    const colCapEdge = new THREE.Color(params.useGradient ? params.capColor2 : params.capColor);
    const gradBal = Math.max(0.15, Math.min(0.85, params.gradientBalance || 0.5));
    const gradExp = Math.log(0.5) / Math.log(gradBal);

    const apexPt = evaluateCapSurface(0, 0, params);
    capPositions.push(apexPt.x, apexPt.y, apexPt.z);
    capColors.push(colCapCenter.r, colCapCenter.g, colCapCenter.b);

    const rimVerts = [];
    for (let i = 0; i < uValues.length; i++) {
        const u = uValues[i];
        const gT = Math.pow(Math.min(1, u / uRim), gradExp);
        tmpCol.copy(colCapCenter).lerp(colCapEdge, gT);

        for (let j = 0; j < capTSegs; j++) {
            const theta = (j / capTSegs) * Math.PI * 2;
            const pt = evaluateCapSurface(u, theta, params);
            capPositions.push(pt.x, pt.y, pt.z);
            capColors.push(tmpCol.r, tmpCol.g, tmpCol.b);
            if (i === uValues.length - 1) rimVerts.push(pt);
        }
    }

    for (let j = 0; j < capTSegs; j++) {
        const jNext = (j + 1) % capTSegs;
        capIndices.push(0, 1 + jNext, 1 + j);
    }
    for (let i = 0; i < uValues.length - 1; i++) {
        const rowA = 1 + i * capTSegs;
        const rowB = 1 + (i + 1) * capTSegs;
        for (let j = 0; j < capTSegs; j++) {
            const jNext = (j + 1) % capTSegs;
            const a = rowA + j;
            const b = rowA + jNext;
            const c = rowB + jNext;
            const d = rowB + j;
            capIndices.push(a, b, d);
            capIndices.push(b, c, d);
        }
    }

    const capGeo = new THREE.BufferGeometry();
    capGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPositions, 3));
    capGeo.setAttribute('color', new THREE.Float32BufferAttribute(capColors, 3));
    capGeo.setIndex(capIndices);
    capGeo.computeVertexNormals();

    const capMat = getCachedMaterial('cap',
        `${params.roughness}|${params.wireframe}|${params.flatShading}|${params.biolum}|${params.glowColor}`,
        () => new THREE.MeshStandardMaterial({
            color: '#ffffff', vertexColors: true, roughness: params.roughness, metalness: 0.04,
            wireframe: params.wireframe, flatShading: params.flatShading,
            emissive: params.biolum ? new THREE.Color(params.glowColor) : new THREE.Color('#000000'),
            emissiveIntensity: params.biolum ? 0.32 : 0
        }));
    const capMesh = new THREE.Mesh(capGeo, capMat);
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    capMesh.userData.mushroomPart = 'cap';
    capContainer.add(capMesh);
    attachWireOverlay(capMesh, capContainer);

    // D. ALT KAPAK VE RADYAL LAMELLER (GILLS)
    const isFunnel = params.capType === 'funnel';
    const minRimY = rimVerts.reduce((acc, v) => Math.min(acc, v.y), Infinity);
    const neckR = stemTopR * 0.92;
    const underCenterY = isFunnel
        ? Math.min(apexPt.y - Math.max(0.14, stemTopR * 0.65), minRimY - params.capHeight * 0.55)
        : Math.min(minRimY + params.capHeight * 0.14, apexPt.y - Math.max(0.08, params.capHeight * 0.22));

    function evalUnderY(rimY, s) {
        if (isFunnel) {
            const curve = Math.pow(s, 1.35);
            return underCenterY + (rimY - underCenterY) * curve;
        }
        return underCenterY + (rimY - underCenterY) * s;
    }

    const underRings = Math.max(1, parseInt(params.underSegs, 10) || 1);
    const uPos = [];
    const uIdx = [];
    uPos.push(0, underCenterY, 0);

    for (let rIdx = 0; rIdx < underRings; rIdx++) {
        const s = (rIdx + 1) / underRings;
        for (let j = 0; j < capTSegs; j++) {
            const rv = rimVerts[j];
            const rimR = Math.hypot(rv.x, rv.z);
            const curR = neckR + (rimR - neckR) * s;
            const scaleR = rimR > 1e-5 ? curR / rimR : 0;
            const ux = rv.x * scaleR;
            const uz = rv.z * scaleR;
            const uy = evalUnderY(rv.y, s);
            uPos.push(ux, uy, uz);
        }
    }

    for (let j = 0; j < capTSegs; j++) {
        const jNext = (j + 1) % capTSegs;
        uIdx.push(0, 1 + j, 1 + jNext);
    }
    for (let rIdx = 0; rIdx < underRings - 1; rIdx++) {
        const rowA = 1 + rIdx * capTSegs;
        const rowB = 1 + (rIdx + 1) * capTSegs;
        for (let j = 0; j < capTSegs; j++) {
            const jNext = (j + 1) % capTSegs;
            const a = rowA + j;
            const b = rowA + jNext;
            const c = rowB + jNext;
            const d = rowB + j;
            uIdx.push(a, d, b);
            uIdx.push(b, d, c);
        }
    }

    const underGeo = new THREE.BufferGeometry();
    underGeo.setAttribute('position', new THREE.Float32BufferAttribute(uPos, 3));
    underGeo.setIndex(uIdx);
    underGeo.computeVertexNormals();

    const gillMat = getCachedMaterial('gill',
        `${params.gillColor}|${params.wireframe}|${params.flatShading}|${params.biolum}|${params.glowColor}`,
        () => new THREE.MeshStandardMaterial({
            color: params.gillColor, roughness: 0.72, side: THREE.DoubleSide,
            wireframe: params.wireframe, flatShading: params.flatShading,
            emissive: params.biolum ? new THREE.Color(params.glowColor) : new THREE.Color('#000000'),
            emissiveIntensity: params.biolum ? 0.65 : 0
        }));
    const underMesh = new THREE.Mesh(underGeo, gillMat);
    underMesh.receiveShadow = true;
    // Same material as the gill mesh below and the same attribute layout
    // (position+normal, no vertex colors/uv) - merged together under one
    // 'gill' draw call, not split into two.
    underMesh.userData.mushroomPart = 'gill';
    capContainer.add(underMesh);
    attachWireOverlay(underMesh, capContainer);

    const gillCount = Math.max(0, parseInt(params.gillCount, 10) || 0);
    const gillSegs = Math.max(1, parseInt(params.gillSegs, 10) || 2);
    if (gillCount > 0) {
        const gPos = [];
        const gIdx = [];
        let vCursor = 0;

        for (let g = 0; g < gillCount; g++) {
            const segF = (g / gillCount) * capTSegs;
            const j0 = Math.floor(segF) % capTSegs;
            const j1 = (j0 + 1) % capTSegs;
            const frac = segF - Math.floor(segF);
            const rv0 = rimVerts[j0];
            const rv1 = rimVerts[j1];
            const edgeX = rv0.x + (rv1.x - rv0.x) * frac;
            const edgeY = rv0.y + (rv1.y - rv0.y) * frac;
            const edgeZ = rv0.z + (rv1.z - rv0.z) * frac;

            const edgeR = Math.hypot(edgeX, edgeZ);
            const startR = Math.min(edgeR * 0.4, neckR * 0.96);
            const endR = edgeR * 0.985;
            if (endR <= startR + 0.01) continue;

            const dirX = edgeX / (edgeR || 1);
            const dirZ = edgeZ / (edgeR || 1);
            const gillDepth = Math.min(params.capHeight * 0.24, Math.max(0.04, (endR - startR) * 0.18));

            const baseIdx = vCursor;
            for (let k = 0; k <= gillSegs; k++) {
                const s = k / gillSegs;
                const rr = startR + (endR - startR) * s;
                const topY = evalUnderY(edgeY, s) + 0.004;
                const arch = Math.sin(s * Math.PI);
                const botY = topY - gillDepth * arch;

                gPos.push(dirX * rr, topY, dirZ * rr);
                gPos.push(dirX * rr, botY, dirZ * rr);
                vCursor += 2;
            }

            for (let k = 0; k < gillSegs; k++) {
                const a = baseIdx + k * 2;
                const b = a + 1;
                const c = a + 2;
                const d = a + 3;
                gIdx.push(a, b, c);
                gIdx.push(b, d, c);
            }
        }

        if (gPos.length > 0) {
            const gillGeo = new THREE.BufferGeometry();
            gillGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
            gillGeo.setIndex(gIdx);
            gillGeo.computeVertexNormals();
            const gillMesh = new THREE.Mesh(gillGeo, gillMat);
            gillMesh.userData.mushroomPart = 'gill';
            capContainer.add(gillMesh);
            attachWireOverlay(gillMesh, capContainer);
        }
    }

    // E. BENEKLER / SİĞİLLER (DECAL VEYA 3D MESH)
    if (params.hasSpots && params.spotCount > 0) {
        const sampler = buildRegionalDensitySampler(params.spotDensityTop, params.spotDensityMid, params.spotDensityEdge);

        if (sampler) {
            const baseSpotCol1 = new THREE.Color(params.spotColor);
            const baseSpotCol2 = new THREE.Color(params.spotColor2 || params.spotColor);
            const spots = [];
            const goldenAngle = 2.39996323;
            const phaseOffset = rng() * Math.PI * 2;

            for (let i = 0; i < params.spotCount; i++) {
                const p = (i + 0.35 + rng() * 0.30) / params.spotCount;
                const u = sampler(p);
                const theta = phaseOffset + i * goldenAngle + (rng() - 0.5) * 0.32;

                const pos = evaluateCapSurface(u, theta, params);
                const du = 0.015;
                const dt = 0.025;
                const pU = evaluateCapSurface(Math.min(uRim, u + du), theta, params);
                const pT = evaluateCapSurface(u, theta + dt, params);
                const vU = new THREE.Vector3().subVectors(pU, pos);
                const vT = new THREE.Vector3().subVectors(pT, pos);
                const normal = new THREE.Vector3().crossVectors(vT, vU).normalize();
                if (normal.lengthSq() < 0.01) normal.set(0, 1, 0);

                const sizeScale = (0.72 + rng() * 0.56) * (1.08 - u * 0.32);
                const spRadius = params.spotSize * sizeScale;

                const spColor = new THREE.Color();
                if (params.spotColorMode === 'dual') {
                    spColor.copy(rng() < 0.5 ? baseSpotCol1 : baseSpotCol2);
                } else if (params.spotColorMode === 'gradient') {
                    const gRatio = Math.max(0, Math.min(1, (u - 0.03) / 0.72));
                    spColor.copy(baseSpotCol1).lerp(baseSpotCol2, gRatio);
                } else if (params.spotColorMode === 'varied') {
                    spColor.copy(baseSpotCol1).lerp(baseSpotCol2, rng() * 0.45);
                    spColor.offsetHSL((rng() - 0.5) * 0.04, (rng() - 0.5) * 0.08, (rng() - 0.5) * 0.12);
                } else {
                    spColor.copy(baseSpotCol1);
                }

                spots.push({
                    pos, normal, rot: rng() * Math.PI * 2,
                    halfW: spRadius * 1.45, halfH: spRadius * 1.45, halfD: spRadius * 1.35 + 0.12,
                    radius: spRadius, color: spColor
                });
            }

            if (params.spotMode === 'decal') {
                const decalGeo = buildProjectedSpotDecals(capGeo, spots);
                if (decalGeo.attributes.position.count > 0) {
                    const decalTex = getSpotDecalTexture(params.spotPattern, params.spotSoftness);
                    const decalMat = getCachedMaterial('decal',
                        `${params.spotPattern}|${params.spotSoftness}|${params.roughness}|${params.wireframe}|${params.biolum}|${params.glowColor}`,
                        () => new THREE.MeshStandardMaterial({
                            map: decalTex, color: '#ffffff', vertexColors: true, transparent: true, alphaTest: 0.05,
                            roughness: Math.min(0.95, params.roughness + 0.15), depthWrite: false,
                            polygonOffset: true, polygonOffsetFactor: -2, wireframe: params.wireframe,
                            emissive: params.biolum ? new THREE.Color(params.glowColor) : new THREE.Color('#000000'),
                            emissiveIntensity: params.biolum ? 0.55 : 0
                        }));
                    const decalMesh = new THREE.Mesh(decalGeo, decalMat);
                    decalMesh.userData.mushroomPart = 'decal';
                    capContainer.add(decalMesh);
                }
            } else {
                const spotGeo = new THREE.SphereGeometry(1, lod.spotSegsW, lod.spotSegsH);
                const upAxis = new THREE.Vector3(0, 1, 0);
                for (const sp of spots) {
                    const spotMat = new THREE.MeshStandardMaterial({
                        color: sp.color, roughness: 0.65, wireframe: params.wireframe, flatShading: params.flatShading,
                        emissive: params.biolum ? new THREE.Color(params.glowColor) : new THREE.Color('#000000'),
                        emissiveIntensity: params.biolum ? 0.55 : 0
                    });
                    const spotMesh = new THREE.Mesh(spotGeo, spotMat);
                    spotMesh.position.copy(sp.pos);
                    spotMesh.quaternion.setFromUnitVectors(upAxis, sp.normal);
                    spotMesh.scale.set(sp.radius, sp.radius * 0.42, sp.radius);
                    spotMesh.castShadow = true;
                    capContainer.add(spotMesh);
                    attachWireOverlay(spotMesh, capContainer);
                }
            }
        }
    }

    // Gravitropizm: eğik/sivri mantarların şapkası yine de yukarı bakar.
    const worldUp = new THREE.Vector3(0, 1, 0);
    const tiltAngle = worldUp.angleTo(topTan);
    const isPointy = (
        params.capType === 'cone' ||
        params.capType === 'bell' ||
        (params.capUmbo || 0) > 0.12 ||
        (params.capHeight / Math.max(0.2, params.capRadius)) > 0.8
    );
    const uprightBlend = isPointy ? 0.96 : Math.min(0.88, 0.55 + tiltAngle * 0.55);
    const capUp = topTan.clone().lerp(worldUp, uprightBlend).normalize();

    const embedOffset = Math.max(0.08, stemTopR * 0.32 + tiltAngle * stemTopR * 0.4);
    capContainer.position.copy(topCenter).addScaledVector(capUp, -underCenterY - embedOffset);
    capContainer.quaternion.setFromUnitVectors(worldUp, capUp);
    grp.add(capContainer);

    return grp;
}

// Tek bir tür için şekil parametrelerine uyumlu öbek (cluster) oluşturur.
// Şapkaların birbirine girmemesi için yan mantarları büyük olandan
// uzaklaştırır ve merkezden dışa eğer. count<=1 tek mantar (single) olur -
// Kaan'ın istediği "öbek olarak ve tek tek koy" ikisi de bu fonksiyondan geçer.
//
// Built entirely in LOCAL space around (0,0,0), unlike the generator's own
// version (which samples its flat/wavy procedural ground per member) - the
// caller positions/rotates/scales the whole returned group as one rigid
// unit, same as procedural_tree.js's buildProceduralTree. Sampling real
// voxel-terrain height per member would fight that: a group can only have
// one transform, and this game's voxel ground steps in whole cubes, while
// a cluster's own spread is under a couple of metres - one ground sample
// for the anchor (done by the caller) is already the right amount of detail.
// Kaan: "bi tane alip project etsek olmaz mi? agaclarda yaptigimiz gibi" -
// trees already share one cached MATERIAL per preset instead of a fresh one
// per tree; this goes one step further and shares the whole baked SHAPE.
// Every mushroom in the game (main or cluster sub-member) is now a cheap
// THREE.Object3D.clone() of one pre-built template per param signature,
// not a fresh createSingleMushroom() call - clone() shares geometry/material
// references and only duplicates the transform, so the expensive decal
// projection (buildProjectedSpotDecals) runs once per shape, ever, instead
// of once per instance. Per-instance variety moves from GEOMETRY (unique
// bend/spotCount/capRadius per mushroom) to TRANSFORM (scale + rotation.y),
// which is a fair trade for small background clutter nobody inspects up
// close. Already measured as unnecessary for FPS (draw calls were the real
// cost, fixed by mergeMushroomPatches; generation itself was ~2.5ms/mushroom,
// invisible against level-load time) - this is a simplification, not a
// perf fix, but it makes generation even cheaper on top of that.
const _bakedTemplateCache = new Map();
function getBakedTemplate(params) {
    const key = params.capType + '|' + JSON.stringify({
        capRadius: params.capRadius, capHeight: params.capHeight, capWave: params.capWave,
        capUmbo: params.capUmbo, stemHeight: params.stemHeight, stemRadius: params.stemRadius,
        stemBulb: params.stemBulb, stemBend: params.stemBend, hasRing: params.hasRing,
        spotCount: params.spotCount, spotMode: params.spotMode, polyLevel: params.polyLevel,
        gillSegs: params.gillSegs, underSegs: params.underSegs, seed: params.seed
    });
    let tpl = _bakedTemplateCache.get(key);
    if (!tpl) {
        tpl = createSingleMushroom(params, mulberry32(params.seed >>> 0));
        _bakedTemplateCache.set(key, tpl);
    }
    return tpl;
}

function buildMushroomClusterInternal(baseParams, count, clusterRng, maxSpread) {
    const clusterGrp = new THREE.Group();
    const shapeDefaults = getClusterDefaultsForShape(baseParams.capType);
    const spreadFactor = baseParams.clusterSpread ?? shapeDefaults.clusterSpread;
    const outwardAmount = baseParams.clusterOutward ?? shapeDefaults.clusterOutward;
    const subScaleBase = baseParams.clusterSubScale ?? shapeDefaults.clusterSubScale;
    const avoidOverlap = baseParams.clusterAvoidOverlap !== false;
    const originX = 0, originZ = 0;

    const template = getBakedTemplate(baseParams);
    const mainScale = count > 1 ? (1.06 + Math.min(0.10, (count - 1) * 0.02)) : 1;
    const mainCapRadius = baseParams.capRadius * mainScale;

    const mainMushroom = template.clone();
    mainMushroom.scale.setScalar(mainScale);
    mainMushroom.rotation.y = clusterRng() * Math.PI * 2;
    clusterGrp.add(mainMushroom);

    if (count <= 1) return clusterGrp;

    const isPointy = (
        baseParams.capType === 'cone' ||
        baseParams.capType === 'bell' ||
        (baseParams.capUmbo || 0) > 0.12 ||
        (baseParams.capHeight / Math.max(0.2, baseParams.capRadius)) > 0.8
    );
    const maxWholeTilt = isPointy ? 0.0 : 0.05;

    const innerRingCount = Math.min(count - 1, 6);
    const outerRingCount = Math.max(0, count - 1 - innerRingCount);
    const radialShiftFactor = baseParams.clusterRadialSpin || 0;
    const placedCaps = [{ x: 0, z: 0, r: mainCapRadius }];

    for (let i = 1; i < count; i++) {
        const isOuter = i > innerRingCount;
        const ringIdx = isOuter ? (i - 1 - innerRingCount) : (i - 1);
        const ringTotal = isOuter ? Math.max(1, outerRingCount) : Math.max(1, innerRingCount);
        const angle = (ringIdx / ringTotal) * Math.PI * 2 + (isOuter ? 0.52 : 0) + (clusterRng() - 0.5) * 0.36;

        const scale = Math.max(0.20, Math.min(0.90, subScaleBase + (clusterRng() - 0.5) * 0.16));
        const subCapMul = 0.88 + (clusterRng() - 0.5) * 0.14;
        const effectiveSubCapR = baseParams.capRadius * subCapMul * scale;
        const outwardBend = Math.min(
            1.2,
            Math.max(baseParams.stemBend, 0.15) + outwardAmount * (isOuter ? 0.55 : 0.42) + clusterRng() * 0.14
        );
        const bendShiftR = outwardBend * baseParams.stemHeight * 0.26 * Math.sin(0.85 * Math.PI) * scale * outwardAmount;

        const ringMul = isOuter ? (1.42 + clusterRng() * 0.32) : (0.78 + clusterRng() * 0.28);
        const radialAxisOffset = radialShiftFactor * Math.max(0.45, baseParams.capRadius * 0.65) * (isOuter ? 1.25 : 1.0);
        let dist = Math.max(baseParams.stemRadius * 1.4, ringMul * spreadFactor * Math.max(0.55, baseParams.capRadius * 0.78) + radialAxisOffset);

        if (avoidOverlap) {
            const minFromMain = (mainCapRadius + effectiveSubCapR) * 0.92 - bendShiftR;
            dist = Math.max(dist, Math.max(baseParams.stemRadius * 1.8, minFromMain));

            for (let step = 0; step < 6; step++) {
                const capX = Math.cos(angle) * (dist + bendShiftR);
                const capZ = Math.sin(angle) * (dist + bendShiftR);
                let collided = false;
                for (const p of placedCaps) {
                    const dCap = Math.hypot(capX - p.x, capZ - p.z);
                    const needed = (p.r + effectiveSubCapR) * 0.86;
                    if (dCap < needed) {
                        dist += (needed - dCap) * 0.65;
                        collided = true;
                    }
                }
                if (!collided) break;
            }
        }

        dist = Math.min(maxSpread, dist);
        placedCaps.push({ x: Math.cos(angle) * (dist + bendShiftR), z: Math.sin(angle) * (dist + bendShiftR), r: effectiveSubCapR });

        // outwardBend only feeds bendShiftR (the placement-distance estimate)
        // now - the actual stem lean is whatever the baked template has, and
        // facing it roughly outward is done below via rotation.y instead of
        // regenerating geometry bent toward `angle`.
        const sub = template.clone();
        const sx = originX + Math.cos(angle) * dist;
        const sz = originZ + Math.sin(angle) * dist;
        sub.position.set(sx, 0, sz);
        sub.scale.setScalar(scale);
        sub.rotation.y = angle + (clusterRng() - 0.5) * 0.8;
        sub.rotation.z = (clusterRng() - 0.5) * maxWholeTilt;
        sub.rotation.x = (clusterRng() - 0.5) * maxWholeTilt;
        clusterGrp.add(sub);
    }

    return clusterGrp;
}

// Public API, mirroring procedural_tree.js's buildProceduralTree shape:
// returns a group built in LOCAL space - the caller sets .position/
// .rotation/.scale on it afterward, exactly like buildProceduralTree's
// own treeGroup.
//
// opts:
//   presetName   - a MUSHROOM_PRESETS key (default 'shiitake')
//   count        - mushrooms in the group; 1 = a single standalone mushroom,
//                  >1 = a cluster ("öbek") grown around one dominant mushroom
//   overrides    - partial param overrides (e.g. spotCount, capRadius jitter)
//   seedOffset   - lets several independent clusters share one base seed
//                  without matching shapes/layouts
//   maxSpread    - cap on how far a cluster member can sit from the anchor
export function buildMushroomCluster({
    presetName = 'shiitake',
    count = 1,
    overrides = {},
    seedOffset = 0,
    maxSpread = 3.8
} = {}) {
    const basePreset = MUSHROOM_PRESETS[presetName] || MUSHROOM_PRESETS.shiitake;
    const params = Object.assign(
        {}, MUSHROOM_DEFAULTS, basePreset, getClusterDefaultsForShape(basePreset.capType), overrides
    );
    const clusterRng = mulberry32(((params.clusterSeed || 101) + seedOffset * 7919) >>> 0);
    const group = buildMushroomClusterInternal(params, Math.max(1, count), clusterRng, maxSpread);
    return { group };
}

// Concatenates same-attribute-layout geometries into one (no attribute
// reconciliation - every caller here only merges geometries built by the
// same code path, which always emits the same attribute set).
function concatGeometries(geoms) {
    if (geoms.length === 1) return geoms[0];
    const attrNames = Object.keys(geoms[0].attributes);
    let totalVerts = 0, totalIndices = 0;
    for (const g of geoms) {
        totalVerts += g.attributes.position.count;
        totalIndices += g.index ? g.index.count : g.attributes.position.count;
    }
    const merged = new THREE.BufferGeometry();
    for (const name of attrNames) {
        const itemSize = geoms[0].attributes[name].itemSize;
        const arr = new Float32Array(totalVerts * itemSize);
        let offset = 0;
        for (const g of geoms) {
            arr.set(g.attributes[name].array, offset);
            offset += g.attributes[name].array.length;
        }
        merged.setAttribute(name, new THREE.Float32BufferAttribute(arr, itemSize));
    }
    const indices = new Uint32Array(totalIndices);
    let iOffset = 0, vOffset = 0;
    for (const g of geoms) {
        const count = g.attributes.position.count;
        if (g.index) {
            const idxArr = g.index.array;
            for (let i = 0; i < idxArr.length; i++) indices[iOffset + i] = idxArr[i] + vOffset;
            iOffset += idxArr.length;
        } else {
            for (let i = 0; i < count; i++) indices[iOffset + i] = i + vOffset;
            iOffset += count;
        }
        vOffset += count;
    }
    merged.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
    return merged;
}

// Folds any number of already-placed mushroom patches (buildMushroomCluster
// groups with .position/.rotation/.scale already set by the caller) into a
// handful of merged meshes - one per mushroom part (stem/cap/gill/decal/
// ring), all parts sharing the same cached material regardless of which
// patch or which individual mushroom they came from.
//
// Why this exists: a forest can easily place several dozen mushrooms (each
// with 4-5 meshes), and even with materials shared via getCachedMaterial
// that is still one draw call per mesh - measured at 56 patches / 815
// meshes, that alone cost ~50 fps (84 -> 34 in a stress test) even though
// every mesh shared one of only 4 materials. Materials being shared cuts
// shader/program switches; it does nothing for draw-call count, which is
// what was actually costing the frame here. Merging collapses the whole
// scatter to one draw call per part, independent of how many mushrooms
// exist.
export function mergeMushroomPatches(patches) {
    const byPart = new Map(); // part name -> { geometries: THREE.BufferGeometry[], material }
    for (const { group } of patches) {
        group.updateMatrixWorld(true);
        group.traverse(o => {
            if (!o.isMesh) return;
            const part = o.userData.mushroomPart;
            if (!part) return; // e.g. the unused per-spot 'mesh' spot mode - left ungrouped on purpose
            const geo = o.geometry.clone();
            geo.applyMatrix4(o.matrixWorld);
            let entry = byPart.get(part);
            if (!entry) { entry = { geometries: [], material: o.material }; byPart.set(part, entry); }
            entry.geometries.push(geo);
        });
    }

    const resultGroup = new THREE.Group();
    for (const [part, { geometries, material }] of byPart) {
        const merged = concatGeometries(geometries);
        const mesh = new THREE.Mesh(merged, material);
        mesh.castShadow = part !== 'decal'; // decal meshes never cast shadows in createSingleMushroom either
        mesh.receiveShadow = true;
        mesh.raycast = () => {}; // visual decoration only, same as the rest of the forest scatter
        resultGroup.add(mesh);
        geometries.forEach(g => g.dispose());
    }
    return resultGroup;
}
