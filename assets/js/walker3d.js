/* YOLO try-on: a realistic model in a fashion studio, wearing the casual (hoodie + joggers) or formal (shirt +
   trousers) outfit and a pair of shoes.

   Models: /assets/models/walker/walker-{m,f}.glb, rebuilt by tools/tryon (MakeHuman CC0 body + MPFB rig, garments
   modelled as separate geometry around the standing body, skinned, with the body's morph targets transferred so
   clothes follow height and weight). The model stands: only the "Idle" clip (relaxed stance + breathing) plays.
   walker.json: per body, base height, the joint offsets each
   morph target needs and foot contact points.

   Shoes: /assets/models/shoes/manifest.json. "products" maps a catalogue slug (and optionally colourway slugs) to a
   real 3D model of that product. It is empty until scans exist, and the picker says so honestly. "studio" holds the
   plain placeholder shoes the model wears in the meantime; the UI labels them as not-for-sale studio samples.
   Each shoe is a rigid model set flat on the floor under its foot (heel lined up with the foot's heel, pointing
   along the foot), sized by the EU size chosen (independent of the body). The body is lifted by the shoe's sole so
   it stands in the shoe, and the bare foot/sock inside the shoe is not drawn. */

const V = "0.170.0";
const THREE_URL = `https://cdn.jsdelivr.net/npm/three@${V}/build/three.module.js`;
const ADDONS = `https://cdn.jsdelivr.net/npm/three@${V}/examples/jsm/`;
const BASE = "/assets/models/walker/";
const SHOES = "/assets/models/shoes/manifest.json";
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const isMobile = () => matchMedia("(max-width: 900px), (pointer: coarse)").matches;

const DEFAULTS = { f: { kg: 58, eu: 39 }, m: { kg: 72, eu: 42 } };
const COLOURS = {
  fleece: "#28282b", rib: "#232326", cord: "#2a2a2d", shirt: "#f3f2ee", button: "#e9e6df",
  trouser: "#aa9f8c", belt: "#2c1e15", sock: "#18181a"
};
const bn = (n) => n.replace(/[.\[\]:\/]/g, "");     // three.js strips these from node names
const outerMm = (eu) => (eu / 1.5) * 10 + 12;          // shoe outside length for an EU size (inside + 12 mm)

function el(tag, attrs = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of [].concat(kids)) if (k) e.append(k);
  return e;
}
function seg(label, options, value, onChange) {
  const box = el("div", { class: "walker-seg", role: "group", "aria-label": label });
  const btns = options.map(([v, t]) => {
    const b = el("button", { type: "button", "aria-pressed": String(v === value), "data-v": v, text: t });
    b.addEventListener("click", () => { btns.forEach((x) => x.setAttribute("aria-pressed", String(x === b))); onChange(v); });
    return b;
  });
  box.append(...btns);
  const row = el("div", { class: "walker-row" }, [el("span", { class: "walker-label", text: label }), box]);
  row.set = (v) => btns.forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.v === v)));
  return row;
}
function range(label, min, max, step, value, fmt, onInput) {
  const out = el("b", { text: fmt(value) });
  const inp = el("input", { type: "range", min, max, step, value, "aria-label": label });
  inp.addEventListener("input", () => { out.textContent = fmt(+inp.value); onInput(+inp.value); });
  const f = el("label", { class: "field walker-field" }, [el("span", {}, [label, out]), inp]);
  f.set = (v) => { inp.value = v; out.textContent = fmt(+v); };
  return f;
}

