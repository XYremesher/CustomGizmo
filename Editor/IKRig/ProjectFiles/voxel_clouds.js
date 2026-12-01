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
    const nodes = [
        new THREE.Vector4(-55, -4, -35, 11),
        new THREE.Vector4(-8, 2, -55, 13),
        new THREE.Vector4(50, -3, -30, 10),
        new THREE.Vector4(-52, 0, 45, 11),
        new THREE.Vector4(0, -5, 50, 10),
        new THREE.Vector4(50, 3, 45, 12),
        new THREE.Vector4(25, -2, 4, 8)
    ];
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
            uBottom: { value: new THREE.Vector3(0.25, 0.34, 0.45) },
            uTop: { value: new THREE.Vector3(0.73, 0.82, 0.92) },
            uSunColor: { value: new THREE.Vector3(0.25, 0.24, 0.22) },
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
            uniform vec4 uNodes[7];
            uniform vec3 uDomain;
            uniform vec3 uSun;
            uniform vec3 uBottom;
            uniform vec3 uTop;
            uniform vec3 uSunColor;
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
                for (int i = 0; i < 7; i++) {
                    vec3 q = (p - uNodes[i].xyz) / uNodes[i].w;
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
                return mask * smoothstep(0.38, 0.78, n + mask * 0.34) * 1.35;
            }
            void main() {
                vec3 rd = uOrtho > 0.5 ? normalize(uViewDir) : normalize(vLocalPos - vLocalCamera);
                vec3 ro = uOrtho > 0.5 ? vLocalPos - rd * 500.0 : vLocalCamera;
                vec2 hit = boxHit(ro, rd);
                if (hit.y <= 0.0) discard;
                float stepSize = hit.y / 18.0;
                float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
                float distance = jitter * stepSize;
                float transmittance = 1.0;
                vec3 light = vec3(0.0);
                for (int i = 0; i < 18; i++) {
                    if (distance >= hit.y || transmittance < 0.01) break;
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
                        vec3 color = shade + uSunColor * sunlight;
                        float stepTransmittance = exp(-density * stepSize * 0.55);
                        light += transmittance * color * (1.0 - stepTransmittance);
                        transmittance *= stepTransmittance;
                    }
                    distance += stepSize;
                }
                float alpha = 1.0 - transmittance;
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
        setAtmosphere(sun, bottom, top, sunColor) {
            material.uniforms.uSun.value.copy(sun);
            material.uniforms.uBottom.value.copy(bottom);
            material.uniforms.uTop.value.copy(top);
            material.uniforms.uSunColor.value.copy(sunColor);
        },
        render(camera, delta, resolution) {
            const width = Math.max(1, Math.floor(resolution.x * 0.5));
            const height = Math.max(1, Math.floor(resolution.y * 0.5));
            if (target.width !== width || target.height !== height) target.setSize(width, height);
            elapsed += delta;
            material.uniforms.uTime.value = elapsed;
            material.uniforms.uOrtho.value = camera.isOrthographicCamera ? 1 : 0;
            camera.getWorldDirection(viewDir);
            material.uniforms.uViewDir.value.copy(viewDir);
            mesh.position.set(camera.position.x, camera.position.y + 25, camera.position.z);
            mesh.updateMatrixWorld();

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
