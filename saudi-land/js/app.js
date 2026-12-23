import * as THREE from "three";

const SIZE = 22;
const N = 128;
const W = N + 1;
const COUNT = W * W;

const PALETTES = {
  najd: { low: "#c9a36a", mid: "#e4d0aa", high: "#f4efe4", rock: "#b08958", wet: "#8d9a62", water: "#3e8f96", strata: ["#efe4d2", "#d9c09a", "#c4a074", "#a7845c", "#8d6b4a"] },
  nafud: { low: "#c46238", mid: "#e08a4c", high: "#f0c48a", rock: "#a34b2c", wet: "#b08958", water: "#3d7f88", strata: ["#f0c48a", "#e08a4c", "#c46238", "#9a4328", "#6e3220"] },
  ula: { low: "#c46a42", mid: "#e0a06a", high: "#f0d2a4", rock: "#8d4630", wet: "#7d8b52", water: "#2f7f86", strata: ["#f0d2a4", "#e0a06a", "#c46a42", "#8d4630", "#5c3224"] },
  sea: { low: "#e6d3ae", mid: "#f3ead6", high: "#fffaf2", rock: "#cbb892", wet: "#6f8f62", water: "#1c8f98", strata: ["#fffaf2", "#efe2c8", "#d9c7a4", "#cbb892", "#b7a47e"] },
  asir: { low: "#6f8a45", mid: "#b7b089", high: "#e4dcc8", rock: "#6d6254", wet: "#4e6d38", water: "#3d7a78", strata: ["#e4dcc8", "#b7b089", "#6f8a45", "#6d6254", "#4e463c"] },
};

const SCENES = [
  { id: "ula", name: "وادي العلا", note: "أخدود رملي ونخيل" },
  { id: "tuwaiq", name: "حافة طويق", note: "جرف ونجد" },
  { id: "nafud", name: "كثبان النفود", note: "رمل أحمر" },
  { id: "asir", name: "مدرجات عسير", note: "جبال وضباب" },
  { id: "farasan", name: "ساحل فرسان", note: "ماء فيروزي" },
  { id: "ahsa", name: "واحة الأحساء", note: "نخيل وبيوت طين" },
  { id: "najd", name: "نقش نجد", note: "كلمة على الأرض" },
];

const canvas = document.getElementById("world");
const statusEl = document.getElementById("status");
const toastEl = document.getElementById("toast");
const panel = document.getElementById("panel");
const pin = document.getElementById("pin");
const landmap = document.getElementById("landmap");

const state = {
  tool: "orbit",
  wetness: 0.28,
  relief: 0.62,
  seed: 17,
  block: 1,
  sea: 0.22,
  weather: 0.08,
  life: 0.62,
  time: 0.38,
  terrace: 16,
  palette: "ula",
  view: "3d",
  mode: "build",
  radius: 1.5,
  soft: 0.62,
  power: 0.28,
  typeMode: "build",
  typeSize: 2.1,
  typeRot: 0,
  typeText: "نجد",
  scene: "ula",
  blank: null,
};

const base = new Float32Array(COUNT);
const delta = new Float32Array(COUNT);
const height = new Float32Array(COUNT);

let renderer, scene, camera, sun, hemi, terrain, walls, bottom, water, lifeGroup, weatherPoints;
let terrainGeo, wallGeo;
let yaw = 0.78;
let pitch = 0.62;
let dist = 33;
let target = new THREE.Vector3(0, 0.7, 0);
let painting = false;
let orbiting = false;
let lastPointer = null;
let strokeClock = 0;
let undoStack = [];
let redoStack = [];
let shareTimer = 0;
let toastTimer = 0;
let pendingType = null;
let fontsReady = false;

function idx(ix, iz) { return iz * W + ix; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(t) { return t * t * (3 - 2 * t); }
function hex(h) { return new THREE.Color(h); }

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7 + state.seed * 19.19) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smooth(x - x0);
  const fz = smooth(z - z0);
  const a = hash2(x0, z0);
  const b = hash2(x0 + 1, z0);
  const c = hash2(x0, z0 + 1);
  const d = hash2(x0 + 1, z0 + 1);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
}

function fbm(x, z, oct = 5) {
  let v = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    v += a * valueNoise(x * f, z * f);
    f *= 2.03;
    a *= 0.5;
  }
  return v;
}

function worldOf(ix, iz) {
  return {
    x: (ix / N - 0.5) * SIZE,
    z: (iz / N - 0.5) * SIZE,
  };
}

function cellOf(x, z) {
  return {
    ix: ((x / SIZE) + 0.5) * N,
    iz: ((z / SIZE) + 0.5) * N,
  };
}

function sample(arr, x, z) {
  const c = cellOf(x, z);
  const x0 = clamp(Math.floor(c.ix), 0, N - 1);
  const z0 = clamp(Math.floor(c.iz), 0, N - 1);
  const tx = clamp(c.ix - x0, 0, 1);
  const tz = clamp(c.iz - z0, 0, 1);
  const a = arr[idx(x0, z0)];
  const b = arr[idx(x0 + 1, z0)];
  const d = arr[idx(x0, z0 + 1)];
  const e = arr[idx(x0 + 1, z0 + 1)];
  return lerp(lerp(a, b, tx), lerp(d, e, tx), tz);
}

function biomeHeight(x, z) {
  const wet = state.wetness;
  const rel = state.relief;
  const nx = x * 0.11;
  const nz = z * 0.11;
  const dunes = Math.sin(x * 0.55 + fbm(nx, nz, 3) * 4) * 0.55 + fbm(nx * 1.4, nz * 0.7, 4);
  const canyon = Math.abs(fbm(nx * 0.8, nz * 0.8, 4) - 0.5) * 2.4;
  const ridge = fbm(nx * 0.55, nz * 0.55, 5);
  const flat = fbm(nx * 0.4, nz * 0.4, 3) * 0.35;
  const dryFlat = dunes * 0.85 + flat;
  const dryRough = canyon * 1.35 + ridge * 1.1;
  const wetFlat = flat * 0.7 + Math.sin(x * 0.2) * 0.08;
  const wetRough = ridge * 2.2 + canyon * 0.6;
  const dry = lerp(dryFlat, dryRough, rel);
  const lush = lerp(wetFlat, wetRough, rel);
  let h = lerp(dry, lush, wet);
  h = h * (0.55 + state.block * 0.7) + 0.35;
  if (state.blank === "sand") h = 0.42 + fbm(nx, nz, 3) * 0.08;
  if (state.blank === "block") h = 2.15 + fbm(nx, nz, 2) * 0.04;
  return h;
}

