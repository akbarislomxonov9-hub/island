import * as THREE from 'three';

// ============================================================================
// HYPERREALISTIC 3D PHYSICAL ISLAND BUILDER (FLAT SLAB + 3D GLOBE MODE)
// Combines the exact Version-32 3D ocean water optics (smooth-ridged wavelets,
// multi-angle wind chop, glossy sky-blue Fresnel ridge sheen, and cohesive
// crest foam) with shallow coastal turquoise lagoons, lapping beach surf,
// 3D curved coconut palms, and an interactive Flat <-> 3D Globe toggle.
// ============================================================================

const GRID_W = 256;
const GRID_H = 176;
const WORLD_W = 10.4;
const WORLD_D = 6.8;
const R_GLOBE = 2.15;
const GLOBE_CENTER_Y = 0.04;
const MAX_PALMS = 56;
const MAX_ROCKS = 32;

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y) {
  let v = 0.0;
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    v += a * valueNoise(x, y);
    const nx = x * 1.6 - y * 1.2 + 11.3;
    const ny = x * 1.2 + y * 1.6 + 23.7;
    x = nx;
    y = ny;
    a *= 0.5;
  }
  return v;
}

// Organic, non-boxy invisible boundary distance (< 0 inside the ocean basin)
function organicBasinDistance(x, z) {
  const nx = x / (WORLD_W * 0.455);
  const nz = z / (WORLD_D * 0.455);
  const angle = Math.atan2(nz, nx);
  const warp =
    0.065 * Math.sin(angle * 3.0 + 0.5) +
    0.045 * Math.cos(angle * 5.0 - 0.9) +
    0.035 * Math.sin(x * 0.60 + z * 0.50);
  const r = Math.pow(Math.pow(Math.abs(nx), 2.10) + Math.pow(Math.abs(nz), 2.10), 1.0 / 2.10);
  return (r - (1.0 + warp)) * 3.2;
}

