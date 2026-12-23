/* Matrix Dive — UI layer (fade reveal, decode-in headings, depth HUD), stepped
   section deck, and the Three.js glyph-rain field driven by section depth. */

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
        if (hudFill) hudFill.style.height = pct + '%';
    }
}

const diveState = {
    target: 0,
    total: 7,
    onTarget: null,
};

function setDiveTarget(index, total, direction) {
    const value = total > 1 ? clamp(index / (total - 1), 0, 1) : 0;
    diveState.target = value;
    if (typeof diveState.onTarget === 'function') {
        diveState.onTarget(value, direction || 0);
    } else {
        updateDive(value);
    }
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
   Scroll deck: one section per wheel / swipe gesture, fade out/in, reversible
   matrix layers. Tall sections scroll naturally inside their own viewport.
   -------------------------------------------------------------------------- */

function initDeck() {
    const hero = document.querySelector('header.hero-section');
    const sectionNodes = Array.from(document.querySelectorAll('section[id]'));
    const sections = hero ? [hero, ...sectionNodes] : sectionNodes;
    if (!hero || !sections.length) return;

    const total = sections.length;
    diveState.total = total;
    const nav = document.querySelector('.site-nav');
    const navHeight = () => (nav ? nav.offsetHeight : 64);
    try {
        if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    } catch (err) {
        /* history may be unavailable in sandboxed contexts */
    }

    sections.forEach((sec) => sec.classList.add('deck-section'));
    docEl.classList.add('deck-ready');
    docEl.style.setProperty('--nav-h', navHeight() + 'px');

    let activeIndex = 0;
    let locked = false;
    let resizeRaf = 0;
    let ignoreScrollY = -1;
    let ignoreScrollUntil = 0;
    let externalScrollTimer = 0;

    function sectionId(index) {
        return sections[index].id || 'hero';
    }

    function hashFor(index) {
        return index === 0 ? '#top' : '#' + sections[index].id;
    }

    function indexForHash(hash) {
        if (!hash || hash === '#') return -1;
        if (hash === '#top') return 0;
        const id = hash.replace(/^#/, '');
        return sections.findIndex((sec) => sec.id === id);
    }

    function targetY(index) {
        const max = Math.max(0, docEl.scrollHeight - window.innerHeight);
        return clamp(sections[index].offsetTop, 0, max);
    }

    function instantScrollTo(y, keepIgnore) {
        const prev = docEl.style.scrollBehavior;
        docEl.style.scrollBehavior = 'auto';
        window.scrollTo(0, y);
        docEl.style.scrollBehavior = prev;
        ignoreScrollY = Math.round(window.scrollY);
        if (!keepIgnore) ignoreScrollUntil = performance.now() + 180;
    }

    function canScroll(sec, direction) {
        if (!sec) return false;
        if (direction > 0) return sec.scrollTop + sec.clientHeight < sec.scrollHeight - 1;
        if (direction < 0) return sec.scrollTop > 1;
        return false;
    }

    function updateHash(index, replace) {
        const hash = hashFor(index);
        if (window.location.hash === hash) return;
        try {
            if (replace) {
                window.history.replaceState(window.history.state, '', hash);
            } else {
                window.history.pushState(window.history.state, '', hash);
            }
        } catch (err) {
            /* history may be unavailable in sandboxed contexts */
        }
    }

    function detectInitialIndex() {
        const fromHash = indexForHash(window.location.hash);
        if (fromHash >= 0) return fromHash;
        let best = 0;
        let bestDistance = Infinity;
        sections.forEach((sec, i) => {
            const distance = Math.abs(window.scrollY - sec.offsetTop);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = i;
            }
        });
        return best;
    }

    function settleAt(index, direction) {
        sections.forEach((sec, i) => {
            sec.classList.remove('deck-leaving', 'deck-entering');
            sec.classList.toggle('is-active', i === index);
        });
        activeIndex = index;
        docEl.dataset.deck = String(index);
        docEl.dataset.deckId = sectionId(index);
        setDiveTarget(index, total, direction || 0);
        instantScrollTo(targetY(index));
    }

    function transitionTo(next, direction, pushHash) {
        if (locked || next < 0 || next >= total || next === activeIndex) return false;
        const previous = activeIndex;
        const outgoing = sections[previous];
        const incoming = sections[next];
        const dir = next > previous ? 1 : -1;
        locked = true;
        setDiveTarget(next, total, dir || direction);

        if (prefersReducedMotion) {
            settleAt(next, dir);
            if (pushHash) updateHash(next, false);
            locked = false;
            scheduleWheelReset();
            return true;
        }

        outgoing.classList.add('deck-leaving');
        window.setTimeout(() => {
            outgoing.classList.remove('is-active');
            incoming.classList.add('deck-entering');
            instantScrollTo(targetY(next));
            activeIndex = next;
            docEl.dataset.deck = String(next);
            docEl.dataset.deckId = sectionId(next);
            void incoming.offsetWidth;
            incoming.classList.remove('deck-entering');
            incoming.classList.add('is-active');
            if (pushHash) updateHash(next, false);
            window.setTimeout(() => {
                outgoing.classList.remove('deck-leaving');
                locked = false;
                scheduleWheelReset();
            }, 420);
        }, 230);
        return true;
    }

    function realign() {
        if (locked) return;
        docEl.style.setProperty('--nav-h', navHeight() + 'px');
        instantScrollTo(targetY(activeIndex), true);
    }

    // Initial state.
    activeIndex = detectInitialIndex();
    sections.forEach((sec, i) => sec.classList.toggle('is-active', i === activeIndex));
    docEl.dataset.deck = String(activeIndex);
    docEl.dataset.deckId = sectionId(activeIndex);
    setDiveTarget(activeIndex, total, 0);
    instantScrollTo(targetY(activeIndex), true);

    // Anchor links (nav, hero buttons, brand) drive the same fade/dive transition.
    document.addEventListener(
        'click',
        (event) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                return;
            }
            const target = event.target;
            const link = target && target.closest ? target.closest('a[href]') : null;
            if (!link) return;
            const href = link.getAttribute('href') || '';
            if (!href.startsWith('#')) return;
            const next = indexForHash(href);
            if (next < 0) return;
            event.preventDefault();
            if (next === activeIndex) {
                const sec = sections[activeIndex];
                if (sec && typeof sec.scrollTo === 'function') {
                    sec.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
                }
                updateHash(activeIndex, false);
                return;
            }
            transitionTo(next, next > activeIndex ? 1 : -1, true);
        },
        true
    );

    function syncFromLocation() {
        if (locked) return;
        const next = indexForHash(window.location.hash);
        if (next < 0) return;
        if (next !== activeIndex) {
            transitionTo(next, next > activeIndex ? 1 : -1, false);
        } else if (Math.abs(window.scrollY - targetY(activeIndex)) > 2) {
            instantScrollTo(targetY(activeIndex));
        }
    }
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);

    // Wheel: inner scroll first; when the section cannot move further, one
    // gesture fades to the next/previous section and dives one matrix layer.
    const wheelGesture = { mode: null, consumed: false, accum: 0, timer: 0 };
    function clearWheelTimer() {
        if (wheelGesture.timer) {
            window.clearTimeout(wheelGesture.timer);
            wheelGesture.timer = 0;
        }
    }
    function resetWheelGesture() {
        wheelGesture.timer = 0;
        wheelGesture.mode = null;
        wheelGesture.consumed = false;
        wheelGesture.accum = 0;
    }
    function scheduleWheelReset() {
        clearWheelTimer();
        if (locked) return;
        wheelGesture.timer = window.setTimeout(resetWheelGesture, 160);
    }

    function onWheel(event) {
        if (event.ctrlKey) return;
        let deltaY = event.deltaY;
        if (event.deltaMode === 1) deltaY *= 16;
        else if (event.deltaMode === 2) deltaY *= window.innerHeight;
        if (!deltaY) return;

        event.preventDefault();
        if (locked) {
            clearWheelTimer();
            return;
        }
        scheduleWheelReset();
        if (wheelGesture.consumed) return;

        const sec = sections[activeIndex];
        const dir = deltaY > 0 ? 1 : -1;

        if (canScroll(sec, dir)) {
            sec.scrollTop = clamp(
                sec.scrollTop + deltaY,
                0,
                Math.max(0, sec.scrollHeight - sec.clientHeight)
            );
            wheelGesture.mode = 'inner';
            return;
        }

        if (wheelGesture.mode === 'inner') {
            // Same continuous gesture that just scrolled inside: only a fresh
            // discrete mouse-wheel notch may step out on its first edge hit.
            if (Math.abs(deltaY) >= 60) {
                wheelGesture.mode = 'step';
                wheelGesture.accum = 0;
            } else {
                return;
            }
        }
        wheelGesture.mode = 'step';
        wheelGesture.accum += deltaY;
        if (Math.abs(wheelGesture.accum) >= 28) {
            const next = activeIndex + (wheelGesture.accum > 0 ? 1 : -1);
            wheelGesture.consumed = true;
            clearWheelTimer();
            if (next >= 0 && next < total) {
                transitionTo(next, wheelGesture.accum > 0 ? 1 : -1, true);
            } else {
                scheduleWheelReset();
            }
        }
    }
    window.addEventListener('wheel', onWheel, { passive: false });

    // Touch: a swipe scrolls inside a tall section; a fresh swipe at the edge
    // steps exactly one section. Horizontal gestures (nav rail) are left alone.
    const touchState = {
        active: false,
        id: null,
        startX: 0,
        startY: 0,
        movedInner: false,
        consumed: false,
        mode: null,
    };

    function findTouch(list, id) {
        for (let i = 0; i < list.length; i++) {
            if (list[i].identifier === id) return list[i];
        }
        return null;
    }

    function onTouchStart(event) {
        if (event.touches.length !== 1) return;
        const target = event.target;
        if (target && target.closest && target.closest('.site-nav')) return;
        const touch = event.touches[0];
        touchState.active = true;
        touchState.id = touch.identifier;
        touchState.startX = touch.clientX;
        touchState.startY = touch.clientY;
        touchState.movedInner = false;
        touchState.consumed = false;
        touchState.mode = null;
    }

    function onTouchMove(event) {
        if (!touchState.active) return;
        const touch = findTouch(event.touches, touchState.id);
        if (!touch) return;
        if (locked) {
            event.preventDefault();
            return;
        }
        if (touchState.consumed) {
            event.preventDefault();
            return;
        }
        const dx = touchState.startX - touch.clientX;
        const dy = touchState.startY - touch.clientY;
        if (Math.abs(dx) > Math.abs(dy) && !touchState.movedInner && touchState.mode !== 'step') {
            return;
        }
        const dir = dy > 0 ? 1 : -1;
        if (!dir) return;
        const sec = sections[activeIndex];
        if (canScroll(sec, dir)) {
            touchState.movedInner = true;
            touchState.mode = 'inner';
            return;
        }
        event.preventDefault();
        if (touchState.movedInner || touchState.mode === 'inner' || touchState.consumed) return;
        touchState.mode = 'step';
        if (Math.abs(dy) >= 44) {
            touchState.consumed = true;
            const next = activeIndex + dir;
            if (next >= 0 && next < total) {
                transitionTo(next, dir, true);
            }
        }
    }

    function onTouchEnd(event) {
        if (event.touches && event.touches.length) return;
        touchState.active = false;
        touchState.id = null;
        touchState.mode = null;
    }
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    // Keyboard support mirrors the same section/inside-scroll model.
    function isEditableTarget(target) {
        if (!target || !target.tagName) return false;
        const tag = target.tagName.toLowerCase();
        return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    }

    function onKeyDown(event) {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
        if (isEditableTarget(event.target)) return;
        const sec = sections[activeIndex];
        const key = event.key;
        let dir = 0;
        let amount = 0;
        if (key === 'ArrowDown') {
            dir = 1;
            amount = 80;
        } else if (key === 'ArrowUp') {
            dir = -1;
            amount = 80;
        } else if (key === 'PageDown') {
            dir = 1;
            amount = Math.max(120, sec.clientHeight * 0.85);
        } else if (key === 'PageUp') {
            dir = -1;
            amount = Math.max(120, sec.clientHeight * 0.85);
        } else if (key === ' ') {
            if (event.target && event.target.closest && event.target.closest('button, a, summary')) return;
            dir = event.shiftKey ? -1 : 1;
            amount = Math.max(120, sec.clientHeight * 0.85);
        } else if (key === 'Home') {
            event.preventDefault();
            if (!locked) transitionTo(0, -1, true);
            return;
        } else if (key === 'End') {
            event.preventDefault();
            if (!locked) transitionTo(total - 1, 1, true);
            return;
        } else {
            return;
        }
        if (locked) {
            event.preventDefault();
            return;
        }
        if (canScroll(sec, dir)) {
            event.preventDefault();
            sec.scrollBy({ top: dir * amount, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
            return;
        }
        event.preventDefault();
        transitionTo(activeIndex + dir, dir, true);
    }
    window.addEventListener('keydown', onKeyDown);

    // Keep the active section aligned if the viewport/nav changes.
    function onResize() {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            realign();
        });
    }
    window.addEventListener('resize', onResize);
    if ('ResizeObserver' in window && nav) {
        const navObserver = new ResizeObserver(() => {
            docEl.style.setProperty('--nav-h', navHeight() + 'px');
            onResize();
        });
        navObserver.observe(nav);
    }

    // Manual scrollbar / browser-initiated scroll settles on the nearest section.
    window.addEventListener(
        'scroll',
        () => {
            if (locked) return;
            if (performance.now() < ignoreScrollUntil && Math.abs(window.scrollY - ignoreScrollY) <= 3) {
                return;
            }
            if (externalScrollTimer) window.clearTimeout(externalScrollTimer);
            externalScrollTimer = window.setTimeout(() => {
                externalScrollTimer = 0;
                if (locked) return;
                const y = window.scrollY;
                if (performance.now() < ignoreScrollUntil && Math.abs(y - ignoreScrollY) <= 3) return;
                let best = activeIndex;
                let bestDistance = Infinity;
                sections.forEach((sec, i) => {
                    const distance = Math.abs(y - sec.offsetTop);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        best = i;
                    }
                });
                if (best !== activeIndex) {
                    settleAt(best, best > activeIndex ? 1 : -1);
                } else if (Math.abs(y - targetY(activeIndex)) > 2) {
                    instantScrollTo(targetY(activeIndex));
                }
            }, 140);
        },
        { passive: true }
    );

    window.addEventListener('load', () => {
        if (!locked) realign();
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

/* Word portals: each section has a station of tiled glyph-walls suspended in
   the tunnel. Stepping flies the camera through that station's words, where
   the glyphs scatter outward as they pass the lens. */

const PORTAL_WORDS = [
    ['SET THU HAN', 'UNITY', 'GAME ENGINEER', 'PLAYSTATION 5', 'WEBGL', 'SHADERS', 'MULTIPLAYER', '60 FPS'],
    ['PROJECTS', 'PROTOTYPES', 'MEGA CAT', 'DKMADS', 'MYANMAR51', 'GAME JAMS', 'PS5', 'MOBILE'],
    ['SHADERS', 'TECHNICAL ART', 'URP / HDRP', 'RENDER FEATURES', 'ARCHITECTURE', 'R&D', 'SRP', 'UNITY'],
    ['EXPERIENCE', 'WORK', 'CONSOLE', 'MOBILE', 'WEBGL', 'MULTIPLAYER', 'STUDIO', 'SHIPPED'],
    ['SKILLS', 'TECHNICAL', 'PROGRAMMING', 'GRAPHICS', 'OPTIMIZATION', 'UNITY', 'C#', 'TOOLCHAINS'],
    ['EDUCATION', 'CERTIFICATIONS', 'MECHATRONICS', 'ROBOTICS', 'AUTOMATION', 'B.ENG', '2013 - 2019', 'ENGINEERING'],
    ["LET'S BUILD", 'GREAT GAMES', 'CONTACT', 'AVAILABLE', 'GAME ENGINEERING', 'TECHNICAL ART', 'EMAIL', 'HELLO'],
];

const PORTAL_SLOTS = [
    { x: -0.35, y: 0.35, z: 0.45, angle: -0.05, tilt: 0.08, size: 0.5, alpha: 0.92, mix: 0.85 },
    { x: 1.3, y: 1.05, z: -0.5, angle: 0.08, tilt: -0.1, size: 0.4, alpha: 0.76, mix: 0.45 },
    { x: 1.5, y: -0.9, z: 0.65, angle: -0.07, tilt: 0.06, size: 0.4, alpha: 0.72, mix: 0.55 },
    { x: -1.75, y: 1.2, z: -0.85, angle: 0.1, tilt: 0.05, size: 0.36, alpha: 0.62, mix: 0.3 },
    { x: -1.85, y: -1.05, z: -0.15, angle: 0.06, tilt: -0.08, size: 0.38, alpha: 0.66, mix: 0.4 },
    { x: 0.35, y: 1.5, z: 0.9, angle: -0.04, tilt: 0.04, size: 0.34, alpha: 0.6, mix: 0.25 },
    { x: 0.15, y: -1.5, z: -1.1, angle: 0.03, tilt: -0.04, size: 0.34, alpha: 0.6, mix: 0.2 },
    { x: -0.1, y: -0.1, z: -1.3, angle: 0.0, tilt: 0.03, size: 0.38, alpha: 0.62, mix: 0.9 },
];

const PORTAL_ATLAS_SIZE = 1024;
const PORTAL_ATLAS_COLS = 8;
const PORTAL_ATLAS_CELL = PORTAL_ATLAS_SIZE / PORTAL_ATLAS_COLS;
const PORTAL_FONT = '700 104px "Fira Code", monospace';
const PORTAL_FLIGHT_MS = 460;

const portalScaleFor = (aspect) => clamp(aspect / 1.4, 0.34, 1.0);

const PORTAL_VERTEX_SHADER = /* glsl */ `
uniform float uCameraZ;
uniform float uPortalAlpha;
uniform float uPortalScale;
uniform float uBoost;

attribute vec3 aCenter;
attribute vec4 aUvRect;
attribute vec4 aGlyph; // size, roll, alpha, accent->bright mix
attribute float aSeed;

varying vec2 vUv;
varying float vAlpha;
varying float vMix;

void main() {
    // Distance in front of the camera; the camera looks down -Z.
    float d = uCameraZ - aCenter.z;

    float nearFade = smoothstep(0.15, 0.55, d);
    float farFade = 1.0 - smoothstep(3.4, 4.5, d);
    float vis = nearFade * farFade * uPortalAlpha;
    float close = 1.0 - smoothstep(0.35, 2.4, d);
    float burst = close * close;

    // Push glyphs out from the tunnel axis and scatter them as we fly through.
    vec2 radial = aCenter.xy * uPortalScale;
    float rl = length(radial);
    vec2 dir = rl > 0.001 ? radial / rl : vec2(0.0, 1.0);
    float ang = aSeed * 6.2831853;
    dir = normalize(dir + 0.45 * vec2(cos(ang), sin(ang)));

    vec2 center = radial + dir * burst * (1.1 + aSeed * 1.4) * uPortalScale;
    float roll = aGlyph.y + burst * (aSeed - 0.5) * 2.4;
    float size = aGlyph.x * uPortalScale * (1.0 + burst * 0.25);

    vec2 corner = position.xy * size;
    float cr = cos(roll);
    float sr = sin(roll);
    vec2 rc = vec2(corner.x * cr - corner.y * sr, corner.x * sr + corner.y * cr);

    vec3 viewPos = vec3(center + rc, d * -1.0);
    gl_Position = projectionMatrix * vec4(viewPos, 1.0);

    vUv = aUvRect.xy + uv * aUvRect.zw;
    vAlpha = vis * min(1.0, aGlyph.z * (0.95 + burst * 0.6 + uBoost * 0.35));
    vMix = clamp(aGlyph.w + burst * 0.6, 0.0, 1.0);

    if (vis <= 0.001) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vAlpha = 0.0;
    }
}
`;

const PORTAL_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uGlyphAtlas;
uniform vec3 uAccent;
uniform vec3 uBright;

varying vec2 vUv;
varying float vAlpha;
varying float vMix;

void main() {
    float mask = texture2D(uGlyphAtlas, vUv).a;
    if (mask < 0.02 || vAlpha < 0.004) discard;
    vec3 col = mix(uAccent, uBright, clamp(vMix, 0.0, 1.0)) * 1.18;
    gl_FragColor = vec4(col, mask * vAlpha);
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

function buildWordAtlas(THREE) {
    const chars = [];
    PORTAL_WORDS.forEach((station) => {
        station.forEach((word) => {
            Array.from(word).forEach((ch) => {
                if (ch !== ' ' && chars.indexOf(ch) === -1) chars.push(ch);
            });
        });
    });
    if (chars.length > PORTAL_ATLAS_COLS * PORTAL_ATLAS_COLS) return null;

    const canvas = document.createElement('canvas');
    canvas.width = PORTAL_ATLAS_SIZE;
    canvas.height = PORTAL_ATLAS_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, PORTAL_ATLAS_SIZE, PORTAL_ATLAS_SIZE);
    ctx.font = PORTAL_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.55)';
    ctx.shadowBlur = 8;

    const uv = Object.create(null);
    chars.forEach((ch, index) => {
        const col = index % PORTAL_ATLAS_COLS;
        const row = Math.floor(index / PORTAL_ATLAS_COLS);
        const cx = col * PORTAL_ATLAS_CELL + PORTAL_ATLAS_CELL / 2;
        const cy = row * PORTAL_ATLAS_CELL + PORTAL_ATLAS_CELL / 2 + 2;
        ctx.fillText(ch, cx, cy);
        uv[ch] = [
            col / PORTAL_ATLAS_COLS,
            1 - (row + 1) / PORTAL_ATLAS_COLS,
            1 / PORTAL_ATLAS_COLS,
            1 / PORTAL_ATLAS_COLS,
        ];
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;

    return { texture, uv };
}

function buildPortalGeometry(THREE, atlas, total) {
    const rand = mulberry32(0x5ec710a);
    const step = total > 1 ? TRAVEL / (total - 1) : TRAVEL;
    const centers = [];
    const uvRects = [];
    const glyphs = [];
    const seeds = [];

    for (let i = 0; i < total; i++) {
        const words = PORTAL_WORDS[i % PORTAL_WORDS.length];
        // wall of section i sits midway between the settled cameras of i-1 and i
        const wallZ = -(i - 0.5) * step;
        words.forEach((word, wi) => {
            const slot = PORTAL_SLOTS[wi % PORTAL_SLOTS.length];
            const chars = Array.from(word);
            const n = chars.length;
            const size = Math.min(slot.size, 4.2 / (n * 0.5 + 0.5));
            const spacing = size * 0.5;
            const ca = Math.cos(slot.angle);
            const sa = Math.sin(slot.angle);
            for (let j = 0; j < n; j++) {
                const uv = atlas.uv[chars[j]];
                if (!uv) continue;
                const lx = (j - (n - 1) / 2) * spacing;
                centers.push(
                    slot.x + lx * ca,
                    slot.y + lx * sa,
                    wallZ + slot.z + lx * slot.tilt
                );
                uvRects.push(uv[0], uv[1], uv[2], uv[3]);
                glyphs.push(size, slot.angle, slot.alpha * (0.86 + rand() * 0.14), slot.mix);
                seeds.push(rand());
            }
        });
    }

    const plane = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    geometry.setAttribute('uv', plane.getAttribute('uv'));
    geometry.setAttribute('aCenter', new THREE.InstancedBufferAttribute(new Float32Array(centers), 3));
    geometry.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(new Float32Array(uvRects), 4));
    geometry.setAttribute('aGlyph', new THREE.InstancedBufferAttribute(new Float32Array(glyphs), 4));
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seeds), 1));
    geometry.instanceCount = seeds.length;

    return geometry;
}