function rebuildBase() {
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      base[idx(ix, iz)] = biomeHeight(p.x, p.z);
    }
  }
}

function terraceHeight(h) {
  if (state.terrace < 2) return h;
  const step = (2.8 * state.block) / state.terrace;
  const q = Math.floor(h / step);
  const f = h / step - q;
  const edge = smooth(clamp((f - 0.72) / 0.28, 0, 1));
  return (q + edge) * step;
}

function composeHeights() {
  for (let i = 0; i < COUNT; i++) {
    height[i] = clamp(base[i] + delta[i], 0.04, 6.2);
  }
}

function displayAt(ix, iz) {
  return terraceHeight(height[idx(ix, iz)]);
}

function snapshot() {
  return {
    delta: delta.slice(),
    settings: { ...state },
  };
}

function restore(snap) {
  delta.set(snap.delta);
  Object.assign(state, snap.settings);
  syncControls();
  refreshAll();
}

function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > 40) undoStack.shift();
  redoStack.length = 0;
  syncHistory();
}

function syncHistory() {
  document.getElementById("undoBtn").disabled = undoStack.length === 0;
  document.getElementById("redoBtn").disabled = redoStack.length === 0;
}

function toast(msg) {
  toastEl.hidden = false;
  toastEl.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 1800);
}

function weatherLabel(v) {
  if (v < 0.22) return "صحو";
  if (v < 0.48) return "غبار";
  if (v < 0.74) return "مطر";
  return state.wetness > 0.55 && state.relief > 0.5 ? "ضباب" : "عاصفة رملية";
}

function timeLabel(v) {
  if (v < 0.2) return "فجر";
  if (v < 0.45) return "ضحى";
  if (v < 0.7) return "عصر";
  return "مغيب";
}

function biomeLabel() {
  const wet = state.wetness;
  const rel = state.relief;
  if (wet < 0.45 && rel >= 0.5) return "حافة طويق وجروف نجد";
  if (wet >= 0.45 && rel >= 0.5) return "مرتفعات السودة وعسير";
  if (wet < 0.45 && rel < 0.5) return "كثبان النفود والربع الخالي";
  return "واحات الأحساء والساحل";
}

function autoPalette() {
  if (state.wetness < 0.4 && state.relief < 0.45) return "nafud";
  if (state.wetness >= 0.55 && state.relief >= 0.55) return "asir";
  if (state.wetness >= 0.5 && state.relief < 0.4 && state.sea > 0.4) return "sea";
  if (state.wetness < 0.45 && state.relief >= 0.55) return "najd";
  return "ula";
}

const terrainVert = `
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying float vH;
  varying float vSlope;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vH = position.y;
    vSlope = 1.0 - abs(normalize(normal).y);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const terrainFrag = `
  uniform vec3 uLow;
  uniform vec3 uMid;
  uniform vec3 uHigh;
  uniform vec3 uRock;
  uniform vec3 uWet;
  uniform vec3 uLight;
  uniform vec3 uSky;
  uniform float uSea;
  uniform float uBands;
  uniform float uWetness;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying float vH;
  varying float vSlope;
  void main() {
    float h = clamp(vH / 4.2, 0.0, 1.0);
    vec3 col = mix(uLow, uMid, smoothstep(0.05, 0.45, h));
    col = mix(col, uHigh, smoothstep(0.45, 0.9, h));
    col = mix(col, uRock, smoothstep(0.18, 0.7, vSlope));
    float shore = smoothstep(uSea + 0.18, uSea - 0.02, vH);
    col = mix(col, uWet, shore * uWetness * 0.55);
    if (vH < uSea) col = mix(col, uWet * 0.65, 0.45);
    float band = abs(fract(vH * uBands) - 0.5);
    float line = smoothstep(0.44, 0.5, band);
    col *= 1.0 - line * 0.2;
    float ndl = clamp(dot(normalize(vNormal), normalize(uLight)), 0.0, 1.0);
    float wrap = ndl * 0.72 + 0.28;
    vec3 lit = col * wrap + uSky * 0.08;
    float fog = smoothstep(18.0, 42.0, length(vWorld));
    lit = mix(lit, uSky, fog * 0.35);
    gl_FragColor = vec4(lit, 1.0);
  }
`;

const wallFrag = `
  uniform vec3 uLight;
  uniform vec3 uSky;
  uniform vec3 s0;
  uniform vec3 s1;
  uniform vec3 s2;
  uniform vec3 s3;
  uniform vec3 s4;
  varying vec3 vNormal;
  varying float vH;
  void main() {
    float t = clamp(vH / 3.4, 0.0, 1.0);
    vec3 col = mix(s4, s3, smoothstep(0.0, 0.25, t));
    col = mix(col, s2, smoothstep(0.25, 0.5, t));
    col = mix(col, s1, smoothstep(0.5, 0.75, t));
    col = mix(col, s0, smoothstep(0.75, 1.0, t));
    float band = abs(fract(vH * 7.0) - 0.5);
    col *= 1.0 - smoothstep(0.42, 0.5, band) * 0.22;
    float ndl = clamp(dot(normalize(vNormal), normalize(uLight)), 0.15, 1.0);
    gl_FragColor = vec4(col * (ndl * 0.7 + 0.3) + uSky * 0.04, 1.0);
  }
