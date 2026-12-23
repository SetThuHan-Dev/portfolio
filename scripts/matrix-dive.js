/* Matrix Dive — UI layer (scroll reveal, decode-in headings, depth HUD)
   and the Three.js glyph-rain field driven by native scroll. */

const docEl = document.documentElement;
const prefersReducedMotion = !!(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const smooth01 = (x) => x * x * (3 - 2 * x);

const hudValue = document.getElementById('depth-hud-value');
const hudFill = document.getElementById('depth-hud-fill');
let lastPct = -1;

function updateDive(dive) {
    const pct = Math.round(clamp(dive, 0, 1) * 100);
    if (pct !== lastPct) {
        lastPct = pct;
        docEl.dataset.dive = String(pct);
        if (hudValue) hudValue.textContent = String(pct).padStart(3, '0');
    }
    if (hudFill) hudFill.style.height = pct + '%';
}

function initReveals() {
    const targets = document.querySelectorAll('[data-reveal]');
    if (!targets.length) return;

    if (prefersReducedMotion || !('IntersectionObserver' in window)) {
        targets.forEach((el) => el.classList.add('is-visible'));
        return;
    }

    const observer = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                entry.target.classList.add('is-visible');
                observer.unobserve(entry.target);
            }
        },
        // threshold 0: the Projects panel is taller than a phone viewport, so a
        // ratio-based threshold would never be reached.
        { threshold: 0, rootMargin: '0px 0px -8% 0px' }
    );

    targets.forEach((el) => observer.observe(el));
}

const SCRAMBLE_GLYPHS = '!<>-_\\/[]{}—=+*^?#01';

function scramble(span, original, duration) {
    const chars = Array.from(original);
    const start = performance.now();

    function tick(now) {
        const t = Math.min(1, (now - start) / duration);
        if (t >= 1) {
            span.textContent = original;
            return;
        }
        const resolved = Math.floor(t * chars.length);
        let out = '';
        for (let i = 0; i < chars.length; i++) {
            const ch = chars[i];
            if (ch === ' ' || i < resolved) {
                out += ch;
            } else {
                out += SCRAMBLE_GLYPHS[Math.floor(Math.random() * SCRAMBLE_GLYPHS.length)];
            }
        }
        span.textContent = out;
        requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
}

function initDecode() {
    if (prefersReducedMotion || !('IntersectionObserver' in window)) return;
    const targets = document.querySelectorAll('[data-decode]');
    if (!targets.length) return;

    const observer = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const span = entry.target.querySelector('.decode-text');
                observer.unobserve(entry.target);
                if (span && span.dataset.original) {
                    scramble(span, span.dataset.original, 420);
                }
            }
        },
        { threshold: 0.3 }
    );

    targets.forEach((el) => {
        const original = el.textContent.trim();
        if (!original) return;
        el.setAttribute('aria-label', original);
        const span = document.createElement('span');
        span.className = 'decode-text';
        span.setAttribute('aria-hidden', 'true');
        span.dataset.original = original;
        span.textContent = original;
        el.textContent = '';
        el.appendChild(span);
        observer.observe(el);
    });
}

/* --------------------------------------------------------------------------
   Three.js glyph rain
   -------------------------------------------------------------------------- */

const TRAVEL = 44;
const FOV = 60;
const DEPTH_DPR_CAP = 1.75;
const COARSE_DPR_CAP = 1.5;
const FOG_DENSITY = 0.018;
const BASE_DENSITY = 0.42;

// Three depth bands: near / mid / far. zMin and zRange are band-local front
// distances from the camera; xRange and yHalf scale with distance so every
// band fills the frustum.
const BANDS = [
    { count: 64, chain: 14, zMin: 5, zRange: 16, xRange: 24, yHalf: 22, size: 0.4, speed: 3.4, alpha: 0.95 },
    { count: 92, chain: 12, zMin: 21, zRange: 22, xRange: 46, yHalf: 42, size: 0.75, speed: 2.4, alpha: 0.62 },
    { count: 120, chain: 10, zMin: 43, zRange: 41, xRange: 76, yHalf: 72, size: 1.2, speed: 1.5, alpha: 0.38 },
];