function fallbackNoWebgl() {
    diveState.onTarget = null;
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

    const wordAtlas = prefersReducedMotion ? null : buildWordAtlas(THREE);
    let portalMesh = null;
    let portalMaterial = null;
    if (wordAtlas) {
        portalMaterial = new THREE.ShaderMaterial({
            uniforms: {
                uCameraZ: { value: 0 },
                uPortalAlpha: { value: 0 },
                uPortalScale: { value: portalScaleFor(camera.aspect) },
                uBoost: { value: 0 },
                uGlyphAtlas: { value: wordAtlas.texture },
                uAccent: { value: new THREE.Vector3(42 / 255, 188 / 255, 137 / 255) },
                uBright: { value: new THREE.Vector3(205 / 255, 1.0, 184 / 255) },
            },
            vertexShader: PORTAL_VERTEX_SHADER,
            fragmentShader: PORTAL_FRAGMENT_SHADER,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
        });
        const portalGeometry = buildPortalGeometry(THREE, wordAtlas, diveState.total);
        portalMesh = new THREE.Mesh(portalGeometry, portalMaterial);
        portalMesh.frustumCulled = false;
        portalMesh.renderOrder = 3;
        portalMesh.visible = false;
        scene.add(portalMesh);
    }

    const densityFor = (value) => BASE_DENSITY + (1 - BASE_DENSITY) * smooth01(clamp(value / 0.42, 0, 1));

    let targetDive = clamp(diveState.target, 0, 1);
    let dive = targetDive;
    let fromDive = targetDive;
    let toDive = targetDive;
    let flyStart = 0;
    let flying = false;
    let portalAlpha = 0;
    let boost = 0;
    let boostTarget = 0;
    let rainTime = 0;
    let last = performance.now();
    let rafId = 0;
    let running = false;
    let resizeRaf = 0;

    diveState.onTarget = (value, direction) => {
        const next = clamp(value, 0, 1);
        targetDive = next;
        if (direction) boostTarget = Math.max(boostTarget, 0.85);
        if (prefersReducedMotion) {
            dive = next;
            fromDive = next;
            toDive = next;
            flying = false;
            portalAlpha = 0;
            renderStatic();
            return;
        }
        if (Math.abs(next - dive) < 0.0001) {
            dive = next;
            fromDive = next;
            toDive = next;
            flying = false;
            portalAlpha = 0;
            return;
        }
        fromDive = dive;
        toDive = next;
        flyStart = performance.now();
        flying = true;
    };

    function renderStatic() {
        portalAlpha = 0;
        camera.position.z = -dive * TRAVEL;
        camera.updateMatrixWorld();
        uniforms.uTime.value = 0;
        uniforms.uCameraZ.value = camera.position.z;
        uniforms.uDensity.value = densityFor(dive);
        uniforms.uBoost.value = 0;
        if (portalMesh) portalMesh.visible = false;
        updateDive(dive);
        renderer.render(scene, camera);
    }

    function frame(now) {
        if (!running) return;
        rafId = requestAnimationFrame(frame);

        const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
        last = now;

        if (flying) {
            const t = clamp((now - flyStart) / PORTAL_FLIGHT_MS, 0, 1);
            // smootherstep: the camera passes the word wall at the midpoint
            const eased = t * t * t * (t * (t * 6 - 15) + 10);
            dive = fromDive + (toDive - fromDive) * eased;
            const fadeIn = Math.min(1, t / 0.08);
            const fadeOut = 1 - smooth01(clamp((t - 0.82) / 0.18, 0, 1));
            portalAlpha = fadeIn * fadeOut;
            if (t >= 1) {
                dive = toDive;
                targetDive = toDive;
                flying = false;
                portalAlpha = 0;
            }
        } else {
            dive = targetDive;
            portalAlpha = 0;
        }

        boostTarget *= Math.exp(-dt * 4);
        boost += (boostTarget - boost) * (1 - Math.exp(-dt * 8));
        rainTime += dt * (0.72 + 0.75 * dive + boost * 0.9);

        camera.position.z = -dive * TRAVEL;
        camera.updateMatrixWorld();
        uniforms.uTime.value = rainTime;
        uniforms.uCameraZ.value = camera.position.z;
        uniforms.uDensity.value = densityFor(dive);
        uniforms.uBoost.value = boost;
        if (portalMaterial && portalMesh) {
            portalMaterial.uniforms.uCameraZ.value = camera.position.z;
            portalMaterial.uniforms.uPortalAlpha.value = portalAlpha;
            portalMaterial.uniforms.uBoost.value = boost;
            portalMesh.visible = portalAlpha > 0.001;
        }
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

    function resetDiveToTarget() {
        targetDive = clamp(diveState.target, 0, 1);
        dive = targetDive;
        fromDive = targetDive;
        toDive = targetDive;
        flying = false;
        portalAlpha = 0;
        return targetDive;
    }

    function applyViewport() {
        const width = Math.max(1, window.innerWidth);
        const height = Math.max(1, window.innerHeight);
        renderer.setPixelRatio(currentDpr());
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        if (portalMaterial) {
            portalMaterial.uniforms.uPortalScale.value = portalScaleFor(camera.aspect);
        }

        if (prefersReducedMotion) {
            dive = resetDiveToTarget();
            renderStatic();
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
            resetDiveToTarget();
            startLoop();
        }
    }

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stopLoop);

    canvas.addEventListener(
        'webglcontextlost',
        (event) => {
            event.preventDefault();
            stopLoop();
            fallbackNoWebgl();
            window.removeEventListener('resize', onResize);
            document.removeEventListener('visibilitychange', onVisibility);
        },
        false
    );

    if (prefersReducedMotion) {
        renderStatic();
    } else {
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
    initDeck();
    if (!docEl.classList.contains('deck-ready')) updateDive(0);
    initReveals();
    initDecode();
    initMatrix();
    window.__matrixDiveBooted = true;
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
