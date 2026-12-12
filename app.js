import * as THREE from 'three';
import {
  SIM_VERTEX_SHADER,
  SIM_STEP_FRAGMENT_SHADER,
  RENDER_VERTEX_SHADER,
  RENDER_FRAGMENT_SHADER
} from './shaders.js';
import { IslandBuilder } from './island.js';

// ============================================================================
// FULL-SCREEN FLAT CONTINUUM ENGINE (SAND · SNOW · WATER) + 3D ISLAND BUILDER
// Geomorphic Default State Seeder + Zero-Dissipation Static Repose
// ============================================================================

const SIM_RES = 768;
const container = document.getElementById('canvas-container');
const reticle = document.getElementById('cursor-reticle');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const gl = renderer.getContext();
gl.getExtension('OES_texture_float');
gl.getExtension('OES_texture_half_float');
const extColorBufferFloat = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('WEBGL_color_buffer_float');
const extFloatLinear = gl.getExtension('OES_texture_float_linear');
gl.getExtension('EXT_color_buffer_half_float');
gl.getExtension('OES_texture_half_float_linear');
const texType = (extColorBufferFloat && extFloatLinear) ? THREE.FloatType : THREE.HalfFloatType;

function createSimTarget() {
  return new THREE.WebGLRenderTarget(SIM_RES, SIM_RES, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: texType,
    depthBuffer: false,
    stencilBuffer: false
  });
}

let rtA = createSimTarget();
let rtB = createSimTarget();

const simScene = new THREE.Scene();
const simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

// ============================================================================
// GEOMORPHIC DEFAULT STATE SEEDER (Sand Dunes, Snow Sastrugi, Living Water)
// ============================================================================
const SEED_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform int uMaterial;
  uniform float uSeedTime;
  uniform float uAspect;

  void main() {
    vec2 p = vec2(vUv.x * uAspect, vUv.y);
    float h = 0.0;
    float v = 0.0;
    float shear = 0.0;
    float aux = 0.0;

    if (uMaterial == 0) {
      h = (sin(p.x * 2.2 + p.y * 1.4) * 0.5 + cos(p.x * 1.5 - p.y * 2.1) * 0.5) * 0.012;
    } else if (uMaterial == 1) {
      h = (sin(p.x * 1.8 - p.y * 1.3 + 1.0) * 0.5 + cos(p.x * 1.2 + p.y * 1.9) * 0.5) * 0.014;
    } else {
      h = 0.0;
      v = 0.0;
    }

    gl_FragColor = vec4(h, v, shear, aux);
  }