export function mountWalker(root, { products = [] } = {}) {
  // ------------------------------------------------------------------ UI
  const canvasBox = el("div", { class: "walker-stage" });
  const status = el("p", { class: "walker-status", text: "Loading the 3D model…" });
  const camBtns = el("div", { class: "walker-cam" });
  const viewBtn = (v, t) => { const b = el("button", { type: "button", class: "chip", text: t }); b.addEventListener("click", () => frameView(v)); return b; };
  const bSpin = el("button", { type: "button", class: "chip", text: "360°" });
  const bReset = el("button", { type: "button", class: "chip", text: "Reset" });
  camBtns.append(viewBtn("front", "Front"), viewBtn("side", "Side"), viewBtn("back", "Back"), viewBtn("shoes", "Shoes close-up"), bSpin, bReset);
  const shoeTag = el("p", { class: "walker-shoetag", hidden: true });
  canvasBox.append(status, shoeTag, camBtns);

  const st = { body: "m", outfit: "casual", heightCm: null, kg: null, eu: null, shoeKey: "studio", product: null, colour: null };
  const bodySeg = seg("Model", [["f", "Women"], ["m", "Men"]], st.body, (v) => { st.body = v; st.heightCm = null; st.kg = null; st.eu = null; showBody(); });
  const outfitSeg = seg("Outfit", [["casual", "Casual"], ["formal", "Formal"]], st.outfit, (v) => { st.outfit = v; applyOutfit(); refreshShoe(); });
  const hRange = range("Height", 150, 200, 1, 178, (v) => `${v} cm`, (v) => { st.heightCm = v; applyShape(); });
  const wRange = range("Weight", 40, 120, 1, 72, (v) => `${v} kg`, (v) => { st.kg = v; applyShape(); });
  const sizeSel = el("select", { class: "walker-size", "aria-label": "Shoe size (EU)" });
  for (let s = 36; s <= 46; s++) sizeSel.append(el("option", { value: s, text: `EU ${s}` }));
  sizeSel.addEventListener("change", () => { st.eu = +sizeSel.value; placeShoes(); });
  const shoeList = el("div", { class: "walker-shoes", role: "list" });
  const shoeNote = el("div", { class: "walker-shoenote" });
  const ui = el("div", { class: "walker-ui" }, [
    bodySeg, outfitSeg, hRange, wRange,
    el("div", { class: "walker-row" }, [el("label", { class: "walker-label", text: "Shoe size" }), sizeSel,
      el("p", { class: "fineprint", text: "Set separately from height and weight, the way you'd choose it in store." })]),
    el("div", { class: "walker-row walker-row-col" }, [el("span", { class: "walker-label", text: "Shoes" }), shoeList, shoeNote])
  ]);
  root.append(el("div", { class: "walker" }, [canvasBox, ui]));

  // ------------------------------------------------------------------ three
  let THREE, renderer, scene, camera, controls, clock, composer, floor, floorTex, contact, loaderP;
  let meta = {}, manifest = { products: {}, studio: {} };
  const bodies = {};
  let cur = null, camAnim = null, spin = null, started = false, visible = false;
  let shoe = null;            // { id, spec, objs: [Group L, Group R], sole }
  const mobile = isMobile();

  async function start() {
    if (started) return; started = true;
    try {
      const mods = await Promise.all([
        import(THREE_URL), import(ADDONS + "controls/OrbitControls.js"), import(ADDONS + "environments/RoomEnvironment.js"),
        import(ADDONS + "postprocessing/EffectComposer.js"), import(ADDONS + "postprocessing/RenderPass.js"),
        import(ADDONS + "postprocessing/OutputPass.js")
      ]);
      THREE = mods[0];
      const [, { OrbitControls }, { RoomEnvironment }, { EffectComposer }, { RenderPass }, { OutputPass }] = mods;
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NeutralToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      canvasBox.prepend(renderer.domElement);
      scene = new THREE.Scene();
      // seamless studio: a soft vertical gradient behind, a matte floor that fades into it
      scene.background = gradientTexture();
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
      scene.environmentIntensity = 0.8;
      const key = new THREE.DirectionalLight("#fff6ec", 2.8);              // large softbox, front-left, high
      key.position.set(1.6, 4.2, 3.2); key.castShadow = true;
      key.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048); key.shadow.radius = 8; key.shadow.bias = -0.0003; key.shadow.normalBias = 0.02;
      Object.assign(key.shadow.camera, { left: -1.2, right: 1.2, top: 2.2, bottom: -0.3, near: 1, far: 9 });
      scene.add(key, key.target);
      const fill = new THREE.DirectionalLight("#eef2ff", 0.55); fill.position.set(-3, 2.0, 2.0); scene.add(fill);
      const rim = new THREE.DirectionalLight("#ffffff", 1.6); rim.position.set(-1.5, 3.2, -3.5); scene.add(rim);
      scene.add(new THREE.HemisphereLight("#ffffff", "#d6d3cf", 0.35));
      // floor: very subtle concrete, fades out at the edges
      floorTex = concreteTexture(); floorTex.repeat.set(10, 10);
      floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.92, alphaMap: fadeTexture(), transparent: true, depthWrite: false }));
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.renderOrder = -2; scene.add(floor);
      const shadowCatch = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: 0.12, depthWrite: false }));
      shadowCatch.rotation.x = -Math.PI / 2; shadowCatch.position.y = 0.0005; shadowCatch.receiveShadow = true; shadowCatch.renderOrder = -1; scene.add(shadowCatch);
      contact = contactShadows();

      camera = new THREE.PerspectiveCamera(28, 1, 0.05, 40);
      controls = new OrbitControls(camera, renderer.domElement);
      Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 0.45, maxDistance: 7, maxPolarAngle: Math.PI * 0.497, zoomSpeed: 0.8, zoomToCursor: true, rotateSpeed: 0.8 });
      controls.addEventListener("start", () => { camAnim = null; spin = null; });
      // post: MSAA render target, ground-truth AO (desktop), tone mapping + sRGB output
      const rt = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
      composer = new EffectComposer(renderer, rt);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new OutputPass());
      clock = new THREE.Clock();
      new ResizeObserver(resize).observe(canvasBox); resize();
      shopLink(renderer.domElement);
      [meta, manifest] = await Promise.all([
        fetch(BASE + "walker.json").then((r) => r.json()).catch(() => ({})),
        fetch(SHOES, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
      ]);
      manifest.products ||= {}; manifest.studio ||= {};
      buildShoeList();
      await showBody();
      frameView("full", true);
      renderer.setAnimationLoop(tick);
      if (new URLSearchParams(location.search).has("qa")) window.__walkerTest = qa;
    } catch (e) {
      console.warn("Walker failed to start", e);
      status.textContent = "The 3D model couldn't load on this device."; status.hidden = false;
    }
  }

  function resize() {
    if (!renderer) return;
    const w = canvasBox.clientWidth, h = canvasBox.clientHeight;
    renderer.setSize(w, h, false); composer.setSize(w, h);
    camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- studio textures
  function canvasTex(w, h, draw, srgb = true) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  function gradientTexture() {
    return canvasTex(8, 256, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, "#f2f1ef"); grd.addColorStop(0.62, "#e7e6e3"); grd.addColorStop(1, "#dcdad6");
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
    });
  }
  function concreteTexture() {
    const t = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = "#dedcd8"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const a = Math.random() * 0.035; g.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2); }
      for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.02})`; g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 8 + Math.random() * 40, 0, 7); g.fill(); }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
  }
  function fadeTexture() {
    return canvasTex(256, 256, (g, w, h) => {
      const grd = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
      grd.addColorStop(0, "#fff"); grd.addColorStop(0.35, "#fff"); grd.addColorStop(1, "#000");
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
    }, false);
  }
  function ribNormal() {
    const t = canvasTex(64, 8, (g, w, h) => {
      const img = g.createImageData(w, h);
      for (let x = 0; x < w; x++) {
        const s = Math.sin((x / w) * Math.PI * 2 * 8);             // 8 ribs across
        const nx = -Math.cos((x / w) * Math.PI * 2 * 8) * 0.55 * Math.sign(s || 1) * Math.abs(s) ** 0.3;
        for (let y = 0; y < h; y++) { const i = (y * w + x) * 4; img.data[i] = 128 + nx * 127; img.data[i + 1] = 128; img.data[i + 2] = 255; img.data[i + 3] = 255; }
      }
      g.putImageData(img, 0, 0);
    }, false);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  function grainNormal() {         // fine leather grain for the studio shoes
    const t = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "rgb(128,128,255)"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 5000; i++) {
        const x = Math.random() * w, y = Math.random() * h, r = 0.6 + Math.random() * 1.8;
        g.fillStyle = `rgba(${100 + Math.random() * 56},${100 + Math.random() * 56},255,0.5)`; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      }
    }, false);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }

  // Contact shadows: a tight, dark core under each shoe (or bare foot), plus a broad pool of occlusion under the figure.
  function contactShadows() {
    const blob = (inner, outer, a) => canvasTex(128, 128, (g) => {
      const grd = g.createRadialGradient(64, 64, inner, 64, 64, outer);
      grd.addColorStop(0, `rgba(0,0,0,${a})`); grd.addColorStop(0.5, `rgba(0,0,0,${a * 0.45})`); grd.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    }, false);
    const mk = (t, w, h, o) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, opacity: o, toneMapped: false }));
      m.renderOrder = 0; scene.add(m); return m;
    };
    const pool = mk(blob(6, 62, 0.5), 1.0, 0.75, 0.55);
    pool.position.y = 0.0012;
    const feetT = blob(10, 60, 0.95);
    const feet = [mk(feetT, 0.16, 0.36, 0.85), mk(feetT, 0.16, 0.36, 0.85)];
    const v = new THREE.Vector3(), v2 = new THREE.Vector3();
    return {
      update() {
        if (!cur) return;
        ["L", "R"].forEach((sd, i) => {
          const fr = shoe?.objs[i]?.userData.world;
          if (fr) {                       // shoe on: sit the shadow under the sole, full strength
            const m = feet[i]; m.position.set(fr.cx, 0.0015 + i * 0.0002, fr.cz); m.rotation.y = fr.yaw;
            m.scale.set(1.05, 1, fr.len / 0.3); m.material.opacity = 0.9; return;
          }
          const f = cur.bones[bn(`foot.${sd}`)], toe = cur.bones[bn(`toe1-1.${sd}`)]; if (!f || !toe) return;
          f.getWorldPosition(v); toe.getWorldPosition(v2);
          const lift = Math.max(0, Math.min(v.y, v2.y) - 0.09 * cur.root.scale.y - cur.root.position.y * 0.3);
          const m = feet[i], cx = (v.x + v2.x) / 2, cz = (v.z + v2.z) / 2 + (v2.z - v.z) * 0.15;
          m.position.set(cx, 0.0015 + i * 0.0002, cz);
          m.rotation.y = Math.atan2(v2.x - v.x, v2.z - v.z);
          const k = clamp(1 - lift / 0.12, 0, 1);
          m.material.opacity = 0.85 * k * k; m.scale.setScalar(1 + lift * 3);
        });
        const r = cur.bones.root; if (r) { r.getWorldPosition(v); pool.position.x = v.x; pool.position.z = v.z + 0.03; }
      }
    };
  }

  // ---------------------------------------------------------------- loading
  async function loader() {
    loaderP ||= (async () => {
      const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import(ADDONS + "loaders/GLTFLoader.js"), import(ADDONS + "libs/meshopt_decoder.module.js")]);
      const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder); return l;
    })();
    return loaderP;
  }
  const texCache = new Map();
  const tex = (file, srgb = false) => {
    if (!texCache.has(file)) { const t = new THREE.TextureLoader().load(BASE + file); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; texCache.set(file, t); }
    return texCache.get(file);
  };
  let RIB = null;
  // garments' UVs are in metres, so a texture's repeat is simply 1 / (metres it covers)
  function fabric(m, { color, file, tile, nscale, rough, sheen = 0, sheenRough = 0.8, sheenColor = "#3a3a3c" }) {
    const p = new THREE.MeshPhysicalMaterial({ name: m.name, color, roughness: rough, metalness: 0, side: THREE.DoubleSide });
    if (file) { const t = (file === "rib" ? (RIB ||= ribNormal()) : tex(file)).clone(); t.needsUpdate = true; t.repeat.set(1 / tile, 1 / tile); p.normalMap = t; p.normalScale.set(nscale, nscale); }
    if (sheen) { p.sheen = sheen; p.sheenRoughness = sheenRough; p.sheenColor.set(sheenColor); }
    p.specularIntensity = 0.35;
    return p;
  }
  function dress(o) {
    const m = o.material, n = m.name || "";
    if (/^YOLO_Skin/.test(n)) {
      const p = new THREE.MeshPhysicalMaterial({ name: n, map: m.map, roughness: 0.5, specularIntensity: 0.42, sheen: 0.35, sheenRoughness: 0.55, sheenColor: new THREE.Color("#c98c76") });
      skinWrap(p); return p;
    }
    if (/^YOLO_Eyes/.test(n)) { m.roughness = 0.06; m.alphaTest = 0.5; m.transparent = false; return m; }
    if (/^YOLO_(Hair|Brows|Lashes)/.test(n)) {
      m.alphaTest = /Hair/.test(n) ? 0.42 : 0.3; m.transparent = false; m.depthWrite = true; m.side = THREE.DoubleSide; m.roughness = 0.55;
      if (!mobile) m.alphaToCoverage = true;
      return m;
    }
    if (n === "YOLO_Hoodie" || n === "YOLO_Fleece") return fabric(m, { color: COLOURS.fleece, file: "fleece-normal.webp", tile: 0.06, nscale: 0.8, rough: 0.9, sheen: 0.9, sheenRough: 0.7, sheenColor: "#6b6b72" });
    if (n === "YOLO_Rib") return fabric(m, { color: COLOURS.rib, file: "rib", tile: 0.022, nscale: 1.0, rough: 0.88, sheen: 0.8, sheenRough: 0.6, sheenColor: "#5f5f66" });
    if (n === "YOLO_Cord") return fabric(m, { color: COLOURS.cord, rough: 0.8, sheen: 0.4 });
    if (n === "YOLO_Shirt") return fabric(m, { color: COLOURS.shirt, file: "weave-normal.webp", tile: 0.018, nscale: 0.35, rough: 0.78, sheen: 0.35, sheenColor: "#ffffff" });
    if (n === "YOLO_Button") return new THREE.MeshPhysicalMaterial({ color: COLOURS.button, roughness: 0.3, clearcoat: 0.5 });
    if (n === "YOLO_Trouser") return fabric(m, { color: COLOURS.trouser, file: "twill-normal.webp", tile: 0.03, nscale: 0.45, rough: 0.86, sheen: 0.2, sheenColor: "#d8cfbd" });
    if (n === "YOLO_Belt") return new THREE.MeshPhysicalMaterial({ color: COLOURS.belt, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 });
    if (n === "YOLO_Sock") return fabric(m, { color: COLOURS.sock, file: "jersey-normal.webp", tile: 0.03, nscale: 0.5, rough: 0.95, sheen: 0.4 });
    if (n === "YOLO_Print") { m.transparent = true; m.alphaTest = 0.25; m.depthWrite = false; m.roughness = 0.75; m.polygonOffset = true; m.polygonOffsetFactor = -2; return m; }
    return m;
  }
  // baked ambient occlusion (vertex colour from Blender), applied like an AO map: it attenuates ambient + environment
  // light fully and direct light a little, so creases, armpits and cuff stacks read without dirtying the albedo
  function addAO(mat, k) {
    mat.vertexColors = true;
    const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.onBeforeCompile = (sh, r) => {
      prev?.call(mat, sh, r);
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <color_fragment>", `float vAO = mix(1.0, vColor.r, ${k.toFixed(2)}); diffuseColor.rgb *= mix(1.0, vAO, 0.45);`)
        .replace("#include <aomap_fragment>", "#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= vAO; reflectedLight.indirectSpecular *= vAO; reflectedLight.directDiffuse *= mix(1.0, vAO, 0.35);");
    };
    mat.customProgramCacheKey = () => (prevKey ? prevKey() : "") + "-ao" + k;
    mat.needsUpdate = true;
  }
  // a little light wraps round the terminator in warm red: cheap stand-in for skin's subsurface scattering
  function skinWrap(p) {
    p.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace("#include <lights_fragment_end>",
        "#include <lights_fragment_end>\n reflectedLight.indirectDiffuse += vec3(0.10, 0.035, 0.02) * diffuseColor.rgb * (1.0 - saturate(dot(normal, normalize(vViewPosition))));");
    };
    p.customProgramCacheKey = () => "yolo-skin";
  }

  async function loadBody(b) {
    if (bodies[b]) return bodies[b];
    const gltf = await (await loader()).loadAsync(BASE + `walker-${b}.glb`);
    const group = new THREE.Group(); group.add(gltf.scene);
    const rec = { root: group, scene: gltf.scene, meshes: [], parts: [], hoodie: [], bones: {}, rest: {}, meta: meta[b.toUpperCase()] || {} };
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
        o.material = dress(o);
        if (o.geometry.attributes.color) {
          const n = o.material.name || "";
          addAO(o.material, /Skin/.test(n) ? 0.55 : /Hair/.test(n) ? 0.6 : 0.9);
        }
        if (/^(Hoodie|HoodieRib|Drawcords|ChestPrint)/.test(o.name)) rec.hoodie.push(o);
        if (o.isSkinnedMesh) rec.meshes.push(o);
        if (/Print/.test(o.material.name)) o.castShadow = false;
      }
      if (o.userData?.yolo_outfit) rec.parts.push(o);
      if (o.isBone) { rec.bones[o.name] = o; rec.rest[o.name] = { p: o.position.clone(), q: o.quaternion.clone() }; }
    });
    rec.skel = rec.meshes[0].skeleton;
    // Rest frames. The GLB is meshopt-quantised: each mesh's inverse bind matrices carry its dequantisation, so a
    // re-bind must be relative to them (B' = W'^-1 W0 B0), never recomputed from scratch.
    gltf.scene.updateMatrixWorld(true);
    rec.W0 = new Map(); rec.armRot = {};
    for (const b of Object.values(rec.bones)) {
      rec.W0.set(b, b.matrixWorld.clone());
      const q = new THREE.Quaternion(); b.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3()); rec.armRot[b.name] = q;
    }
    rec.B0 = new Map(rec.meshes.map((m) => [m, m.skeleton.boneInverses.map((x) => x.clone())]));
    // clips: rotations only (+ the root's translation), so bones can be lengthened by the body morphs
    rec.mixer = new THREE.AnimationMixer(gltf.scene);
    const clean = (c) => { c.tracks = c.tracks.filter((t) => t.name.endsWith(".quaternion") || t.name === "root.position"); return c; };
    const clip = (re) => gltf.animations.find((a) => re.test(a.name));
    rec.idle = rec.mixer.clipAction(clean(clip(/idle/i)));
    rec.idle.play();
    // joint names in walker.json are Blender's ("foot.L"); three.js names the bones "footL"
    const mj = {};
    for (const [k, d] of Object.entries(rec.meta.morph_joints || {})) { mj[k] = {}; for (const [n, v] of Object.entries(d)) mj[k][bn(n)] = v; }
    rec.meta = { ...rec.meta, morph_joints: mj };
    bodies[b] = rec; return rec;
  }

  async function showBody() {
    status.textContent = "Loading the 3D model…"; status.hidden = false;
    const rec = await loadBody(st.body);
    if (cur && cur !== rec) scene.remove(cur.root);
    cur = rec; scene.add(rec.root);
    st.heightCm ??= Math.round((rec.meta.height_m || 1.7) * 100); st.kg ??= DEFAULTS[st.body].kg;
    st.eu ??= DEFAULTS[st.body].eu;
    hRange.set(st.heightCm); wRange.set(st.kg); sizeSel.value = st.eu;
    applyOutfit(); applyShape(); await refreshShoe();
    status.hidden = true;
  }

  function applyOutfit() {
    if (!cur) return;
    for (const p of cur.parts) { const o = p.userData.yolo_outfit; p.visible = o === "both" || o === st.outfit; }
  }

  // ---------------------------------------------------------------- body shape
  // Height and weight drive MakeHuman's own morph targets (proportions change: legs lengthen more than the torso,
  // weight goes to the waist, hips, thighs and upper arms, not a stretched mesh). The skeleton follows: every joint
  // moves by the offset the morph gives it, and the skin is re-bound, so knees and elbows still bend in the right place.
  function morphWeights() {
    const M = cur.meta, H = st.heightCm / 100, h0 = M.height_m, hs = M.heights;
    const w = { height_lo: 0, height_hi: 0, weight_lo: 0, weight_hi: 0, muscle_hi: 0 };
    let scale = 1;
    if (H >= h0) { const k = (H - h0) / (hs.height_hi - h0); w.height_hi = clamp(k, 0, 0.45); scale = H / (h0 + w.height_hi * (hs.height_hi - h0)); }
    else { const k = (h0 - H) / (h0 - hs.height_lo); w.height_lo = clamp(k, 0, 0.7); scale = H / (h0 - w.height_lo * (h0 - hs.height_lo)); }
    const bmi = st.kg / (H * H), ref = st.body === "f" ? 21 : 22.5;
    if (bmi >= ref) w.weight_hi = clamp((bmi - ref) / 11, 0, 1.25); else w.weight_lo = clamp((ref - bmi) / 5, 0, 1);
    return { w, scale };
  }
  function applyShape() {
    if (!cur) return;
    const { w, scale } = morphWeights();
    cur.morph = w; cur.scale = scale;
    for (const m of cur.meshes) {
      const d = m.morphTargetDictionary; if (!d) continue;
      for (const [k, v] of Object.entries(w)) if (k in d) m.morphTargetInfluences[d[k]] = v;
    }
    // joints
    const J = cur.meta.morph_joints || {}, delta = {};
    for (const name of Object.keys(cur.bones)) {
      const dv = new THREE.Vector3();
      for (const [k, v] of Object.entries(w)) if (v && J[k]?.[name]) dv.addScaledVector(new THREE.Vector3(...J[k][name]), v);
      delta[name] = dv;
    }
    cur.rootDelta = new THREE.Vector3();
    for (const [name, b] of Object.entries(cur.bones)) {
      const r = cur.rest[name], p = b.parent?.isBone ? b.parent.name : null;
      const d = delta[name].clone(); if (p) d.sub(delta[p]);
      const local = p ? d.applyQuaternion(cur.armRot[p].clone().invert()) : d;
      b.position.copy(r.p).add(local);
      b.userData.restPos = b.position.clone();
      if (!p) cur.rootDelta.copy(local);
    }
    rebind();
    cur.root.scale.setScalar(scale);
    placeShoes();
  }
  // re-bind the skin to the reshaped skeleton (in the rest pose, with the outer group at identity)
  function rebind() {
    const s = cur.root.scale.x, y = cur.root.position.y;
    cur.root.scale.setScalar(1); cur.root.position.y = 0;
    for (const [n, b] of Object.entries(cur.bones)) { b.quaternion.copy(cur.rest[n].q); b.position.copy(b.userData.restPos || cur.rest[n].p); }
    cur.root.updateMatrixWorld(true);
    const corr = new Map();
    for (const b of Object.values(cur.bones)) corr.set(b, b.matrixWorld.clone().invert().multiply(cur.W0.get(b)));
    for (const m of cur.meshes) {
      const B0 = cur.B0.get(m);
      m.skeleton.bones.forEach((b, i) => m.skeleton.boneInverses[i].copy(corr.get(b)).multiply(B0[i]));
    }
    // heel and toe tip of each foot in its foot bone's own space (after the body morph), so the shoes can follow them
    cur.footPts = {};
    for (const sd of ["L", "R"]) {
      const fb = cur.bones[bn(`foot.${sd}`)], inv = fb.matrixWorld.clone().invert(), F = cur.meta.foot[sd];
      const d = new THREE.Vector3();
      for (const [k, v] of Object.entries(cur.morph || {})) { const j = cur.meta.morph_joints?.[k]?.[fb.name]; if (v && j) d.addScaledVector(new THREE.Vector3(...j), v); }
      cur.footPts[sd] = { bone: fb, heel: new THREE.Vector3(...F.heel).add(d).applyMatrix4(inv), tip: new THREE.Vector3(...F.tip).add(d).applyMatrix4(inv) };
    }
    cur.root.scale.setScalar(s); cur.root.position.y = y;
    cur.mixer.update(0);
  }

  // ---------------------------------------------------------------- shoes
  function buildShoeList() {
    shoeList.replaceChildren();
    const studioBtn = el("button", { type: "button", class: "walker-shoe walker-shoe-studio", "aria-pressed": "true", title: "Studio sample (not for sale)" },
      [el("span", { text: "Studio sample" })]);
    studioBtn.addEventListener("click", () => selectShoe({ key: "studio" }, studioBtn));
    shoeList.append(studioBtn);
    for (const p of products) {
      const has = manifest.products[p.slug];
      const img = p.cutout || p.images?.[0] || "";
      const b = el("button", { type: "button", class: "walker-shoe", "aria-pressed": "false", title: p.name, "data-slug": p.slug },
        [el("img", { src: img, alt: p.name, loading: "lazy", class: "photo" }), has ? null : el("span", { class: "walker-shoe-badge", text: "Stand-in" })]);
      b.addEventListener("click", () => selectShoe({ key: "product", p }, b));
      shoeList.append(b);
    }
    noteShoe();
  }
  // what the model is wearing, said plainly: a real 3D model, or the nearest stand-in shape in the product's colour
  function noteShoe() {
    const p = st.product;
    if (!p) {
      shoeNote.replaceChildren(el("p", { class: "fineprint", text: "Pick one of our shoes to put it on the model. The studio sample is a plain shoe that isn't for sale." }));
      return;
    }
    const real = !!manifest.products[p.slug], kids = [];
    if (p.colourways?.length > 1) {
      const row = el("div", { class: "walker-colours", role: "group", "aria-label": `${p.name} colour` });
      for (const c of p.colourways) {
        const b = el("button", { type: "button", class: "walker-colour", "aria-pressed": String(c.slug === st.colour?.slug), title: c.name },
          [el("span", { class: "swatch", style: `background:${c.hex}` }), el("span", { text: c.name })]);
        b.addEventListener("click", () => { st.colour = c; noteShoe(); refreshShoe(); });
        row.append(b);
      }
      kids.push(row);
    }
    kids.push(el("p", { class: "walker-pending" }, real
      ? [el("b", { text: p.name }), st.colour ? ` in ${st.colour.name}.` : "."]
      : [el("b", { text: p.name }), st.colour ? ` in ${st.colour.name}. ` : ". ",
         "This style hasn't been 3D scanned yet, so the model wears a similar shape in its colour. Check the photos for the exact design."]));
    kids.push(el("a", { class: "btn walker-pending-link", href: `/product?m=${encodeURIComponent(p.slug)}${st.colour ? `&c=${encodeURIComponent(st.colour.slug)}` : ""}`, text: `View ${p.name}` }));
    shoeNote.replaceChildren(...kids);
  }
  async function selectShoe(sel, btn) {
    shoeList.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === btn)));
    if (sel.key === "product") { st.product = sel.p; st.shoeKey = "product"; st.colour = sel.p.colourways?.[0] || null; }
    else { st.product = null; st.shoeKey = "studio"; st.colour = null; }
    noteShoe();
    await refreshShoe();
    if (sel.key === "product" && camera) frameView("shoes");
  }
  // nearest stand-in shape for a style with no 3D model yet
  const standInShape = (cat) => (cat === "sneakers" ? "sneaker" : "derby");
  function currentShoeSpec() {
    const p = st.shoeKey === "product" ? st.product : null;
    if (p) {
      const c = st.colour, m = manifest.products[p.slug];
      if (m) return { ...m, id: `${p.slug}-${c?.slug || ""}`, label: p.name + (c ? ` · ${c.name}` : ""), file: (c && m.colours?.[c.slug]) || m.file, studio: false };
      const base = manifest.studio[standInShape(p.category)];
      if (!base) return null;
      return { ...base, id: `${p.slug}-${c?.slug || ""}-standin`, label: `${p.name}${c ? ` · ${c.name}` : ""} · stand-in shape`, studio: false, standin: true,
        tint: c?.hex || null, patent: /patent/i.test(c?.name || ""), noLaces: p.category === "loafers" };
    }
    const k = st.outfit === "formal" ? "derby" : "sneaker";
    const m = manifest.studio[k]; return m ? { id: "studio-" + k, ...m, studio: true } : null;
  }
  const shoeCache = new Map();
  async function refreshShoe() {
    if (!cur) return;
    const spec = currentShoeSpec();
    if (!spec) { clearShoes(); return; }
    if (shoe && shoe.id === spec.id && shoe.body === cur) { placeShoes(); return; }
    if (!shoeCache.has(spec.file)) shoeCache.set(spec.file, (await loader()).loadAsync(spec.file).then((g) => g.scene));
    let src;
    try { src = await shoeCache.get(spec.file); } catch (e) { shoeNote.replaceChildren(el("p", { class: "fineprint", text: "That shoe's 3D model didn't load. Please try again." })); return; }
    clearShoes();
    shoe = { id: spec.id, spec, src, body: cur, objs: [] };
    buildShoeMeshes();
    placeShoes();
    shoeTag.hidden = false;
    shoeTag.textContent = spec.studio ? `${spec.label} · studio sample, not a YOLO product` : spec.label;
  }
  function clearShoes() {
    for (const o of shoe?.objs || []) o.parent?.remove(o);
    shoe = null; shoeTag.hidden = true;
    if (cur) cur.root.position.y = 0;
    setFootHide(null);
  }
  // one rigid shoe per foot (the left one is the right model mirrored), added to the scene, not to the body
  function buildShoeMeshes() {
    const leatherN = grainNormal(); leatherN.repeat.set(60, 60);
    for (const sd of ["L", "R"]) {
      const holder = new THREE.Group(); holder.userData.side = sd; holder.matrixAutoUpdate = false;
      shoe.src.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.clone(); o.updateWorldMatrix(true, false); g.applyMatrix4(o.matrixWorld);
        if (shoe.spec.noLaces && /Lace|Eyelet/.test(o.name)) return;      // loafers: no laces
        const mats = [].concat(o.material).map((m0) => {
          const m = m0.clone();
          if ((shoe.spec.studio || shoe.spec.standin) && /Upper|Collar/.test(m.name)) { m.normalMap = leatherN; m.normalScale.set(0.25, 0.25); }
          if (shoe.spec.tint) tintShoe(m, shoe.spec);
          return m;
        });
        const mesh = new THREE.Mesh(g, mats.length === 1 ? mats[0] : mats);
        mesh.castShadow = true; mesh.receiveShadow = true;
        holder.add(mesh);
      });
      shoe.objs.push(holder);
    }
    for (const h of shoe.objs) scene.add(h);
  }
  // stand-in colour: upper, collar and laces take the colourway; patent is glossy, other leather satin
  function tintShoe(m, spec) {
    const col = new THREE.Color(spec.tint);
    if (/Upper|Collar|Lace|Eyelet/.test(m.name)) {
      m.color.copy(col); if (/Lace|Eyelet/.test(m.name)) m.color.multiplyScalar(0.8);
      m.roughness = spec.patent ? 0.14 : 0.42;
      if ("clearcoat" in m) { m.clearcoat = spec.patent ? 1 : 0.25; m.clearcoatRoughness = spec.patent ? 0.05 : 0.4; }
      if ("sheen" in m) m.sheen = 0;
    } else if (/Sole|Heel/.test(m.name) && !/sneaker/.test(spec.file)) {   // sneakers keep their white sole
      m.color.set(col.getHSL({}).l < 0.25 ? "#16120f" : "#2a1d14");
    }
  }
  // sizing + how far the shoe lifts the wearer; the per-frame placement is in followFeet()
  function placeShoes() {
    if (!cur || !shoe) return;
    const spec = shoe.spec;
    shoe.size = outerMm(st.eu) / outerMm(spec.size_eu || 42);
    if (spec.sole_mm) shoe.sole = spec.sole_mm / 1000;
    else {
      const bb = new THREE.Box3(); shoe.src.traverse((o) => { if (o.isMesh && /Sole/.test([].concat(o.material)[0].name)) bb.expandByObject(o); });
      shoe.sole = bb.isEmpty() ? 0.025 : (bb.max.y - bb.min.y) * 0.62;
    }
    cur.root.position.y = shoe.sole * shoe.size;
    setFootHide(shoe.objs);
    followFeet();
  }
  // each frame: flat on the floor, heel 8 mm behind the foot's heel, pointing along the foot
  let _h, _t, _q, _up;
  function followFeet() {
    if (!cur || !shoe || !cur.footPts) return;
    if (!_h) { _h = new THREE.Vector3(); _t = new THREE.Vector3(); _q = new THREE.Quaternion(); _up = new THREE.Vector3(0, 1, 0); }
    cur.root.updateMatrixWorld(true);
    const sz = shoe.size, len = ((shoe.spec.length_mm || 290) / 1000) * sz;
    for (const holder of shoe.objs) {
      const sd = holder.userData.side, P = cur.footPts[sd];
      _h.copy(P.heel).applyMatrix4(P.bone.matrixWorld); _t.copy(P.tip).applyMatrix4(P.bone.matrixWorld);
      const dx = _t.x - _h.x, dz = _t.z - _h.z, n = Math.hypot(dx, dz) || 1, yaw = Math.atan2(dx, dz);
      const x = _h.x - (dx / n) * 0.008, z = _h.z - (dz / n) * 0.008;
      const mirror = (shoe.spec.side || "right") === (sd === "L" ? "left" : "right") ? 1 : -1;
      holder.matrix.compose(_t.set(x, 0, z), _q.setFromAxisAngle(_up, yaw), new THREE.Vector3(sz * mirror, sz, sz));
      holder.matrixWorldNeedsUpdate = true; holder.updateMatrixWorld(true);
      holder.userData.world = { yaw, len, cx: x + (dx / n) * len * 0.5, cz: z + (dz / n) * len * 0.5 };
    }
    updateFootHide();
  }
  // inside a shoe, the sock/skin is never drawn (it could otherwise poke through the leather at the sides)
  const hideU = { uShoeOn: { value: 0 } };
  function setFootHide(objs) {
    if (!cur) return;
    hideU.uShoeOn.value = objs ? 1 : 0;
    if (!objs) return;
    for (const m of cur.meshes) {
      const mat = m.material; if (!/Skin|Sock/.test(mat.name) || mat.userData.hideHooked) continue;
      mat.userData.hideHooked = true;
      // men's model: the sock's loose top would flare out over the collar (the women's sock is the ankle, so keep it)
      const extra = /Sock/.test(mat.name) && cur === bodies.m ? 0.035 : 0;
      const prev = mat.onBeforeCompile;
      mat.onBeforeCompile = (sh, r) => {
        prev?.call(mat, sh, r);
        sh.uniforms.uShoeA = hideU.uShoeA ||= { value: new THREE.Matrix4() };
        sh.uniforms.uShoeB = hideU.uShoeB ||= { value: new THREE.Matrix4() };
        sh.uniforms.uShoeOn = hideU.uShoeOn;
        sh.uniforms.uShoeBox = hideU.uShoeBox ||= { value: new THREE.Vector3(0.05, 0.062, 0.3) };
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
          .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWPos; uniform mat4 uShoeA; uniform mat4 uShoeB; uniform float uShoeOn; uniform vec3 uShoeBox;\nbool inShoe(mat4 M){ vec3 p = (M * vec4(vWPos,1.0)).xyz; float lim = p.z > uShoeBox.z * 0.43 ? 0.16 : uShoeBox.y + " + extra.toFixed(3) + "; return abs(p.x) < uShoeBox.x && p.y < lim && p.z > -0.10 && p.z < uShoeBox.z; }")
          .replace("void main() {", "void main() {\n if (uShoeOn > 0.5 && (inShoe(uShoeA) || inShoe(uShoeB))) discard;");
      };
      mat.customProgramCacheKey = () => (mat.name + "-shoehide" + extra);
      mat.needsUpdate = true;
    }
  }
  // shoe-space test box (shoe model units): everything below the collar line, inside the shoe or poking through it
  function updateFootHide() {
    if (!shoe || !hideU.uShoeA) return;
    shoe.objs.forEach((h, i) => (i ? hideU.uShoeB : hideU.uShoeA).value.copy(h.matrixWorld).invert());
    hideU.uShoeBox.value.set(0.09, (shoe.spec.collar_mm || 60) / 1000, (shoe.spec.length_mm || 290) / 1000 + 0.03);
  }

  // ---------------------------------------------------------------- "Shop this hoodie"
  const SHOP_URL = "https://chitrakathaproduction.com/shop/";
  function shopLink(cv) {
    const tag = el("a", { class: "walker-shop", href: SHOP_URL, target: "_blank", rel: "noopener", text: "Shop this hoodie" });
    tag.append(el("span", { class: "walker-shop-arrow", text: "→" })); tag.hidden = true;
    canvasBox.append(tag);
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let pending = null, down = null, hideT = 0;
    const shown = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
    function hit(e) {
      const meshes = (cur?.hoodie || []).filter(shown);
      if (!meshes.length) return false;
      const r = cv.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const first = ray.intersectObject(cur.root, true).find((h) => shown(h.object));
      return !!first && meshes.includes(first.object);
    }
    function place(e, on) {
      const r = canvasBox.getBoundingClientRect();
      cv.style.cursor = on ? "pointer" : "";
      if (on) {
        clearTimeout(hideT); tag.hidden = false;
        const x = Math.min(e.clientX - r.left + 14, r.width - tag.offsetWidth - 8), y = Math.max(e.clientY - r.top - tag.offsetHeight - 10, 8);
        tag.style.transform = `translate(${x}px, ${y}px)`;
      } else if (e.pointerType !== "touch") tag.hidden = true;
    }
    cv.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || e.buttons || pending) return;
      pending = requestAnimationFrame(() => { pending = null; place(e, hit(e)); });
    });
    cv.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") { tag.hidden = true; cv.style.cursor = ""; } });
    cv.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
    cv.addEventListener("pointerup", (e) => {
      const tap = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && e.timeStamp - down.t < 700; down = null;
      if (!tap) return;
      const on = hit(e);
      if (e.pointerType === "touch") { place(e, on); clearTimeout(hideT); if (on) hideT = setTimeout(() => { tag.hidden = true; }, 4000); else tag.hidden = true; }
      else if (on) window.open(SHOP_URL, "_blank", "noopener");
    });
  }

  // ---------------------------------------------------------------- camera
  function views() {
    const s = cur ? cur.root.scale.y : 1, H = (st.heightCm || 175) / 100;
    const fit = (h) => (h * 1.3) / (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.min(1, camera.aspect * 1.2);
    const d = fit(H);
    const at = (az, el = 0.05) => ({ target: [0, H * 0.54, 0], az, el, r: d });
    return {
      full: at(0.55), front: at(0), side: at(Math.PI / 2), back: at(Math.PI),
      // product-photo angle on the shoes: low, three-quarter from the front-outside, both shoes in frame
      shoes: { target: [0.0, 0.07, 0.07], az: 0.62, el: 0.16, r: 0.95 / Math.min(1, camera.aspect * 1.25) }
    };
  }
  const sph = () => {
    const off = camera.position.clone().sub(controls.target);
    return { r: off.length(), az: Math.atan2(off.x, off.z), el: Math.asin(clamp(off.y / Math.max(1e-6, off.length()), -1, 1)) };
  };
  function setCam(t, az, el, r) {
    controls.target.copy(t);
    camera.position.set(t.x + Math.sin(az) * Math.cos(el) * r, t.y + Math.sin(el) * r, t.z + Math.cos(az) * Math.cos(el) * r);
  }
  // transitions orbit around the model (spherical interpolation), never cut through it
  function frameView(name, instant) {
    if (!camera) return;
    spin = null;
    const v = views()[name], t = new THREE.Vector3(...v.target);
    if (instant) { setCam(t, v.az, v.el, v.r); controls.update(); return; }
    const a = sph(); let daz = v.az - a.az; daz = Math.atan2(Math.sin(daz), Math.cos(daz));
    camAnim = { t0: performance.now(), dur: 900, from: { t: controls.target.clone(), ...a }, to: { t, az: a.az + daz, el: v.el, r: v.r } };
  }
  bSpin.addEventListener("click", () => { camAnim = null; const a = sph(); spin = { t0: performance.now(), az0: a.az, el: a.el, r: a.r, t: controls.target.clone() }; });
  bReset.addEventListener("click", () => {
    if (!cur) return;
    st.heightCm = Math.round((cur.meta.height_m || 1.7) * 100); st.kg = DEFAULTS[st.body].kg; st.eu = DEFAULTS[st.body].eu;
    hRange.set(st.heightCm); wRange.set(st.kg); sizeSel.value = st.eu; applyShape();
    frameView("full");
  });

  // ---------------------------------------------------------------- loop
  function tick() {
    if (!visible) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    if (cur) {
      cur.mixer.update(dt);
      const r = cur.bones.root; if (r && cur.rootDelta) r.position.add(cur.rootDelta);
      cur.root.updateMatrixWorld(true);
      followFeet();
    }
    if (camAnim) {
      const t = clamp((performance.now() - camAnim.t0) / camAnim.dur, 0, 1), e = ease(t), f = camAnim.from, o = camAnim.to;
      setCam(f.t.clone().lerp(o.t, e), lerp(f.az, o.az, e), lerp(f.el, o.el, e), lerp(f.r, o.r, e));
      if (t >= 1) camAnim = null;
    }
    if (spin) {
      const t = clamp((performance.now() - spin.t0) / 6000, 0, 1);
      setCam(spin.t, spin.az0 + ease(t) * Math.PI * 2, spin.el, spin.r);
      if (t >= 1) spin = null;
    }
    controls.update();
    contact.update();
    composer.render();
  }

  // deterministic hooks for visual QA (only with ?qa in the URL)
  async function qa(a) {
    if (a.body && a.body !== st.body) { bodySeg.set(a.body); st.body = a.body; st.heightCm = null; st.kg = null; st.eu = null; await showBody(); }
    if (a.outfit) { st.outfit = a.outfit; outfitSeg.set(a.outfit); applyOutfit(); await refreshShoe(); }
    if (a.h) { st.heightCm = a.h; hRange.set(a.h); }
    if (a.kg) { st.kg = a.kg; wRange.set(a.kg); }
    if (a.eu) { st.eu = a.eu; sizeSel.value = a.eu; }
    if (a.h || a.kg || a.eu) applyShape();
    if (a.time != null) cur.idle.time = a.time;
    if (a.view) frameView(a.view, true);
    if (a.cam) { setCam(new THREE.Vector3(...a.cam.target), a.cam.az, a.cam.el, a.cam.r); }
    if (a.noshoe) clearShoes();
    if (a.noshadow) renderer.shadowMap.enabled = false, scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
    if (a.pickProduct) { const b = shoeList.querySelectorAll(".walker-shoe")[a.pickProduct]; b?.click(); }
    cur.mixer.update(0); followFeet(); controls.update();
    if (a.dbg) {
      cur.root.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(cur.root, true);
      const r = cur.bones.root, h = cur.bones.head;
      const wp = (b) => b.getWorldPosition(new THREE.Vector3()).toArray().map((x) => +x.toFixed(3));
      return { bb: [bb.min.toArray().map((x) => +x.toFixed(3)), bb.max.toArray().map((x) => +x.toFixed(3))], root: wp(r), head: wp(h), rootPos: r.position.toArray(), rootRest: cur.rest.root.p.toArray(), rd: cur.rootDelta?.toArray(), sceneScale: cur.scene.scale.toArray(), meshes: cur.meshes.map((m) => m.name).slice(0, 6) };
    }
    return { state: { ...st }, morph: cur.morph, scale: cur.scale };
  }

  let onScreen = false;
  const vis = () => { const was = visible; visible = onScreen && !document.hidden; if (visible && !was) clock?.getDelta(); };
  new IntersectionObserver((es) => { onScreen = es.some((e) => e.isIntersecting); if (onScreen) start(); vis(); }, { rootMargin: "200px" }).observe(canvasBox);
  document.addEventListener("visibilitychange", vis);
  return { get state() { return { ...st }; } };
}