`;

function makeTerrainMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLow: { value: new THREE.Color() },
      uMid: { value: new THREE.Color() },
      uHigh: { value: new THREE.Color() },
      uRock: { value: new THREE.Color() },
      uWet: { value: new THREE.Color() },
      uLight: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
      uSky: { value: new THREE.Color("#f3d7b8") },
      uSea: { value: 0.4 },
      uBands: { value: 14 },
      uWetness: { value: 0.3 },
    },
    vertexShader: terrainVert,
    fragmentShader: terrainFrag,
  });
}

function makeWallMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLight: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
      uSky: { value: new THREE.Color("#f3d7b8") },
      s0: { value: new THREE.Color() },
      s1: { value: new THREE.Color() },
      s2: { value: new THREE.Color() },
      s3: { value: new THREE.Color() },
      s4: { value: new THREE.Color() },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying float vH;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vH = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: wallFrag,
  });
}

function buildTerrainGeometry() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(COUNT * 3);
  const idxArr = [];
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      const i = idx(ix, iz) * 3;
      pos[i] = p.x;
      pos[i + 1] = 0;
      pos[i + 2] = p.z;
    }
  }
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const a = idx(ix, iz);
      const b = idx(ix + 1, iz);
      const c = idx(ix, iz + 1);
      const d = idx(ix + 1, iz + 1);
      idxArr.push(a, c, b, b, c, d);
    }
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idxArr);
  geo.computeVertexNormals();
  return geo;
}

function updateTerrainMesh() {
  const pos = terrainGeo.attributes.position;
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      pos.setY(idx(ix, iz), displayAt(ix, iz));
    }
  }
  pos.needsUpdate = true;
  terrainGeo.computeVertexNormals();
  rebuildWalls();
}

function rebuildWalls() {
  const depth = -2.15 * state.block;
  const positions = [];
  const normals = [];
  function addEdge(points, normal) {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const ay = a.y;
      const by = b.y;
      positions.push(
        a.x, ay, a.z, b.x, by, b.z, a.x, depth, a.z,
        b.x, by, b.z, b.x, depth, b.z, a.x, depth, a.z
      );
      for (let k = 0; k < 6; k++) normals.push(normal[0], normal[1], normal[2]);
    }
  }
  const north = [];
  const south = [];
  const west = [];
  const east = [];
  for (let i = 0; i < W; i++) {
    const pn = worldOf(i, 0);
    const ps = worldOf(i, N);
    const pw = worldOf(0, i);
    const pe = worldOf(N, i);
    north.push({ x: pn.x, y: displayAt(i, 0), z: pn.z });
    south.push({ x: ps.x, y: displayAt(i, N), z: ps.z });
    west.push({ x: pw.x, y: displayAt(0, i), z: pw.z });
    east.push({ x: pe.x, y: displayAt(N, i), z: pe.z });
  }
  addEdge(north, [0, 0, -1]);
  addEdge(south, [0, 0, 1]);
  addEdge(west, [-1, 0, 0]);
  addEdge(east, [1, 0, 0]);
  wallGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  wallGeo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  wallGeo.computeBoundingSphere();
  bottom.position.y = depth;
  bottom.scale.set(SIZE, SIZE, 1);
}

function applyPalette() {
  const p = PALETTES[state.palette] || PALETTES.najd;
  const u = terrain.material.uniforms;
  u.uLow.value.set(p.low);
  u.uMid.value.set(p.mid);
  u.uHigh.value.set(p.high);
  u.uRock.value.set(p.rock);
  u.uWet.value.set(p.wet);
  u.uSea.value = seaLevel();
  u.uBands.value = Math.max(6, state.terrace || 8);
  u.uWetness.value = state.wetness;
  const w = walls.material.uniforms;
  p.strata.forEach((c, i) => w["s" + i].value.set(c));
  water.material.color.set(p.water);
  document.querySelectorAll("#paletteSeg button").forEach((b) => {
    b.classList.toggle("on", b.dataset.palette === state.palette);
  });
}

function seaLevel() {
  return 0.12 + state.sea * 1.55;
}

function updateWater() {
  water.position.y = seaLevel();
  water.material.opacity = state.sea < 0.04 ? 0 : 0.78;
  water.visible = state.sea >= 0.04;
}

function lightFromTime() {
  const t = state.time;
  const ang = lerp(-0.9, 0.95, t);
  const elev = lerp(0.18, 0.92, Math.sin(t * Math.PI));
  const dir = new THREE.Vector3(Math.cos(ang), elev, Math.sin(ang) * 0.6).normalize();
  sun.position.copy(dir.clone().multiplyScalar(20));
  const sky = new THREE.Color();
  if (t < 0.25) sky.set("#f0c9a4");
  else if (t < 0.55) sky.set("#f6e2c8");
  else if (t < 0.78) sky.set("#f0c49a");
  else sky.set("#e7a078");
  if (state.weather > 0.45) sky.lerp(new THREE.Color("#cbb9a4"), (state.weather - 0.45) * 0.8);
  terrain.material.uniforms.uLight.value.copy(dir);
  walls.material.uniforms.uLight.value.copy(dir);
  terrain.material.uniforms.uSky.value.copy(sky);
  walls.material.uniforms.uSky.value.copy(sky);
  hemi.color.copy(sky);
  scene.fog.color.copy(sky);
  scene.fog.density = 0.008 + state.weather * 0.028;
  const paper = document.getElementById("paper");
  paper.style.background = `radial-gradient(1200px 700px at 50% 18%, rgba(255,248,236,.65), transparent 60%), linear-gradient(180deg, ${sky.getStyle()} 0%, #e7c7a4 55%, #d7b48d 100%)`;
}

function slopeAt(x, z) {
  const e = 0.25;
  const hx = sample(height, x + e, z) - sample(height, x - e, z);
  const hz = sample(height, x, z + e) - sample(height, x, z - e);
  return Math.hypot(hx, hz) / (e * 2);
}

function clearLife() {
  while (lifeGroup.children.length) {
    const child = lifeGroup.children.pop();
    child.geometry?.dispose?.();
  }
}

function palmMesh(scale) {
  const g = new THREE.Group();
    const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045 * scale, 0.07 * scale, 1.15 * scale, 5),
    new THREE.MeshLambertMaterial({ color: "#8a6238" })
  );
  trunk.position.y = 0.58 * scale;
  g.add(trunk);
  const crownMat = new THREE.MeshLambertMaterial({ color: state.palette === "asir" ? "#4f7340" : "#2f6a38" });
  for (let i = 0; i < 8; i++) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.12 * scale, 0.03 * scale, 0.72 * scale), crownMat);
    const angle = (i / 8) * Math.PI * 2;
    leaf.position.set(Math.sin(angle) * 0.3 * scale, 1.1 * scale, Math.cos(angle) * 0.3 * scale);
    leaf.rotation.y = angle;
    leaf.rotation.x = 0.55;
    g.add(leaf);
  }
  return g;
}

