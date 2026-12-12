// ============================================================================
// 12-LOOP HYPERREALISTIC CONTINUUM SHADERS (SAND · SNOW · WATER)
// Refined Multi-Physics PDE Solver + Cellular Voronoi Caustics + Particulate BRDF
// ============================================================================

export const SIM_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

export const SIM_STEP_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uState;
  uniform vec2 uTexelSize;
  uniform int uMaterial;       // 0 = Sand, 1 = Snow, 2 = Water
  uniform int uTool;           // 0 = Finger, 1 = 5-Prong Rake, 2 = Stone Impact, 3 = Palm Smooth
  uniform vec2 uMouse;         // Current UV [0..1]
  uniform vec2 uPrevMouse;     // Previous UV [0..1]
  uniform vec2 uMouseVel;      // Cursor UV velocity
  uniform float uMouseDown;    // 1.0 when drawing, 0.0 otherwise
  uniform float uRadius;       // Brush contact radius in UV space
  uniform float uStrength;     // Downward pressure / force multiplier
  uniform float uTime;
  uniform float uWeather;      // 1.0 when live weather (Wind/Snow/Rain) is active
  uniform float uStonesEnabled;// 1.0 when interactive Zen Stones are placed in scene
  uniform int uPassIndex;      // Sub-step index (0, 1, 2)
  uniform float uAspect;       // Screen aspect ratio (width / height)

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2D(p);
      p = p * 2.04 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  void segmentKinematics(vec2 p, vec2 a, vec2 b, out float dist, out float sPara, out float sPerp, out float rearMask, out vec2 tHat) {
    vec2 aspectScale = vec2(uAspect, 1.0);
    vec2 pa = (p - a) * aspectScale;
    vec2 ba = (b - a) * aspectScale;
    vec2 pb = (p - b) * aspectScale;
    float len2 = dot(ba, ba);
    float len = sqrt(max(len2, 1e-8));
    vec2 velAspect = uMouseVel * aspectScale;
    tHat = (len > 1e-4) ? (ba / len) : normalize(velAspect + vec2(1e-5, 0.0));
    vec2 nHat = vec2(-tHat.y, tHat.x);
    float t = (len2 > 1e-7) ? clamp(dot(pa, ba) / len2, 0.0, 1.0) : 1.0;
    vec2 d = pa - t * ba;
    dist = length(d);
    sPara = dot(pb, tHat);
    sPerp = dot(d, nHat);
    // Suppress outer berm/rim in the rear semicircle behind a = uPrevMouse so moving strokes never refill the previous frame's trench!
    float sAlongFromStart = dot(pa, tHat);
    rearMask = (len > 0.0004) ? smoothstep(-uRadius * 0.25, uRadius * 0.15, sAlongFromStart) : 1.0;
  }

  // Organic domain-warped Zen Stones obstacle height
  float getStoneObstacle(vec2 uv) {
    if (uStonesEnabled < 0.5) return 0.0;
    vec2 warp = vec2(fbm(uv * 5.5) - 0.5, fbm(uv * 5.5 + 7.3) - 0.5) * 0.008;
    vec2 p = uv + warp;

    vec2 c1 = vec2(0.28, 0.64);
    vec2 c2 = vec2(0.73, 0.32);
    vec2 c3 = vec2(0.68, 0.70);

    float d1 = length((p - c1) * mat2(1.12, -0.25, 0.25, 0.92)) / 0.064;
    float d2 = length((p - c2) * mat2(0.90, 0.32, -0.32, 1.15)) / 0.052;
    float d3 = length((p - c3) * mat2(1.05, -0.15, 0.15, 1.02)) / 0.041;

    float s1 = max(0.0, 1.0 - d1 * d1);
    float s2 = max(0.0, 1.0 - d2 * d2);
    float s3 = max(0.0, 1.0 - d3 * d3);
    return max(max(pow(s1, 0.85) * 0.135, pow(s2, 0.85) * 0.115), pow(s3, 0.85) * 0.092);
  }

  void main() {
    vec2 dx = vec2(uTexelSize.x, 0.0);
    vec2 dy = vec2(0.0, uTexelSize.y);

    vec4 C  = texture2D(uState, vUv);
    vec4 N  = texture2D(uState, vUv + dy);
    vec4 S  = texture2D(uState, vUv - dy);
    vec4 E  = texture2D(uState, vUv + dx);
    vec4 W  = texture2D(uState, vUv - dx);
    vec4 NE = texture2D(uState, vUv + dx + dy);
    vec4 NW = texture2D(uState, vUv - dx + dy);
    vec4 SE = texture2D(uState, vUv + dx - dy);
    vec4 SW = texture2D(uState, vUv - dx - dy);

    float h = C.r;
    float v = C.g;
    float shear = C.b;
    float aux = C.a;

    float dist = 999.0, sPara = 0.0, sPerp = 0.0, rearMask = 1.0;
    vec2 tHat = vec2(1.0, 0.0);
    float speed = 0.0;
    if (uMouseDown > 0.5 && uPassIndex == 0) {
      segmentKinematics(vUv, uPrevMouse, uMouse, dist, sPara, sPerp, rearMask, tHat);
      speed = clamp(length(uMouseVel) * 28.0, 0.0, 2.2);
    }

    // ========================================================================
    // MATERIAL 0: AEOLIAN QUARTZ SAND (Loops 2, 3 & 4)
    // ========================================================================
    if (uMaterial == 0) {
      float reposeSlope = 0.0035;
      float diagSlope = reposeSlope * 1.4142;
      float avalanche = 0.0;

      float dN  = N.r  - h; if (abs(dN)  > reposeSlope) avalanche += sign(dN)  * (abs(dN)  - reposeSlope);
      float dS  = S.r  - h; if (abs(dS)  > reposeSlope) avalanche += sign(dS)  * (abs(dS)  - reposeSlope);
      float dE  = E.r  - h; if (abs(dE)  > reposeSlope) avalanche += sign(dE)  * (abs(dE)  - reposeSlope);
      float dW  = W.r  - h; if (abs(dW)  > reposeSlope) avalanche += sign(dW)  * (abs(dW)  - reposeSlope);
      float dNE = NE.r - h; if (abs(dNE) > diagSlope)   avalanche += 0.707 * sign(dNE) * (abs(dNE) - diagSlope);
      float dNW = NW.r - h; if (abs(dNW) > diagSlope)   avalanche += 0.707 * sign(dNW) * (abs(dNW) - diagSlope);
      float dSE = SE.r - h; if (abs(dSE) > diagSlope)   avalanche += 0.707 * sign(dSE) * (abs(dSE) - diagSlope);
      float dSW = SW.r - h; if (abs(dSW) > diagSlope)   avalanche += 0.707 * sign(dSW) * (abs(dSW) - diagSlope);

      h += 0.15 * avalanche;
      // Only smooth actively avalanching slopes so default dune ridges & wind-ripples stay 100% razor-sharp!
      float avgNeighbors = 0.16 * (N.r + S.r + E.r + W.r) + 0.09 * (NE.r + NW.r + SE.r + SW.r);
      float activeSlide = clamp(abs(avalanche) * 90.0, 0.0, 1.0);
      h = mix(h, avgNeighbors, 0.035 * activeSlide);
      aux = clamp(mix(aux, 0.5, 0.05 * activeSlide), 0.0, 1.0);

      if (uMouseDown > 0.5 && uPassIndex == 0) {
        float R = uRadius;
        if (uTool == 0 || uTool == 2) {
          float effR = (uTool == 2) ? R * 1.45 : R;
          if (dist < effR * 2.15) {
            float u = dist / effR;
            if (u < 1.0) {
              // Immediate full-depth trough carving along the entire stroke segment (zero multi-frame lag!)
              float troughProfile = pow(1.0 - u * u, 1.35);
              float targetTrough = -0.076 * uStrength * troughProfile;
              h = mix(h, min(h, targetTrough), 0.78 * troughProfile);
              shear = clamp(max(shear, troughProfile * 0.92), 0.0, 1.0);
              v = clamp(v + 0.55 * troughProfile, 0.0, 1.0);
              aux = mix(aux, 0.15, 0.65 * troughProfile);
            } else {
              // Raised granular side berms + forward bow wave pile (masked behind uPrevMouse so it never refills the groove!)
              float bermRing = exp(-pow((u - 1.32) / 0.34, 2.0)) * rearMask;
              float bowBoost = 1.0 + 0.85 * clamp(sPara / effR, -0.20, 1.20) * clamp(speed, 0.18, 1.5);
              float grainVar = 0.85 + 0.35 * noise2D(vUv * 160.0);
              float bermTarget = 0.048 * uStrength * bermRing * bowBoost * grainVar;
              h = clamp(max(h, h * 0.55 + bermTarget), -0.18, 0.18);
              shear = clamp(shear + bermRing * 0.55, 0.0, 1.0);
              aux = clamp(aux + bermRing * 0.45, 0.0, 1.0);
            }
          }
        } else if (uTool == 1) {
          // 5-Prong Zen Wood Rake
          float rakeWidth = R * 1.85;
          if (dist < rakeWidth) {
            float env = smoothstep(rakeWidth, rakeWidth * 0.62, dist);
            float tinePhase = (sPerp / (rakeWidth * 0.78)) * 2.5 * 3.14159265;
            float granularJitter = (noise2D(vUv * 260.0) - 0.5) * 0.004;
            float rakeProfile = -cos(tinePhase) * 0.056 * uStrength + granularJitter;
            h = mix(h, clamp(rakeProfile * env + h * 0.25, -0.16, 0.16), 0.75 * env);
            shear = max(shear, env * 0.95);
          }
        } else if (uTool == 3) {
          if (dist < R * 1.6) {
            float w = smoothstep(R * 1.6, 0.0, dist);
            h = mix(h, avgNeighbors * 0.85, 0.58 * w * uStrength);
            shear = mix(shear, 0.0, 0.35 * w);
          }
        }
      }

      if (uWeather > 0.5) {
        vec4 upwind = texture2D(uState, vUv - vec2(0.85, 0.42) * uTexelSize * 1.35);
        h = mix(h, upwind.r * 0.996, 0.018);
        shear = max(0.0, shear - 0.004);
      } else {
        shear = max(0.0, shear - 0.0002);
      }
    }

    // ========================================================================
    // MATERIAL 1: ALPINE POWDER SNOW & ICE GLAZE (Loops 5 & 6)
    // ========================================================================
    else if (uMaterial == 1) {
      float snowRepose = 0.0108;
      float avalanche = 0.0;
      float dN = N.r - h; if (abs(dN) > snowRepose) avalanche += sign(dN) * (abs(dN) - snowRepose);
      float dS = S.r - h; if (abs(dS) > snowRepose) avalanche += sign(dS) * (abs(dS) - snowRepose);
      float dE = E.r - h; if (abs(dE) > snowRepose) avalanche += sign(dE) * (abs(dE) - snowRepose);
      float dW = W.r - h; if (abs(dW) > snowRepose) avalanche += sign(dW) * (abs(dW) - snowRepose);
      h += 0.09 * avalanche;

      if (uMouseDown > 0.5 && uPassIndex == 0) {
        float R = uRadius;
        if (uTool == 0 || uTool == 2) {
          float effR = (uTool == 2) ? R * 1.40 : R;
          if (dist < effR * 1.95) {
            float u = dist / effR;
            if (u < 0.96) {
              // Immediate compressed snow trough with longitudinal ice-track striations
              float flatTrough = smoothstep(0.96, 0.48, u);
              float striation = sin(sPerp * 420.0) * 0.0035;
              float targetH = -0.084 * uStrength * flatTrough + striation;
              h = mix(h, min(h, targetH), 0.78 * flatTrough);
              // G channel (v) stores snow compaction / ice-track glaze [0..1]
              v = clamp(v + 0.82 * flatTrough * uStrength, 0.0, 1.0);
              shear = max(shear, flatTrough);
            } else {
              // Crumbly cohesive snowballs & fractured chunks thrown onto side rim (masked behind uPrevMouse!)
              float clumpField = noise2D(vUv * 72.0 + vec2(4.1, 8.7)) * 0.65 + noise2D(vUv * 185.0) * 0.35;
              float rimEnv = exp(-pow((u - 1.24) / 0.28, 2.0)) * rearMask;
              float snowballChunks = smoothstep(0.26, 0.72, clumpField) * (0.5 + 0.95 * hash12(floor(vUv * 145.0)));
              float bowBias = 1.0 + 0.70 * clamp(sPara / effR, -0.2, 1.1);
              float rimTarget = 0.045 * uStrength * rimEnv * snowballChunks * bowBias;
              h = clamp(max(h, h * 0.65 + rimTarget), -0.18, 0.18);
              // Rim snowballs are fluffy uncompacted powder (v = 0)
              v = mix(v, 0.0, 0.45 * rimEnv);
              aux = max(aux, rimEnv * snowballChunks);
            }
          }
        } else if (uTool == 1) {
          // 5-Prong Snow Rake with crumbly powder ridges between glazed tracks
          float rakeWidth = R * 1.80;
          if (dist < rakeWidth) {
            float env = smoothstep(rakeWidth, rakeWidth * 0.62, dist);
            float tinePhase = (sPerp / (rakeWidth * 0.78)) * 2.5 * 3.14159265;
            float wave = cos(tinePhase);
            float clumpJitter = (noise2D(vUv * 110.0) - 0.45) * 0.022 * max(0.0, -wave);
            float targetH = -wave * 0.056 * uStrength + clumpJitter;
            h = mix(h, targetH * env + h * 0.22, 0.72 * env);
            v = clamp(mix(v, smoothstep(0.1, 0.85, wave), 0.70 * env), 0.0, 1.0);
            aux = max(aux, max(0.0, -wave) * env);
          }
        } else if (uTool == 3) {
          if (dist < R * 1.6) {
            float w = smoothstep(R * 1.6, 0.0, dist);
            float avg = 0.25 * (N.r + S.r + E.r + W.r);
            h = mix(h, avg * 0.85, 0.56 * w * uStrength);
            v = mix(v, 0.35, 0.35 * w);
          }
        }
      }

      if (uWeather > 0.5 && uPassIndex == 0) {
        float flake = step(0.991, hash12(vUv * 400.0 + vec2(uTime * 13.7, uTime * 7.3)));
        h = mix(h, 0.0, 0.0024) + flake * 0.0048;
        v = max(0.0, v - 0.0045);
        aux = max(0.0, aux - 0.003);
      }
    }

    // ========================================================================
    // MATERIAL 2: REALISTIC DEEP OCEAN WATER
    // Dispersive 3D Wavelet Wake Solver (No Capsule/Tube Outlines!)
    // ========================================================================
    else {
      float laplacian = (
        0.20 * (N.r + S.r + E.r + W.r) +
        0.05 * (NE.r + NW.r + SE.r + SW.r) -
        1.00 * h
      );

      // Dispersive gravity-capillary wave propagation
      float avgVel = 0.20 * (N.g + S.g + E.g + W.g) + 0.05 * (NE.g + NW.g + SE.g + SW.g);
      v = mix(v, avgVel, 0.045);

      float c2 = 0.38;
      v += c2 * laplacian;
      v -= 0.0030 * h;
      v *= 0.991;
      h += v;

      float smoothH = 0.16 * (N.r + S.r + E.r + W.r) + 0.09 * (NE.r + NW.r + SE.r + SW.r);
      h = mix(h, smoothH, 0.020);

      // Advect & diffuse turbulent eddies (shear) and subsurface wake agitation (aux)
      vec2 waveSlope = vec2(E.r - W.r, N.r - S.r);
      vec2 swellDir = normalize(vec2(0.766, -0.643) + waveSlope * 14.0);
      vec4 upwindState = texture2D(uState, vUv - swellDir * uTexelSize * 0.90);
      float neighborShear = 0.20 * (N.b + S.b + E.b + W.b) + 0.05 * (NE.b + NW.b + SE.b + SW.b);
      float neighborAux   = 0.20 * (N.a + S.a + E.a + W.a) + 0.05 * (NE.a + NW.a + SE.a + SW.a);

      // Balanced dissipation so the churned 3D wake trails naturally behind the moving stylus for ~2 seconds
      shear = mix(mix(shear, neighborShear, 0.14), upwindState.b, 0.10) * 0.976;
      aux   = mix(mix(aux, neighborAux, 0.10), upwindState.a, 0.10) * 0.984;

      // Soft non-reflecting open-ocean sponge boundary
      vec2 edgeDist = min(vUv, 1.0 - vUv);
      float wallMask = smoothstep(0.0, 0.04, min(edgeDist.x, edgeDist.y));
      v *= wallMask;
      h = mix(smoothH * 0.95, h, wallMask);

      // Emergent coastal sea-stacks (Stones) refract waves & generate crashing surf foam
      float stoneH = getStoneObstacle(vUv);
      if (stoneH > 0.015) {
        if (stoneH > 0.050) {
          h = 0.0;
          v = 0.0;
        } else {
          float surfRing = smoothstep(0.015, 0.045, stoneH);
          float swellPulse = 0.5 + 0.5 * sin(uTime * 2.1 + vUv.x * 12.0 + vUv.y * 8.0);
          shear = clamp(shear + abs(v) * 1.4 + surfRing * swellPulse * 0.035, 0.0, 0.90);
          aux = clamp(aux + surfRing * 0.04, 0.0, 0.90);
          v *= -0.45;
        }
      }

      if (uMouseDown > 0.5 && uPassIndex == 0) {
        float R = uRadius * 1.18;
        vec2 pAspect = vec2(vUv.x * uAspect, vUv.y);

        // Multi-scale 3D ocean wavelet field at the exact spatial frequencies of the ambient ocean ripples!
        float n0 = noise2D(pAspect * 6.5 + vec2(uTime * 0.45, -uTime * 0.35)) - 0.5;
        float n1 = noise2D(pAspect * 15.0 + vec2(uTime * 1.1, -uTime * 0.8)) - 0.5;
        float n2 = noise2D(pAspect * 32.0 + vec2(-uTime * 1.5, uTime * 1.2) + 5.7) - 0.5;
        float n3 = noise2D(pAspect * 68.0 + vec2(uTime * 2.1, uTime * 1.7) + 13.1) - 0.5;
        float waveletField = n1 * 0.52 + n2 * 0.32 + n3 * 0.16;

        // Strong organic domain-warped radial distance so the wake never forms parallel rails or a capsule tube
        float u = max(0.0, (dist / R) + n0 * 0.55 + n1 * 0.42 + n2 * 0.22);
        float moveFactor = clamp(0.50 + 0.85 * speed, 0.50, 1.85);

        if (uTool == 0) {
          if (u < 2.2) {
            float env = exp(-u * u * 1.10);
            // Zero-mean 3D wavelet agitation + intermittent parted hollows (no continuous rail or trench!)
            float groupMod = smoothstep(-0.28, 0.32, n0 + n1 * 0.6);
            float waveImpulse = (waveletField * 1.55 + n0 * 0.45) * env * uStrength * moveFactor * 0.042;
            v = mix(v, waveImpulse, 0.55 * env);
            h = mix(h, waveImpulse * 1.10, 0.42 * env);

            // Patchy turbulent eddy clusters along the wake crests (broken into natural ocean wave groups)
            float crestCluster = smoothstep(0.06, 0.36, waveletField + n0 * 0.45) * groupMod;
            float foamBurst = env * crestCluster * clamp(0.55 + 0.70 * speed, 0.55, 1.35) * uStrength;
            shear = clamp(max(shear, foamBurst * 0.92), 0.0, 0.92);
            aux   = clamp(max(aux, env * (0.65 + 0.65 * groupMod) * moveFactor), 0.0, 0.95);
          }
        } else if (uTool == 1) {
          // Multi-hull / 5-Prong Parallel Wave Comb slicing through water
          float rakeWidth = R * 1.9;
          if (dist < rakeWidth) {
            float env = smoothstep(rakeWidth, rakeWidth * 0.45, dist);
            float tinePhase = (sPerp / (rakeWidth * 0.78)) * 2.5 * 3.14159265 + waveletField * 2.8;
            float wave = -cos(tinePhase);
            float combImpulse = (wave * 0.75 + waveletField * 0.65) * 0.030 * uStrength * moveFactor * env;
            v = mix(v, combImpulse, 0.60 * env);
            h += combImpulse * 0.45;
            shear = clamp(shear + max(0.0, wave) * smoothstep(0.05, 0.30, waveletField) * env * 0.55 * uStrength, 0.0, 0.90);
            aux = clamp(max(aux, env * 0.75), 0.0, 0.92);
          }
        } else if (uTool == 2) {
          // Heavy Ocean Plunge / Splash Cavity & Broken Wavelet Crown
          float dropR = R * 1.35;
          float uDrop = max(0.0, (dist / dropR) + n0 * 0.52 + n1 * 0.42);
          if (uDrop < 2.2) {
            float env = exp(-uDrop * uDrop * 1.15);
            float impulse = uStrength * 0.042 * (waveletField * 1.8 + n0 * 0.5) * env;
            v += impulse;
            h += impulse * 0.52;
            shear = clamp(shear + max(0.0, waveletField + 0.15) * env * 0.75 * uStrength, 0.0, 0.92);
            aux = clamp(max(aux, env * 0.85), 0.0, 0.96);
          }
        } else if (uTool == 3) {
          // Calm / Slick Surface Damping
          if (dist < R * 1.8) {
            float w = smoothstep(R * 1.8, 0.0, dist);
            h *= (1.0 - 0.55 * w);
            v *= (1.0 - 0.65 * w);
            shear *= (1.0 - 0.55 * w);
            aux *= (1.0 - 0.45 * w);
          }
        }
      }

      // Live Ocean Squall Weather (Wind Gust Chop + Whitecap Spray + Rain Impacts)
      if (uWeather > 0.5 && uPassIndex == 0) {
        vec2 dropCell = floor(vUv * 26.0);
        vec2 dropRand = hash22(dropCell + floor(uTime * 18.0));
        float dropActive = step(0.978, hash12(dropCell + floor(uTime * 24.0)));
        vec2 dropCenter = (dropCell + 0.2 + 0.6 * dropRand) / 26.0;
        float dRain = length(vUv - dropCenter);
        if (dropActive > 0.5 && dRain < 0.022) {
          float rNorm = dRain / 0.022;
          v -= 0.028 * pow(1.0 - rNorm * rNorm, 1.6);
          shear = clamp(shear + 0.18 * (1.0 - rNorm), 0.0, 0.75);
          aux = clamp(aux + 0.22 * (1.0 - rNorm), 0.0, 0.80);
        }
        float gust = sin(vUv.x * 18.0 + vUv.y * 11.0 - uTime * 4.5) * cos(vUv.x * 13.0 - vUv.y * 17.0 + uTime * 3.8);
        v += gust * 0.00045;
      }

      h = clamp(h, -0.22, 0.22);
      v = clamp(v, -0.16, 0.16);
    }

    gl_FragColor = vec4(h, v, shear, aux);
  }