// Convert flat world (x, z) to unit sphere normal & tangent basis
function xzToSphereBasis(x, z) {
  const u = THREE.MathUtils.clamp((x / WORLD_W) + 0.5, 0.0, 1.0);
  const v = THREE.MathUtils.clamp((z / WORLD_D) + 0.5, 0.0, 1.0);
  const lon = (u - 0.5) * Math.PI * 2.0;
  const lat = (0.5 - v) * Math.PI;
  const cosLat = Math.cos(lat);
  const sinLat = Math.sin(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  return {
    nx: cosLat * sinLon,
    ny: sinLat,
    nz: cosLat * cosLon,
    tx: cosLon,
    ty: 0.0,
    tz: -sinLon,
    bx: sinLat * sinLon,
    by: -cosLat,
    bz: sinLat * cosLon
  };
}

// Convert 3D unit sphere normal (nx, ny, nz) back to flat world (x, z)
function sphereNormalToXZ(nx, ny, nz) {
  const lon = Math.atan2(nx, nz); // [-pi, +pi]
  const lat = Math.asin(THREE.MathUtils.clamp(ny, -1.0, 1.0)); // [-pi/2, +pi/2]
  const u = (lon / (Math.PI * 2.0)) + 0.5;
  const v = 0.5 - (lat / Math.PI);
  return {
    x: (u - 0.5) * WORLD_W,
    z: (v - 0.5) * WORLD_D,
    u,
    v
  };
}

// ============================================================================
// SHADERS FOR THE 3D ISLAND & VERSION-32 SPLASHING OCEAN (FLAT & 3D GLOBE)
// ============================================================================

const ISLAND_VERTEX_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uIslandState; // R: hSand, G: hWave, B: foamAgitation, A: waterDomain
  uniform float uTime;
  uniform float uGlobeMorph;      // 0.0 = Flat Slab, 1.0 = 3D Sphere / Globe

  varying vec2 vSimUv;
  varying vec3 vWorldPos;
  varying float vSandH;
  varying float vWaveH;
  varying float vDomain;
  varying vec3 vSphereN;
  varying vec3 vSphereT;
  varying vec3 vSphereB;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vSimUv = vec2(uv.x, 1.0 - uv.y);

    vec4 st = texture2D(uIslandState, vSimUv);
    float hSand = st.r;
    float hWave = st.g;
    float waterDom = st.a;

    float lon = (vSimUv.x - 0.5) * 6.28318530718;
    float lat = (0.5 - vSimUv.y) * 3.14159265359;
    float cosLat = cos(lat);
    float sinLat = sin(lat);
    float sinLon = sin(lon);
    float cosLon = cos(lon);

    vec3 sphereN = vec3(cosLat * sinLon, sinLat, cosLat * cosLon);
    vec3 sphereT = vec3(cosLon, 0.0, -sinLon);
    vec3 sphereB = vec3(sinLat * sinLon, -cosLat, sinLat * cosLon);

    // Seamless wave coordinates (periodic across the globe seam & poles)
    vec2 globeWaveXZ = vec2(sphereN.x * 2.8 + sphereN.z * 1.6, -sphereN.y * 2.6 + sphereN.z * 1.4);
    vec2 pXZ = mix(position.xz, globeWaveXZ, uGlobeMorph);

    // Smooth non-commensurate 3D ocean swells
    float w1 = sin(dot(pXZ, vec2(0.766, -0.643)) * 2.2 - uTime * 0.85) * 0.015;
    float w2 = sin(dot(pXZ, vec2(0.588, -0.809)) * 3.2 - uTime * 1.05 + 1.7) * 0.010;
    float w3 = sin(dot(pXZ, vec2(0.875, -0.485)) * 4.4 - uTime * 1.20 + 3.4) * 0.007;
    float chop = (noise2D(pXZ * 2.5 + vec2(uTime * 0.35, -uTime * 0.28)) - 0.5) * 0.010;

    float depthEst = max(0.0, -hSand);
    float shoal = smoothstep(0.0, 0.06, depthEst);
    float ambientWave = (w1 + w2 + w3 + chop) * (0.35 + 0.65 * shoal);

    float waterSurfY = hWave * 0.14 + ambientWave;

    float edgeTaper = mix(smoothstep(-0.18, 0.25, waterDom), 1.0, uGlobeMorph);
    float effWaterY = mix(-0.08, waterSurfY, edgeTaper);

    float topY = max(hSand, effWaterY);

    vSandH = hSand;
    vWaveH = waterSurfY;
    vDomain = waterDom;

    vec3 flatPos = vec3(position.x, topY, position.z);
    float globeR = 2.15 + topY * 0.92;
    vec3 globePos = vec3(0.0, 0.04, 0.0) + sphereN * globeR;
    vec3 pos = mix(flatPos, globePos, uGlobeMorph);

    vSphereN = normalize(mix(vec3(0.0, 1.0, 0.0), sphereN, uGlobeMorph));
    vSphereT = normalize(mix(vec3(1.0, 0.0, 0.0), sphereT, uGlobeMorph));
    vSphereB = normalize(mix(vec3(0.0, 0.0, 1.0), sphereB, uGlobeMorph));

    vWorldPos = pos;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const ISLAND_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vSimUv;
  varying vec3 vWorldPos;
  varying float vSandH;
  varying float vWaveH;
  varying float vDomain;
  varying vec3 vSphereN;
  varying vec3 vSphereT;
  varying vec3 vSphereB;

  uniform sampler2D uIslandState;
  uniform vec2 uTexelSize;
  uniform float uTime;
  uniform float uGlobeMorph;
  uniform vec3 uSunDir;
  uniform vec3 uCameraPos;

  uniform int uPalmCount;
  uniform vec4 uPalmBase[56];  // xyz: root world pos, w: height * growthScale
  uniform vec4 uPalmLean[56];  // xy: lean tangent offset at crown, z: crownRadius, w: seedPhase

  uniform int uRockCount;
  uniform vec4 uRockData[32];  // xyz: world pos, w: radius

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    // Quintic C2-continuous interpolation eliminates all grid derivative creases on reflective water normals
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * noise2D(p);
      p = rot * p * 2.03 + vec2(7.3, 19.1);
      a *= 0.5;
    }
    return v;
  }

  // ==========================================================================
  // EXACT VERSION 32 SMOOTH-RIDGED 3D OCEAN WAVELET & SWELL FUNCTIONS
  // ==========================================================================
  float smoothRidgeWave(float phase, float sharpness) {
    float s = sin(phase);
    float r = 1.0 - sqrt(s * s + 0.025);
    return pow(max(0.0, r), sharpness) - 0.42;
  }

  float smoothRidgedWavelet(vec2 p) {
    float n = noise2D(p) * 2.0 - 1.0;
    float r = 1.0 - sqrt(n * n + 0.020);
    return r * r - 0.44;
  }

  float evaluateOceanHeightP(vec2 p, float time, float simH, float agitation) {
    float t = mod(time, 628.31853);
    vec2 warp1 = vec2(
      noise2D(p * 0.75 + vec2(t * 0.035, -t * 0.025)),
      noise2D(p * 0.75 + vec2(7.3, 2.9) + vec2(-t * 0.025, t * 0.035))
    ) - 0.5;
    vec2 pw = p + warp1 * 0.30;

    vec2 warp2 = vec2(
      noise2D(pw * 2.0 + vec2(-t * 0.06, t * 0.05)),
      noise2D(pw * 2.0 + vec2(13.1, 6.4) - t * 0.05)
    ) - 0.5;
    vec2 wakeDisplace = vec2(
      noise2D(pw * 3.2 + vec2(t * 0.22, 1.7)) - 0.5,
      noise2D(pw * 3.2 + vec2(8.4, -t * 0.22)) - 0.5
    ) * agitation * 0.28;
    vec2 pm = pw + warp2 * 0.13 + wakeDisplace;

    // 1. Diagonal Ocean Swells (sweeping bottom-left to top-right, exact v=32)
    vec2 d1 = vec2( 0.766, -0.643);
    vec2 d2 = vec2( 0.588, -0.809);
    vec2 d3 = vec2( 0.875, -0.485);
    vec2 d4 = vec2( 0.407, -0.914);

    float env1 = 0.55 + 0.70 * noise2D(pw * 0.85 + vec2(1.4, 3.2) + t * 0.025);
    float env2 = 0.55 + 0.70 * noise2D(pw * 1.10 + vec2(6.8, 2.1) - t * 0.030);

    float swell = 0.0;
    swell += smoothRidgeWave(dot(pm, d1) * 3.8 - t * 0.65, 1.45) * 0.26 * env1;
    swell += smoothRidgeWave(dot(pm, d2) * 5.6 - t * 0.78 + 1.7, 1.40) * 0.19 * env2;
    swell += smoothRidgeWave(dot(pm, d3) * 7.8 - t * 0.88 + 3.4, 1.35) * 0.13;
    swell += smoothRidgeWave(dot(pm, d4) * 10.5 - t * 0.72 + 0.9, 1.30) * 0.09;

    // 2. Multi-Angle Intersecting Wind Chop (exact v=32)
    vec2 d5 = vec2( 0.927, -0.375);
    vec2 d6 = vec2( 0.225, -0.974);
    vec2 d7 = vec2( 0.682,  0.731);
    vec2 d8 = vec2(-0.309, -0.951);
    vec2 d9 = vec2( 0.970,  0.242);

    float chop = 0.0;
    chop += smoothRidgeWave(dot(pm, d5) * 13.0 - t * 1.05 + 2.1, 1.30) * 0.075;
    chop += smoothRidgeWave(dot(pm, d6) * 16.8 - t * 1.18 + 4.5, 1.30) * 0.062;
    chop += smoothRidgeWave(dot(pm, d7) * 21.5 - t * 0.95 + 1.2, 1.25) * 0.048;
    chop += smoothRidgeWave(dot(pm, d8) * 27.5 - t * 1.25 + 3.8, 1.25) * 0.036;
    chop += smoothRidgeWave(dot(pm, d9) * 35.0 - t * 1.35 + 0.6, 1.20) * 0.025;

    // 3. 4 Octaves of Golden-Angle Rotated Smooth-Ridged Wavelets (natural 3D water ripples)
    mat2 rotGA = mat2(-0.7373688, 0.6754903, -0.6754903, -0.7373688);
    vec2 q = pm * 2.5;
    float wavelets = 0.0;
    wavelets += smoothRidgedWavelet(q + vec2(t * 0.12, -t * 0.09)) * 0.16;
    q = rotGA * q * 1.90;
    wavelets += smoothRidgedWavelet(q + vec2(-t * 0.15, t * 0.11) + vec2(7.4, 3.1)) * 0.095;
    q = rotGA * q * 1.92;
    wavelets += smoothRidgedWavelet(q + vec2(t * 0.18, t * 0.14) + vec2(19.2, 8.7)) * 0.054;
    q = rotGA * q * 1.95;
    wavelets += smoothRidgedWavelet(q + vec2(-t * 0.22, -t * 0.17) + vec2(33.7, 14.5)) * 0.028;

    return (swell + chop + wavelets * (1.0 + agitation * 0.85)) * 0.0155 + simH * 0.014;
  }

  float evaluateOceanBlended(vec2 p1, vec2 p2, float backBlend, float time, float simH, float agitation) {
    float h1 = evaluateOceanHeightP(p1, time, simH, agitation);
    if (backBlend <= 0.001) return h1;
    float h2 = evaluateOceanHeightP(p2, time, simH, agitation);
    return mix(h1, h2, backBlend);
  }

  float sdSegment2D(vec2 p, vec2 a, vec2 b, out float tOut) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    tOut = clamp(dot(pa, ba) / max(1e-5, dot(ba, ba)), 0.0, 1.0);
    return length(pa - ba * tOut);
  }

  float evalFrondShadowLobe(vec2 q, float angle, float len, float widthScale, float bend, float seed) {
    float c = cos(angle);
    float s = sin(angle);
    vec2 f = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
    float u = f.x / max(0.08, len);
    if (u < -0.04 || u > 1.04) return 0.0;

    float uClamp = clamp(u, 0.0, 1.0);
    float spineCurve = bend * uClamp * uClamp * len;
    float signedDy = f.y - spineCurve;
    float dy = abs(signedDy);

    float envWidth = sin(pow(uClamp, 0.68) * 3.14159265) * 0.135 * widthScale;
    float leafletPhase = uClamp * 19.0 - pow(dy / max(0.02, envWidth), 0.85) * 3.2 + seed * 6.0;
    float notch = smoothstep(0.25, 0.82, sin(leafletPhase));
    float effWidth = max(0.002, envWidth * (1.0 - 0.52 * notch * smoothstep(0.18, 0.75, dy / max(0.02, envWidth))));

    return (1.0 - smoothstep(effWidth * 0.55, effWidth, dy)) * (1.0 - smoothstep(0.88, 1.02, u)) * smoothstep(-0.03, 0.05, u);
  }

  float computePalmAndRockShadow(vec3 worldPos, vec3 sunDir, vec3 T_frag, vec3 N_frag, vec3 B_frag) {
    float shadowAcc = 0.0;

    for (int i = 0; i < 56; i++) {
      if (i >= uPalmCount) break;
      vec4 base = uPalmBase[i];
      float treeH = base.w;
      if (treeH < 0.05) continue;

      vec3 rel = worldPos - base.xyz;
      if (dot(rel, rel) > 3.6) continue;

      // Construct constant orthonormal tangent frame (T_p, N_p, B_p) at the palm's own root!
      vec3 sphereN_p = normalize(base.xyz - vec3(0.0, 0.04, 0.0));
      vec3 N_p = normalize(mix(vec3(0.0, 1.0, 0.0), sphereN_p, uGlobeMorph));
      vec3 horizT = (abs(sphereN_p.x) + abs(sphereN_p.z) > 1e-4)
        ? normalize(vec3(sphereN_p.z, 0.0, -sphereN_p.x))
        : vec3(1.0, 0.0, 0.0);
      vec3 T_p = normalize(mix(vec3(1.0, 0.0, 0.0), horizT, uGlobeMorph));
      T_p = normalize(T_p - N_p * dot(T_p, N_p));
      vec3 B_p = normalize(cross(T_p, N_p));

      float sunNorm = dot(sunDir, N_p);
      float dayVis = smoothstep(0.02, 0.24, sunNorm);
      if (dayVis <= 0.001) continue;

      vec2 sunSlope = vec2(dot(sunDir, T_p), dot(sunDir, B_p)) / max(0.26, sunNorm);

      vec4 lean = uPalmLean[i];
      vec2 localPosXZ = vec2(dot(rel, T_p), dot(rel, B_p));
      float dyCrown = max(0.05, treeH);

      vec2 crownXZ = lean.xy;
      vec2 shadowCenterXZ = crownXZ - sunSlope * dyCrown;

      vec2 dCrown = localPosXZ - shadowCenterXZ;
      float crownR = lean.z;
      float distCrown = length(dCrown);

      vec2 midTrunkXZ = lean.xy * 0.56 - sunSlope * (dyCrown * 0.52) + vec2(-lean.y, lean.x) * 0.12;
      float t1, t2;
      float dSeg1 = sdSegment2D(localPosXZ, vec2(0.0), midTrunkXZ, t1);
      float dSeg2 = sdSegment2D(localPosXZ, midTrunkXZ, shadowCenterXZ, t2);
      float trunkWidth1 = mix(0.044, 0.030, t1);
      float trunkWidth2 = mix(0.030, 0.022, t2);
      float trunkShad = max(
        1.0 - smoothstep(trunkWidth1 * 0.38, trunkWidth1, dSeg1),
        1.0 - smoothstep(trunkWidth2 * 0.38, trunkWidth2, dSeg2)
      );
      shadowAcc = max(shadowAcc, trunkShad * 0.90 * dayVis);

      if (distCrown < crownR * 1.35) {
        float seed = lean.w;
        float swayX = sin(uTime * 1.7 + seed * 6.2) * 0.020;
        float swayZ = cos(uTime * 1.35 + seed * 4.7) * 0.020;
        vec2 q = dCrown + vec2(swayX, swayZ);

        float baseAng = seed * 6.2831853;
        float crownShad = (1.0 - smoothstep(crownR * 0.06, crownR * 0.22, distCrown)) * 0.92;

        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 0.00, crownR * 1.06, 1.08,  0.34, seed + 0.1));
        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 0.82, crownR * 0.90, 0.98, -0.30, seed + 1.3));
        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 1.68, crownR * 1.08, 1.12,  0.38, seed + 2.7));
        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 2.55, crownR * 0.84, 0.94,  0.26, seed + 3.9));
        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 3.45, crownR * 0.98, 1.04, -0.36, seed + 5.1));
        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 4.38, crownR * 1.02, 1.10,  0.32, seed + 6.4));
        crownShad = max(crownShad, evalFrondShadowLobe(q, baseAng + 5.30, crownR * 0.88, 0.96, -0.28, seed + 7.8));

        shadowAcc = max(shadowAcc, crownShad * 0.88 * dayVis);
      }
    }

    float fragSunNorm = dot(sunDir, N_frag);
    float fragDayVis = smoothstep(0.02, 0.24, fragSunNorm);
    if (fragDayVis > 0.001) {
      vec2 fragSunSlope = vec2(dot(sunDir, T_frag), dot(sunDir, B_frag)) / max(0.26, fragSunNorm);
      for (int j = 0; j < 32; j++) {
        if (j >= uRockCount) break;
        vec4 rk = uRockData[j];
        if (rk.w < 0.02) continue;
        vec3 relR = worldPos - rk.xyz;
        if (dot(relR, relR) > 1.2) continue;
        vec2 localRockXZ = vec2(dot(relR, T_frag), dot(relR, B_frag));
        vec2 offset = localRockXZ + fragSunSlope * rk.w * 0.45;
        float dR = length(offset) / (rk.w * 1.15);
        if (dR < 1.0) {
          shadowAcc = max(shadowAcc, (1.0 - smoothstep(0.32, 1.0, dR)) * 0.76 * fragDayVis);
        }
      }
    }

    return shadowAcc;
  }

  void main() {
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(uCameraPos - vWorldPos);

    vec3 N_base = normalize(vSphereN);
    vec3 T = normalize(vSphereT - N_base * dot(vSphereT, N_base));
    vec3 B = normalize(cross(T, N_base));

    vec4 st = texture2D(uIslandState, vSimUv);
    float hSand = st.r;
    float hWave = st.g;
    float agitation = st.b;
    float waterDom = st.a;

    // Seamless longitude neighbor wrapping when in Globe mode
    float wrapFlag = step(0.5, uGlobeMorph);
    float uRight = mix(vSimUv.x + uTexelSize.x, fract(vSimUv.x + uTexelSize.x), wrapFlag);
    float uLeft  = mix(vSimUv.x - uTexelSize.x, fract(vSimUv.x - uTexelSize.x + 1.0), wrapFlag);

    vec4 stR = texture2D(uIslandState, vec2(uRight, vSimUv.y));
    vec4 stL = texture2D(uIslandState, vec2(uLeft,  vSimUv.y));
    vec4 stU = texture2D(uIslandState, vSimUv + vec2(0.0, uTexelSize.y));
    vec4 stD = texture2D(uIslandState, vSimUv - vec2(0.0, uTexelSize.y));

    // Seam-free & pole-free Lambert Azimuthal spherical charts for 3D Globe
    vec3 s = N_base;
    vec2 pGlobe1 = s.xy * (2.05 / sqrt(max(0.18, 1.0 + s.z)));
    vec2 pGlobe2 = vec2(-s.x, s.y) * (2.05 / sqrt(max(0.18, 1.0 - s.z))) + vec2(3.7, 2.3);
    float backBlend = smoothstep(-0.20, -0.68, s.z) * uGlobeMorph;

    vec2 pGlobeBlend = mix(pGlobe1, pGlobe2, backBlend);
    vec2 pXZ = mix(vWorldPos.xz, vec2(pGlobeBlend.x * 2.32, -pGlobeBlend.y * 2.44), uGlobeMorph);
    vec2 p1  = mix(vec2(vWorldPos.x * 0.43, -vWorldPos.z * 0.41), pGlobe1, uGlobeMorph);
    vec2 p   = mix(p1, pGlobe2, backBlend);

    float tWrap = mod(uTime, 628.31853);

    // ========================================================================
    // 1. SMOOTH BOUNDARY THAT MELTS & DISSOLVES INTO WHITE FOAM ON WHITE SPACE
    // (In Globe Mode, the ocean wraps 100% around the 3D sphere with no edge cutoff)
    // ========================================================================
    float rimSwell1 = sin(pXZ.x * 0.85 + pXZ.y * 0.68 - tWrap * 1.15) * 0.10;
    float rimSwell2 = cos(pXZ.x * 0.62 - pXZ.y * 0.92 + tWrap * 0.90) * 0.08;
    float rimWave   = (noise2D(pXZ * 0.45 + vec2(tWrap * 0.05, -tWrap * 0.04)) - 0.5) * 0.14;

    float effectiveDom = mix(waterDom, 1.35, uGlobeMorph);
    float dynamicRim = effectiveDom + rimSwell1 + rimSwell2 + rimWave + hWave * 0.55 + max(0.0, hSand + 0.05) * 2.5;

    float totalAlpha = mix(smoothstep(-0.04, 0.14, dynamicRim), 1.0, uGlobeMorph);
    if (totalAlpha < 0.004) discard;

    // ========================================================================
    // 2. SUNLIT TROPICAL CORAL SAND BEACH & WET SHORELINE
    // ========================================================================
    float shadowMask = computePalmAndRockShadow(vWorldPos, L, T, N_base, B);

    float microSand = (noise2D(pXZ * 30.0) - 0.5) * 0.008 + (noise2D(pXZ * 75.0) - 0.5) * 0.004;
    float dSandU = (stL.r - stR.r) * 7.5 + microSand * 2.0;
    float dSandV = (stD.r - stU.r) * 7.5 + microSand * 2.0;
    vec3 sandNormal = normalize(N_base + T * dSandU + B * dSandV);

    float swashWave1 = sin(pXZ.x * 2.1 + pXZ.y * 1.7 - tWrap * 2.1) * 0.5 + 0.5;
    float swashWave2 = cos(pXZ.x * 3.4 - pXZ.y * 2.6 + tWrap * 1.6) * 0.5 + 0.5;
    float swashNoise = fbm(pXZ * 2.8 + vec2(tWrap * 0.16, -tWrap * 0.12));
    float dynamicShoreline = (swashWave1 * 0.014 + swashWave2 * 0.009) * (0.55 + 0.75 * swashNoise);

    float waterDepth = (vWaveH + dynamicShoreline) - hSand;

    float rawSandDiff = dot(sandNormal, L);
    float sandDiff = mix(
      clamp(rawSandDiff, 0.0, 1.0),
      clamp(rawSandDiff * 0.65 + 0.38, 0.0, 1.0),
      uGlobeMorph
    );
    vec3 drySandSunlit = vec3(0.978, 0.948, 0.825);
    vec3 drySandSlope  = vec3(0.912, 0.868, 0.715);
    vec3 wetSandCol    = vec3(0.795, 0.748, 0.595);

    float wetness = 1.0 - smoothstep(-0.012, 0.065, hSand - (vWaveH + dynamicShoreline));
    vec3 sandCol = mix(drySandSlope, drySandSunlit, smoothstep(0.20, 0.82, sandDiff));
    sandCol = mix(sandCol, wetSandCol, wetness * 0.58);

    vec3 H_sun = normalize(L + V);
    float wetSheen = pow(clamp(dot(sandNormal, H_sun), 0.0, 1.0), 48.0) * wetness * (1.0 - smoothstep(-0.005, 0.015, waterDepth));
    sandCol += vec3(0.95, 0.97, 1.0) * wetSheen * 0.26;

    // Fine organic sand-grain & micro-pebble stippling
    vec2 pebbleCell = floor(pXZ * 38.0);
    vec2 pebbleLocal = fract(pXZ * 38.0) - 0.5;
    float pSeed = hash12(pebbleCell);
    vec2 jitter = (vec2(hash12(pebbleCell + 3.1), hash12(pebbleCell + 7.4)) - 0.5) * 0.48;
    float pebbleDot = 1.0 - smoothstep(0.08, 0.22, length(pebbleLocal - jitter));
    float coastalBand = (1.0 - smoothstep(0.02, 0.34, hSand)) * smoothstep(-0.01, 0.025, hSand);
    float pebbleThreshold = mix(0.970, 0.850, coastalBand);
    float isPebble = step(pebbleThreshold, pSeed) * pebbleDot * smoothstep(-0.005, 0.02, hSand);

    // Subtle small olive coastal scrub tufts
    vec2 scrubCell = floor(pXZ * 7.2);
    vec2 scrubLocal = fract(pXZ * 7.2) - 0.5;
    float sSeed = hash12(scrubCell + 19.3);
    vec2 sJitter = (vec2(hash12(scrubCell + 2.3), hash12(scrubCell + 8.9)) - 0.5) * 0.52;
    float scrubDist = length(scrubLocal - sJitter);
    float scrubNoise = fbm(pXZ * 24.0);
    float isScrub = step(0.938, sSeed) * (1.0 - smoothstep(0.04, 0.16, scrubDist - scrubNoise * 0.06)) * smoothstep(0.06, 0.15, hSand);

    sandCol = mix(sandCol, vec3(0.46, 0.42, 0.30), isPebble * 0.65);
    sandCol = mix(sandCol, vec3(0.45, 0.52, 0.30), isScrub * 0.62);
    sandCol += microSand * 0.50;

    // Subtle 3D spherical lighting form on the sandy island when in Globe mode
    float globeIslandLight = mix(1.0, 0.72 + 0.32 * smoothstep(-0.55, 0.65, dot(N_base, L)), uGlobeMorph);
    sandCol *= globeIslandLight;

    vec3 palmShadowSandTint = vec3(0.42, 0.52, 0.58);
    vec3 finalSurface = mix(sandCol, palmShadowSandTint * (0.88 + 0.12 * sandCol), shadowMask * 0.84);

    // ========================================================================
    // 3. REALISTIC VERSION-32 3D OCEAN WATER + SHALLOW COASTAL TURQUOISE LAGOON
    // ========================================================================
    if (waterDepth > -0.015) {
      float submergeMask = smoothstep(-0.014, 0.012, waterDepth);
      float d = max(0.0, waterDepth);

      // Exact Version 32 finite-difference step & derivative scale in p-space!
      vec2 eps = vec2(0.0014, 0.0014);
      vec2 epsP = vec2(eps.x * 4.48, eps.y * 2.80);

      float waterH = evaluateOceanBlended(p1, pGlobe2, backBlend, tWrap, hWave, agitation);
      float hR = evaluateOceanBlended(p1 + vec2(epsP.x, 0.0), pGlobe2 + vec2(epsP.x, 0.0), backBlend, tWrap, stR.g, stR.b);
      float hL = evaluateOceanBlended(p1 - vec2(epsP.x, 0.0), pGlobe2 - vec2(epsP.x, 0.0), backBlend, tWrap, stL.g, stL.b);
      float hU = evaluateOceanBlended(p1 + vec2(0.0, epsP.y), pGlobe2 + vec2(0.0, epsP.y), backBlend, tWrap, stD.g, stD.b);
      float hD = evaluateOceanBlended(p1 - vec2(0.0, epsP.y), pGlobe2 - vec2(0.0, epsP.y), backBlend, tWrap, stU.g, stU.b);

      float smoothWarp = (noise2D(pXZ * 1.15 + vec2(tWrap * 0.08, -tWrap * 0.06)) - 0.5) * 0.14
                       + (noise2D(pXZ * 2.30 - vec2(tWrap * 0.11,  tWrap * 0.09)) - 0.5) * 0.06;
      float rDist = dynamicRim + smoothWarp;

      // Swells calm down naturally as they slide into the outer shallow foam-dissolve zone (1.0 on Globe)
      float rimCalm = mix(smoothstep(0.18, 0.78, rDist), 1.0, uGlobeMorph);
      vec2 waveGrad = vec2((hL - hR) / (2.0 * eps.x), (hD - hU) / (2.0 * eps.y)) * (0.22 + 0.78 * rimCalm);
      float laplacian = (hL + hR + hU + hD - 4.0 * waterH) / (eps.x * 14.0) * 0.50 * rimCalm;

      vec2 totalSlope = waveGrad * 1.65;
      vec3 N_water = normalize(vec3(totalSlope.x, totalSlope.y, 1.0));

      vec3 V_water = normalize(vec3(-p.x * 0.055, -p.y * 0.088, 0.92));
      vec3 L_ocean = normalize(vec3(L.x * 0.65 - 0.45, -L.z * 0.65 + 0.48, max(0.45, L.y * 0.85)));

      // 1. Calm, Translucent Marine-Blue & Turquoise-Cerulean Water Body (exact v=32)
      vec3 deepTroughBlue   = vec3(0.017, 0.076, 0.158);
      vec3 midMarineBlue    = vec3(0.026, 0.124, 0.226);
      vec3 sunlitCerulean   = vec3(0.038, 0.188, 0.308);
      vec3 shallowTurquoise = vec3(0.048, 0.258, 0.390);

      // Shoals to turquoise near sandy island beaches (and near outer white boundary in Flat mode)
      float rimShoal = (1.0 - smoothstep(0.22, 0.88, rDist)) * (1.0 - uGlobeMorph);
      float coastalShallow = exp(-d * 6.0) * 0.82 + rimShoal * 0.78;
      float shallowGrad = clamp(coastalShallow + (noise2D(p * 1.2) - 0.5) * 0.14, 0.0, 1.0);

      vec2 refractUv = p * 2.5 + N_water.xy * 0.08;
      float seabedMottle = noise2D(refractUv) * 0.55 + noise2D(refractUv * 2.4 + 4.7) * 0.45;
      float subShadowPatch = smoothstep(0.60, 0.80, noise2D(p * 1.2 + N_water.xy * 0.05 + 3.1));

      float facetTilt = dot(N_water.xy, normalize(vec2(-0.65, 0.76)));
      float slopeLight = clamp(0.50 + facetTilt * 1.05 + (dot(N_water, L_ocean) - 0.65) * 0.65, 0.0, 1.0);

      vec3 waterBase   = mix(midMarineBlue, shallowTurquoise, shallowGrad * 0.78);
      vec3 waterShaded = mix(deepTroughBlue, midMarineBlue * 0.90, shallowGrad * 0.50);
      vec3 waterCol    = mix(waterShaded, waterBase, smoothstep(0.08, 0.82, slopeLight));

      waterCol = mix(waterCol, mix(sunlitCerulean, shallowTurquoise * 1.06, shallowGrad * 0.60), smoothstep(0.55, 0.96, slopeLight) * 0.45);
      waterCol *= mix(0.94, 1.05, seabedMottle * (0.30 + 0.70 * shallowGrad));
      waterCol = mix(waterCol, deepTroughBlue * 0.86, subShadowPatch * 0.15 * (1.0 - shallowGrad * 0.45));

      // 2. Crisp yet Calm Wet Sky-Blue Fresnel Sheen on Sunlit Ripple Ridges & Slopes (exact v=32!)
      float cosTheta = clamp(dot(N_water, V_water), 0.0, 1.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 3.6);
      float ridgeCrease = clamp(max(0.0, -laplacian) * 0.15 + smoothstep(0.14, 0.46, length(N_water.xy)) * 0.35, 0.0, 1.0);
      float slopeSheen = smoothstep(0.04, 0.42, facetTilt) * (0.45 + 0.55 * ridgeCrease);
      float sheenWeight = clamp(fresnel * 0.85 + ridgeCrease * 0.28 + slopeSheen * 0.36, 0.0, 0.56);

      vec3 skySheenCol = mix(vec3(0.14, 0.31, 0.46), vec3(0.38, 0.58, 0.73), smoothstep(0.15, 0.65, ridgeCrease + max(0.0, facetTilt)));
      waterCol = mix(waterCol, skySheenCol, sheenWeight);

      // 3. Cohesive White Crest Foam Patches & Sparse Specular Streaks (exact v=32!)
      vec2 pOcean = p + N_water.xy * 0.045;
      mat2 swellRot = mat2(0.766, -0.643, 0.643, 0.766);
      vec2 pr = swellRot * pOcean;

      float cTopLeft   = exp(-length((pOcean - vec2(-1.45,  0.55)) * vec2(1.0, 1.5)) * 1.85);
      float cTopRight  = exp(-length((pOcean - vec2( 1.25,  0.65)) * vec2(1.2, 1.2)) * 1.95);
      float cBotCenter = exp(-length((pOcean - vec2(-0.18, -0.92)) * vec2(1.1, 1.1)) * 1.75);
      float driftZone  = smoothstep(0.65, 0.82, noise2D(pOcean * 0.68 + vec2(2.3, 5.1) + tWrap * 0.015)) * 0.82;
      float breakerZone = clamp(max(max(cTopLeft, cTopRight), max(cBotCenter, driftZone)), 0.0, 1.0);

      float foamTex = noise2D(vec2(pr.x * 3.6, pr.y * 1.9) - tWrap * 0.06) * 0.52
                    + noise2D(vec2(pr.x * 8.5, pr.y * 4.6) + tWrap * 0.09 + 5.7) * 0.31
                    + noise2D(vec2(pr.x * 19.0, pr.y * 11.0) - tWrap * 0.12 + 13.4) * 0.17;

      float crestElev = clamp((waterH + 0.005) * 42.0 + max(0.0, facetTilt) * 0.85 + ridgeCrease * 0.45, 0.0, 1.6);

      float wakeGroup = smoothstep(0.36, 0.68, noise2D(pOcean * 1.85 + vec2(3.7, 8.2) - tWrap * 0.05) * 0.65 + noise2D(pOcean * 4.2 + 1.9) * 0.35);
      float wakeBreaker = clamp((agitation * 0.85 + abs(hWave) * 1.8) * (0.35 + 0.85 * wakeGroup), 0.0, 0.90);
      float effectiveBreaker = clamp(max(breakerZone, wakeBreaker), 0.0, 1.0);

      float foamVal = effectiveBreaker * crestElev * (0.45 + 0.95 * foamTex) * smoothstep(0.04, 0.14, d) * rimCalm;

      vec3 glintH1 = normalize(vec3(-0.23, 0.26, 0.938));
      vec3 glintH2 = normalize(vec3(-0.31, 0.20, 0.930));
      float specGlint = pow(max(0.0, dot(N_water, glintH1)), 220.0) * 2.6
                      + pow(max(0.0, dot(N_water, glintH2)), 260.0) * 2.2;
      specGlint *= smoothstep(0.44, 0.66, foamTex + effectiveBreaker * 0.25) * rimCalm;

      float whitePatch = clamp(smoothstep(0.52, 0.57, foamVal) + smoothstep(0.48, 0.76, specGlint), 0.0, 1.0);
      float softSubFoam = smoothstep(0.43, 0.53, foamVal) * (1.0 - whitePatch);

      waterCol = mix(waterCol, vec3(0.40, 0.62, 0.78), softSubFoam * 0.48);
      waterCol = mix(waterCol, vec3(1.42, 1.44, 1.48), whitePatch);

      // Apply Version 32 ACES Filmic Tone Mapping + Gamma to the ocean water
      vec3 x = waterCol * 1.08;
      vec3 acesWater = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
      vec3 srgbWater = pow(acesWater, vec3(1.0 / 2.2));

      // Blend with refracted shallow sandbar & turquoise lagoon near the island shoreline!
      float sandTransmittance = exp(-d * 10.5);
      vec3 shallowLagoonTint = mix(vec3(0.14, 0.68, 0.78), finalSurface * vec3(0.84, 0.96, 0.99), 0.65);
      srgbWater = mix(srgbWater, shallowLagoonTint, sandTransmittance * 0.84);

      // Apply palm frond & boulder shadows across the water surface
      srgbWater = mix(srgbWater, srgbWater * vec3(0.48, 0.59, 0.68), shadowMask * 0.64);

      // ======================================================================
      // 4. INNER BEACH SURF + OUTER BOUNDARY BLEEDING & DISSOLVING INTO WHITE FOAM
      // ======================================================================
      float foamNoise = fbm(pXZ * 2.8 + N_water.xy * 0.10 + vec2(tWrap * 0.14, -tWrap * 0.11));
      float laceNoise = fbm(pXZ * 6.2 - N_water.xy * 0.08 - vec2(tWrap * 0.20,  tWrap * 0.16));

      // A. Lapping white shoreline surf along the island's sandy beach
      float shoreBand = exp(-d * 20.0) * smoothstep(-0.28, -0.002, hSand);
      float swashLine1 = smoothstep(0.38, 0.84, sin(d * 54.0 - tWrap * 3.0 + foamNoise * 4.0));
      float swashLine2 = exp(-pow((d - 0.007) * 125.0, 2.0)) * (0.58 + 0.42 * laceNoise);
      float beachSurf = shoreBand * swashLine1 * (0.45 + 0.65 * laceNoise) * 0.88 + swashLine2 * 0.80;

      // B. Foam rings around coastal boulders (works in 3D on both Flat and Globe!)
      float rockFoam = 0.0;
      for (int j = 0; j < 32; j++) {
        if (j >= uRockCount) break;
        vec4 rk = uRockData[j];
        if (rk.w < 0.02) continue;
        float distRock = length(vWorldPos - rk.xyz) - rk.w * 0.88;
        if (distRock > -0.04 && distRock < 0.24) {
          float rRing = exp(-abs(distRock - 0.03) * 20.0) * (0.5 + 0.5 * sin(distRock * 45.0 - tWrap * 3.2 + foamNoise * 4.0));
          rockFoam = max(rockFoam, rRing * 0.80);
        }
      }

      float innerFoam = clamp(beachSurf + rockFoam, 0.0, 1.0);
      srgbWater = mix(srgbWater, vec3(0.98, 0.992, 1.0), innerFoam * 0.90);

      // C. Outer Boundary (Flat Mode only): Ocean bleeds smoothly into shallow coastal turquoise
      //    & seafoam-aqua, rolls outward in overlapping beach-swash arcs, and dissolves into white foam!
      if (uGlobeMorph < 0.99) {
        float flatWeight = 1.0 - uGlobeMorph;
        vec3 studioWhite = vec3(0.988, 0.990, 0.994);
        float rFoam = rDist + (foamNoise - 0.5) * 0.16 + (laceNoise - 0.5) * 0.06;

        float turquoiseShoal = (1.0 - smoothstep(0.32, 1.12, rFoam)) * flatWeight;
        float paleAquaShoal  = (1.0 - smoothstep(0.20, 0.68, rFoam)) * flatWeight;
        vec3 coastalTurquoise = vec3(0.11, 0.56, 0.73);
        vec3 crystalSeafoam   = vec3(0.68, 0.90, 0.95);

        srgbWater = mix(srgbWater, coastalTurquoise, turquoiseShoal * 0.78);
        srgbWater = mix(srgbWater, crystalSeafoam, paleAquaShoal * 0.84);

        float swashGroup1 = smoothstep(0.26, 0.76, noise2D(pXZ * 0.68 + vec2(tWrap * 0.06, 1.4)));
        float swashGroup2 = smoothstep(0.26, 0.76, noise2D(pXZ * 0.82 - vec2(tWrap * 0.05, 4.8)));
        float surfEnvelope = (1.0 - smoothstep(0.20, 0.92, rFoam)) * smoothstep(0.08, 0.28, rFoam);

        float outerWave1 = smoothstep(0.34, 0.86, sin(rDist * 16.5 + tWrap * 2.0 + foamNoise * 4.2)) * swashGroup1;
        float outerWave2 = smoothstep(0.38, 0.88, sin(rDist * 25.0 + tWrap * 2.5 - laceNoise * 3.4 + 1.9)) * swashGroup2;
        float laceDetail = smoothstep(0.25, 0.75, laceNoise * 0.65 + foamNoise * 0.35);
        float swashFoam  = surfEnvelope * (outerWave1 * (0.45 + 0.55 * laceDetail) * 0.82 + outerWave2 * (0.45 + 0.55 * laceDetail) * 0.62);

        float frothyMelt = (1.0 - smoothstep(0.16, 0.54, rFoam)) * (0.62 + 0.38 * laceDetail);
        float pureWhiteLock = 1.0 - smoothstep(0.09, 0.28, rDist + (foamNoise - 0.5) * 0.07);

        float totalWhiteFoam = clamp(swashFoam + frothyMelt + pureWhiteLock, 0.0, 1.0) * flatWeight;
        float depthTintMask = (1.0 - max(outerWave1, outerWave2)) * (1.0 - laceDetail) * 0.28 * smoothstep(0.15, 0.38, rFoam) * (1.0 - smoothstep(0.45, 0.75, rFoam));
        vec3 foamWithSubtleDepth = mix(studioWhite, vec3(0.83, 0.92, 0.96), depthTintMask);
        srgbWater = mix(srgbWater, foamWithSubtleDepth, totalWhiteFoam);
      }

      // D. 3D Globe Spherical Illumination, Specular Sun Glint & Horizon Limb Fresnel
      if (uGlobeMorph > 0.001) {
        float globeSun = smoothstep(-0.65, 0.55, dot(N_base, L));
        vec3 globeShadeTint = mix(vec3(0.58, 0.70, 0.84), vec3(1.03, 1.02, 1.00), globeSun);
        srgbWater *= mix(vec3(1.0), globeShadeTint, uGlobeMorph * 0.68);

        vec3 N_water3D = normalize(N_base + T * (totalSlope.x * 0.38) - B * (totalSlope.y * 0.38));
        float globeSpec = pow(max(0.0, dot(N_water3D, H_sun)), 90.0) * smoothstep(-0.1, 0.35, dot(N_base, L)) * uGlobeMorph;
        srgbWater += vec3(0.92, 0.97, 1.0) * globeSpec * 0.28;

        float ndotvGlobe = clamp(dot(N_base, V), 0.0, 1.0);
        float horizonFresnel = pow(1.0 - ndotvGlobe, 3.4) * uGlobeMorph;
        vec3 horizonSkyCol = mix(vec3(0.46, 0.70, 0.88), vec3(0.86, 0.95, 0.99), globeSun);
        srgbWater = mix(srgbWater, horizonSkyCol, horizonFresnel * 0.54);
      }

      finalSurface = mix(finalSurface, srgbWater, submergeMask);
    }

    gl_FragColor = vec4(finalSurface, totalAlpha);
  }