function acaciaMesh(scale) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04 * scale, 0.06 * scale, 0.62 * scale, 5),
    new THREE.MeshLambertMaterial({ color: "#6d4a2c" })
  );
  trunk.position.y = 0.31 * scale;
  const crown = new THREE.Mesh(
    new THREE.SphereGeometry(0.34 * scale, 6, 5),
    new THREE.MeshLambertMaterial({ color: "#6d7d3e" })
  );
  crown.scale.y = 0.55;
  crown.position.y = 0.68 * scale;
  g.add(trunk, crown);
  return g;
}

function juniperMesh(scale) {
  const mesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.28 * scale, 1.05 * scale, 6),
    new THREE.MeshLambertMaterial({ color: "#2f4a2c" })
  );
  mesh.position.y = 0.48 * scale;
  return mesh;
}

function houseMesh(scale, coastal) {
  const g = new THREE.Group();
  const wall = coastal ? "#efe6d4" : state.palette === "asir" ? "#cfc3a8" : "#c4a07a";
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.42 * scale, 0.28 * scale, 0.34 * scale),
    new THREE.MeshLambertMaterial({ color: wall })
  );
  body.position.y = 0.14 * scale;
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(0.46 * scale, 0.05 * scale, 0.38 * scale),
    new THREE.MeshLambertMaterial({ color: coastal ? "#d9c7a6" : "#8d5a3a" })
  );
  roof.position.y = 0.3 * scale;
  g.add(body, roof);
  if (!coastal && state.palette !== "asir") {
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(0.12 * scale, 0.42 * scale, 0.12 * scale),
      new THREE.MeshLambertMaterial({ color: "#b08962" })
    );
    tower.position.set(0.16 * scale, 0.28 * scale, 0);
    g.add(tower);
  }
  return g;
}

function rebuildLife() {
  clearLife();
  if (state.life < 0.04) return;
  const plants = Math.floor(22 + state.life * 70);
  const houses = Math.floor(state.life * 12);
  const palmScene = state.scene === "ula" || state.scene === "ahsa" || state.palette === "sea";
  let placed = 0;
  for (let i = 0; i < plants * 10 && placed < plants; i++) {
    const x = (hash2(i * 1.7, 3.1) - 0.5) * (SIZE - 1.6);
    const z = (hash2(i * 2.3, 8.4) - 0.5) * (SIZE - 1.6);
    const h = sample(height, x, z);
    const y = terraceHeight(h);
    if (h < seaLevel() + 0.06) continue;
    if (state.scene === "najd" && Math.hypot(x, z) < 5.4) continue;
    if (slopeAt(x, z) > (palmScene ? 1.35 : 0.9)) continue;
    const nearWater = state.sea > 0.1 && h < seaLevel() + 0.42;
    const high = h > 1.8;
    let obj;
    const scale = 1.05 + hash2(i, 9.2) * 0.55;
    if (state.palette === "asir" || (state.wetness > 0.6 && high && !palmScene)) obj = juniperMesh(scale);
    else if (palmScene || nearWater || state.wetness > 0.55) {
      if (palmScene && h > seaLevel() + 1.35) continue;
      obj = palmMesh(scale);
    }
    else if (hash2(i, 4.4) > 0.35) obj = acaciaMesh(scale);
    else continue;
    obj.position.set(x, y, z);
    obj.rotation.y = hash2(i, 1.1) * Math.PI * 2;
    lifeGroup.add(obj);
    placed++;
  }
  let homes = 0;
  for (let i = 0; i < houses * 8 && homes < houses; i++) {
    const x = (hash2(i * 3.3, 12.2) - 0.5) * (SIZE - 2.4);
    const z = (hash2(i * 4.1, 15.7) - 0.5) * (SIZE - 2.4);
    const h = sample(height, x, z);
    if (h < seaLevel() + 0.16) continue;
    if (slopeAt(x, z) > 0.55) continue;
    if (state.scene === "najd" && Math.hypot(x, z) < 5.2) continue;
    const house = houseMesh(1.35 + hash2(i, 2.2) * 0.45, state.palette === "sea");
    house.position.set(x, terraceHeight(h), z);
    house.rotation.y = hash2(i, 6.6) * Math.PI;
    lifeGroup.add(house);
    homes++;
  }
}

function rebuildWeather() {
  if (weatherPoints) {
    scene.remove(weatherPoints);
    weatherPoints.geometry.dispose();
    weatherPoints.material.dispose();
    weatherPoints = null;
  }
  if (state.weather < 0.18) return;
  const count = Math.floor(200 + state.weather * 700);
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 28;
    pos[i * 3 + 1] = Math.random() * 8;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 28;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const rain = state.weather >= 0.48 && state.weather < 0.74;
  const mat = new THREE.PointsMaterial({
    color: rain ? "#d7e4ea" : "#e2c39a",
    size: rain ? 0.045 : 0.07,
    transparent: true,
    opacity: 0.35 + state.weather * 0.35,
    depthWrite: false,
  });
  weatherPoints = new THREE.Points(geo, mat);
  scene.add(weatherPoints);
}

function refreshAll() {
  rebuildBase();
  composeHeights();
  updateTerrainMesh();
  applyPalette();
  updateWater();
  lightFromTime();
  rebuildLife();
  rebuildWeather();
  updateCamera();
  scheduleShare();
}

function updateCamera() {
  if (state.view === "top") {
    pitch = 0.08;
    dist = 28;
  }
  const cp = Math.cos(pitch);
  camera.position.set(
    target.x + Math.sin(yaw) * cp * dist,
    target.y + Math.sin(pitch) * dist,
    target.z + Math.cos(yaw) * cp * dist
  );
  camera.lookAt(target);
}

function pointerNdc(ev) {
  const r = canvas.getBoundingClientRect();
  return {
    x: ((ev.clientX - r.left) / r.width) * 2 - 1,
    y: -((ev.clientY - r.top) / r.height) * 2 + 1,
  };
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function hitGround(ev) {
  const ndc = pointerNdc(ev);
  pointer.set(ndc.x, ndc.y);
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(terrain, false);
  return hits[0] || null;
}

function applyBrush(x, z, sign, amount) {
  const radius = state.radius;
  const soft = state.soft;
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > radius) continue;
      let t = 1 - d / radius;
      t = Math.pow(t, lerp(0.35, 2.4, soft));
      delta[idx(ix, iz)] += sign * amount * t;
    }
  }
}