const ATLAS_SIZE = 512;
const ATLAS_COLS = 16;
const ATLAS_CELL = ATLAS_SIZE / ATLAS_COLS;

const KATAKANA_CHARS =
    'ｦｧｨｩｪｫｬｭｮｯｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789:>_/';
const ASCII_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ<>:=+*#%&/_-';

const VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uCameraZ;
uniform float uDensity;
uniform float uBoost;
uniform float uGlyphCount;
uniform vec3 uBandZMin;
uniform vec3 uBandZRange;
uniform vec3 uBandYHalf;
uniform vec3 uBandSize;
uniform vec3 uBandSpeed;
uniform vec3 uBandAlpha;
uniform vec3 uBandChain;

attribute vec4 aColumn;
attribute float aSeed;
attribute float aBand;

varying vec2 vAtlasUv;
varying float vTrail;
varying float vAlpha;
varying float vDepth;

float pick3(vec3 v, float b) {
    return b < 0.5 ? v.x : (b < 1.5 ? v.y : v.z);
}

float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}

void main() {
    float zMin = pick3(uBandZMin, aBand);
    float zRange = pick3(uBandZRange, aBand);
    float yHalf = pick3(uBandYHalf, aBand);
    float size = pick3(uBandSize, aBand);
    float speed = pick3(uBandSpeed, aBand);
    float alpha = pick3(uBandAlpha, aBand);
    float chain = pick3(uBandChain, aBand);

    float glyphIndex = aColumn.w;
    float trail = glyphIndex / max(chain - 1.0, 1.0);
    float cell = size * 1.12;

    // Column head falls continuously and wraps across the band's vertical span.
    float y = mod(aColumn.z - uTime * speed - glyphIndex * cell + yHalf, 2.0 * yHalf) - yHalf;

    // Wrap the front distance into [zMin, zMin + zRange) relative to the camera.
    float d = mod(aColumn.y + uCameraZ, zRange) + zMin;
    vec4 mv = viewMatrix * vec4(aColumn.x, y, uCameraZ - d, 1.0);

    // Dive density: fade whole columns in as the seed threshold rises.
    float df = clamp((uDensity - aSeed) * 5.0, 0.0, 1.0);

    // Per-glyph flicker; every glyph in a column picks its own atlas cell.
    float flick = floor(uTime * (1.2 + aSeed * 1.8) + aSeed * 37.0 + glyphIndex * 5.0);
    float h = hash11(aSeed * 113.0 + glyphIndex * 17.13 + flick * 0.731);
    float gi = min(floor(h * uGlyphCount), uGlyphCount - 1.0);
    float col = mod(gi, 16.0);
    float rowFromTop = floor(gi / 16.0);
    vAtlasUv = vec2((col + uv.x) / 16.0, ((15.0 - rowFromTop) + uv.y) / 16.0);

    vTrail = trail;
    vAlpha = df * alpha * (1.0 + uBoost * 0.45);
    vDepth = d;

    // Billboarding happens in view space, so glyph quads always face the camera.
    mv.xy += vec2(position.x * size, position.y * size * (1.0 + uBoost * 0.75));
    gl_Position = projectionMatrix * mv;

    if (df <= 0.001) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vAlpha = 0.0;
    }
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uAccent;
uniform vec3 uBright;
uniform float uFogDensity;

varying vec2 vAtlasUv;
varying float vTrail;
varying float vAlpha;
varying float vDepth;