`;

// ============================================================================
// SHADER FOR REALISTIC 3D CURVED PINNATE PALM FRONDS
// ============================================================================

const PALM_FROND_VERTEX_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uWindSeed;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec3 pos = position;

    float flex = uv.y * uv.y;
    float wind1 = sin(uTime * 1.85 + uWindSeed * 6.28 + pos.x * 1.5) * 0.035 * flex;
    float wind2 = cos(uTime * 2.40 + uWindSeed * 4.10 + uv.y * 4.0) * 0.018 * flex;
    pos.y += wind1;
    pos.x += wind2 * 0.5;

    vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPosition.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const PALM_FROND_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  uniform vec3 uSunDir;
  uniform float uShadeTone;

  void main() {
    float sideDist = abs(vUv.x - 0.5) * 2.0;
    float lengthEnv = sin(clamp(vUv.y, 0.02, 0.99) * 3.14159265);
    float maxHalfWidth = pow(lengthEnv, 0.62);

    if (sideDist > maxHalfWidth) discard;

    float stemHalfW = max(0.028, 0.11 * (1.0 - vUv.y * 0.55));
    float isStem = 1.0 - smoothstep(0.025, stemHalfW, sideDist);

    float leafletCoord = vUv.y * 14.0 - pow(sideDist, 0.82) * 2.8;
    float leafletWave = fract(leafletCoord);
    float leafletTaper = sideDist / max(maxHalfWidth, 0.05);

    float gapWidth = mix(0.08, 0.44, pow(leafletTaper, 1.20));
    if (isStem < 0.5 && (leafletWave < gapWidth * 0.5 || leafletWave > 1.0 - gapWidth * 0.5)) {
      discard;
    }

    vec3 L = normalize(uSunDir);
    vec3 N = normalize(vNormalW);
    if (!gl_FrontFacing) N = -N;

    float leafletRidge = (leafletWave - 0.5) * 0.40;
    N = normalize(N + vec3(leafletRidge, 0.28, (vUv.x - 0.5) * 0.55));

    float diff = clamp(dot(N, L) * 0.65 + 0.40, 0.0, 1.0);

    vec3 deepForestGreen  = vec3(0.10, 0.20, 0.04);
    vec3 midPalmGreen     = vec3(0.23, 0.38, 0.10);
    vec3 sunlitChartreuse = vec3(0.45, 0.59, 0.19);
    vec3 stemTone         = vec3(0.32, 0.40, 0.14);

    vec3 leafCol = mix(deepForestGreen, midPalmGreen, smoothstep(0.12, 0.65, diff));
    leafCol = mix(leafCol, sunlitChartreuse, smoothstep(0.55, 0.98, diff) * (0.45 + 0.55 * vUv.y));
    leafCol = mix(leafCol, stemTone, isStem * 0.75);
    leafCol *= (0.74 + 0.36 * uShadeTone) * (0.65 + 0.40 * smoothstep(0.0, 0.42, vUv.y));

    gl_FragColor = vec4(leafCol, 1.0);
  }
`;