async function ensureFonts() {
  if (fontsReady) return;
  try {
    await document.fonts.load('700 300px "Noto Naskh Arabic"');
    fontsReady = true;
  } catch {
    fontsReady = true;
  }
}

async function stampText(text, x, z) {
  await ensureFonts();
  const cnv = document.createElement("canvas");
  cnv.width = 1024;
  cnv.height = 512;
  const ctx = cnv.getContext("2d");
  ctx.clearRect(0, 0, cnv.width, cnv.height);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.direction = "rtl";
  const label = text || "نجد";
  let fontSize = 300;
  ctx.font = `700 ${fontSize}px "Noto Naskh Arabic", "IBM Plex Sans Arabic", sans-serif`;
  while (ctx.measureText(label).width > 920 && fontSize > 48) {
    fontSize -= 12;
    ctx.font = `700 ${fontSize}px "Noto Naskh Arabic", "IBM Plex Sans Arabic", sans-serif`;
  }
  ctx.fillText(label, cnv.width / 2, cnv.height / 2);
  const img = ctx.getImageData(0, 0, cnv.width, cnv.height).data;
  const scale = state.typeSize * 4.6;
  const rot = (state.typeRot * Math.PI) / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const sign = state.typeMode === "cut" ? -1 : 1;
  const amp = 0.82 * state.block;
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      const dx = p.x - x;
      const dz = p.z - z;
      const lx = dx * cos + dz * sin;
      const lz = -dx * sin + dz * cos;
      const u = lx / scale + 0.5;
      const v = lz / (scale * 0.5) + 0.5;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const px = clamp(Math.floor(u * (cnv.width - 1)), 0, cnv.width - 1);
      const py = clamp(Math.floor(v * (cnv.height - 1)), 0, cnv.height - 1);
      const a = img[(py * cnv.width + px) * 4 + 3] / 255;
      if (a < 0.12) continue;
      delta[idx(ix, iz)] += sign * amp * a;
    }
  }
}

function settle() {
  const next = delta.slice();
  for (let iz = 1; iz < N; iz++) {
    for (let ix = 1; ix < N; ix++) {
      const i = idx(ix, iz);
      const avg = (delta[idx(ix - 1, iz)] + delta[idx(ix + 1, iz)] + delta[idx(ix, iz - 1)] + delta[idx(ix, iz + 1)]) * 0.25;
      next[i] = lerp(delta[i], avg, 0.08);
    }
  }
  delta.set(next);
}

function carveDisk(x, z, radius, depth) {
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > radius) continue;
      const t = 1 - d / radius;
      delta[idx(ix, iz)] -= depth * t * t;
    }
  }
}

function raiseRidge(axis, at, width, amount) {
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      const d = axis === "x" ? Math.abs(p.x - at) : Math.abs(p.z - at);
      if (d > width) continue;
      const t = 1 - d / width;
      delta[idx(ix, iz)] += amount * t * t;
    }
  }
}

function resetDelta() {
  delta.fill(0);
}

function sculptDesired(fn) {
  rebuildBase();
  for (let iz = 0; iz < W; iz++) {
    for (let ix = 0; ix < W; ix++) {
      const p = worldOf(ix, iz);
      const i = idx(ix, iz);
      delta[i] = fn(p.x, p.z, base[i]) - base[i];
    }
  }
}

async function applyScene(id) {
  pushUndo();
  state.scene = id;
  state.blank = null;
  resetDelta();
  if (id === "ula") {
    state.wetness = 0.28; state.relief = 0.74; state.sea = 0.34; state.life = 0.72;
    state.weather = 0.05; state.time = 0.64; state.terrace = 18; state.palette = "ula"; state.block = 1.08;
    sculptDesired((x, z) => {
      const meander = Math.sin(z * 0.32) * 1.55 + Math.sin(z * 0.11) * 0.6;
      const d = Math.abs(x - meander);
      const wall = smooth(clamp((d - 0.85) / 2.4, 0, 1));
      const floor = 0.18 + fbm(x * 0.3, z * 0.3, 2) * 0.05;
      const plateau = 1.85 + fbm(x * 0.16, z * 0.16, 3) * 0.42 + Math.abs(x) * 0.02;
      return lerp(floor, plateau, wall);
    });
  } else if (id === "tuwaiq") {
    state.wetness = 0.2; state.relief = 0.8; state.sea = 0.16; state.life = 0.38;
    state.weather = 0.08; state.time = 0.42; state.terrace = 20; state.palette = "najd"; state.block = 1.18;
    sculptDesired((x, z) => {
      const cliff = smooth(clamp((z + 1.4) / 2.8, 0, 1));
      const wadi = Math.abs(x - Math.sin(z * 0.25) * 1.2);
      const cut = wadi < 1.1 ? (1 - wadi / 1.1) * 0.7 : 0;
      const low = 0.42 + fbm(x * 0.2, z * 0.2, 3) * 0.12;
      const high = 2.35 + fbm(x * 0.14, z * 0.14, 4) * 0.38;
      return lerp(low, high, cliff) - cut;
    });
  } else if (id === "nafud") {
    state.wetness = 0.1; state.relief = 0.34; state.sea = 0.01; state.life = 0.16;
    state.weather = 0.28; state.time = 0.72; state.terrace = 8; state.palette = "nafud"; state.block = 0.95;
    sculptDesired((x, z) => {
      const dune = Math.sin(x * 0.42 + Math.sin(z * 0.18) * 1.4) * 0.55;
      const ridge = Math.pow(Math.max(0, Math.sin(z * 0.28 + x * 0.08)), 1.6) * 1.15;
      return 0.55 + dune + ridge + fbm(x * 0.2, z * 0.2, 3) * 0.18;
    });
  } else if (id === "asir") {
    state.wetness = 0.8; state.relief = 0.86; state.sea = 0.14; state.life = 0.84;
    state.weather = 0.42; state.time = 0.32; state.terrace = 22; state.palette = "asir"; state.block = 1.28;
    sculptDesired((x, z) => {
      const ridge = 1.3 + fbm(x * 0.12, z * 0.12, 5) * 2.1;
      const valley = Math.abs(x * 0.35 + Math.sin(z * 0.2));
      return ridge - Math.max(0, 1.1 - valley) * 0.7;
    });
  } else if (id === "farasan") {
    state.wetness = 0.55; state.relief = 0.2; state.sea = 0.46; state.life = 0.42;
    state.weather = 0.04; state.time = 0.28; state.terrace = 7; state.palette = "sea"; state.block = 0.72;
    sculptDesired((x, z) => {
      const r = Math.hypot(x * 0.92, z * 1.05);
      const island = smooth(clamp((6.2 - r) / 2.0, 0, 1));
      return 0.12 + island * (1.28 + fbm(x * 0.25, z * 0.25, 3) * 0.22);
    });
  } else if (id === "ahsa") {
    state.wetness = 0.74; state.relief = 0.22; state.sea = 0.36; state.life = 0.92;
    state.weather = 0.06; state.time = 0.5; state.terrace = 10; state.palette = "najd"; state.block = 0.78;
    sculptDesired((x, z) => {
      const pool = Math.min(Math.hypot(x + 1.4, z - 0.4), Math.hypot(x - 2.6, z + 1.6));
      const basin = smooth(clamp((pool - 1.3) / 2.4, 0, 1));
      return lerp(0.22, 0.78 + fbm(x * 0.18, z * 0.18, 3) * 0.12, basin);
    });
  } else if (id === "najd") {
    state.wetness = 0.24; state.relief = 0.36; state.sea = 0.05; state.life = 0.22;
    state.weather = 0.04; state.time = 0.44; state.terrace = 4; state.palette = "najd"; state.block = 0.88;
    state.typeText = "نجد";
    state.typeMode = "build";
    state.typeSize = 2.7;
    state.terrace = 4;
    sculptDesired((x, z) => 0.72 + fbm(x * 0.15, z * 0.15, 2) * 0.04);
    await stampText("نجد", 0, 0);
  }
  syncControls();
  refreshAll();
  markSceneButtons();
}

