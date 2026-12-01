import * as THREE from 'three';

// A small tiled volume keeps the raymarcher's noise lookup cheap on mobile.
function makeCloudNoise() {
    const size = 32;
    const data = new Uint8Array(size * size * size);
    const hash = (x, y, z, seed) => {
        const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453123;
        return n - Math.floor(n);
    };
    const mix = (a, b, t) => a + (b - a) * t;
    const noise = (x, y, z, period, seed) => {
        const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
        const fx = x - ix, fy = y - iy, fz = z - iz;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
        const x0 = ix % period, y0 = iy % period, z0 = iz % period;
        const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period, z1 = (z0 + 1) % period;
        const a = mix(mix(hash(x0, y0, z0, seed), hash(x1, y0, z0, seed), u),
            mix(hash(x0, y1, z0, seed), hash(x1, y1, z0, seed), u), v);
        const b = mix(mix(hash(x0, y0, z1, seed), hash(x1, y0, z1, seed), u),
            mix(hash(x0, y1, z1, seed), hash(x1, y1, z1, seed), u), v);
        return mix(a, b, w);
    };
    let i = 0;
    for (let z = 0; z < size; z++) {
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                let value = 0, amp = 0.52, frequency = 4;
                for (let octave = 0; octave < 4; octave++) {
                    const n = noise(x / size * frequency, y / size * frequency, z / size * frequency,
                        frequency, 4.2 + octave * 7.3);
                    const billow = 1 - Math.abs(n * 2 - 1);
                    value += mix(n, billow * billow, 0.55) * amp;
                    frequency *= 2;
                    amp *= 0.48;
                }
                data[i++] = Math.min(255, Math.floor(value * 255));
            }
        }
    }
    const texture = new THREE.Data3DTexture(data, size, size, size);
    texture.format = THREE.RedFormat;
    texture.type = THREE.UnsignedByteType;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    return texture;
}