// ============================================================================
// STUDIO FLOOR SHADER (PURE LUMINOUS WHITE STUDIO + SOFT GLOBE CONTACT SHADOW)
// ============================================================================

const STUDIO_FLOOR_VERTEX_SHADER = /* glsl */ `
  varying vec2 vWorldXZ;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldXZ = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const STUDIO_FLOOR_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vWorldXZ;
  uniform float uTime;
  uniform float uGlobeMorph;

  void main() {
    // Pure, luminous studio white so the ocean's outer white foam swash melts seamlessly into white space
    float radial = length(vWorldXZ) * 0.014;
    vec3 bgCol = mix(vec3(0.988, 0.990, 0.994), vec3(0.968, 0.972, 0.978), clamp(radial, 0.0, 1.0));
    float dGlobe = length(vWorldXZ) / 2.25;
    float globeShadow = exp(-dGlobe * dGlobe * 1.75) * 0.065 * uGlobeMorph;
    bgCol *= (1.0 - globeShadow);
    gl_FragColor = vec4(bgCol, 1.0);
  }
`;

// ============================================================================
// MAIN ISLAND BUILDER CLASS
// ============================================================================

export class IslandBuilder {
  constructor(renderer, container) {
    this.renderer = renderer;
    this.container = container;
    this.active = true;

    this.currentElement = 'sand';
    this.drawMode = 'area';
    this.brushRadius = 0.75;

    this.isGlobe = true;
    this.globeMorph = 1.0;
    this.targetGlobeMorph = 1.0;
    this.hasUserEdited = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xf9fafc);

    this.camera = new THREE.PerspectiveCamera(
      28,
      window.innerWidth / window.innerHeight,
      0.1,
      100.0
    );
    this.cameraSpherical = {
      radius: 10.6,
      phi: 1.40,
      theta: 0.0
    };
    this.cameraTarget = new THREE.Vector3(0.0, GLOBE_CENTER_Y, 0.0);
    this.updateCameraPosition();

    this.sunElevDeg = 48;
    this.sunAzimDeg = 132;
    this.sunDir = new THREE.Vector3();

    const count = GRID_W * GRID_H;
    this.hSand = new Float32Array(count);
    this.targetSand = new Float32Array(count);
    this.hWave = new Float32Array(count);
    this.vWave = new Float32Array(count);
    this.agitation = new Float32Array(count);
    this.waterDomain = new Float32Array(count);
    this.targetDomain = new Float32Array(count);
    this.texData = new Float32Array(count * 4);

    // Precompute unit sphere normals for every grid cell for fast 3D geodesic brush & polygon math
    this.gridNx = new Float32Array(count);
    this.gridNy = new Float32Array(count);
    this.gridNz = new Float32Array(count);
    for (let iz = 0; iz < GRID_H; iz++) {
      const z = (iz / (GRID_H - 1) - 0.5) * WORLD_D;
      for (let ix = 0; ix < GRID_W; ix++) {
        const x = (ix / (GRID_W - 1) - 0.5) * WORLD_W;
        const idx = iz * GRID_W + ix;
        const b = xzToSphereBasis(x, z);
        this.gridNx[idx] = b.nx;
        this.gridNy[idx] = b.ny;
        this.gridNz[idx] = b.nz;
      }
    }

    this.stateTexture = new THREE.DataTexture(
      this.texData,
      GRID_W,
      GRID_H,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.stateTexture.minFilter = THREE.LinearFilter;
    this.stateTexture.magFilter = THREE.LinearFilter;
    this.stateTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.stateTexture.wrapT = THREE.ClampToEdgeWrapping;

    this.palmBaseUniforms = Array.from({ length: MAX_PALMS }, () => new THREE.Vector4(0, 0, 0, 0));
    this.palmLeanUniforms = Array.from({ length: MAX_PALMS }, () => new THREE.Vector4(0, 0, 0, 0));
    this.rockUniforms = Array.from({ length: MAX_ROCKS }, () => new THREE.Vector4(0, 0, 0, 0));

    this.palms = [];
    this.rocks = [];
    this.palmGroup = new THREE.Group();
    this.rockGroup = new THREE.Group();
    this.scene.add(this.palmGroup);
    this.scene.add(this.rockGroup);

    this._basisMat = new THREE.Matrix4();
    this._basisQuat = new THREE.Quaternion();
    this._fallQuat = new THREE.Quaternion();
    this._spinQuat = new THREE.Quaternion();
    this._upVec = new THREE.Vector3(0, 1, 0);
    this._normVec = new THREE.Vector3();

    this.initStudioFloor();
    this.initIslandSurfaceMesh();
    this.initLassoPreview();
    this.initPalmAndRockAssets();

    this.updateSunDirection(this.sunElevDeg, this.sunAzimDeg);
    this.resetToReferenceIsland();

    this.isDrawing = false;
    this.isOrbiting = false;
    this.orbitLast = { x: 0, y: 0 };
    this.lassoPoints = [];
    this.raycaster = new THREE.Raycaster();
    this.drawPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);