function markSceneButtons() {
  document.querySelectorAll("#sceneMenu button").forEach((b) => {
    b.classList.toggle("on", b.dataset.scene === state.scene);
  });
}

function syncControls() {
  const set = (id, value) => { document.getElementById(id).value = value; };
  set("block", state.block);
  set("sea", state.sea);
  set("weather", state.weather);
  set("life", state.life);
  set("time", state.time);
  set("terrace", state.terrace);
  set("radius", state.radius);
  set("soft", state.soft);
  set("power", state.power);
  set("typeSize", state.typeSize);
  set("typeRot", state.typeRot);
  document.getElementById("typeText").value = state.typeText;
  document.getElementById("blockOut").textContent = state.block.toFixed(2);
  document.getElementById("seaOut").textContent = Math.round(state.sea * 100) + "%";
  document.getElementById("weatherOut").textContent = weatherLabel(state.weather);
  document.getElementById("lifeOut").textContent = Math.round(state.life * 100) + "%";
  document.getElementById("timeOut").textContent = timeLabel(state.time);
  document.getElementById("terraceOut").textContent = String(state.terrace);
  document.getElementById("radiusOut").textContent = state.radius.toFixed(1);
  document.getElementById("softOut").textContent = Math.round(state.soft * 100) + "%";
  document.getElementById("powerOut").textContent = Math.round(state.power * 100) + "%";
  document.getElementById("typeSizeOut").textContent = state.typeSize.toFixed(2);
  document.getElementById("typeRotOut").textContent = state.typeRot + "°";
  document.getElementById("biomeHint").textContent = biomeLabel();
  pin.style.right = (state.wetness * 100) + "%";
  pin.style.top = ((1 - state.relief) * 100) + "%";
  document.querySelectorAll("#modeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === state.mode));
  document.querySelectorAll("#typeModeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.typemode === state.typeMode));
  document.querySelectorAll("#viewSeg button").forEach((b) => b.classList.toggle("on", b.dataset.view === state.view));
  document.querySelectorAll("#tools button").forEach((b) => b.classList.toggle("on", b.dataset.tool === state.tool));
  const titles = { orbit: "التحريك", brush: "الفرشاة", type: "الكتابة", land: "الأرض" };
  document.getElementById("panelTitle").textContent = titles[state.tool] || "الأرض";
  document.querySelectorAll("#panel section").forEach((s) => {
    const key = s.dataset.panel;
    const show = state.tool === "brush" || state.tool === "type" ? state.tool : "land";
    s.hidden = key !== show;
  });
}

function setTool(tool) {
  state.tool = tool;
  panel.hidden = false;
  syncControls();
}

function bytesToB64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64ToBytes(hash) {
  const b64 = hash.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deflateBytes(bytes) {
  if (typeof CompressionStream === "undefined") return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateBytes(bytes) {
  if (typeof DecompressionStream === "undefined") return bytes;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return bytes;
  }
}

function packState() {
  const header = {
    s: {
      wetness: state.wetness, relief: state.relief, seed: state.seed, block: state.block,
      sea: state.sea, weather: state.weather, life: state.life, time: state.time,
      terrace: state.terrace, palette: state.palette, scene: state.scene, blank: state.blank,
      typeText: state.typeText,
    },
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const packed = new Uint8Array(4 + json.length + COUNT * 2);
  packed[0] = 1;
  packed[1] = json.length & 255;
  packed[2] = (json.length >> 8) & 255;
  packed[3] = (json.length >> 16) & 255;
  packed.set(json, 4);
  const view = new DataView(packed.buffer);
  for (let i = 0; i < COUNT; i++) view.setInt16(4 + json.length + i * 2, Math.round(delta[i] * 250), true);
  return packed;
}

function unpackState(bytes) {
  if (!bytes || bytes[0] !== 1) return null;
  const jsonLen = bytes[1] | (bytes[2] << 8) | (bytes[3] << 16);
  const json = new TextDecoder().decode(bytes.subarray(4, 4 + jsonLen));
  const header = JSON.parse(json);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const d = new Float32Array(COUNT);
  const start = 4 + jsonLen;
  if (bytes.length < start + COUNT * 2) return null;
  for (let i = 0; i < COUNT; i++) d[i] = view.getInt16(start + i * 2, true) / 250;
  return { s: header.s, d };
}

async function encodeState() {
  const packed = packState();
  const compressed = await deflateBytes(packed);
  return "v1" + bytesToB64(compressed);
}

async function decodeState(hash) {
  try {
    if (!hash.startsWith("v1")) return null;
    const raw = b64ToBytes(hash.slice(2));
    const inflated = await inflateBytes(raw);
    return unpackState(inflated) || unpackState(raw);
  } catch {
    return null;
  }
}

function scheduleShare() {
  clearTimeout(shareTimer);
  shareTimer = setTimeout(async () => {
    const hash = await encodeState();
    if (hash.length < 120000) history.replaceState(null, "", "#" + hash);
  }, 280);
}

async function loadHash() {
  const raw = location.hash.replace(/^#/, "");
  if (!raw) return false;
  const data = await decodeState(raw);
  if (!data || !data.d || data.d.length !== COUNT) return false;
  Object.assign(state, data.s || {});
  delta.set(data.d);
  return true;
}

function bindSlider(id, key, after) {
  const el = document.getElementById(id);
  el.addEventListener("input", () => {
    state[key] = el.step === "1" || id === "terrace" || id === "typeRot" ? Number(el.value) : Number(el.value);
    if (id === "typeRot") state.typeRot = Number(el.value);
    syncControls();
    after?.();
  });
  el.addEventListener("change", () => pushUndo());
}

function setupUi() {
  const menu = document.getElementById("sceneMenu");
  SCENES.forEach((scene) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.scene = scene.id;
    b.innerHTML = `<span>${scene.name}</span><small>${scene.note}</small>`;
    b.addEventListener("click", () => {
      menu.hidden = true;
      document.getElementById("scenesBtn").setAttribute("aria-expanded", "false");
      applyScene(scene.id);
    });
    menu.appendChild(b);
  });

  document.getElementById("scenesBtn").addEventListener("click", () => {
    const open = menu.hidden;
    menu.hidden = !open;
    document.getElementById("scenesBtn").setAttribute("aria-expanded", String(open));
  });

  document.getElementById("tools").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    setTool(btn.dataset.tool);
  });

  document.getElementById("closePanel").addEventListener("click", () => { panel.hidden = true; });

  document.getElementById("undoBtn").addEventListener("click", () => {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
    syncHistory();
  });
  document.getElementById("redoBtn").addEventListener("click", () => {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
    syncHistory();
  });

  document.getElementById("linkBtn").addEventListener("click", async () => {
    const hash = await encodeState();
    const url = location.origin + location.pathname + "#" + hash;
    history.replaceState(null, "", "#" + hash);
    try {
      await navigator.clipboard.writeText(url);
      toast("نُسخ رابط المشهد");
    } catch {
      toast("انسخ الرابط من شريط العنوان");
    }
  });

  document.getElementById("exportBtn").addEventListener("click", () => exportPng());

  const dialog = document.getElementById("newDialog");
  document.getElementById("newBtn").addEventListener("click", () => dialog.showModal());
  dialog.addEventListener("close", () => {
    const value = dialog.returnValue;
    if (value !== "sand" && value !== "block") return;
    pushUndo();
    state.blank = value;
    state.scene = "";
    resetDelta();
    state.sea = value === "sand" ? 0.05 : 0;
    state.life = 0.15;
    refreshAll();
    syncControls();
  });

  bindSlider("block", "block", () => refreshAll());
  bindSlider("sea", "sea", () => { updateWater(); applyPalette(); rebuildLife(); scheduleShare(); });
  bindSlider("weather", "weather", () => { lightFromTime(); rebuildWeather(); scheduleShare(); });
  bindSlider("life", "life", () => { rebuildLife(); scheduleShare(); });
  bindSlider("time", "time", () => { lightFromTime(); scheduleShare(); });
  bindSlider("terrace", "terrace", () => { updateTerrainMesh(); applyPalette(); rebuildLife(); scheduleShare(); });
  bindSlider("radius", "radius");
  bindSlider("soft", "soft");
  bindSlider("power", "power");
  bindSlider("typeSize", "typeSize");
  bindSlider("typeRot", "typeRot");

  document.getElementById("typeText").addEventListener("input", (ev) => {
    state.typeText = ev.target.value;
  });

  document.getElementById("modeSeg").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    state.mode = btn.dataset.mode;
    syncControls();
  });
  document.getElementById("typeModeSeg").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    state.typeMode = btn.dataset.typemode;
    syncControls();
  });
  document.getElementById("paletteSeg").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    pushUndo();
    state.palette = btn.dataset.palette;
    applyPalette();
    rebuildLife();
    scheduleShare();
  });
  document.getElementById("viewSeg").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    state.view = btn.dataset.view;
    if (state.view === "3d") { pitch = 0.62; dist = 33; }
    syncControls();
    updateCamera();
  });

  const movePin = (ev) => {
    const r = landmap.getBoundingClientRect();
    const x = clamp((ev.clientX - r.left) / r.width, 0, 1);
    const y = clamp((ev.clientY - r.top) / r.height, 0, 1);
    state.wetness = 1 - x;
    state.relief = 1 - y;
    state.blank = null;
    state.palette = autoPalette();
    syncControls();
    refreshAll();
  };
  landmap.addEventListener("pointerdown", (ev) => {
    pushUndo();
    landmap.setPointerCapture(ev.pointerId);
    movePin(ev);
  });
  landmap.addEventListener("pointermove", (ev) => {
    if (ev.buttons) movePin(ev);
  });

  window.addEventListener("keydown", (ev) => {
    if (ev.target.matches("input, textarea")) return;
    if (ev.key === "b" || ev.key === "B") setTool("brush");
    if (ev.key === "t" || ev.key === "T") setTool("type");
    if (ev.key === "v" || ev.key === "V" || ev.key === " ") setTool("orbit");
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      document.getElementById(ev.shiftKey ? "redoBtn" : "undoBtn").click();
    }
  });

  const pop = document.getElementById("typePop");
  const live = document.getElementById("typeLive");
  document.getElementById("typeApply").addEventListener("click", async () => {
    if (!pendingType) return;
    pushUndo();
    state.typeText = live.value || state.typeText;
    document.getElementById("typeText").value = state.typeText;
    await stampText(state.typeText, pendingType.x, pendingType.z);
    settle();
    composeHeights();
    updateTerrainMesh();
    rebuildLife();
    scheduleShare();
    pop.hidden = true;
    pendingType = null;
  });
}