void main() {
    float mask = texture2D(uAtlas, vAtlasUv).a;
    if (mask < 0.01) discard;

    float fog = exp(-uFogDensity * uFogDensity * vDepth * vDepth);
    vec3 col = mix(uBright, uAccent, smoothstep(0.0, 0.22, vTrail));
    float trailFade = pow(1.0 - vTrail, 1.55);
    float a = mask * trailFade * vAlpha * fog;
    if (a < 0.004) discard;

    gl_FragColor = vec4(col, a);
}
`;

function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function rasterGlyph(glyph) {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.font = '32px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(glyph, 24, 24);
    return ctx.getImageData(0, 0, 48, 48).data;
}

function supportsKatakana() {
    try {
        const a = rasterGlyph('ア');
        const b = rasterGlyph('イ');
        if (!a || !b) return false;
        let ink = false;
        let differs = false;
        for (let i = 3; i < a.length; i += 4) {
            if (a[i] > 0) ink = true;
            if (a[i] !== b[i]) differs = true;
        }
        return ink && differs;
    } catch (err) {
        return false;
    }
}

function buildAtlas(THREE) {
    const chars = Array.from(supportsKatakana() ? KATAKANA_CHARS : ASCII_CHARS);
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_SIZE;
    canvas.height = ATLAS_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    ctx.font = '700 24px "Fira Code", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.5)';
    ctx.shadowBlur = 3;

    chars.forEach((ch, index) => {
        const cx = (index % ATLAS_COLS) * ATLAS_CELL + ATLAS_CELL / 2;
        const cy = Math.floor(index / ATLAS_COLS) * ATLAS_CELL + ATLAS_CELL / 2 + 1;
        ctx.fillText(ch, cx, cy);
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;

    return { texture, count: chars.length };
}

function buildRainGeometry(THREE) {
    const rand = mulberry32(0x5eedc0de);
    const total = BANDS.reduce((sum, band) => sum + band.count * band.chain, 0);
    const columns = new Float32Array(total * 4);
    const seeds = new Float32Array(total);
    const bands = new Float32Array(total);

    let cursor = 0;
    BANDS.forEach((band, bandIndex) => {
        for (let c = 0; c < band.count; c++) {
            const x = (rand() * 2 - 1) * band.xRange;
            const zBase = rand() * band.zRange;
            const yHead = (rand() * 2 - 1) * band.yHalf;
            const columnSeed = rand();
            for (let i = 0; i < band.chain; i++) {
                columns[cursor * 4] = x;
                columns[cursor * 4 + 1] = zBase;
                columns[cursor * 4 + 2] = yHead;
                columns[cursor * 4 + 3] = i;
                seeds[cursor] = columnSeed;
                bands[cursor] = bandIndex;
                cursor++;
            }
        }
    });

    const plane = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    geometry.setAttribute('uv', plane.getAttribute('uv'));
    geometry.setAttribute('aColumn', new THREE.InstancedBufferAttribute(columns, 4));
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    geometry.setAttribute('aBand', new THREE.InstancedBufferAttribute(bands, 1));
    geometry.instanceCount = total;

    return geometry;
}

function fallbackNoWebgl() {
    docEl.classList.add('no-webgl');
}

function mountMatrix(THREE, canvas) {
    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: false,
            alpha: false,
            powerPreference: 'high-performance',
        });
    } catch (err) {
        fallbackNoWebgl();
        return;
    }

    const coarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const currentDpr = () =>
        Math.min(window.devicePixelRatio || 1, coarsePointer ? COARSE_DPR_CAP : DEPTH_DPR_CAP);

    renderer.setPixelRatio(currentDpr());
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.setClearColor(0x1d1f20, 1);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
        FOV,
        window.innerWidth / Math.max(1, window.innerHeight),
        0.1,
        220
    );

    const atlas = buildAtlas(THREE);
    const bandVec = (key) => new THREE.Vector3(...BANDS.map((band) => band[key]));
    const uniforms = {
        uTime: { value: 0 },
        uCameraZ: { value: 0 },
        uDensity: { value: BASE_DENSITY },
        uBoost: { value: 0 },
        uFogDensity: { value: FOG_DENSITY },
        uGlyphCount: { value: atlas.count },
        uAtlas: { value: atlas.texture },
        uAccent: { value: new THREE.Vector3(42 / 255, 188 / 255, 137 / 255) },
        uBright: { value: new THREE.Vector3(205 / 255, 1.0, 184 / 255) },
        uBandZMin: { value: bandVec('zMin') },
        uBandZRange: { value: bandVec('zRange') },
        uBandYHalf: { value: bandVec('yHalf') },
        uBandSize: { value: bandVec('size') },
        uBandSpeed: { value: bandVec('speed') },
        uBandAlpha: { value: bandVec('alpha') },
        uBandChain: { value: bandVec('chain') },
    };

    const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
    });

    const geometry = buildRainGeometry(THREE);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);

    const densityFor = (value) => BASE_DENSITY + (1 - BASE_DENSITY) * smooth01(clamp(value / 0.42, 0, 1));

    let maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    let targetDive = clamp(window.scrollY / maxScroll, 0, 1);
    let dive = targetDive;
    let boost = 0;
    let boostTarget = 0;
    let rainTime = 0;
    let lastScrollY = window.scrollY;
    let last = performance.now();
    let rafId = 0;
    let running = false;
    let resizeRaf = 0;

    function renderStatic() {
        camera.position.z = -dive * TRAVEL;
        camera.updateMatrixWorld();
        uniforms.uTime.value = 0;
        uniforms.uCameraZ.value = camera.position.z;
        uniforms.uDensity.value = densityFor(dive);
        uniforms.uBoost.value = 0;
        updateDive(dive);
        renderer.render(scene, camera);
    }

    function frame(now) {
        if (!running) return;
        rafId = requestAnimationFrame(frame);

        const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
        last = now;

        dive += (targetDive - dive) * (1 - Math.exp(-dt * 5));
        boostTarget *= Math.exp(-dt * 4);
        boost += (boostTarget - boost) * (1 - Math.exp(-dt * 8));
        rainTime += dt * (0.72 + 0.75 * dive + boost * 0.9);

        camera.position.z = -dive * TRAVEL;
        camera.updateMatrixWorld();
        uniforms.uTime.value = rainTime;
        uniforms.uCameraZ.value = camera.position.z;
        uniforms.uDensity.value = densityFor(dive);
        uniforms.uBoost.value = boost;
        updateDive(dive);
        renderer.render(scene, camera);
    }

    function startLoop() {
        if (prefersReducedMotion || running) return;
        running = true;
        last = performance.now();
        rafId = requestAnimationFrame(frame);
    }

    function stopLoop() {
        running = false;
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
    }

    function syncScroll() {
        const y = window.scrollY;
        lastScrollY = y;
        targetDive = clamp(y / maxScroll, 0, 1);
    }

    function onScroll() {
        const y = window.scrollY;
        const delta = Math.abs(y - lastScrollY) / 90;
        boostTarget = Math.max(boostTarget, Math.min(1, delta));
        lastScrollY = y;
        targetDive = clamp(y / maxScroll, 0, 1);
    }

    function applyViewport() {
        const width = Math.max(1, window.innerWidth);
        const height = Math.max(1, window.innerHeight);
        maxScroll = Math.max(1, document.documentElement.scrollHeight - height);
        renderer.setPixelRatio(currentDpr());
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();

        if (prefersReducedMotion) {
            dive = clamp(window.scrollY / maxScroll, 0, 1);
            targetDive = dive;
            renderStatic();
        } else {
            syncScroll();
        }
    }

    function onResize() {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            applyViewport();
        });
    }

    function onVisibility() {
        if (document.hidden) {
            stopLoop();
        } else if (!prefersReducedMotion) {
            syncScroll();
            startLoop();
        }
    }

    let bodyObserver = null;
    if ('ResizeObserver' in window && !prefersReducedMotion) {
        bodyObserver = new ResizeObserver(() => {
            maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
            targetDive = clamp(window.scrollY / maxScroll, 0, 1);
        });
        bodyObserver.observe(document.body);
    }

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stopLoop);

    canvas.addEventListener(
        'webglcontextlost',
        (event) => {
            event.preventDefault();
            fallbackNoWebgl();
            stopLoop();
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onResize);
            document.removeEventListener('visibilitychange', onVisibility);
            if (bodyObserver) bodyObserver.disconnect();
        },
        false
    );

    if (prefersReducedMotion) {
        renderStatic();
    } else {
        window.addEventListener('scroll', onScroll, { passive: true });
        startLoop();
    }
}

function initMatrix() {
    const canvas = document.getElementById('matrix-canvas');
    if (!canvas) {
        fallbackNoWebgl();
        return;
    }
    import('../vendor/three.module.js')
        .then((THREE) => {
            try {
                mountMatrix(THREE, canvas);
            } catch (err) {
                fallbackNoWebgl();
            }
        })
        .catch(() => {
            fallbackNoWebgl();
        });
}

function boot() {
    initReveals();
    initDecode();
    updateDive(0);
    initMatrix();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