`;

const aspect = window.innerWidth / window.innerHeight;

const seedMaterial = new THREE.ShaderMaterial({
  vertexShader: SIM_VERTEX_SHADER,
  fragmentShader: SEED_FRAGMENT_SHADER,
  uniforms: {
    uMaterial: { value: 0 },
    uSeedTime: { value: 0.0 },
    uAspect: { value: aspect }
  }
});

const simUniforms = {
  uState: { value: rtA.texture },
  uTexelSize: { value: new THREE.Vector2(1.0 / SIM_RES, 1.0 / SIM_RES) },
  uMaterial: { value: 0 },
  uTool: { value: 0 },
  uMouse: { value: new THREE.Vector2(0.5, 0.5) },
  uPrevMouse: { value: new THREE.Vector2(0.5, 0.5) },
  uMouseVel: { value: new THREE.Vector2(0.0, 0.0) },
  uMouseDown: { value: 0.0 },
  uRadius: { value: 0.046 },
  uStrength: { value: 1.0 },
  uTime: { value: 0.0 },
  uWeather: { value: 0.0 },
  uStonesEnabled: { value: 0.0 },
  uPassIndex: { value: 0 },
  uAspect: { value: aspect }
};

const simMaterial = new THREE.ShaderMaterial({
  vertexShader: SIM_VERTEX_SHADER,
  fragmentShader: SIM_STEP_FRAGMENT_SHADER,
  uniforms: simUniforms
});

const simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), simMaterial);
simScene.add(simQuad);

const sunDir = new THREE.Vector3();
let sunElevDeg = 24;
let sunAzimDeg = 135;

function updateSunVector() {
  const elev = THREE.MathUtils.degToRad(sunElevDeg);
  const azim = THREE.MathUtils.degToRad(sunAzimDeg);
  sunDir.set(
    Math.cos(elev) * Math.cos(azim),
    Math.cos(elev) * Math.sin(azim),
    Math.sin(elev)
  ).normalize();
}
updateSunVector();

const renderUniforms = {
  uState: { value: rtA.texture },
  uTexelSize: { value: new THREE.Vector2(1.0 / SIM_RES, 1.0 / SIM_RES) },
  uMaterial: { value: 0 },
  uSunDir: { value: sunDir },
  uCameraPos: { value: new THREE.Vector3(0.0, -0.45, 3.8) },
  uTime: { value: 0.0 },
  uMouse: { value: new THREE.Vector2(-1.0, -1.0) },
  uRadius: { value: 0.046 },
  uStonesEnabled: { value: 0.0 },
  uAspect: { value: aspect }
};

const surfaceGeo = new THREE.PlaneGeometry(2, 2);
const surfaceMat = new THREE.ShaderMaterial({
  vertexShader: RENDER_VERTEX_SHADER,
  fragmentShader: RENDER_FRAGMENT_SHADER,
  uniforms: renderUniforms
});

const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
scene.add(surfaceMesh);

// Instantiate the 3D Interactive Physical Island Builder
const islandBuilder = new IslandBuilder(renderer, container);
let activeTab = 'island'; // 'surface' | 'island'

let isPointerDown = false;
let lastClientX = window.innerWidth * 0.5;
let lastClientY = window.innerHeight * 0.5;
let currentUV = new THREE.Vector2(0.5, 0.5);
let prevUV = new THREE.Vector2(0.5, 0.5);
let smoothVel = new THREE.Vector2(0.0, 0.0);
let pendingPoints = [];
const tempVec = new THREE.Vector2();

function seedMaterialSurface(materialIdx) {
  pendingPoints.length = 0;
  seedMaterial.uniforms.uMaterial.value = materialIdx;
  seedMaterial.uniforms.uSeedTime.value = performance.now() * 0.001;
  seedMaterial.uniforms.uAspect.value = window.innerWidth / window.innerHeight;
  simQuad.material = seedMaterial;
  renderer.setRenderTarget(rtA);
  renderer.render(simScene, simCamera);
  renderer.setRenderTarget(rtB);
  renderer.render(simScene, simCamera);
  renderer.setRenderTarget(null);
  simQuad.material = simMaterial;
}

seedMaterialSurface(0);

function syncReticleTransform(clientX, clientY) {
  lastClientX = clientX;
  lastClientY = clientY;
  const scale = isPointerDown ? 0.88 : 1.0;
  reticle.style.transform = `translate3d(${clientX}px, ${clientY}px, 0) translate(-50%, -50%) scale(${scale})`;
}

function updatePointerUV(clientX, clientY) {
  syncReticleTransform(clientX, clientY);
  const u = clientX / window.innerWidth;
  const v = 1.0 - (clientY / window.innerHeight);
  currentUV.set(u, v);
  renderUniforms.uMouse.value.copy(currentUV);
  return currentUV;
}

container.addEventListener('contextmenu', (e) => e.preventDefault());

container.addEventListener('pointerdown', (e) => {
  if (activeTab === 'island') {
    isPointerDown = true;
    syncReticleTransform(e.clientX, e.clientY);
    islandBuilder.onPointerDown(e);
    return;
  }
  if (e.button !== 0) return;
  if (container.setPointerCapture) {
    try { container.setPointerCapture(e.pointerId); } catch (_) {}
  }
  isPointerDown = true;
  pendingPoints.length = 0;
  updatePointerUV(e.clientX, e.clientY);
  prevUV.copy(currentUV);
  smoothVel.set(0, 0);
  pendingPoints.push({ u: currentUV.x, v: currentUV.y });
  reticle.classList.add('pressing');
});

window.addEventListener('pointermove', (e) => {
  if (activeTab === 'island') {
    syncReticleTransform(e.clientX, e.clientY);
    islandBuilder.onPointerMove(e);
    return;
  }
  if (isPointerDown && typeof e.getCoalescedEvents === 'function') {
    const coalesced = e.getCoalescedEvents();
    if (coalesced.length > 0) {
      for (let i = 0; i < coalesced.length; i++) {
        const ce = coalesced[i];
        const u = ce.clientX / window.innerWidth;
        const v = 1.0 - (ce.clientY / window.innerHeight);
        pendingPoints.push({ u, v });
      }
      updatePointerUV(e.clientX, e.clientY);
      return;
    }
  }
  updatePointerUV(e.clientX, e.clientY);
  if (isPointerDown) {
    pendingPoints.push({ u: currentUV.x, v: currentUV.y });
  }
}, { passive: true });

function endPointerStroke() {
  if (activeTab === 'island') {
    isPointerDown = false;
    islandBuilder.onPointerUp();
    return;
  }
  if (!isPointerDown) return;
  isPointerDown = false;
  reticle.classList.remove('pressing');
  syncReticleTransform(lastClientX, lastClientY);
}

window.addEventListener('pointerup', endPointerStroke);
window.addEventListener('pointercancel', endPointerStroke);

// ============================================================================
// MOBILE BOTTOM SHEET & RESPONSIVE CONTROLS
// ============================================================================
const mobileFilterBtn = document.getElementById('btn-mobile-filters');
const mobileSheet = document.getElementById('mobile-bottom-sheet');
const mobileBackdrop = document.getElementById('mobile-sheet-backdrop');
const mobileCloseBtn = document.getElementById('btn-close-sheet');

function setMobileSheetOpen(isOpen) {
  if (!mobileSheet || !mobileBackdrop || !mobileFilterBtn) return;
  mobileSheet.classList.toggle('open', isOpen);
  mobileBackdrop.classList.toggle('open', isOpen);
  mobileFilterBtn.classList.toggle('active', isOpen);
  mobileFilterBtn.setAttribute('aria-expanded', String(isOpen));
  mobileSheet.setAttribute('aria-hidden', String(!isOpen));
}

if (mobileFilterBtn) {
  mobileFilterBtn.addEventListener('click', () => {
    const isOpen = mobileSheet.classList.contains('open');
    setMobileSheetOpen(!isOpen);
  });
}
if (mobileCloseBtn) {
  mobileCloseBtn.addEventListener('click', () => setMobileSheetOpen(false));
}
if (mobileBackdrop) {
  mobileBackdrop.addEventListener('click', () => setMobileSheetOpen(false));
}

// ============================================================================
// TAB SWITCHING & CONTROLS (SURFACE LAB <-> ISLAND BUILDER)
// ============================================================================
function switchTab(tabName) {
  activeTab = tabName;
  const isIsland = tabName === 'island';
  islandBuilder.active = isIsland;

  document.body.classList.toggle('island-mode', isIsland);
  const tabSurfaceEl = document.getElementById('tab-surface');
  const tabIslandEl = document.getElementById('tab-island');
  tabSurfaceEl.classList.toggle('active', !isIsland);
  tabSurfaceEl.setAttribute('aria-selected', String(!isIsland));
  tabIslandEl.classList.toggle('active', isIsland);
  tabIslandEl.setAttribute('aria-selected', String(isIsland));
  document.getElementById('controls-surface').classList.toggle('hidden', isIsland);
  document.getElementById('controls-island').classList.toggle('hidden', !isIsland);
  document.getElementById('island-hint').classList.toggle('hidden', !isIsland);

  const mobileDockIsland = document.getElementById('mobile-dock-island');
  const mobileDockSurface = document.getElementById('mobile-dock-surface');
  const sheetIsland = document.getElementById('sheet-controls-island');
  const sheetSurface = document.getElementById('sheet-controls-surface');
  if (mobileDockIsland) mobileDockIsland.classList.toggle('hidden', !isIsland);
  if (mobileDockSurface) mobileDockSurface.classList.toggle('hidden', isIsland);
  if (sheetIsland) sheetIsland.classList.toggle('hidden', !isIsland);
  if (sheetSurface) sheetSurface.classList.toggle('hidden', isIsland);
}

document.getElementById('tab-surface').addEventListener('click', () => switchTab('surface'));
document.getElementById('tab-island').addEventListener('click', () => switchTab('island'));

// Island Builder View Projection Selection (Flat <-> 3D Globe)
function setIslandProjection(viewMode, instant = false) {
  const isGlobe = viewMode === 'globe';
  islandBuilder.setGlobeMode(isGlobe, instant);
  document.querySelectorAll('[data-island-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.islandView === viewMode);
  });
  const hintEl = document.getElementById('island-hint');
  if (hintEl) {
    hintEl.innerHTML = isGlobe
      ? 'Select <strong>Sand</strong>, <strong>Water</strong>, or <strong>Trees</strong> and draw anywhere on the <strong>3D Globe</strong> &nbsp;·&nbsp; Drag outside globe or Option/Right-drag to spin'
      : 'Select <strong>Sand</strong>, <strong>Water</strong>, or <strong>Trees</strong> and draw an area on the island to fill &amp; physically interact &nbsp;·&nbsp; Option/Right-drag to orbit';
  }
}

document.querySelectorAll('[data-island-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setIslandProjection(btn.dataset.islandView);
  });
});

// Island Builder Element Selection
document.querySelectorAll('[data-island-el]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const el = btn.dataset.islandEl;
    islandBuilder.setElement(el);
    document.querySelectorAll('[data-island-el]').forEach((b) => {
      b.classList.toggle('active', b.dataset.islandEl === el);
    });
  });
});

// Island Builder Draw Mode Selection
document.querySelectorAll('[data-island-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.islandMode;
    islandBuilder.drawMode = mode;
    document.querySelectorAll('[data-island-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.islandMode === mode);
    });
  });
});

function syncPairedSliders(idA, idB, onChange) {
  const elA = document.getElementById(idA);
  const elB = document.getElementById(idB);
  const handler = (valStr) => {
    if (elA && elA.value !== valStr) elA.value = valStr;
    if (elB && elB.value !== valStr) elB.value = valStr;
    onChange(parseFloat(valStr));
  };
  if (elA) elA.addEventListener('input', (e) => handler(e.target.value));
  if (elB) elB.addEventListener('input', (e) => handler(e.target.value));
}

syncPairedSliders('slider-isl-radius', 'slider-isl-radius-mobile', (val) => {
  islandBuilder.brushRadius = val;
});

syncPairedSliders('slider-isl-elev', 'slider-isl-elev-mobile', (val) => {
  islandBuilder.updateSunDirection(val, islandBuilder.sunAzimDeg);
});

syncPairedSliders('slider-isl-azim', 'slider-isl-azim-mobile', (val) => {
  islandBuilder.updateSunDirection(islandBuilder.sunElevDeg, val);
});

['btn-isl-reset', 'btn-isl-reset-mobile'].forEach((id) => {
  const btn = document.getElementById(id);
  if (btn) {
    btn.addEventListener('click', () => {
      islandBuilder.resetToReferenceIsland();
      if (id === 'btn-isl-reset-mobile') setMobileSheetOpen(false);
    });
  }
});

['btn-isl-ocean', 'btn-isl-ocean-mobile'].forEach((id) => {
  const btn = document.getElementById(id);
  if (btn) {
    btn.addEventListener('click', () => {
      islandBuilder.clearToOcean();
      if (id === 'btn-isl-ocean-mobile') setMobileSheetOpen(false);
    });
  }
});

// Surface Continuum Controls
function selectMaterial(matIndex) {
  simUniforms.uMaterial.value = matIndex;
  renderUniforms.uMaterial.value = matIndex;
  document.querySelectorAll('[data-material]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.material) === matIndex);
  });
  seedMaterialSurface(matIndex);
}

document.querySelectorAll('[data-material]').forEach((btn) => {
  btn.addEventListener('click', () => selectMaterial(Number(btn.dataset.material)));
});

const urlParams = new URLSearchParams(window.location.search);
const initialMatParam = urlParams.get('mat');
if (initialMatParam === 'water' || initialMatParam === '2') {
  selectMaterial(2);
} else if (initialMatParam === 'snow' || initialMatParam === '1') {
  selectMaterial(1);
}

if (urlParams.get('tab') === 'surface') {
  switchTab('surface');
} else {
  switchTab('island');
}

if (urlParams.get('globe') === '0' || urlParams.get('view') === 'flat') {
  setIslandProjection('flat', true);
} else {
  setIslandProjection('globe', true);
}

const autoStrokeTest = urlParams.get('stroke') === '1';
let autoStrokeFrame = 0;

const testDrawMode = urlParams.get('testDraw');
let testDrawDone = false;

function selectTool(toolIdx) {
  if (toolIdx === 4) {
    const nextWeather = simUniforms.uWeather.value > 0.5 ? 0.0 : 1.0;
    simUniforms.uWeather.value = nextWeather;
    document.querySelectorAll('[data-tool="4"]').forEach((b) => {
      b.classList.toggle('active', nextWeather > 0.5);
    });
    return;
  }
  simUniforms.uTool.value = toolIdx;
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    const idx = Number(btn.dataset.tool);
    if (idx < 4) btn.classList.toggle('active', idx === toolIdx);
  });
}

document.querySelectorAll('[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => selectTool(Number(btn.dataset.tool)));
});

syncPairedSliders('slider-radius', 'slider-radius-mobile', (val) => {
  simUniforms.uRadius.value = val;
  renderUniforms.uRadius.value = val;
  const pxSize = Math.round(val * window.innerHeight);
  reticle.style.width = `${pxSize}px`;
  reticle.style.height = `${pxSize}px`;
});

syncPairedSliders('slider-strength', 'slider-strength-mobile', (val) => {
  simUniforms.uStrength.value = val;
});

syncPairedSliders('slider-sun-elev', 'slider-sun-elev-mobile', (val) => {
  sunElevDeg = val;
  updateSunVector();
});

syncPairedSliders('slider-sun-azim', 'slider-sun-azim-mobile', (val) => {
  sunAzimDeg = val;
  updateSunVector();
});

['btn-action-stones', 'btn-action-stones-mobile'].forEach((id) => {
  const btn = document.getElementById(id);
  if (btn) {
    btn.addEventListener('click', () => {
      const nextStones = simUniforms.uStonesEnabled.value > 0.5 ? 0.0 : 1.0;
      simUniforms.uStonesEnabled.value = nextStones;
      renderUniforms.uStonesEnabled.value = nextStones;
      ['btn-action-stones', 'btn-action-stones-mobile'].forEach((bid) => {
        const b = document.getElementById(bid);
        if (b) b.classList.toggle('active', nextStones > 0.5);
      });
    });
  }
});

['btn-action-reset', 'btn-action-reset-mobile'].forEach((id) => {
  const btn = document.getElementById(id);
  if (btn) {
    btn.addEventListener('click', () => {
      seedMaterialSurface(simUniforms.uMaterial.value);
      if (id === 'btn-action-reset-mobile') setMobileSheetOpen(false);
    });
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setMobileSheetOpen(false);
    return;
  }
  if (activeTab === 'island') {
    if (e.key === 'g' || e.key === 'G') {
      setIslandProjection(islandBuilder.isGlobe ? 'flat' : 'globe');
    }
    return;
  }
  if (e.key === '1') selectMaterial(0);
  else if (e.key === '2') selectMaterial(1);
  else if (e.key === '3') selectMaterial(2);
  else if (e.key === 'r' || e.key === 'R') selectTool(simUniforms.uTool.value === 1 ? 0 : 1);
  else if (e.code === 'Space') {
    e.preventDefault();
    seedMaterialSurface(simUniforms.uMaterial.value);
  }
});

window.addEventListener('resize', () => {
  if (window.innerWidth > 900) {
    setMobileSheetOpen(false);
  }
  const newAspect = window.innerWidth / window.innerHeight;
  simUniforms.uAspect.value = newAspect;
  renderUniforms.uAspect.value = newAspect;
  renderer.setSize(window.innerWidth, window.innerHeight);
  islandBuilder.onResize();
});

function runSimPass(passIdx) {
  simUniforms.uPassIndex.value = passIdx;
  simUniforms.uState.value = rtA.texture;
  renderer.setRenderTarget(rtB);
  renderer.render(simScene, simCamera);
  const temp = rtA;
  rtA = rtB;
  rtB = temp;
}

function stepSimulation(now) {
  requestAnimationFrame(stepSimulation);

  const timeSec = now * 0.001;

  if (activeTab === 'island') {
    if (testDrawMode === '1' && !testDrawDone) {
      testDrawDone = true;
      const s = islandBuilder.isGlobe ? 0.56 : 1.0;
      // 1. Draw a new sandy peninsula/atoll in the left ocean basin
      islandBuilder.setElement('sand');
      islandBuilder.fillPolygonArea([
        { x: -3.2 * s, z: -0.9 * s },
        { x: -1.8 * s, z: -1.0 * s },
        { x: -1.7 * s, z:  0.7 * s },
        { x: -3.1 * s, z:  0.6 * s }
      ]);
      // 2. Grow a grove of 3D palm trees on that new left peninsula
      islandBuilder.setElement('trees');
      islandBuilder.fillPolygonArea([
        { x: -2.9 * s, z: -0.6 * s },
        { x: -2.1 * s, z: -0.6 * s },
        { x: -2.1 * s, z:  0.4 * s },
        { x: -2.9 * s, z:  0.4 * s }
      ]);
      // 3. Carve a turquoise water lagoon bay into the right side of the central island
      islandBuilder.setElement('water');
      islandBuilder.fillPolygonArea([
        { x: 0.1 * s, z:  0.1 * s },
        { x: 1.6 * s, z:  0.0 * s },
        { x: 1.6 * s, z:  1.1 * s },
        { x: 0.2 * s, z:  1.0 * s }
      ]);
      for (let k = 0; k < 35; k++) {
        islandBuilder.stepPhysics(timeSec + k * 0.016);
      }
    }
    renderer.setRenderTarget(null);
    islandBuilder.render(timeSec);
    return;
  }

  simUniforms.uTime.value = timeSec;
  renderUniforms.uTime.value = timeSec;

  if (autoStrokeTest && autoStrokeFrame === 0) {
    autoStrokeFrame = 1;
    const totalPts = 28;
    simUniforms.uMouseDown.value = 1.0;
    for (let i = 0; i <= totalPts; i++) {
      const t = i / totalPts;
      const u = 0.20 + 0.56 * t;
      const v = 0.30 + 0.38 * t + 0.08 * Math.sin(t * Math.PI * 1.5);
      if (i === 0) {
        prevUV.set(u, v);
        currentUV.set(u, v);
      }
      const dx = u - prevUV.x;
      const dy = v - prevUV.y;
      tempVec.set(dx, dy);
      smoothVel.lerp(tempVec, 0.65);
      simUniforms.uPrevMouse.value.copy(prevUV);
      simUniforms.uMouse.value.set(u, v);
      simUniforms.uMouseVel.value.copy(smoothVel);
      prevUV.set(u, v);
      currentUV.set(u, v);
      simUniforms.uTime.value = 0.5 + i * 0.016;
      runSimPass(0);
      runSimPass(1);
    }
    isPointerDown = true;
    syncReticleTransform(currentUV.x * window.innerWidth, (1.0 - currentUV.y) * window.innerHeight);
  }

  if (pendingPoints.length > 0) {
    const count = pendingPoints.length;
    const stepIndices = count <= 2 ? [0, count - 1] : [Math.floor(count * 0.5) - 1, count - 1];
    const uniqueSteps = stepIndices[0] === stepIndices[1] ? [stepIndices[0]] : stepIndices;

    simUniforms.uMouseDown.value = 1.0;
    for (let s = 0; s < uniqueSteps.length; s++) {
      const pt = pendingPoints[uniqueSteps[s]];
      const dx = pt.u - prevUV.x;
      const dy = pt.v - prevUV.y;
      tempVec.set(dx, dy);
      smoothVel.lerp(tempVec, 0.65);

      simUniforms.uPrevMouse.value.copy(prevUV);
      simUniforms.uMouse.value.set(pt.u, pt.v);
      simUniforms.uMouseVel.value.copy(smoothVel);
      prevUV.set(pt.u, pt.v);

      runSimPass(0);
    }
    pendingPoints.length = 0;
    runSimPass(1);
  } else if (isPointerDown) {
    simUniforms.uMouseDown.value = 1.0;
    smoothVel.multiplyScalar(0.5);
    simUniforms.uPrevMouse.value.copy(currentUV);
    simUniforms.uMouse.value.copy(currentUV);
    simUniforms.uMouseVel.value.copy(smoothVel);
    prevUV.copy(currentUV);

    runSimPass(0);
    runSimPass(1);
  } else {
    simUniforms.uMouseDown.value = 0.0;
    prevUV.copy(currentUV);
    simUniforms.uMouseVel.value.multiplyScalar(0.85);

    runSimPass(0);
    runSimPass(1);
  }

  renderer.setRenderTarget(null);
  renderUniforms.uState.value = rtA.texture;
  renderer.render(scene, camera);
}

requestAnimationFrame(stepSimulation);

window.SIM_API = {
  selectMaterial,
  selectTool,
  switchTab,
  setIslandProjection,
  islandBuilder
};