function exportPng() {
  document.body.classList.add("exporting");
  const w = 2048;
  const h = Math.round(2048 * (canvas.clientHeight / canvas.clientWidth));
  const prev = renderer.getSize(new THREE.Vector2());
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  canvas.toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "tadaris.png";
    a.click();
    URL.revokeObjectURL(a.href);
    renderer.setSize(prev.x, prev.y, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    document.body.classList.remove("exporting");
    resize();
  });
}

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function onPointerDown(ev) {
  if (ev.target !== canvas) return;
  canvas.setPointerCapture(ev.pointerId);
  lastPointer = { x: ev.clientX, y: ev.clientY };
  if (state.tool === "brush" && ev.button === 0 && !ev.shiftKey) {
    const hit = hitGround(ev);
    if (!hit) return;
    pushUndo();
    painting = true;
    strokeClock = performance.now();
    const signBase = state.mode === "cut" ? -1 : 1;
    const sign = ev.altKey ? -signBase : signBase;
    applyBrush(hit.point.x, hit.point.z, sign, state.power * 0.35);
    composeHeights();
    updateTerrainMesh();
    return;
  }
  if (state.tool === "type" && ev.button === 0) {
    const hit = hitGround(ev);
    if (!hit) return;
    pendingType = { x: hit.point.x, z: hit.point.z };
    const pop = document.getElementById("typePop");
    pop.hidden = false;
    pop.style.left = Math.min(ev.clientX, window.innerWidth - 240) + "px";
    pop.style.top = Math.min(ev.clientY, window.innerHeight - 60) + "px";
    const live = document.getElementById("typeLive");
    live.value = state.typeText;
    live.focus();
    return;
  }
  orbiting = true;
}