export function createVoxelClouds(renderer) {
    if (!renderer.capabilities.isWebGL2) {
        console.warn('[Clouds] Volumetric clouds require WebGL 2');
        return null;
    }

    const target = new THREE.WebGLRenderTarget(1, 1, {
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false
    });
    const presets = [
        new THREE.Vector4(-55, -4, -35, 11),
        new THREE.Vector4(-8, 2, -55, 13),
        new THREE.Vector4(50, -3, -30, 10),
        new THREE.Vector4(-52, 0, 45, 11),
        new THREE.Vector4(0, -5, 50, 10),
        new THREE.Vector4(50, 3, 45, 12),
        new THREE.Vector4(25, -2, 4, 8),
        new THREE.Vector4(-20, 2, 5, 10),
        new THREE.Vector4(60, -3, 5, 9),
        new THREE.Vector4(-30, 1, -60, 11),
        new THREE.Vector4(25, 0, -55, 10),
        new THREE.Vector4(-25, -3, 65, 9)
    ];
    const nodes = presets.map(p => p.clone());
    const domain = new THREE.Vector3(160, 42, 150);
    const cloudScene = new THREE.Scene();
    const material = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
            uNoise: { value: makeCloudNoise() },
            uNodes: { value: nodes },
            uDomain: { value: domain },
            uSun: { value: new THREE.Vector3(-0.4, 0.85, 0.3).normalize() },
            uScatterSun: { value: new THREE.Vector3(0, 1, 0) },
            uDaylight: { value: 1 },
            uBottom: { value: new THREE.Vector3(0.25, 0.34, 0.45) },
            uTop: { value: new THREE.Vector3(0.73, 0.82, 0.92) },
            uSunColor: { value: new THREE.Vector3(0.25, 0.24, 0.22) },
            uCount: { value: 7 }, uScale: { value: 1 }, uDensity: { value: 1.35 },
            uCoverage: { value: 0.56 }, uScatter: { value: 1.25 },
            uScattering: { value: 1 }, uSteps: { value: 18 }, uDither: { value: 0 },
            uShowBox: { value: 0 }, uStyle: { value: 0 },
            uTime: { value: 0 },
            uOrtho: { value: 0 },
            uViewDir: { value: new THREE.Vector3() }
        },
        vertexShader: `
            varying vec3 vLocalPos;
            varying vec3 vLocalCamera;
            void main() {
                vLocalPos = position;
                vLocalCamera = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            precision highp float;
            precision highp sampler3D;
            uniform sampler3D uNoise;
            uniform vec4 uNodes[12];
            uniform vec3 uDomain;
            uniform vec3 uSun;
            uniform vec3 uScatterSun;
            uniform float uDaylight;
            uniform vec3 uBottom;
            uniform vec3 uTop;
            uniform vec3 uSunColor;
            uniform int uCount;
            uniform float uScale, uDensity, uCoverage, uScatter, uScattering;
            uniform float uSteps, uDither, uShowBox, uStyle;
            uniform float uTime;
            uniform float uOrtho;
            uniform vec3 uViewDir;
            varying vec3 vLocalPos;
            varying vec3 vLocalCamera;

            vec2 boxHit(vec3 ro, vec3 rd) {
                vec3 inv = 1.0 / rd;
                vec3 a = (-uDomain * 0.5 - ro) * inv;
                vec3 b = ( uDomain * 0.5 - ro) * inv;
                vec3 lo = min(a, b), hi = max(a, b);
                float start = max(0.0, max(lo.x, max(lo.y, lo.z)));
                float end = min(hi.x, min(hi.y, hi.z));
                return vec2(start, max(0.0, end - start));
            }
            float field(vec3 p, out float height) {
                float mask = 0.0;
                height = 0.5;
                for (int i = 0; i < 12; i++) {
                    if (i >= uCount) break;
                    vec3 q = (p - uNodes[i].xyz) / (uNodes[i].w * uScale);
                    if (dot(q, q) > 5.0) continue;
                    q.y *= q.y < 0.0 ? 1.75 : 0.9;
                    float d = min(length(q), min(length(q - vec3(-0.35, -0.05, 0.12)) * 1.15,
                        min(length(q - vec3(0.38, 0.02, -0.10)) * 1.12,
                            length(q - vec3(0.02, 0.32, 0.05)) * 1.18)));
                    float m = 1.0 - smoothstep(0.35, 1.18, d);
                    if (m > mask) height = clamp(q.y * 0.5 + 0.45, 0.0, 1.0);
                    mask = max(mask, m);
                }
                if (mask <= 0.002) return 0.0;
                vec3 uvw = p * 0.018 + vec3(uTime * 0.003, uTime * 0.001, -uTime * 0.002);
                float n = texture(uNoise, uvw).r * 0.68 + texture(uNoise, uvw * 2.15 + vec3(0.37, 0.19, 0.53)).r * 0.32;
                float threshold = mix(0.84, 0.24, uCoverage);
                return mask * smoothstep(threshold - 0.16, threshold + 0.24, n + mask * 0.34) * uDensity;
            }
            void main() {
                vec3 rd = uOrtho > 0.5 ? normalize(uViewDir) : normalize(vLocalPos - vLocalCamera);
                vec3 ro = uOrtho > 0.5 ? vLocalPos - rd * 500.0 : vLocalCamera;
                vec2 hit = boxHit(ro, rd);
                vec3 edge = smoothstep(vec3(0.985), vec3(1.0), abs(vLocalPos / (uDomain * 0.5)));
                float boxLine = max(edge.x * edge.y, max(edge.y * edge.z, edge.x * edge.z)) * uShowBox;
                if (hit.y <= 0.0 && boxLine <= 0.0) discard;
                float stepSize = hit.y / uSteps;
                float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
                float distance = jitter * stepSize;
                float transmittance = 1.0;
                vec3 light = vec3(0.0);
                float alignment = max(dot(rd, uScatterSun), 0.0);
                for (int i = 0; i < 48; i++) {
                    if (float(i) >= uSteps || distance >= hit.y || transmittance < 0.01) break;
                    vec3 p = ro + rd * (hit.x + distance);
                    float height;
                    float density = field(p, height);
                    if (density > 0.002) {
                        float lightDepth = 0.0;
                        for (int j = 1; j <= 4; j++) {
                            float h;
                            lightDepth += field(p + uSun * (float(j) * 2.0), h) * 2.0;
                        }
                        float sunlight = exp(-lightDepth * 0.18);
                        vec3 shade = mix(uBottom, uTop, height);
                        float forward = pow(alignment, 8.0) * uScatter * uScattering * uDaylight;
                        float energy = sunlight * (1.0 + forward * (1.0 - exp(-density * 2.2)) * 3.0);
                        if (uStyle > 0.5 && uStyle < 1.5) energy = floor(energy * 4.0 + 0.5) / 4.0;
                        vec3 color = shade + uSunColor * energy;
                        float stepTransmittance = exp(-density * stepSize * (uStyle > 1.5 ? 0.9 : 0.55));
                        light += transmittance * color * (1.0 - stepTransmittance);
                        transmittance *= stepTransmittance;
                    }
                    distance += stepSize;
                }
                float alpha = 1.0 - transmittance;
                if (uDither > 0.5 && boxLine < 0.01) {
                    if (alpha < jitter) discard;
                    gl_FragColor = vec4(light / max(alpha, 0.005), 1.0);
                    return;
                }
                if (boxLine > 0.0) {
                    light = mix(light, vec3(0.1, 0.8, 0.85), boxLine * 0.85);
                    alpha = max(alpha, boxLine * 0.85);
                }
                if (alpha < 0.005) discard;
                gl_FragColor = vec4(light, alpha);
            }
        `
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(domain.x, domain.y, domain.z), material);
    mesh.frustumCulled = false;
    cloudScene.add(mesh);
    const oldClear = new THREE.Color();
    const viewDir = new THREE.Vector3();
    let elapsed = 0;

    return {
        texture: target.texture,
        nodes,
        origin: mesh.position,
        setAtmosphere(lightDirection, sunDirection, daylight, bottom, top, sunColor) {
            material.uniforms.uSun.value.copy(lightDirection);
            material.uniforms.uScatterSun.value.copy(sunDirection);
            material.uniforms.uDaylight.value = daylight;
            material.uniforms.uBottom.value.copy(bottom);
            material.uniforms.uTop.value.copy(top);
            material.uniforms.uSunColor.value.copy(sunColor);
        },
        render(camera, delta, resolution, settings) {
            const width = Math.max(1, Math.floor(resolution.x * settings.resolution));
            const height = Math.max(1, Math.floor(resolution.y * settings.resolution));
            if (target.width !== width || target.height !== height) target.setSize(width, height);
            elapsed += delta * settings.wind;
            material.uniforms.uTime.value = elapsed;
            material.uniforms.uCount.value = settings.count;
            material.uniforms.uScale.value = settings.size / 1.25;
            material.uniforms.uDensity.value = settings.density;
            material.uniforms.uCoverage.value = settings.coverage;
            material.uniforms.uScatter.value = settings.scatter;
            material.uniforms.uScattering.value = settings.scattering ? 1 : 0;
            material.uniforms.uSteps.value = settings.steps;
            material.uniforms.uDither.value = settings.dither ? 1 : 0;
            material.uniforms.uShowBox.value = settings.box ? 1 : 0;
            material.uniforms.uStyle.value = settings.style;
            material.uniforms.uOrtho.value = camera.isOrthographicCamera ? 1 : 0;
            camera.getWorldDirection(viewDir);
            material.uniforms.uViewDir.value.copy(viewDir);
            mesh.position.set(camera.position.x, camera.position.y + 25, camera.position.z);
            mesh.updateMatrixWorld();
            const wrap = (v, size) => ((v + size * 0.5) % size + size) % size - size * 0.5;
            for (let i = 0; i < nodes.length; i++) {
                const p = presets[i];
                nodes[i].set(wrap(p.x * settings.spread + elapsed * (0.25 + (i % 4) * 0.05) - mesh.position.x, domain.x),
                    p.y, wrap(p.z * settings.spread - mesh.position.z, domain.z), p.w);
            }

            const previousTarget = renderer.getRenderTarget();
            renderer.getClearColor(oldClear);
            const oldAlpha = renderer.getClearAlpha();
            const shadowsEnabled = renderer.shadowMap.enabled;
            renderer.shadowMap.enabled = false;
            renderer.setRenderTarget(target);
            renderer.setClearColor(0x000000, 0);
            renderer.clear();
            renderer.render(cloudScene, camera);
            renderer.setRenderTarget(previousTarget);
            renderer.setClearColor(oldClear, oldAlpha);
            renderer.shadowMap.enabled = shadowsEnabled;
        }
    };
}