`;

// ============================================================================
// HIGH-DENSITY 3D DISPLACEMENT VERTEX SHADER
// ============================================================================
export const RENDER_VERTEX_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uState;
  uniform vec2 uTexelSize;
  uniform int uMaterial;
  uniform float uStonesEnabled;
  uniform float uAspect;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vHeight;
  varying float vCompaction;
  varying float vShear;
  varying float vAux;

  void main() {
    vUv = uv;
    vec4 state = texture2D(uState, uv);
    float h = state.r;
    vCompaction = state.g;
    vShear = state.b;
    vAux = state.a;
    vHeight = h;

    // Flat full-screen surface mapping 100% of the viewport edge-to-edge
    vWorldPos = vec3((uv.x - 0.5) * uAspect * 3.4, (uv.y - 0.5) * 3.4, h * 0.85);
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// ============================================================================
// HYPERREALISTIC OPTICAL FRAGMENT SHADER (SAND · SNOW · OCEAN WATER)
// ============================================================================
export const RENDER_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vHeight;
  varying float vCompaction;
  varying float vShear;
  varying float vAux;

  uniform sampler2D uState;
  uniform vec2 uTexelSize;
  uniform int uMaterial;
  uniform float uAspect;
  uniform vec3 uSunDir;
  uniform vec3 uCameraPos;
  uniform float uTime;
  uniform vec2 uMouse;
  uniform float uRadius;
  uniform float uStonesEnabled;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    // Quintic C2-continuous interpolation eliminates all grid derivative creases on reflective water normals
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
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
      p = rot * p * 2.03 + vec2(11.3, 27.9);
      a *= 0.5;
    }
    return v;
  }

  // ==========================================================================
  // REALISTIC TOP-DOWN 3D OCEAN SURFACE (MATERIAL 2 - VERSION 32 RESTORED)
  // C-infinity smooth-ridged gravity-capillary wavelets + multi-angle Gerstner
  // chop + diagonal Stokes swells for authentic, calm 3D ocean water.
  // ==========================================================================
  float smoothRidgeWave(float phase, float sharpness) {
    // C-infinity smooth pinched wave crest (broad rounded troughs, crisp rounded crests)
    float s = sin(phase);
    float r = 1.0 - sqrt(s * s + 0.025);
    return pow(max(0.0, r), sharpness) - 0.42;
  }

  float smoothRidgedWavelet(vec2 p) {
    // C-infinity smooth 3D wavelet ridge (no C0 derivative kinks, yet crisp 3D water facets)
    float n = noise2D(p) * 2.0 - 1.0;
    float r = 1.0 - sqrt(n * n + 0.020);
    return r * r - 0.44;
  }

  float evaluateLiquidWaterHeight(vec2 uv, float time) {
    // Sample interactive hydrodynamic state (zero when untouched -> 100% identical to v=32!)
    vec4 st = texture2D(uState, uv);
    float simH = st.r;
    float wakeEnv = clamp(st.a * 0.90 + st.b * 0.55, 0.0, 1.0);

    // Aspect-corrected top-down ocean coordinates
    vec2 p = vec2((uv.x - 0.5) * uAspect, uv.y - 0.5) * 2.8;

    // Gentle organic current warp so diagonal swells curve and fork naturally
    vec2 warp1 = vec2(
      noise2D(p * 0.75 + vec2(time * 0.035, -time * 0.025)),
      noise2D(p * 0.75 + vec2(7.3, 2.9) + vec2(-time * 0.025, time * 0.035))
    ) - 0.5;
    vec2 pw = p + warp1 * 0.30;

    vec2 warp2 = vec2(
      noise2D(pw * 2.0 + vec2(-time * 0.06, time * 0.05)),
      noise2D(pw * 2.0 + vec2(13.1, 6.4) - time * 0.05)
    ) - 0.5;
    // Physical hydrodynamic displacement: the stylus wake bends and parts the ambient ocean swells!
    vec2 wakeDisplace = vec2(
      noise2D(pw * 3.2 + vec2(time * 0.22, 1.7)) - 0.5,
      noise2D(pw * 3.2 + vec2(8.4, -time * 0.22)) - 0.5
    ) * wakeEnv * 0.32;
    vec2 pm = pw + warp2 * 0.13 + wakeDisplace;

    // 1. Diagonal Ocean Swells (sweeping bottom-left to top-right, moderate slope)
    vec2 d1 = vec2( 0.766, -0.643);
    vec2 d2 = vec2( 0.588, -0.809);
    vec2 d3 = vec2( 0.875, -0.485);
    vec2 d4 = vec2( 0.407, -0.914);

    float env1 = 0.55 + 0.70 * noise2D(pw * 0.85 + vec2(1.4, 3.2) + time * 0.025);
    float env2 = 0.55 + 0.70 * noise2D(pw * 1.10 + vec2(6.8, 2.1) - time * 0.030);

    float swell = 0.0;
    swell += smoothRidgeWave(dot(pm, d1) * 3.8 - time * 0.65, 1.45) * 0.26 * env1;
    swell += smoothRidgeWave(dot(pm, d2) * 5.6 - time * 0.78 + 1.7, 1.40) * 0.19 * env2;
    swell += smoothRidgeWave(dot(pm, d3) * 7.8 - time * 0.88 + 3.4, 1.35) * 0.13;
    swell += smoothRidgeWave(dot(pm, d4) * 10.5 - time * 0.72 + 0.9, 1.30) * 0.09;

    // 2. Multi-Angle Intersecting Wind Chop (balanced so ripples are visible in troughs & swells)
    vec2 d5 = vec2( 0.927, -0.375);
    vec2 d6 = vec2( 0.225, -0.974);
    vec2 d7 = vec2( 0.682,  0.731);
    vec2 d8 = vec2(-0.309, -0.951);
    vec2 d9 = vec2( 0.970,  0.242);

    float chop = 0.0;
    chop += smoothRidgeWave(dot(pm, d5) * 13.0 - time * 1.05 + 2.1, 1.30) * 0.075;
    chop += smoothRidgeWave(dot(pm, d6) * 16.8 - time * 1.18 + 4.5, 1.30) * 0.062;
    chop += smoothRidgeWave(dot(pm, d7) * 21.5 - time * 0.95 + 1.2, 1.25) * 0.048;
    chop += smoothRidgeWave(dot(pm, d8) * 27.5 - time * 1.25 + 3.8, 1.25) * 0.036;
    chop += smoothRidgeWave(dot(pm, d9) * 35.0 - time * 1.35 + 0.6, 1.20) * 0.025;

    // 3. 4 Octaves of Golden-Angle Rotated Smooth-Ridged Wavelets (natural 3D water ripples)
    mat2 rotGA = mat2(-0.7373688, 0.6754903, -0.6754903, -0.7373688);
    vec2 q = pm * 2.5;
    float wavelets = 0.0;
    wavelets += smoothRidgedWavelet(q + vec2(time * 0.12, -time * 0.09)) * 0.16;
    q = rotGA * q * 1.90;
    wavelets += smoothRidgedWavelet(q + vec2(-time * 0.15, time * 0.11) + vec2(7.4, 3.1)) * 0.095;
    q = rotGA * q * 1.92;
    wavelets += smoothRidgedWavelet(q + vec2(time * 0.18, time * 0.14) + vec2(19.2, 8.7)) * 0.054;
    q = rotGA * q * 1.95;
    wavelets += smoothRidgedWavelet(q + vec2(-time * 0.22, -time * 0.17) + vec2(33.7, 14.5)) * 0.028;

    // 4. Physical 3D Wake Parting & Wavelet Agitation (zero contour rings or rails, 100% ocean wavelet optics!)
    vec2 qw = rotGA * (pm * 2.9) + vec2(-time * 0.26, time * 0.20);
    float wakeParting  = smoothRidgedWavelet(qw * 0.62 + vec2(5.1, 8.3)) * 0.24;
    float wakeWavelets = smoothRidgedWavelet(qw + vec2(11.3, 4.7)) * 0.175
                       + smoothRidgedWavelet(rotGA * qw * 1.92 + vec2(time * 0.32, -time * 0.24) + vec2(23.1, 9.2)) * 0.110
                       + smoothRidgedWavelet(qw * 3.60 - vec2(time * 0.40, time * 0.29) + vec2(41.8, 17.5)) * 0.060;

    return (swell + chop + wavelets + (wakeParting + wakeWavelets) * wakeEnv * 2.25) * 0.0155 + simH * 0.014;
  }

  vec3 computeLiquidWaterNormal(vec2 uv, out float waterH, out float laplacianOut, out float simCOut, out float simLapOut) {
    vec2 eSim = uTexelSize * 1.6;
    float simC = texture2D(uState, uv).r;
    float simR = texture2D(uState, uv + vec2(eSim.x, 0.0)).r;
    float simL = texture2D(uState, uv - vec2(eSim.x, 0.0)).r;
    float simU = texture2D(uState, uv + vec2(0.0, eSim.y)).r;
    float simD = texture2D(uState, uv - vec2(0.0, eSim.y)).r;
    simCOut   = simC;
    simLapOut = (simL + simR + simU + simD - 4.0 * simC) / (eSim.x * 8.0);

    // Unified finite-difference step across both ambient ocean and stylus wake!
    // Guarantees the stylus wake has the exact same 3D liquid facet optics as the ocean.
    vec2 eps = vec2(0.0014, 0.0014);

    waterH   = evaluateLiquidWaterHeight(uv, uTime);
    float hR = evaluateLiquidWaterHeight(uv + vec2(eps.x, 0.0), uTime);
    float hL = evaluateLiquidWaterHeight(uv - vec2(eps.x, 0.0), uTime);
    float hU = evaluateLiquidWaterHeight(uv + vec2(0.0, eps.y), uTime);
    float hD = evaluateLiquidWaterHeight(uv - vec2(0.0, eps.y), uTime);

    vec2 waveGrad = vec2((hL - hR) / (2.0 * eps.x), (hD - hU) / (2.0 * eps.y));
    float waveLap = (hL + hR + hU + hD - 4.0 * waterH) / (eps.x * 14.0);
    laplacianOut  = waveLap * 0.50;

    vec2 totalSlope = waveGrad * 1.65;
    return normalize(vec3(totalSlope.x, totalSlope.y, 1.0));
  }

  float getStoneHeight(vec2 uv) {
    if (uStonesEnabled < 0.5) return -1.0;
    vec2 warp = vec2(fbm(uv * 5.5) - 0.5, fbm(uv * 5.5 + 7.3) - 0.5) * 0.008;
    vec2 p = uv + warp;
    vec2 c1 = vec2(0.28, 0.64);
    vec2 c2 = vec2(0.73, 0.32);
    vec2 c3 = vec2(0.68, 0.70);
    float d1 = length((p - c1) * mat2(1.12, -0.25, 0.25, 0.92)) / 0.064;
    float d2 = length((p - c2) * mat2(0.90, 0.32, -0.32, 1.15)) / 0.052;
    float d3 = length((p - c3) * mat2(1.05, -0.15, 0.15, 0.02)) / 0.041;
    float s1 = (d1 < 1.0) ? pow(max(0.0, 1.0 - d1 * d1), 0.85) * 0.135 : -1.0;
    float s2 = (d2 < 1.0) ? pow(max(0.0, 1.0 - d2 * d2), 0.85) * 0.115 : -1.0;
    float s3 = (d3 < 1.0) ? pow(max(0.0, 1.0 - d3 * d3), 0.85) * 0.092 : -1.0;
    return max(max(s1, s2), s3);
  }

  // Fast C-Infinity Micro-Relief using precomputed low-frequency warps (5x fewer noise evaluations per pixel!)
  float getMicroReliefFast(vec2 uv, float undisturbed, float compactionMask, float duneWarpX, float rWarp, float rippleBlend) {
    vec2 p = vec2(uv.x * uAspect, uv.y);

    if (uMaterial == 0) {
      float dunePhase = (p.x * 2.8 - p.y * 1.4) + duneWarpX * 2.2;
      float duneWave = sin(dunePhase) + 0.32 * sin(2.0 * dunePhase);

      vec2 wP = mat2(0.89, -0.45, 0.45, 0.89) * p;
      float ph1 = (wP.x + rWarp) * 155.0;
      float ph2 = (wP.x * 1.03 - wP.y * 0.14 + rWarp * 0.9) * 155.0;
      float stokes1 = sin(ph1) + 0.28 * sin(2.0 * ph1);
      float stokes2 = sin(ph2) + 0.28 * sin(2.0 * ph2);
      float windRipples = mix(stokes1, stokes2, rippleBlend) * undisturbed;

      float silicaGrains = (noise2D(p * 420.0) - 0.5) * 0.55 + (noise2D(p * 820.0) - 0.5) * 0.45;
      return duneWave * 0.0042 * undisturbed + windRipples * 0.00068 + silicaGrains * 0.0011;
    } else {
      vec2 wP = mat2(0.92, 0.39, -0.39, 0.92) * p;
      float phaseMod = 0.45 * sin(wP.x * 2.3 + wP.y * 1.9) + 0.30 * cos(wP.x * 3.7 - wP.y * 2.8);

      float pillow1 = sin(wP.x * 4.2 - wP.y * 1.6 + phaseMod) + 0.25 * sin(2.0 * (wP.x * 4.2 - wP.y * 1.6 + phaseMod));
      float pillow2 = cos(wP.x * 2.8 + wP.y * 3.9 - phaseMod * 0.8) + 0.22 * cos(2.0 * (wP.x * 2.8 + wP.y * 3.9 - phaseMod * 0.8));
      float pillow3 = sin(wP.x * 7.6 + wP.y * 2.4 + sin(wP.y * 4.5) * 0.6) * 0.48;
      float pillow4 = cos(wP.x * 5.4 - wP.y * 6.8 + cos(wP.x * 4.1) * 0.6) * 0.35;

      float powderMicro = (noise2D(p * 340.0) - 0.5) * 0.00055 + (noise2D(p * 680.0) - 0.5) * 0.00040;
      float macroSnow = (pillow1 * 0.0065 + pillow2 * 0.0052 + pillow3 * 0.0034 + pillow4 * 0.0026) * (1.0 - 0.75 * compactionMask) * undisturbed;
      return macroSnow + powderMicro;
    }
  }

  vec3 computeSurfaceNormal(vec2 uv, float shearMask, float compactionMask, float auxMask, out float curvature) {
    vec2 e = uTexelSize * 1.15;
    vec2 p = vec2(uv.x * uAspect, uv.y);
    float undisturbed = 1.0 - 0.85 * clamp(shearMask, 0.0, 1.0);

    // Precompute low-frequency domain warps ONCE per pixel instead of 5 times!
    float duneWarpX = 0.0;
    float rWarp = 0.0;
    float rippleBlend = 0.5;
    if (uMaterial == 0) {
      duneWarpX = fbm(p * 1.8);
      vec2 wP = mat2(0.89, -0.45, 0.45, 0.89) * p;
      rWarp = fbm(p * 4.5) * 0.18 + sin(wP.y * 11.0 + noise2D(p * 6.0) * 2.5) * 0.04;
      rippleBlend = smoothstep(0.35, 0.65, noise2D(p * 5.5));
    }

    float hL = texture2D(uState, uv - vec2(e.x, 0.0)).r + getMicroReliefFast(uv - vec2(e.x, 0.0), undisturbed, compactionMask, duneWarpX, rWarp, rippleBlend);
    float hR = texture2D(uState, uv + vec2(e.x, 0.0)).r + getMicroReliefFast(uv + vec2(e.x, 0.0), undisturbed, compactionMask, duneWarpX, rWarp, rippleBlend);
    float hD = texture2D(uState, uv - vec2(0.0, e.y)).r + getMicroReliefFast(uv - vec2(0.0, e.y), undisturbed, compactionMask, duneWarpX, rWarp, rippleBlend);
    float hU = texture2D(uState, uv + vec2(0.0, e.y)).r + getMicroReliefFast(uv + vec2(0.0, e.y), undisturbed, compactionMask, duneWarpX, rWarp, rippleBlend);
    float hC = texture2D(uState, uv).r + getMicroReliefFast(uv, undisturbed, compactionMask, duneWarpX, rWarp, rippleBlend);

    curvature = (hL + hR + hD + hU - 4.0 * hC) / (e.x * 8.0);
    float normalScale = (uMaterial == 1) ? 7.20 : 5.60;
    return normalize(vec3((hL - hR) * normalScale, (hD - hU) * normalScale, 2.0 * e.x));
  }

  float computeSelfShadow(vec2 uv, float startH, vec3 sunDir) {
    vec2 stepDir = sunDir.xy * uTexelSize * 6.4;
    float dz = max(0.02, sunDir.z) * length(stepDir) * 0.80;
    float shadow = 1.0;
    float rayH = startH + 0.0014;
    vec2 sampleUV = uv;
    for (int i = 1; i <= 4; i++) {
      sampleUV += stepDir;
      rayH += dz;
      float terrainH = texture2D(uState, sampleUV).r;
      if (uStonesEnabled > 0.5) {
        terrainH = max(terrainH, getStoneHeight(sampleUV));
      }
      if (terrainH > rayH) {
        shadow -= 0.28 * clamp((terrainH - rayH) * 30.0, 0.0, 1.0);
      }
    }
    return clamp(shadow, 0.20, 1.0);
  }

  float orenNayarDiffuse(vec3 L, vec3 V, vec3 N, float roughness) {
    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.001);
    float sigma2 = roughness * roughness;
    float A = 1.0 - 0.5 * (sigma2 / (sigma2 + 0.33));
    float B = 0.45 * (sigma2 / (sigma2 + 0.09));
    float cosPhi = dot(normalize(L - N * NdotL), normalize(V - N * NdotV));
    float thetaL = acos(clamp(NdotL, -1.0, 1.0));
    float thetaV = acos(clamp(NdotV, -1.0, 1.0));
    float alpha = max(thetaL, thetaV);
    float beta = min(thetaL, thetaV);
    return NdotL * (A + B * max(0.0, cosPhi) * sin(alpha) * tan(beta));
  }

  void main() {
    vec3 V = normalize(uCameraPos - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    float stoneH = getStoneHeight(vUv);
    float currentSurfH = (uMaterial == 2) ? vHeight * 0.68 : vHeight * 1.24;

    if (stoneH > currentSurfH + 0.002) {
      vec2 e = uTexelSize * 1.4;
      float sx = getStoneHeight(vUv + vec2(e.x, 0.0)) - getStoneHeight(vUv - vec2(e.x, 0.0));
      float sy = getStoneHeight(vUv + vec2(0.0, e.y)) - getStoneHeight(vUv - vec2(0.0, e.y));
      vec3 stoneN = normalize(vec3(-sx * 2.6, -sy * 2.6, 2.0 * e.x));
      float mineralNoise = fbm(vUv * 95.0) * 0.65 + noise2D(vUv * 320.0) * 0.35;
      vec3 basalt = vec3(0.17, 0.19, 0.22) * (0.78 + 0.42 * mineralNoise);
      float wetness = smoothstep(currentSurfH + 0.032, currentSurfH + 0.002, stoneH);
      basalt *= mix(1.0, 0.48, wetness);
      float diff = max(0.16, dot(stoneN, L));
      float spec = pow(max(0.0, dot(stoneN, H)), mix(16.0, 80.0, wetness)) * mix(0.12, 0.60, wetness);
      vec3 stoneColor = basalt * diff + vec3(0.95, 0.97, 1.0) * spec;
      gl_FragColor = vec4(pow(stoneColor, vec3(1.0 / 2.2)), 1.0);
      return;
    }

    float selfShadow = computeSelfShadow(vUv, vHeight, L);
    vec3 finalLinearColor = vec3(0.0);

    // ========================================================================
    // RENDER MODE 0: HYPERREALISTIC AEOLIAN QUARTZ SAND (Loop 4)
    // ========================================================================
    if (uMaterial == 0) {
      float curvature;
      vec3 N = computeSurfaceNormal(vUv, vShear, vCompaction, vAux, curvature);
      vec2 pAspect = vec2(vUv.x * uAspect, vUv.y);
      float diff = orenNayarDiffuse(L, V, N, 0.74) * selfShadow;

      // High-frequency individual grain color variegation + wind-sorted heavy mineral banding (vAux)
      float grainTone = noise2D(pAspect * 380.0) * 0.6 + noise2D(pAspect * 780.0) * 0.4;
      float darkMineralSpeck = step(0.85, hash12(floor(pAspect * 560.0)));
      float mineralSort = clamp(vAux, 0.0, 1.0); // 1.0 on golden quartz crests, 0.0 in heavy magnetite troughs

      vec3 sandLit    = mix(vec3(0.76, 0.53, 0.31), vec3(0.85, 0.63, 0.38), mineralSort);
      vec3 sandMid    = vec3(0.63, 0.41, 0.22);
      vec3 sandShadow = vec3(0.24, 0.14, 0.08);

      float trenchDepthMask = clamp(-vHeight * 5.5, 0.0, 1.0);
      float disturbDarken = 1.0 - 0.16 * clamp(vShear * 0.7 + trenchDepthMask * 0.6, 0.0, 1.0);

      vec3 baseAlbedo = mix(sandShadow, sandLit, clamp(diff * 1.24, 0.0, 1.0));
      baseAlbedo = mix(baseAlbedo, sandMid, 0.22) * disturbDarken;
      baseAlbedo *= (0.89 + 0.22 * grainTone) * (1.0 - 0.30 * darkMineralSpeck);

      // Warm Subsurface Amber Scatter on sunlit dune & berm crests
      float crestMask = clamp(-curvature * 0.52 + max(0.0, vHeight * 5.5), 0.0, 1.0);
      float backLight = pow(clamp(dot(-L, V) * 0.5 + 0.5, 0.0, 1.0), 2.0);
      vec3 sandSSS = vec3(0.98, 0.60, 0.22) * crestMask * (0.35 + 0.65 * backLight) * selfShadow * 0.32;

      // Stochastic Voronoi Quartz Crystal Glints
      vec2 gCell1 = floor(pAspect * 320.0);
      vec2 gCell2 = floor(pAspect * 580.0 + vec2(17.3, 43.1));
      vec3 grainN1 = normalize(N + (vec3(hash12(gCell1), hash12(gCell1 + 7.1), 0.5) - 0.5) * 0.88);
      vec3 grainN2 = normalize(N + (vec3(hash12(gCell2), hash12(gCell2 + 13.7), 0.5) - 0.5) * 0.96);

      float glint1 = pow(max(0.0, dot(grainN1, H)), 145.0) * step(0.60, hash12(gCell1 * 1.7));
      float glint2 = pow(max(0.0, dot(grainN2, H)), 250.0) * step(0.72, hash12(gCell2 * 2.3));
      vec3 quartzSparkle = vec3(1.0, 0.94, 0.80) * (glint1 * 0.95 + glint2 * 1.65) * selfShadow;

      float skyAO = clamp(0.70 + 0.30 * N.z + vHeight * 2.6, 0.30, 1.05);
      vec3 skyAmbient = vec3(0.15, 0.18, 0.25) * skyAO * (1.0 - diff * 0.65);

      finalLinearColor = baseAlbedo + sandSSS + quartzSparkle + skyAmbient * 0.34;
    }

    // ========================================================================
    // RENDER MODE 1: HYPERREALISTIC ALPINE SNOW & ICE GLAZE (Loop 6)
    // ========================================================================
    else if (uMaterial == 1) {
      float curvature;
      vec3 N = computeSurfaceNormal(vUv, vShear, vCompaction, vAux, curvature);
      vec2 pAspect = vec2(vUv.x * uAspect, vUv.y);
      float compaction = clamp(vCompaction, 0.0, 1.0);
      float diff = orenNayarDiffuse(L, V, N, mix(0.78, 0.20, compaction)) * selfShadow;

      // Continuous, velvety 3D snowpillow illumination (zero two-tone hard clipping)
      vec2 sunHoriz = normalize(L.xy + vec2(1e-5));
      float grazingTilt = dot(N.xy, sunHoriz);
      float snowLight = clamp(0.54 + grazingTilt * 1.45 + (diff - 0.45) * 0.95, 0.0, 1.0) * selfShadow;

      // Three-stop alpine snow palette: cool powder-blue hollows -> pearlescent mid-slope -> warm sunlit crest
      float carvedDepth = clamp(-vHeight * 9.5, 0.0, 1.0);
      vec3 driftShadowBlue  = vec3(0.58, 0.71, 0.88);
      vec3 deepGlacierBlue  = vec3(0.18, 0.42, 0.74);
      vec3 midSlopeSnow     = vec3(0.86, 0.91, 0.97);
      vec3 sunlitPowder     = vec3(1.00, 0.995, 0.985);

      float powderGrain = 0.94 + 0.12 * (noise2D(pAspect * 420.0) * 0.6 + noise2D(pAspect * 820.0) * 0.4);
      vec3 shadowTone = mix(driftShadowBlue, deepGlacierBlue, carvedDepth);
      vec3 baseSnow = mix(shadowTone, midSlopeSnow, smoothstep(0.0, 0.55, snowLight));
      vec3 snowColor = mix(baseSnow, sunlitPowder * powderGrain, smoothstep(0.45, 1.0, snowLight));

      // Subsurface cyan-ice scatter along snow berms & sunlit drift edges
      float ridgeCrest = clamp(-curvature * 0.55 + max(0.0, grazingTilt * 1.1) + max(0.0, vHeight * 4.5), 0.0, 1.0);
      vec3 snowSSS = vec3(0.42, 0.80, 0.98) * ridgeCrest * selfShadow * 0.14;

      vec3 glazedIceTone = vec3(0.40, 0.63, 0.88);
      snowColor = mix(snowColor + snowSSS, glazedIceTone * (0.48 + 0.62 * snowLight), compaction * 0.46);

      float iceSpecular = pow(max(0.0, dot(N, H)), mix(28.0, 130.0, compaction)) * mix(0.10, 0.74, compaction) * selfShadow;

      vec2 iceCell = floor(pAspect * 460.0);
      vec3 crystalN = normalize(N + (vec3(hash12(iceCell), hash12(iceCell + 9.4), 0.4) - 0.5) * 0.96);
      float diamondSparkle = pow(max(0.0, dot(crystalN, H)), 210.0) * step(0.68, hash12(iceCell * 3.1)) * (1.0 - compaction * 0.70);
      vec3 prismTint = mix(vec3(0.76, 0.96, 1.0), vec3(1.0, 0.90, 0.96), hash12(iceCell + 4.2));

      finalLinearColor = snowColor + vec3(0.92, 0.97, 1.0) * iceSpecular + prismTint * diamondSparkle * 2.8 * selfShadow;
    }

    // ========================================================================
    // RENDER MODE 2: REALISTIC TOP-DOWN 3D OCEAN WATER
    // Translucent marine-blue & turquoise-cerulean ocean body, subtle refracted
    // underwater depth mottling, glossy sky-blue Fresnel ridge sheen, and crisp
    // pure-white crest foam patches & sun-glint specular flecks.
    // ========================================================================
    else {
      float waterH, laplacian, simC, simLap;
      vec3 N_water = computeLiquidWaterNormal(vUv, waterH, laplacian, simC, simLap);
      vec2 pAspect = vec2(vUv.x * uAspect, vUv.y);

      // High-angle top-down view vector & sun direction (exact v=32)
      vec3 V_water = normalize(vec3((0.5 - vUv.x) * 0.25, (0.5 - vUv.y) * 0.25, 0.92));
      vec3 L_ocean = normalize(vec3(L.x * 0.65 - 0.45, L.y * 0.65 + 0.48, max(0.45, L.z * 0.85)));

      // 1. Calm, Translucent Marine-Blue & Turquoise-Cerulean Water Body (exact v=32)
      vec3 deepTroughBlue   = vec3(0.017, 0.076, 0.158); // Soft shaded ripple backs (#204e6f)
      vec3 midMarineBlue    = vec3(0.026, 0.124, 0.226); // Dominant marine cerulean blue (#2a6386)
      vec3 sunlitCerulean   = vec3(0.038, 0.188, 0.308); // Sunlit ripple slopes (#34779a)
      vec3 shallowTurquoise = vec3(0.048, 0.248, 0.380); // Luminous aqua-turquoise in lower-left (#3886a7)

      // Smooth depth / light-transmission gradient (turquoise in lower-left -> marine blue in upper-right)
      float shallowGrad = clamp((1.0 - vUv.x) * 0.56 + (1.0 - vUv.y) * 0.52 - 0.12 + (noise2D(pAspect * 1.5) - 0.5) * 0.14, 0.0, 1.0);

      // Subtle refracted underwater seabed/caustic mottling in the clearer turquoise water
      vec2 refractUv = pAspect * 6.5 + N_water.xy * 0.08;
      float seabedMottle = noise2D(refractUv) * 0.55 + noise2D(refractUv * 2.4 + 4.7) * 0.45;
      float subShadowPatch = smoothstep(0.60, 0.80, noise2D(pAspect * 3.0 + N_water.xy * 0.05 + 3.1));

      // Soft, continuous 3D normal-mapped ripple illumination (gentle contrast just like the reference!)
      float facetTilt = dot(N_water.xy, normalize(vec2(-0.65, 0.76)));
      float slopeLight = clamp(0.50 + facetTilt * 1.05 + (dot(N_water, L_ocean) - 0.65) * 0.65, 0.0, 1.0);

      vec3 waterBase   = mix(midMarineBlue, shallowTurquoise, shallowGrad * 0.78);
      vec3 waterShaded = mix(deepTroughBlue, midMarineBlue * 0.90, shallowGrad * 0.50);
      vec3 waterCol    = mix(waterShaded, waterBase, smoothstep(0.08, 0.82, slopeLight));

      // Subtle sunlit cerulean glow on forward-tilted wave slopes
      waterCol = mix(waterCol, mix(sunlitCerulean, shallowTurquoise * 1.06, shallowGrad * 0.6), smoothstep(0.55, 0.96, slopeLight) * 0.45);

      // Subtle underwater refracted mottling
      waterCol *= mix(0.94, 1.05, seabedMottle * (0.30 + 0.70 * shallowGrad));
      waterCol = mix(waterCol, deepTroughBlue * 0.86, subShadowPatch * 0.15 * (1.0 - shallowGrad * 0.45));

      // 2. Crisp yet Calm Wet Sky-Blue Fresnel Sheen on Sunlit Ripple Ridges & Slopes (exact v=32)
      float cosTheta = clamp(dot(N_water, V_water), 0.0, 1.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - cosTheta, 3.6);
      float ridgeCrease = clamp(max(0.0, -laplacian) * 0.15 + smoothstep(0.14, 0.46, length(N_water.xy)) * 0.35, 0.0, 1.0);
      float slopeSheen = smoothstep(0.04, 0.42, facetTilt) * (0.45 + 0.55 * ridgeCrease);
      float sheenWeight = clamp(fresnel * 0.85 + ridgeCrease * 0.28 + slopeSheen * 0.36, 0.0, 0.56);

      vec3 skySheenCol = mix(vec3(0.14, 0.31, 0.46), vec3(0.38, 0.58, 0.73), smoothstep(0.15, 0.65, ridgeCrease + max(0.0, facetTilt)));
      waterCol = mix(waterCol, skySheenCol, sheenWeight);

      // 3. Cohesive White Crest Foam Patches & Sparse Specular Streaks (exact v=32 + physical wake parting!)
      vec2 pOcean = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5) * 2.8 + N_water.xy * 0.045;
      mat2 swellRot = mat2(0.766, -0.643, 0.643, 0.766);
      vec2 pr = swellRot * pOcean;

      // Localized swell-breaker regions (top-left ridge, top-center ridge, bottom-center ridge, plus middle streaks)
      float cTopLeft   = exp(-length((pOcean - vec2(-1.35,  0.48)) * vec2(1.0, 1.5)) * 1.85);
      float cTopCenter = exp(-length((pOcean - vec2(-0.02,  0.88)) * vec2(1.4, 1.0)) * 1.95);
      float cBotCenter = exp(-length((pOcean - vec2(-0.12, -0.78)) * vec2(1.1, 1.1)) * 1.75);
      float cMidSparse = exp(-length((pOcean - vec2(-0.45, -0.12)) * vec2(1.5, 1.5)) * 2.20) * 0.78;
      float driftZone  = smoothstep(0.62, 0.80, noise2D(pOcean * 0.68 + vec2(2.3, 5.1) + uTime * 0.015)) * 0.85;
      float breakerZone = clamp(max(max(cTopLeft, cTopCenter), max(max(cBotCenter, cMidSparse), driftZone)), 0.0, 1.0);

      // Smooth 3-octave scrolling foam texture (stretched slightly along crests for organic patches + small satellite droplets)
      float foamTex = noise2D(vec2(pr.x * 3.6, pr.y * 1.9) - uTime * 0.06) * 0.52
                    + noise2D(vec2(pr.x * 8.5, pr.y * 4.6) + uTime * 0.09 + 5.7) * 0.31
                    + noise2D(vec2(pr.x * 19.0, pr.y * 11.0) - uTime * 0.12 + 13.4) * 0.17;

      float crestElev = clamp((waterH + 0.005) * 42.0 + max(0.0, facetTilt) * 0.85 + ridgeCrease * 0.45, 0.0, 1.6);

      // Physical Wake Crest Breaking: modulated by medium-scale wave groups so foam only breaks on
      // natural 3D wave-crest clusters along the wake (with parted, churning 3D ocean ripples between them!)
      float wakeGroup = smoothstep(0.36, 0.68, noise2D(pOcean * 1.85 + vec2(3.7, 8.2) - uTime * 0.05) * 0.65 + noise2D(pOcean * 4.2 + 1.9) * 0.35);
      float wakeBreaker = clamp((vShear * 1.10 + vAux * 0.55) * (0.35 + 0.85 * wakeGroup), 0.0, 0.92);
      float effectiveBreaker = clamp(max(breakerZone, wakeBreaker), 0.0, 1.0);

      float foamVal = effectiveBreaker * crestElev * (0.45 + 0.95 * foamTex);

      // Crisp specular sun-glint streaks on the steepest individual ripple crests (~18-22 deg facet tilt)
      vec3 glintH1 = normalize(vec3(-0.23, 0.26, 0.938));
      vec3 glintH2 = normalize(vec3(-0.31, 0.20, 0.930));
      float specGlint = pow(max(0.0, dot(N_water, glintH1)), 220.0) * 2.6
                      + pow(max(0.0, dot(N_water, glintH2)), 260.0) * 2.2;
      // Gate specular glints with medium-scale wave modulation so they form natural sparse streaks & droplets
      specGlint *= smoothstep(0.44, 0.66, foamTex + effectiveBreaker * 0.25);

      // Clean threshold produces crisp, solid white foam patches & satellite droplets (zero global speckle noise!)
      float whitePatch = clamp(smoothstep(0.52, 0.57, foamVal) + smoothstep(0.48, 0.76, specGlint), 0.0, 1.0);
      float softSubFoam = smoothstep(0.43, 0.53, foamVal) * (1.0 - whitePatch);

      waterCol = mix(waterCol, vec3(0.40, 0.62, 0.78), softSubFoam * 0.48);
      waterCol = mix(waterCol, vec3(1.42, 1.44, 1.48), whitePatch);

      finalLinearColor = waterCol;
    }

    // Clean edge-to-edge ACES Filmic Tone Mapping (no vignette, no colored cursor tint)
    vec3 x = finalLinearColor * 1.08;
    vec3 aces = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    gl_FragColor = vec4(pow(aces, vec3(1.0 / 2.2)), 1.0);
  }
`;