function onPointerMove(ev) {
  if (painting) {
    const hit = hitGround(ev);
    if (!hit) return;
    const now = performance.now();
    const dt = clamp((now - strokeClock) / 16, 0.4, 3);
    strokeClock = now;
    const signBase = state.mode === "cut" ? -1 : 1;
    const sign = ev.altKey ? -signBase : signBase;
    applyBrush(hit.point.x, hit.point.z, sign, state.power * 0.12 * dt);
    composeHeights();
    updateTerrainMesh();
    return;
  }
  if (!orbiting || !lastPointer) return;
  const dx = ev.clientX - lastPointer.x;
  const dy = ev.clientY - lastPointer.y;
  lastPointer = { x: ev.clientX, y: ev.clientY };
  if (state.view === "top") {
    target.x -= dx * 0.02;
    target.z -= dy * 0.02;
  } else {
    yaw -= dx * 0.005;
    pitch = clamp(pitch + dy * 0.005, 0.12, 1.35);
  }
  updateCamera();
}

function onPointerUp() {
  if (painting) {
    painting = false;
    settle();
    composeHeights();
    updateTerrainMesh();
    rebuildLife();
    scheduleShare();
  }
  orbiting = false;
  lastPointer = null;
}

function animateWeather(t) {
  if (!weatherPoints) return;
  const pos = weatherPoints.geometry.attributes.position;
  const rain = state.weather >= 0.48 && state.weather < 0.74;
  for (let i = 0; i < pos.count; i++) {
    let y = pos.getY(i) - (rain ? 0.08 : 0.01);
    let x = pos.getX(i) + (rain ? 0 : 0.03);
    if (y < 0) y = 8;
    if (x > 14) x = -14;
    pos.setY(i, y);
    pos.setX(i, x);
  }
  pos.needsUpdate = true;
  if (water.visible) water.position.y = seaLevel() + Math.sin(t * 0.0015) * 0.015;
}

function initThree() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2("#f3d7b8", 0.012);
  camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
  hemi = new THREE.HemisphereLight("#fff4e4", "#8a6844", 0.85);
  sun = new THREE.DirectionalLight("#fff1dc", 0.55);
  scene.add(hemi, sun);

  terrainGeo = buildTerrainGeometry();
  terrain = new THREE.Mesh(terrainGeo, makeTerrainMaterial());
  scene.add(terrain);

  wallGeo = new THREE.BufferGeometry();
  walls = new THREE.Mesh(wallGeo, makeWallMaterial());
  scene.add(walls);

  bottom = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshLambertMaterial({ color: "#6d5340" })
  );
  bottom.rotation.x = -Math.PI / 2;
  scene.add(bottom);

  water = new THREE.Mesh(
    new THREE.PlaneGeometry(SIZE * 0.998, SIZE * 0.998),
    new THREE.MeshLambertMaterial({ color: "#3aa7ad", transparent: true, opacity: 0.84 })
  );
  water.rotation.x = -Math.PI / 2;
  scene.add(water);

  lifeGroup = new THREE.Group();
  scene.add(lifeGroup);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(16, 40),
    new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.12 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -2.45;
  scene.add(shadow);

  resize();
  window.addEventListener("resize", resize);
}

function loop(t) {
  animateWeather(t);
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

async function boot() {
  setupUi();
  initThree();
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    dist = clamp(dist + ev.deltaY * 0.02, 16, 56);
    updateCamera();
  }, { passive: false });

  const loaded = await loadHash();
  if (!loaded) {
    undoStack.length = 0;
    await applyScene("ula");
    undoStack.length = 0;
  } else {
    syncControls();
    refreshAll();
  }
  syncHistory();
  if (window.innerWidth < 820) panel.hidden = true;
  statusEl.textContent = "اسحب للتحريك، أو اختر الفرشاة لنحت الأرض";
  setTimeout(() => { statusEl.hidden = true; }, 3200);
  requestAnimationFrame(loop);
}

boot().catch((err) => {
  statusEl.hidden = false;
  statusEl.textContent = "تعذر تشغيل المشهد. يلزم متصفح يدعم WebGL.";
  console.error(err);
});