    this.container.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      const minR = this.isGlobe ? 6.8 : 7.5;
      const maxR = this.isGlobe ? 16.5 : 18.0;
      this.cameraSpherical.radius = THREE.MathUtils.clamp(
        this.cameraSpherical.radius + e.deltaY * 0.005,
        minR,
        maxR
      );
      this.updateCameraPosition();
    }, { passive: false });
  }

  setGlobeMode(enabled, instant = false) {
    const prevGlobe = this.isGlobe;
    this.isGlobe = Boolean(enabled);
    this.targetGlobeMorph = this.isGlobe ? 1.0 : 0.0;
    if (instant) {
      this.globeMorph = this.targetGlobeMorph;
    }
    this.lassoPoints = [];
    if (this.lassoLine) this.lassoLine.visible = false;
    if (this.hoverRing) this.hoverRing.visible = false;

    if (this.isGlobe) {
      this.cameraSpherical.radius = 10.6;
      this.cameraSpherical.phi = 1.40;
      this.cameraSpherical.theta = 0.0;
      this.cameraTarget.set(0.0, GLOBE_CENTER_Y, 0.0);
    } else {
      this.cameraSpherical.radius = 12.4;
      this.cameraSpherical.phi = 0.82;
      this.cameraSpherical.theta = 0.0;
      this.cameraTarget.set(0.0, -0.05, 0.12);
    }
    this.updateCameraPosition();
    this.updateSunDirection(this.sunElevDeg, this.sunAzimDeg);

    if (prevGlobe !== this.isGlobe && !this.hasUserEdited) {
      this.resetToReferenceIsland();
    } else {
      this.syncStateTexture();
    }
  }

  getSurfaceTransform(x, z, elevation = 0.0) {
    const b = xzToSphereBasis(x, z);
    const r = R_GLOBE + elevation * 0.92;
    const gx = b.nx * r;
    const gy = GLOBE_CENTER_Y + b.ny * r;
    const gz = b.nz * r;

    const m = this.globeMorph;
    const px = THREE.MathUtils.lerp(x, gx, m);
    const py = THREE.MathUtils.lerp(elevation, gy, m);
    const pz = THREE.MathUtils.lerp(z, gz, m);

    let nx = THREE.MathUtils.lerp(0.0, b.nx, m);
    let ny = THREE.MathUtils.lerp(1.0, b.ny, m);
    let nz = THREE.MathUtils.lerp(0.0, b.nz, m);
    const nLen = Math.hypot(nx, ny, nz) || 1.0;
    nx /= nLen; ny /= nLen; nz /= nLen;

    let tx = THREE.MathUtils.lerp(1.0, b.tx, m);
    let ty = THREE.MathUtils.lerp(0.0, b.ty, m);
    let tz = THREE.MathUtils.lerp(0.0, b.tz, m);
    // Gram-Schmidt orthogonalize T against N
    const dotTN = tx * nx + ty * ny + tz * nz;
    tx -= dotTN * nx; ty -= dotTN * ny; tz -= dotTN * nz;
    const tLen = Math.hypot(tx, ty, tz) || 1.0;
    tx /= tLen; ty /= tLen; tz /= tLen;

    // B = cross(T, N)
    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;

    return {
      px, py, pz,
      nx, ny, nz,
      tx, ty, tz,
      bx, by, bz
    };
  }

  updateCameraPosition() {
    const { radius, phi, theta } = this.cameraSpherical;
    const isMobileView = window.innerWidth <= 900;
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const portraitScale = isMobileView ? Math.max(1.0, Math.min(1.45, 0.85 / Math.max(0.42, aspect))) : 1.0;
    const effectiveRadius = isMobileView ? radius * 1.40 * portraitScale : radius;
    const targetOffsetY = isMobileView ? -0.22 : 0.0;
    const targetY = this.cameraTarget.y + targetOffsetY;

    this.camera.position.set(
      this.cameraTarget.x + effectiveRadius * Math.sin(phi) * Math.sin(theta),
      targetY + effectiveRadius * Math.cos(phi),
      this.cameraTarget.z + effectiveRadius * Math.sin(phi) * Math.cos(theta)
    );
    this.camera.lookAt(this.cameraTarget.x, targetY, this.cameraTarget.z);
  }

  updateSunDirection(elevDeg, azimDeg) {
    this.sunElevDeg = elevDeg;
    this.sunAzimDeg = azimDeg;
    const el = THREE.MathUtils.degToRad(Math.max(24, Math.min(72, elevDeg)));
    const az = THREE.MathUtils.degToRad(azimDeg + 95);

    const flatX = Math.cos(el) * Math.cos(az);
    const flatY = Math.sin(el);
    const flatZ = Math.cos(el) * Math.sin(az);

    // In Globe mode, the front hemisphere faces +Z with screen-up +Y, so rotate the sun frame
    // so the front of the 3D globe is sunlit from upper-left at the exact same angle as Flat mode!
    const globeX = flatX;
    const globeY = -flatZ;
    const globeZ = flatY;

    const m = this.isGlobe ? 1.0 : 0.0;
    this.sunDir.set(
      THREE.MathUtils.lerp(flatX, globeX, m),
      THREE.MathUtils.lerp(flatY, globeY, m),
      THREE.MathUtils.lerp(flatZ, globeZ, m)
    ).normalize();

    if (this.islandMaterial) {
      this.islandMaterial.uniforms.uSunDir.value.copy(this.sunDir);
    }
    for (const p of this.palms) {
      for (const fMat of p.frondMaterials) {
        fMat.uniforms.uSunDir.value.copy(this.sunDir);
      }
    }
    if (this.dirLight) {
      this.dirLight.position.copy(this.sunDir).multiplyScalar(10.0);
    }
  }

  initStudioFloor() {
    const floorGeo = new THREE.PlaneGeometry(90, 90);
    floorGeo.rotateX(-Math.PI * 0.5);
    floorGeo.translate(0, -0.14, 0);

    this.floorMaterial = new THREE.ShaderMaterial({
      vertexShader: STUDIO_FLOOR_VERTEX_SHADER,
      fragmentShader: STUDIO_FLOOR_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0.0 },
        uGlobeMorph: { value: 1.0 }
      },
      depthWrite: true
    });
    this.floorMesh = new THREE.Mesh(floorGeo, this.floorMaterial);
    this.floorMesh.position.y = -3.10;
    this.scene.add(this.floorMesh);

    const ambLight = new THREE.AmbientLight(0xffffff, 0.88);
    this.scene.add(ambLight);

    this.dirLight = new THREE.DirectionalLight(0xfff8e8, 1.35);
    this.dirLight.position.set(-4.5, 7.0, -3.2);
    this.scene.add(this.dirLight);
  }

  initIslandSurfaceMesh() {
    const segX = GRID_W - 1;
    const segZ = GRID_H - 1;
    const geo = new THREE.PlaneGeometry(WORLD_W, WORLD_D, segX, segZ);
    geo.rotateX(-Math.PI * 0.5);

    this.islandMaterial = new THREE.ShaderMaterial({
      vertexShader: ISLAND_VERTEX_SHADER,
      fragmentShader: ISLAND_FRAGMENT_SHADER,
      transparent: true,
      side: THREE.DoubleSide,
      uniforms: {
        uIslandState: { value: this.stateTexture },
        uTexelSize: { value: new THREE.Vector2(1.0 / GRID_W, 1.0 / GRID_H) },
        uTime: { value: 0.0 },
        uGlobeMorph: { value: 1.0 },
        uSunDir: { value: this.sunDir },
        uCameraPos: { value: this.camera.position },
        uPalmCount: { value: 0 },
        uPalmBase: { value: this.palmBaseUniforms },
        uPalmLean: { value: this.palmLeanUniforms },
        uRockCount: { value: 0 },
        uRockData: { value: this.rockUniforms }
      }
    });

    this.islandMesh = new THREE.Mesh(geo, this.islandMaterial);
    this.islandMesh.frustumCulled = false;
    this.scene.add(this.islandMesh);
  }

  initLassoPreview() {
    const maxPts = 1024;
    const linePos = new Float32Array(maxPts * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    lineGeo.setDrawRange(0, 0);

    this.lassoLineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      linewidth: 2,
      transparent: true,
      opacity: 0.95,
      depthTest: false
    });
    this.lassoLine = new THREE.LineLoop(lineGeo, this.lassoLineMat);
    this.lassoLine.renderOrder = 10;
    this.lassoLine.frustumCulled = false;
    this.lassoLine.visible = false;
    this.scene.add(this.lassoLine);

    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 48);
    ringGeo.rotateX(-Math.PI * 0.5);
    this.hoverRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      depthTest: false
    });
    this.hoverRing = new THREE.Mesh(ringGeo, this.hoverRingMat);
    this.hoverRing.renderOrder = 9;
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);
  }

  initPalmAndRockAssets() {
    const segL = 14;
    const segW = 4;
    const fVerts = [];
    const fUvs = [];
    const fNorms = [];
    const fIndices = [];

    for (let il = 0; il <= segL; il++) {
      const v = il / segL;
      const len = v * 0.46 * (1.0 - 0.12 * v * v);
      const archY = Math.sin(v * Math.PI * 0.68) * 0.12 - Math.pow(v, 1.85) * 0.24;
      const halfW = Math.sin(Math.pow(v, 0.60) * Math.PI) * 0.135 + 0.008;

      for (let iw = 0; iw <= segW; iw++) {
        const u = iw / segW;
        const side = (u - 0.5) * 2.0;
        const x = side * halfW;
        const droopY = -Math.abs(side) * 0.038 * Math.sin(v * Math.PI);
        fVerts.push(x, archY + droopY, len);
        fUvs.push(u, v);
        fNorms.push(side * 0.25, 0.95, 0.15);
      }
    }

    for (let il = 0; il < segL; il++) {
      for (let iw = 0; iw < segW; iw++) {
        const a = il * (segW + 1) + iw;
        const b = a + 1;
        const c = a + (segW + 1);
        const d = c + 1;
        fIndices.push(a, c, b, b, c, d);
      }
    }

    this.sharedFrondGeo = new THREE.BufferGeometry();
    this.sharedFrondGeo.setAttribute('position', new THREE.Float32BufferAttribute(fVerts, 3));
    this.sharedFrondGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fUvs, 2));
    this.sharedFrondGeo.setAttribute('normal', new THREE.Float32BufferAttribute(fNorms, 3));
    this.sharedFrondGeo.setIndex(fIndices);

    this.trunkMaterial = new THREE.MeshStandardMaterial({
      color: 0x352a20,
      roughness: 0.92,
      metalness: 0.02
    });
  }

  spawnPalmTree(x, z, opts = {}) {
    if (this.palms.length >= MAX_PALMS) {
      const old = this.palms.shift();
      this.palmGroup.remove(old.group);
    }

    const seed = opts.seed !== undefined ? opts.seed : Math.random();
    const height = opts.height || (0.86 + 0.34 * hash2(x * 3.1 + seed, z * 2.7));
    const leanAngle = opts.leanAngle !== undefined
      ? opts.leanAngle
      : (Math.atan2(z, x + 0.01) + (hash2(seed * 11.1, x) - 0.5) * 1.4);
    const leanMag = opts.leanMag !== undefined
      ? opts.leanMag
      : (0.18 + 0.20 * hash2(z * 5.3, seed * 7.7));
    const crownRadius = opts.crownRadius || (0.33 + 0.08 * hash2(seed * 19.3, x * 2.1));

    const leanX = Math.cos(leanAngle) * leanMag;
    const leanZ = Math.sin(leanAngle) * leanMag;

    const trunkSegs = 12;
    const radSegs = 8;
    const tPos = [];
    const tNorm = [];
    const tIdx = [];

    const midX = leanX * 0.54 + Math.sin(seed * 6.28) * 0.05;
    const midZ = leanZ * 0.54 + Math.cos(seed * 6.28) * 0.05;

    for (let i = 0; i <= trunkSegs; i++) {
      const t = i / trunkSegs;
      const omt = 1.0 - t;
      const cx = 2.0 * omt * t * midX + t * t * leanX;
      const cy = t * height;
      const cz = 2.0 * omt * t * midZ + t * t * leanZ;

      const ringBump = 1.0 + 0.05 * Math.sin(t * 36.0);
      const radius = THREE.MathUtils.lerp(0.038, 0.016, Math.pow(t, 0.72)) * ringBump;

      for (let j = 0; j <= radSegs; j++) {
        const ang = (j / radSegs) * Math.PI * 2.0;
        const nx = Math.cos(ang);
        const nz = Math.sin(ang);
        tPos.push(cx + nx * radius, cy, cz + nz * radius);
        tNorm.push(nx, 0.1, nz);
      }
    }

    for (let i = 0; i < trunkSegs; i++) {
      for (let j = 0; j < radSegs; j++) {
        const a = i * (radSegs + 1) + j;
        const b = a + 1;
        const c = a + (radSegs + 1);
        const d = c + 1;
        tIdx.push(a, c, b, b, c, d);
      }
    }

    const trunkGeo = new THREE.BufferGeometry();
    trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    trunkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tNorm, 3));
    trunkGeo.setIndex(tIdx);

    const group = new THREE.Group();
    const trunkMesh = new THREE.Mesh(trunkGeo, this.trunkMaterial);
    group.add(trunkMesh);

    const crownHub = new THREE.Group();
    crownHub.position.set(leanX, height, leanZ);
    group.add(crownHub);

    const frondMaterials = [];
    const numFronds = 10;
    for (let f = 0; f < numFronds; f++) {
      const layer = f < 6 ? 0 : 1;
      const yaw = (f / (layer === 0 ? 6 : 4)) * Math.PI * 2.0 + seed * 6.28 + layer * 0.55 + (hash2(f, seed * 13.0) - 0.5) * 0.35;
      const pitch = layer === 0
        ? (-0.18 + (hash2(seed, f * 3.7) - 0.5) * 0.24)
        : (0.32 + (hash2(f * 5.1, seed) - 0.5) * 0.22);
      const roll = (hash2(f * 7.3, seed * 2.1) - 0.5) * 0.32;
      const frondScale = (crownRadius / 0.35) * (layer === 0 ? 0.94 + 0.18 * hash2(f, seed) : 0.72 + 0.16 * hash2(seed, f));

      const fMat = new THREE.ShaderMaterial({
        vertexShader: PALM_FROND_VERTEX_SHADER,
        fragmentShader: PALM_FROND_FRAGMENT_SHADER,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0.0 },
          uWindSeed: { value: seed + f * 0.17 },
          uSunDir: { value: this.sunDir.clone() },
          uShadeTone: { value: layer === 0 ? 0.62 + 0.35 * ((f % 2) * 0.5) : 1.08 }
        }
      });
      frondMaterials.push(fMat);

      const frondMesh = new THREE.Mesh(this.sharedFrondGeo, fMat);
      frondMesh.rotation.order = 'YXZ';
      frondMesh.rotation.set(pitch, yaw, roll);
      frondMesh.scale.setScalar(frondScale);
      crownHub.add(frondMesh);
    }

    const groundY = Math.max(0.0, this.sampleSandHeightWorld(x, z) - 0.02);
    const tf = this.getSurfaceTransform(x, z, groundY);
    group.position.set(tf.px, tf.py, tf.pz);

    const initialScale = opts.instant ? 1.0 : 0.01;
    group.scale.setScalar(initialScale);
    this.palmGroup.add(group);

    this.palms.push({
      x,
      z,
      y: groundY,
      worldX: tf.px,
      worldY: tf.py,
      worldZ: tf.pz,
      height,
      leanX,
      leanZ,
      crownRadius,
      seed,
      scale: initialScale,
      targetScale: 1.0,
      fallAngle: 0.0,
      fallAxis: new THREE.Vector3(leanZ, 0, -leanX).normalize(),
      falling: false,
      group,
      frondMaterials
    });
  }

  spawnRock(x, z, opts = {}) {
    if (this.rocks.length >= MAX_ROCKS) {
      const old = this.rocks.shift();
      this.rockGroup.remove(old.mesh);
    }

    const radius = opts.radius || (0.14 + Math.random() * 0.12);
    const tone = opts.tone || (Math.random() > 0.3 ? 'dark' : 'light');
    const geo = new THREE.IcosahedronGeometry(radius, 2);

    const pos = geo.attributes.position;
    const seed = opts.seed || Math.random() * 10.0;
    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      let vy = pos.getY(i);
      let vz = pos.getZ(i);
      const n = 0.84 + 0.32 * valueNoise(vx * 6.0 + seed, vz * 6.0 + seed);
      vx *= 1.22 * n;
      vz *= 0.95 * n;
      vy = vy < 0 ? vy * 0.45 : vy * 0.62 * n;
      pos.setXYZ(i, vx, vy, vz);
    }
    geo.computeVertexNormals();

    const colorHex = tone === 'light'
      ? 0xd6cfc2
      : tone === 'charcoal'
        ? 0x3d3f42
        : 0x67635e;

    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.88,
      metalness: 0.04
    });

    const mesh = new THREE.Mesh(geo, mat);
    const y = Math.max(-0.12, this.sampleSandHeightWorld(x, z)) + radius * 0.06;
    const tf = this.getSurfaceTransform(x, z, y);
    mesh.position.set(tf.px, tf.py, tf.pz);
    this.rockGroup.add(mesh);

    this.rocks.push({
      x,
      z,
      y,
      worldX: tf.px,
      worldY: tf.py,
      worldZ: tf.pz,
      radius,
      yaw: seed * 3.14,
      scale: opts.instant ? 1.0 : 0.05,
      mesh
    });
  }

  resetToReferenceIsland() {
    this.hasUserEdited = false;
    while (this.palms.length > 0) {
      const p = this.palms.pop();
      this.palmGroup.remove(p.group);
    }
    while (this.rocks.length > 0) {
      const r = this.rocks.pop();
      this.rockGroup.remove(r.mesh);
    }

    // In Globe mode, scale & optically center the island footprint so it sits like a jewel
    // surrounded on all sides by 360-degree 3D ocean waves, plus companion atolls on the horizon!
    const sx = this.isGlobe ? 0.48 : 1.0;
    const sz = this.isGlobe ? 0.44 : 1.0;
    const zOff = this.isGlobe ? -0.26 : 0.0;

    for (let iz = 0; iz < GRID_H; iz++) {
      const v = iz / (GRID_H - 1);
      const z = (v - 0.5) * WORLD_D;
      for (let ix = 0; ix < GRID_W; ix++) {
        const u = ix / (GRID_W - 1);
        const x = (u - 0.5) * WORLD_W;
        const idx = iz * GRID_W + ix;

        const dz = z - zOff;
        // Generous, organic tropical island sandbar surrounded by shallow turquoise lagoon & deep ocean
        const ang = Math.atan2(dz / sz, x / sx);
        const islandRx = (2.38 + 0.26 * Math.sin(ang * 2.0 + 0.3) + 0.15 * Math.cos(ang * 3.0 - 0.5)) * sx;
        const islandRz = (2.18 + 0.20 * Math.cos(ang * 2.0 - 0.4) + 0.12 * Math.sin(ang * 4.0 + 0.2)) * sz;
        const ellipDist = Math.hypot(x / islandRx, dz / islandRz);
        let coastDist = (1.0 - ellipDist) * 1.95 + (fbm2(x * 0.85 + 1.9, z * 0.85 + 4.2) - 0.5) * 0.26;

        if (this.isGlobe) {
          // Companion coral atoll on the upper-right horizon & far hemisphere of the globe
          const dAtoll1 = Math.hypot((x - 1.95) / 0.62, (z + 1.05) / 0.52);
          const atollCoast1 = (1.0 - dAtoll1) * 1.65 + (fbm2(x * 1.1 + 5.2, z * 1.1 + 2.8) - 0.5) * 0.20;
          const dAtoll2 = Math.hypot((x + 3.40) / 0.85, (z - 0.35) / 0.68);
          const atollCoast2 = (1.0 - dAtoll2) * 1.75 + (fbm2(x * 1.1 + 1.7, z * 1.1 + 6.4) - 0.5) * 0.22;
          coastDist = Math.max(coastDist, Math.max(atollCoast1, atollCoast2));
        }

        const tBeach = Math.tanh(coastDist * 1.30);
        const duneMound = 0.05 * Math.cos(x * 0.75) * Math.cos(z * 0.65) +
                          0.03 * (fbm2(x * 1.1 + 3.1, z * 1.1 + 5.7) - 0.5);
        const h = -0.07 + 0.36 * tBeach + (coastDist > 0 ? duneMound : 0.0);

        const dom = -organicBasinDistance(x, z);

        this.hSand[idx] = h;
        this.targetSand[idx] = h;
        this.hWave[idx] = 0.0;
        this.vWave[idx] = 0.0;
        this.agitation[idx] = 0.0;
        this.waterDomain[idx] = dom;
        this.targetDomain[idx] = dom;
      }
    }

    const refPalms = [
      { x: -0.82 * sx, z: -1.24 * sz + zOff, height: 1.16, leanAngle: 2.35, leanMag: 0.28, crownRadius: 0.36, seed: 0.12 },
      { x: -0.38 * sx, z: -1.38 * sz + zOff, height: 1.10, leanAngle: 1.95, leanMag: 0.22, crownRadius: 0.34, seed: 0.27 },
      { x:  0.54 * sx, z: -1.26 * sz + zOff, height: 1.15, leanAngle: 1.15, leanMag: 0.22, crownRadius: 0.35, seed: 0.41 },
      { x:  0.96 * sx, z: -1.04 * sz + zOff, height: 1.20, leanAngle: 0.62, leanMag: 0.28, crownRadius: 0.38, seed: 0.55 },
      { x: -1.32 * sx, z: -0.42 * sz + zOff, height: 0.82, leanAngle: 2.70, leanMag: 0.20, crownRadius: 0.30, seed: 0.68 },
      { x: -0.92 * sx, z: -0.56 * sz + zOff, height: 0.90, leanAngle: 1.80, leanMag: 0.18, crownRadius: 0.32, seed: 0.79 },
      { x: -0.84 * sx, z:  0.14 * sz + zOff, height: 1.12, leanAngle: 2.25, leanMag: 0.32, crownRadius: 0.37, seed: 0.91 },
      { x:  0.44 * sx, z: -0.46 * sz + zOff, height: 0.88, leanAngle: 0.85, leanMag: 0.18, crownRadius: 0.31, seed: 0.33 },
      { x:  0.96 * sx, z: -0.22 * sz + zOff, height: 1.06, leanAngle: 0.35, leanMag: 0.26, crownRadius: 0.36, seed: 0.62 },
      { x: -0.92 * sx, z:  0.92 * sz + zOff, height: 0.88, leanAngle: 1.88, leanMag: 0.18, crownRadius: 0.32, seed: 0.19 },
      { x:  0.18 * sx, z:  0.96 * sz + zOff, height: 0.92, leanAngle: 1.40, leanMag: 0.17, crownRadius: 0.33, seed: 0.84 }
    ];

    for (const rp of refPalms) {
      this.spawnPalmTree(rp.x, rp.z, { ...rp, instant: true });
    }

    if (this.isGlobe) {
      this.spawnPalmTree(1.90, -1.08, { height: 0.96, leanAngle: 0.9, leanMag: 0.22, crownRadius: 0.33, seed: 0.47, instant: true });
      this.spawnPalmTree(2.12, -0.92, { height: 1.02, leanAngle: 0.4, leanMag: 0.24, crownRadius: 0.34, seed: 0.73, instant: true });
      this.spawnPalmTree(-3.35, 0.30, { height: 1.04, leanAngle: 2.1, leanMag: 0.24, crownRadius: 0.35, seed: 0.61, instant: true });
    }

    this.spawnRock(-1.42 * sx,  0.60 * sz + zOff, { radius: 0.22, tone: 'dark', seed: 1.4, instant: true });
    this.spawnRock(-1.16 * sx, -0.96 * sz + zOff, { radius: 0.11, tone: 'charcoal', seed: 2.8, instant: true });
    this.spawnRock( 0.76 * sx, -0.82 * sz + zOff, { radius: 0.18, tone: 'light', seed: 4.1, instant: true });
    this.spawnRock( 0.48 * sx,  1.12 * sz + zOff, { radius: 0.10, tone: 'charcoal', seed: 5.5, instant: true });

    this.syncStateTexture();
  }

  clearToOcean() {
    this.hasUserEdited = false;
    while (this.palms.length > 0) {
      const p = this.palms.pop();
      this.palmGroup.remove(p.group);
    }
    while (this.rocks.length > 0) {
      const r = this.rocks.pop();
      this.rockGroup.remove(r.mesh);
    }
    for (let iz = 0; iz < GRID_H; iz++) {
      const z = (iz / (GRID_H - 1) - 0.5) * WORLD_D;
      for (let ix = 0; ix < GRID_W; ix++) {
        const x = (ix / (GRID_W - 1) - 0.5) * WORLD_W;
        const idx = iz * GRID_W + ix;
        const dom = -organicBasinDistance(x, z);
        this.hSand[idx] = -0.38;
        this.targetSand[idx] = -0.38;
        this.hWave[idx] = 0.0;
        this.vWave[idx] = 0.0;
        this.agitation[idx] = 0.22;
        this.waterDomain[idx] = dom;
        this.targetDomain[idx] = dom;
      }
    }
    this.syncStateTexture();
  }

  sampleSandHeightWorld(x, z) {
    const u = THREE.MathUtils.clamp((x / WORLD_W) + 0.5, 0.0, 1.0);
    const v = THREE.MathUtils.clamp((z / WORLD_D) + 0.5, 0.0, 1.0);
    const ix = Math.min(GRID_W - 1, Math.max(0, Math.floor(u * (GRID_W - 1))));
    const iz = Math.min(GRID_H - 1, Math.max(0, Math.floor(v * (GRID_H - 1))));
    return this.hSand[iz * GRID_W + ix];
  }

  sampleTargetSandWorld(x, z) {
    const u = THREE.MathUtils.clamp((x / WORLD_W) + 0.5, 0.0, 1.0);
    const v = THREE.MathUtils.clamp((z / WORLD_D) + 0.5, 0.0, 1.0);
    const ix = Math.min(GRID_W - 1, Math.max(0, Math.floor(u * (GRID_W - 1))));
    const iz = Math.min(GRID_H - 1, Math.max(0, Math.floor(v * (GRID_H - 1))));
    return this.targetSand[iz * GRID_W + ix];
  }

  pointInPolygon(x, z, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, zi = poly[i].z;
      const xj = poly[j].x, zj = poly[j].z;
      const intersect = ((zi > z) !== (zj > z)) &&
        (x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-7) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  distToPolyline(x, z, poly) {
    let minD = 1e9;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 1e-6 ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0.0, 1.0) : 0.0;
      const d = Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
      if (d < minD) minD = d;
    }
    return minD;
  }

  surfaceDistanceXZ(x1, z1, x2, z2) {
    if (!this.isGlobe) {
      return Math.hypot(x1 - x2, z1 - z2);
    }
    const b1 = xzToSphereBasis(x1, z1);
    const b2 = xzToSphereBasis(x2, z2);
    return R_GLOBE * Math.hypot(b1.nx - b2.nx, b1.ny - b2.ny, b1.nz - b2.nz);
  }

  applyBrushAt(wx, wz, radius = this.brushRadius, isContinuous = true) {
    const r = radius;
    const wb = this.isGlobe ? xzToSphereBasis(wx, wz) : null;

    for (let iz = 0; iz < GRID_H; iz++) {
      const z = (iz / (GRID_H - 1) - 0.5) * WORLD_D;
      if (!this.isGlobe && Math.abs(z - wz) > r * 1.5) continue;
      for (let ix = 0; ix < GRID_W; ix++) {
        const idx = iz * GRID_W + ix;
        const x = (ix / (GRID_W - 1) - 0.5) * WORLD_W;

        let d;
        if (this.isGlobe) {
          const dxN = this.gridNx[idx] - wb.nx;
          const dyN = this.gridNy[idx] - wb.ny;
          const dzN = this.gridNz[idx] - wb.nz;
          d = R_GLOBE * Math.hypot(dxN, dyN, dzN);
        } else {
          d = Math.hypot(x - wx, z - wz);
        }

        if (d < r * 1.35) {
          const falloff = Math.exp(-(d * d) / (r * r * 0.52));
          const n = (fbm2(x * 1.5, z * 1.5) - 0.5) * 0.05;

          if (d < r * 1.25) {
            this.targetDomain[idx] = Math.max(this.targetDomain[idx], (1.0 - d / (r * 1.25)) * 0.98);
            this.waterDomain[idx] = Math.max(this.waterDomain[idx], this.targetDomain[idx] * 0.65);
          }

          if (this.currentElement === 'sand') {
            const desiredH = 0.28 + n;
            this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], desiredH, falloff * 0.78);
            this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], falloff * 0.42);
            this.vWave[idx] += falloff * 0.04;
            this.agitation[idx] = Math.min(1.0, this.agitation[idx] + falloff * 0.45);
          } else if (this.currentElement === 'water') {
            const desiredH = -0.38 + n * 0.5;
            this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], desiredH, falloff * 0.82);
            this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], falloff * 0.45);
            this.vWave[idx] -= falloff * 0.05;
            this.agitation[idx] = Math.min(1.0, this.agitation[idx] + falloff * 0.60);
          } else if (this.currentElement === 'trees') {
            if (this.targetSand[idx] < 0.22) {
              this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], 0.26 + n, falloff * 0.75);
              this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], falloff * 0.40);
              this.agitation[idx] = Math.min(1.0, this.agitation[idx] + falloff * 0.35);
            }
          } else if (this.currentElement === 'rocks') {
            if (this.targetSand[idx] < 0.12) {
              this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], 0.18 + n, falloff * 0.65);
              this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], falloff * 0.38);
            }
          }
        }
      }
    }

    if (!isContinuous || Math.random() < 0.32) {
      const spawnSpread = isContinuous ? r * 0.65 : r * 0.25;
      if (this.currentElement === 'trees') {
        this.tryPopulateTreesInDisk(wx, wz, spawnSpread, 1);
      } else if (this.currentElement === 'rocks') {
        this.tryPopulateRocksInDisk(wx, wz, spawnSpread);
      }
    }
  }

  fillPolygonArea(poly) {
    if (!poly || poly.length === 0) return;
    if (poly.length < 3) {
      const pt = poly[0];
      this.applyBrushAt(pt.x, pt.z, this.brushRadius * 1.05, false);
      return;
    }

    const feather = Math.max(0.32, this.brushRadius * 0.55);
    const pad = feather * 1.6;

    // In Globe mode, project the polygon into the 3D tangent plane centered at its spherical centroid
    // so polygons crossing the anti-meridian seam or poles fill with 0 distortion or wrap bugs!
    let evalPoly = poly;
    let cNx = 0, cNy = 0, cNz = 0;
    let e1x = 1, e1y = 0, e1z = 0;
    let e2x = 0, e2y = 0, e2z = 1;

    if (this.isGlobe) {
      for (const p of poly) {
        const b = xzToSphereBasis(p.x, p.z);
        cNx += b.nx; cNy += b.ny; cNz += b.nz;
      }
      const cLen = Math.hypot(cNx, cNy, cNz) || 1.0;
      cNx /= cLen; cNy /= cLen; cNz /= cLen;

      // Tangent basis (E1, E2) orthogonal to centroid normal (cNx, cNy, cNz)
      const upRefY = Math.abs(cNy) < 0.9 ? 1.0 : 0.0;
      const upRefX = Math.abs(cNy) < 0.9 ? 0.0 : 1.0;
      e1x = upRefY * cNz;
      e1y = -upRefX * cNz;
      e1z = upRefX * cNy - upRefY * cNx;
      const e1Len = Math.hypot(e1x, e1y, e1z) || 1.0;
      e1x /= e1Len; e1y /= e1Len; e1z /= e1Len;

      e2x = cNy * e1z - cNz * e1y;
      e2y = cNz * e1x - cNx * e1z;
      e2z = cNx * e1y - cNy * e1x;

      evalPoly = poly.map((p) => {
        const b = xzToSphereBasis(p.x, p.z);
        return {
          x: R_GLOBE * (b.nx * e1x + b.ny * e1y + b.nz * e1z),
          z: R_GLOBE * (b.nx * e2x + b.ny * e2y + b.nz * e2z)
        };
      });
    }

    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const p of evalPoly) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    for (let iz = 0; iz < GRID_H; iz++) {
      const z = (iz / (GRID_H - 1) - 0.5) * WORLD_D;
      if (!this.isGlobe && (z < minZ - pad || z > maxZ + pad)) continue;

      for (let ix = 0; ix < GRID_W; ix++) {
        const idx = iz * GRID_W + ix;
        const x = (ix / (GRID_W - 1) - 0.5) * WORLD_W;

        let px = x;
        let pz = z;
        if (this.isGlobe) {
          const gnx = this.gridNx[idx];
          const gny = this.gridNy[idx];
          const gnz = this.gridNz[idx];
          if (gnx * cNx + gny * cNy + gnz * cNz < -0.15) continue;
          px = R_GLOBE * (gnx * e1x + gny * e1y + gnz * e1z);
          pz = R_GLOBE * (gnx * e2x + gny * e2y + gnz * e2z);
        }

        if (px < minX - pad || px > maxX + pad || pz < minZ - pad || pz > maxZ + pad) continue;

        const inside = this.pointInPolygon(px, pz, evalPoly);
        const edgeDist = this.distToPolyline(px, pz, evalPoly);

        const signedD = inside ? edgeDist : -edgeDist;
        if (signedD > -feather * 1.35) {
          const w = THREE.MathUtils.smoothstep(signedD, -feather * 1.10, feather * 0.35);
          const n = (fbm2(x * 1.3 + 2.1, z * 1.3 + 4.7) - 0.5) * 0.06;

          this.targetDomain[idx] = Math.max(this.targetDomain[idx], w * 1.1);
          this.waterDomain[idx] = Math.max(this.waterDomain[idx], this.targetDomain[idx] * 0.65);

          if (this.currentElement === 'sand') {
            const moundBoost = Math.min(0.10, Math.max(0.0, signedD * 0.12));
            const desiredH = 0.26 + moundBoost + n;
            this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], desiredH, w);
            this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], w * 0.45);
            this.vWave[idx] += w * 0.08;
            this.agitation[idx] = Math.min(1.0, this.agitation[idx] + w * 0.75);
          } else if (this.currentElement === 'water') {
            const basinDepth = Math.min(0.10, Math.max(0.0, signedD * 0.12));
            const desiredH = -0.36 - basinDepth + n * 0.5;
            this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], desiredH, w);
            this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], w * 0.45);
            this.vWave[idx] -= w * 0.09;
            this.agitation[idx] = Math.min(1.0, this.agitation[idx] + w * 0.85);
          } else if (this.currentElement === 'trees') {
            const minBeachH = 0.25 + n;
            if (this.targetSand[idx] < minBeachH) {
              this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], minBeachH, w * 0.94);
              this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], w * 0.42);
              this.vWave[idx] += w * 0.05;
              this.agitation[idx] = Math.min(1.0, this.agitation[idx] + w * 0.55);
            }
          } else if (this.currentElement === 'rocks') {
            if (this.targetSand[idx] < 0.10) {
              this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], 0.16 + n, w * 0.75);
              this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], this.targetSand[idx], w * 0.40);
            }
            this.agitation[idx] = Math.min(1.0, this.agitation[idx] + w * 0.50);
          }
        }
      }
    }

    const areaW = Math.max(0.4, maxX - minX);
    const areaZ = Math.max(0.4, maxZ - minZ);
    const approxArea = areaW * areaZ;

    const samplePointInEvalPoly = (padScale = 0.25) => {
      const tx = minX - feather * padScale + Math.random() * (areaW + feather * padScale * 2.0);
      const tz = minZ - feather * padScale + Math.random() * (areaZ + feather * padScale * 2.0);
      const inside = this.pointInPolygon(tx, tz, evalPoly) || this.distToPolyline(tx, tz, evalPoly) < feather * 0.55;
      if (!inside) return null;
      if (!this.isGlobe) {
        if (Math.abs(tx) > WORLD_W * 0.45 || Math.abs(tz) > WORLD_D * 0.45) return null;
        return { x: tx, z: tz };
      }
      const u1 = tx / R_GLOBE;
      const u2 = tz / R_GLOBE;
      const w0 = Math.sqrt(Math.max(0.05, 1.0 - u1 * u1 - u2 * u2));
      const nx = cNx * w0 + e1x * u1 + e2x * u2;
      const ny = cNy * w0 + e1y * u1 + e2y * u2;
      const nz = cNz * w0 + e1z * u1 + e2z * u2;
      const nLen = Math.hypot(nx, ny, nz) || 1.0;
      return sphereNormalToXZ(nx / nLen, ny / nLen, nz / nLen);
    };

    if (this.currentElement === 'trees') {
      const targetTrees = Math.min(9, Math.max(2, Math.round(approxArea * 2.5)));
      let placed = 0;
      for (let attempt = 0; attempt < targetTrees * 14 && placed < targetTrees; attempt++) {
        const pt = samplePointInEvalPoly(0.25);
        if (!pt) continue;

        let tooClose = false;
        for (const p of this.palms) {
          if (!p.falling && this.surfaceDistanceXZ(p.x, p.z, pt.x, pt.z) < 0.36) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          this.spawnPalmTree(pt.x, pt.z, { instant: false });
          placed++;
        }
      }
    } else if (this.currentElement === 'rocks') {
      const targetRocks = Math.min(5, Math.max(1, Math.round(approxArea * 1.1)));
      let placed = 0;
      for (let attempt = 0; attempt < targetRocks * 10 && placed < targetRocks; attempt++) {
        const pt = samplePointInEvalPoly(0.0);
        if (!pt) continue;
        this.spawnRock(pt.x, pt.z, { instant: false });
        placed++;
      }
    } else if (this.currentElement === 'sand' && approxArea > 1.2 && Math.random() < 0.65) {
      const pt = samplePointInEvalPoly(0.0);
      if (pt) {
        this.spawnRock(pt.x, pt.z, { radius: 0.13 + Math.random() * 0.08, instant: false });
      }
    }
  }

  sampleRandomOffsetOnSurface(wx, wz, rad) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * rad;
    const dx = Math.cos(a) * r;
    const dz = Math.sin(a) * r;
    if (!this.isGlobe) {
      const rx = wx + dx;
      const rz = wz + dz;
      if (Math.abs(rx) > WORLD_W * 0.45 || Math.abs(rz) > WORLD_D * 0.45) return null;
      return { x: rx, z: rz };
    }
    const b = xzToSphereBasis(wx, wz);
    const u1 = dx / R_GLOBE;
    const u2 = dz / R_GLOBE;
    const nx = b.nx + b.tx * u1 + b.bx * u2;
    const ny = b.ny + b.ty * u1 + b.by * u2;
    const nz = b.nz + b.tz * u1 + b.bz * u2;
    const len = Math.hypot(nx, ny, nz) || 1.0;
    return sphereNormalToXZ(nx / len, ny / len, nz / len);
  }

  tryPopulateTreesInDisk(wx, wz, rad, maxCount = 1) {
    let placed = 0;
    for (let k = 0; k < 8 && placed < maxCount; k++) {
      const pt = this.sampleRandomOffsetOnSurface(wx, wz, rad);
      if (!pt) continue;
      let tooClose = false;
      for (const p of this.palms) {
        if (!p.falling && this.surfaceDistanceXZ(p.x, p.z, pt.x, pt.z) < 0.36) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        this.spawnPalmTree(pt.x, pt.z, { instant: false });
        placed++;
      }
    }
  }

  tryPopulateRocksInDisk(wx, wz, rad) {
    const pt = this.sampleRandomOffsetOnSurface(wx, wz, rad * 0.75);
    if (pt) {
      this.spawnRock(pt.x, pt.z, { instant: false });
    }
  }

  stepPhysics(time) {
    // Smoothly transition morph between Flat (0.0) and 3D Globe (1.0)
    this.globeMorph += (this.targetGlobeMorph - this.globeMorph) * 0.16;
    if (Math.abs(this.targetGlobeMorph - this.globeMorph) < 0.0005) {
      this.globeMorph = this.targetGlobeMorph;
    }

    if (this.floorMesh) {
      this.floorMesh.position.y = THREE.MathUtils.lerp(0.0, -3.10, this.globeMorph);
    }

    for (let iz = 1; iz < GRID_H - 1; iz++) {
      const row = iz * GRID_W;
      for (let ix = 0; ix < GRID_W; ix++) {
        if (!this.isGlobe && (ix === 0 || ix === GRID_W - 1)) continue;
        const idx = row + ix;
        const leftIdx  = row + (ix === 0 ? GRID_W - 2 : ix - 1);
        const rightIdx = row + (ix === GRID_W - 1 ? 1 : ix + 1);

        const cur = this.hSand[idx];
        const tgt = this.targetSand[idx];
        const diff = tgt - cur;

        const avgN = 0.25 * (
          this.targetSand[leftIdx] +
          this.targetSand[rightIdx] +
          this.targetSand[idx - GRID_W] +
          this.targetSand[idx + GRID_W]
        );
        this.targetSand[idx] = THREE.MathUtils.lerp(tgt, avgN, 0.015);
        this.hSand[idx] = cur + diff * 0.14;

        this.waterDomain[idx] += (this.targetDomain[idx] - this.waterDomain[idx]) * 0.12;

        const lapWave = (
          this.hWave[leftIdx] +
          this.hWave[rightIdx] +
          this.hWave[idx - GRID_W] +
          this.hWave[idx + GRID_W] -
          4.0 * this.hWave[idx]
        );
        this.vWave[idx] = (this.vWave[idx] + lapWave * 0.25 - this.hWave[idx] * 0.015) * 0.968;
        const avgAg = 0.25 * (
          this.agitation[leftIdx] +
          this.agitation[rightIdx] +
          this.agitation[idx - GRID_W] +
          this.agitation[idx + GRID_W]
        );
        this.agitation[idx] = THREE.MathUtils.lerp(this.agitation[idx], avgAg, 0.18) * 0.965;
      }
    }

    for (let i = 0; i < GRID_W * GRID_H; i++) {
      this.hWave[i] = THREE.MathUtils.clamp(this.hWave[i] + this.vWave[i], -0.45, 0.45);
    }

    const globeScale = THREE.MathUtils.lerp(1.0, 0.80, this.globeMorph);

    for (let i = this.palms.length - 1; i >= 0; i--) {
      const p = this.palms[i];
      const groundY = this.sampleSandHeightWorld(p.x, p.z);
      const targetGroundY = this.sampleTargetSandWorld(p.x, p.z);
      p.y = Math.max(0.0, groundY - 0.015);

      const tf = this.getSurfaceTransform(p.x, p.z, p.y);
      p.worldX = tf.px;
      p.worldY = tf.py;
      p.worldZ = tf.pz;
      p.group.position.set(tf.px, tf.py, tf.pz);

      // Align palm tree's local (X, Y, Z) with the surface orthonormal frame (T, N, B)
      this._basisMat.set(
        tf.tx, tf.nx, tf.bx, 0,
        tf.ty, tf.ny, tf.by, 0,
        tf.tz, tf.nz, tf.bz, 0,
        0,     0,     0,     1
      );
      this._basisQuat.setFromRotationMatrix(this._basisMat);

      if (targetGroundY < -0.025 && !p.falling) {
        p.falling = true;
        const u = Math.floor(((p.x / WORLD_W) + 0.5) * (GRID_W - 1));
        const v = Math.floor(((p.z / WORLD_D) + 0.5) * (GRID_H - 1));
        if (u >= 1 && u < GRID_W - 1 && v >= 1 && v < GRID_H - 1) {
          const idx = v * GRID_W + u;
          this.vWave[idx] -= 0.25;
          this.agitation[idx] = 1.0;
        }
      }

      if (p.falling) {
        p.fallAngle += 0.055;
        this._fallQuat.setFromAxisAngle(p.fallAxis, Math.min(Math.PI * 0.52, p.fallAngle));
        p.group.quaternion.copy(this._basisQuat).multiply(this._fallQuat);
        p.scale *= 0.95;
        p.group.scale.setScalar(Math.max(0.001, p.scale * globeScale));
        if (p.scale < 0.04) {
          this.palmGroup.remove(p.group);
          this.palms.splice(i, 1);
          continue;
        }
      } else {
        p.group.quaternion.copy(this._basisQuat);
        p.scale += (p.targetScale - p.scale) * 0.16;
        p.group.scale.setScalar(p.scale * globeScale);
      }

      for (const fMat of p.frondMaterials) {
        fMat.uniforms.uTime.value = time;
      }
    }

    for (let j = this.rocks.length - 1; j >= 0; j--) {
      const r = this.rocks[j];
      const groundY = this.sampleSandHeightWorld(r.x, r.z);
      r.y = Math.max(-0.12, groundY) + r.radius * 0.06;
      r.scale += (1.0 - r.scale) * 0.18;

      const rTf = this.getSurfaceTransform(r.x, r.z, r.y);
      r.worldX = rTf.px;
      r.worldY = rTf.py;
      r.worldZ = rTf.pz;
      r.mesh.position.set(rTf.px, rTf.py, rTf.pz);

      this._basisMat.set(
        rTf.tx, rTf.nx, rTf.bx, 0,
        rTf.ty, rTf.ny, rTf.by, 0,
        rTf.tz, rTf.nz, rTf.bz, 0,
        0,      0,      0,      1
      );
      this._basisQuat.setFromRotationMatrix(this._basisMat);
      this._spinQuat.setFromAxisAngle(this._upVec, r.yaw || 0.0);
      r.mesh.quaternion.copy(this._basisQuat).multiply(this._spinQuat);
      r.mesh.scale.setScalar(r.scale * globeScale);
    }

    const activePalmCount = Math.min(MAX_PALMS, this.palms.length);
    this.islandMaterial.uniforms.uPalmCount.value = activePalmCount;
    for (let i = 0; i < MAX_PALMS; i++) {
      if (i < activePalmCount) {
        const p = this.palms[i];
        const effScale = (p.falling ? p.scale * Math.max(0.0, Math.cos(p.fallAngle)) : p.scale) * globeScale;
        this.palmBaseUniforms[i].set(p.worldX, p.worldY, p.worldZ, p.height * effScale);
        this.palmLeanUniforms[i].set(p.leanX * effScale, p.leanZ * effScale, p.crownRadius * effScale, p.seed);
      } else {
        this.palmBaseUniforms[i].set(0, 0, 0, 0);
      }
    }

    const activeRockCount = Math.min(MAX_ROCKS, this.rocks.length);
    this.islandMaterial.uniforms.uRockCount.value = activeRockCount;
    for (let j = 0; j < MAX_ROCKS; j++) {
      if (j < activeRockCount) {
        const r = this.rocks[j];
        this.rockUniforms[j].set(r.worldX, r.worldY, r.worldZ, r.radius * r.scale * globeScale);
      } else {
        this.rockUniforms[j].set(0, 0, 0, 0);
      }
    }

    this.syncStateTexture();
  }

  syncStateTexture() {
    if (this.globeMorph > 0.001) {
      // Ensure watertight pole caps (row 0 and row GRID_H - 1)
      const poleRows = [0, GRID_H - 1];
      for (const iz of poleRows) {
        const rowOffset = iz * GRID_W;
        let avgSand = 0, avgTgt = 0, avgWave = 0, avgAg = 0, avgDom = 0;
        for (let ix = 0; ix < GRID_W; ix++) {
          const idx = rowOffset + ix;
          avgSand += this.hSand[idx];
          avgTgt  += this.targetSand[idx];
          avgWave += this.hWave[idx];
          avgAg   += this.agitation[idx];
          avgDom  += this.waterDomain[idx];
        }
        avgSand /= GRID_W;
        avgTgt  /= GRID_W;
        avgWave /= GRID_W;
        avgAg   /= GRID_W;
        avgDom  /= GRID_W;
        for (let ix = 0; ix < GRID_W; ix++) {
          const idx = rowOffset + ix;
          this.hSand[idx] = THREE.MathUtils.lerp(this.hSand[idx], avgSand, this.globeMorph);
          this.targetSand[idx] = THREE.MathUtils.lerp(this.targetSand[idx], avgTgt, this.globeMorph);
          this.hWave[idx] = THREE.MathUtils.lerp(this.hWave[idx], avgWave, this.globeMorph);
          this.agitation[idx] = THREE.MathUtils.lerp(this.agitation[idx], avgAg, this.globeMorph);
          this.waterDomain[idx] = THREE.MathUtils.lerp(this.waterDomain[idx], avgDom, this.globeMorph);
        }
      }

      // Ensure watertight longitudinal seam (col 0 == col GRID_W - 1)
      for (let iz = 0; iz < GRID_H; iz++) {
        const i0 = iz * GRID_W;
        const i1 = i0 + (GRID_W - 1);
        const mSand = 0.5 * (this.hSand[i0] + this.hSand[i1]);
        const mTgt  = 0.5 * (this.targetSand[i0] + this.targetSand[i1]);
        const mWave = 0.5 * (this.hWave[i0] + this.hWave[i1]);
        const mAg   = 0.5 * (this.agitation[i0] + this.agitation[i1]);
        const mDom  = 0.5 * (this.waterDomain[i0] + this.waterDomain[i1]);

        this.hSand[i0] = this.hSand[i1] = mSand;
        this.targetSand[i0] = this.targetSand[i1] = mTgt;
        this.hWave[i0] = this.hWave[i1] = mWave;
        this.agitation[i0] = this.agitation[i1] = mAg;
        this.waterDomain[i0] = this.waterDomain[i1] = mDom;
      }
    }

    const count = GRID_W * GRID_H;
    for (let i = 0; i < count; i++) {
      const base = i * 4;
      this.texData[base + 0] = this.hSand[i];
      this.texData[base + 1] = this.hWave[i];
      this.texData[base + 2] = this.agitation[i];
      this.texData[base + 3] = this.waterDomain[i];
    }
    this.stateTexture.needsUpdate = true;
  }

  projectPointerToSlab(clientX, clientY, clampToLimb = false) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2.0 - 1.0;
    const ndcY = -((clientY - rect.top) / rect.height) * 2.0 + 1.0;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const ray = this.raycaster.ray;

    if (this.isGlobe) {
      const ocX = ray.origin.x;
      const ocY = ray.origin.y - GLOBE_CENTER_Y;
      const ocZ = ray.origin.z;

      const b = ocX * ray.direction.x + ocY * ray.direction.y + ocZ * ray.direction.z;
      const c = (ocX * ocX + ocY * ocY + ocZ * ocZ) - (R_GLOBE * R_GLOBE);
      const disc = b * b - c;

      let tHit;
      if (disc < 0.0) {
        if (!clampToLimb) return null;
        tHit = -b;
      } else {
        tHit = -b - Math.sqrt(disc);
      }
      if (tHit <= 0.0) return null;

      let hx = ray.origin.x + tHit * ray.direction.x;
      let hy = (ray.origin.y - GLOBE_CENTER_Y) + tHit * ray.direction.y;
      let hz = ray.origin.z + tHit * ray.direction.z;
      let hLen = Math.hypot(hx, hy, hz) || 1.0;
      let nx = hx / hLen;
      let ny = hy / hLen;
      let nz = hz / hLen;

      // Refine against actual sand/water surface elevation on the sphere
      const xz0 = sphereNormalToXZ(nx, ny, nz);
      const surfElev = Math.max(0.0, this.sampleSandHeightWorld(xz0.x, xz0.z));
      const rRefined = R_GLOBE + surfElev * 0.92;
      const cRefined = (ocX * ocX + ocY * ocY + ocZ * ocZ) - (rRefined * rRefined);
      const discRefined = b * b - cRefined;
      if (discRefined >= 0.0) {
        const t1 = -b - Math.sqrt(discRefined);
        hx = ray.origin.x + t1 * ray.direction.x;
        hy = (ray.origin.y - GLOBE_CENTER_Y) + t1 * ray.direction.y;
        hz = ray.origin.z + t1 * ray.direction.z;
        hLen = Math.hypot(hx, hy, hz) || 1.0;
        nx = hx / hLen;
        ny = hy / hLen;
        nz = hz / hLen;
      }

      const xz = sphereNormalToXZ(nx, ny, nz);
      const finalElev = Math.max(0.0, this.sampleSandHeightWorld(xz.x, xz.z));
      const finalR = R_GLOBE + finalElev * 0.92;

      const hit = new THREE.Vector3(xz.x, finalElev, xz.z);
      hit.worldPos = new THREE.Vector3(nx * finalR, GLOBE_CENTER_Y + ny * finalR, nz * finalR);
      hit.normal = new THREE.Vector3(nx, ny, nz);
      return hit;
    }

    if (Math.abs(ray.direction.y) < 1e-5) return null;

    // Step 1: intersect nominal plane y = 0.06
    const t0 = (0.06 - ray.origin.y) / ray.direction.y;
    if (t0 <= 0) return null;
    const x0 = ray.origin.x + t0 * ray.direction.x;
    const z0 = ray.origin.z + t0 * ray.direction.z;

    // Step 2: refine intersection against the actual 3D sand/water surface elevation at (x0, z0)
    const surfY = Math.max(0.0, this.sampleSandHeightWorld(x0, z0));
    const t1 = (surfY - ray.origin.y) / ray.direction.y;
    const hit = new THREE.Vector3(
      ray.origin.x + t1 * ray.direction.x,
      surfY,
      ray.origin.z + t1 * ray.direction.z
    );

    hit.x = THREE.MathUtils.clamp(hit.x, -WORLD_W * 0.46, WORLD_W * 0.46);
    hit.z = THREE.MathUtils.clamp(hit.z, -WORLD_D * 0.46, WORLD_D * 0.46);
    hit.worldPos = new THREE.Vector3(hit.x, surfY, hit.z);
    hit.normal = new THREE.Vector3(0, 1, 0);
    return hit;
  }

  updateLassoGeometry() {
    if (this.drawMode !== 'area') {
      this.lassoLine.visible = false;
      return;
    }
    const posAttr = this.lassoLine.geometry.attributes.position;
    const n = Math.min(1024, this.lassoPoints.length);
    for (let i = 0; i < n; i++) {
      const pt = this.lassoPoints[i];
      const surfElev = Math.max(0.02, this.sampleSandHeightWorld(pt.x, pt.z)) + 0.04;
      const tf = this.getSurfaceTransform(pt.x, pt.z, surfElev);
      posAttr.setXYZ(i, tf.px, tf.py, tf.pz);
    }
    posAttr.needsUpdate = true;
    this.lassoLine.geometry.setDrawRange(0, n);
    this.lassoLine.visible = n > 1;
  }

  setElement(elementName) {
    this.currentElement = elementName;
    const colorMap = {
      sand: 0xfff3c4,
      water: 0x38bdf8,
      trees: 0x74c63b,
      rocks: 0xd6d3d1
    };
    const col = colorMap[elementName] || 0xffffff;
    this.lassoLineMat.color.setHex(col);
    this.hoverRingMat.color.setHex(col);
  }

  onPointerDown(e) {
    if (!this.active) return;
    if (e.button === 2 || e.altKey) {
      this.isOrbiting = true;
      this.orbitLast.x = e.clientX;
      this.orbitLast.y = e.clientY;
      return;
    }

    const hit = this.projectPointerToSlab(e.clientX, e.clientY, false);
    if (!hit) {
      // In Globe mode, clicking and dragging in the studio space outside the globe orbits the globe
      if (this.isGlobe) {
        this.isOrbiting = true;
        this.orbitLast.x = e.clientX;
        this.orbitLast.y = e.clientY;
      }
      return;
    }

    this.hasUserEdited = true;
    this.isDrawing = true;
    this.lassoPoints = [{ x: hit.x, z: hit.z }];
    const startRad = this.drawMode === 'brush' ? this.brushRadius : this.brushRadius * 0.55;
    this.applyBrushAt(hit.x, hit.z, startRad, false);
    this.updateLassoGeometry();
    this.syncStateTexture();
  }

  onPointerMove(e) {
    if (!this.active) return;
    if (this.isOrbiting) {
      const dx = e.clientX - this.orbitLast.x;
      const dy = e.clientY - this.orbitLast.y;
      this.orbitLast.x = e.clientX;
      this.orbitLast.y = e.clientY;
      this.cameraSpherical.theta -= dx * 0.0065;
      const minPhi = this.isGlobe ? 0.14 : 0.35;
      const maxPhi = this.isGlobe ? Math.PI - 0.14 : 1.22;
      this.cameraSpherical.phi = THREE.MathUtils.clamp(this.cameraSpherical.phi - dy * 0.0055, minPhi, maxPhi);
      this.updateCameraPosition();
      return;
    }

    const hit = this.projectPointerToSlab(e.clientX, e.clientY, this.isDrawing && this.isGlobe);
    if (!hit) {
      this.hoverRing.visible = false;
      return;
    }

    const surfElev = Math.max(0.02, this.sampleSandHeightWorld(hit.x, hit.z)) + 0.03;
    const tf = this.getSurfaceTransform(hit.x, hit.z, surfElev);
    this.hoverRing.position.set(tf.px, tf.py, tf.pz);
    this._normVec.set(tf.nx, tf.ny, tf.nz);
    this.hoverRing.quaternion.setFromUnitVectors(this._upVec, this._normVec);
    this.hoverRing.scale.setScalar(this.brushRadius * (this.isGlobe ? 0.85 : 1.0));
    this.hoverRing.visible = true;

    const u = Math.floor(((hit.x / WORLD_W) + 0.5) * (GRID_W - 1));
    const v = Math.floor(((hit.z / WORLD_D) + 0.5) * (GRID_H - 1));
    if (u >= 2 && u < GRID_W - 2 && v >= 2 && v < GRID_H - 2) {
      const idx = v * GRID_W + u;
      if (this.hSand[idx] < 0.02 && (this.isGlobe || this.waterDomain[idx] > 0.20)) {
        this.vWave[idx] -= 0.012;
        this.agitation[idx] = Math.min(0.65, this.agitation[idx] + 0.04);
      }
    }

    if (this.isDrawing) {
      const last = this.lassoPoints[this.lassoPoints.length - 1];
      const dist = last ? this.surfaceDistanceXZ(hit.x, hit.z, last.x, last.z) : 0.0;
      if (!last || dist > 0.05) {
        const strokeRad = this.drawMode === 'brush' ? this.brushRadius : this.brushRadius * 0.48;
        const stepLen = Math.max(0.06, strokeRad * 0.28);
        const steps = last ? Math.max(1, Math.min(16, Math.ceil(dist / stepLen))) : 1;

        if (last && this.isGlobe) {
          const b0 = xzToSphereBasis(last.x, last.z);
          const b1 = xzToSphereBasis(hit.x, hit.z);
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const nx = THREE.MathUtils.lerp(b0.nx, b1.nx, t);
            const ny = THREE.MathUtils.lerp(b0.ny, b1.ny, t);
            const nz = THREE.MathUtils.lerp(b0.nz, b1.nz, t);
            const nLen = Math.hypot(nx, ny, nz) || 1.0;
            const pt = sphereNormalToXZ(nx / nLen, ny / nLen, nz / nLen);
            this.applyBrushAt(pt.x, pt.z, strokeRad, true);
          }
        } else {
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const sx = last ? THREE.MathUtils.lerp(last.x, hit.x, t) : hit.x;
            const sz = last ? THREE.MathUtils.lerp(last.z, hit.z, t) : hit.z;
            this.applyBrushAt(sx, sz, strokeRad, true);
          }
        }

        if (this.lassoPoints.length < 1023) {
          this.lassoPoints.push({ x: hit.x, z: hit.z });
        }
        this.updateLassoGeometry();
        this.syncStateTexture();
      }
    }
  }

  onPointerUp() {
    if (!this.active) return;
    this.isOrbiting = false;
    if (this.isDrawing) {
      this.isDrawing = false;
      if (this.drawMode === 'area' && this.lassoPoints.length >= 3) {
        this.fillPolygonArea(this.lassoPoints);
        this.syncStateTexture();
      }
      this.lassoPoints = [];
      this.lassoLine.visible = false;
    }
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.updateCameraPosition();
  }

  render(time) {
    this.stepPhysics(time);
    this.islandMaterial.uniforms.uTime.value = time;
    this.islandMaterial.uniforms.uGlobeMorph.value = this.globeMorph;
    this.islandMaterial.uniforms.uCameraPos.value.copy(this.camera.position);
    if (this.floorMaterial) {
      this.floorMaterial.uniforms.uTime.value = time;
      this.floorMaterial.uniforms.uGlobeMorph.value = this.globeMorph;
    }
    this.renderer.render(this.scene, this.camera);
  }
}

window.IslandBuilder = IslandBuilder;
