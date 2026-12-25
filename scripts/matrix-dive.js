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
    targetIndex: 0,
    sections: null,
    onTarget: null,
    onEnter: null,
};

function setDiveTarget(index, total, direction) {
    const value = total > 1 ? clamp(index / (total - 1), 0, 1) : 0;
    diveState.target = value;
    diveState.targetIndex = index;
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

function scramble(span, original, duration, glyphs) {
    const chars = Array.from(original);
    const pool = glyphs && glyphs.length ? glyphs : SCRAMBLE_GLYPHS;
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
                out += pool[Math.floor(Math.random() * pool.length)];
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
    diveState.sections = sections;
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
        // Flush the inline scroll-behavior before scrolling; otherwise a
        // pending smooth-scroll animation can swallow this jump.
        void docEl.offsetHeight;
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
        if (typeof diveState.onEnter === 'function') {
            diveState.onEnter(index, sections[index]);
        }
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

        // Native scroll snapping reacts to the leaving section's transform and
        // animates the window scroll for hundreds of ms, which would pull the
        // destination out of view while the word particles reassemble into its
        // heading. Hold snapping off until the deck settles on the exact target.
        docEl.style.scrollSnapType = 'none';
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
            if (typeof diveState.onEnter === 'function') {
                diveState.onEnter(next, incoming);
            }
            if (pushHash) updateHash(next, false);
            window.setTimeout(() => {
                outgoing.classList.remove('deck-leaving');
                instantScrollTo(targetY(next));
                docEl.style.scrollSnapType = '';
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
const BASE_DENSITY = 0.85;

// Three depth bands: near / mid / far. zMin and zRange are band-local front
// distances from the camera; xRange and yHalf scale with distance so every
// band fills the frustum.
const BANDS = [
    { count: 32, chain: 14, zMin: 5, zRange: 16, xRange: 12, yHalf: 11, size: 0.4, speed: 3.4, alpha: 0.95 },
    { count: 46, chain: 12, zMin: 21, zRange: 22, xRange: 23, yHalf: 21, size: 0.75, speed: 2.4, alpha: 0.62 },
    { count: 60, chain: 10, zMin: 43, zRange: 41, xRange: 38, yHalf: 36, size: 1.2, speed: 1.5, alpha: 0.38 },
];

const ATLAS_SIZE = 512;
const ATLAS_COLS = 16;
const ATLAS_CELL = ATLAS_SIZE / ATLAS_COLS;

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
varying float vGlitch;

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

    // Random glitch bursts (same treatment as highlighted words): frequent
    // glyphs per time step split their colour channels in the fragment
    // shader (no sideways displacement - glyphs stay in their columns).
    // Frequent but reduced: ~15% of glyphs per step, moderate offsets
    // (strength lowered a bit from the first frequent pass).
    float glitchStep = floor(uTime * 6.0);
    float gh = hash11(aSeed * 271.0 + glitchStep * 0.913 + glyphIndex * 3.7);
    float glitchOn = step(0.85, gh);
    float gDir = hash11(gh * 91.7) > 0.5 ? 1.0 : -1.0;
    vGlitch = glitchOn * gDir * (0.26 + hash11(gh * 57.3) * 0.30);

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
varying float vGlitch;

void main() {
    // Slight horizontal blur: 3-tap gaussian smear along x (offsets are
    // fractions of one atlas cell, which spans 1/16 of the texture).
    float blurStep = 0.16 / 16.0;
    float mask = texture2D(uAtlas, vAtlasUv).a * 0.34;
    mask += texture2D(uAtlas, vAtlasUv + vec2(blurStep, 0.0)).a * 0.22;
    mask += texture2D(uAtlas, vAtlasUv - vec2(blurStep, 0.0)).a * 0.22;

    // RGB split for glitching glyphs: shifted per-channel masks.
    // Additive blending makes the fringe pixels add only their own channel.
    float mR = mask;
    float mB = mask;
    if (abs(vGlitch) > 0.001) {
        vec2 split = vec2(vGlitch * 0.44, 0.0) / 16.0;
        mR = texture2D(uAtlas, vAtlasUv + split).a;
        mB = texture2D(uAtlas, vAtlasUv - split).a;
    }
    float maskMax = max(mask, max(mR, mB));
    if (maskMax < 0.01) discard;

    float fog = exp(-uFogDensity * uFogDensity * vDepth * vDepth);
    vec3 col = mix(uBright, uAccent, smoothstep(0.0, 0.22, vTrail));
    vec3 rgb = col * vec3(mR, mask, mB) / maskMax;
    float trailFade = pow(1.0 - vTrail, 1.55);
    float a = maskMax * trailFade * vAlpha * fog;
    if (a < 0.004) discard;

    gl_FragColor = vec4(rgb, a);
}
`;

/* Word dive transition: one destination word condenses out of the rain, the
   camera punches through it, and its particles reassemble into the incoming
   section's heading. Drawn on a transparent 2D overlay above the content. */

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

// The rain falls as letters taken from the site's own section words instead
// of katakana glyphs, so the field reads as the portfolio's vocabulary.
function buildRainChars() {
    const seen = new Set();
    const chars = [];
    const addText = (text) => {
        for (const ch of String(text || '').toUpperCase()) {
            if (ch === ' ' || seen.has(ch)) continue;
            seen.add(ch);
            chars.push(ch);
        }
    };
    SECTION_WORDS.forEach((pool) => pool.forEach(addText));
    EXPERIENCE_KEY_WORDS.forEach(addText);
    return chars.length ? chars : Array.from(ASCII_CHARS);
}

function buildAtlas(THREE) {
    const chars = buildRainChars();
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

    return { texture, count: chars.length, chars };
}

function buildRainGeometry(THREE) {
    const rand = mulberry32(0x5eedc0de);
    const total = BANDS.reduce((sum, band) => sum + band.count * band.chain, 0);
    const columns = new Float32Array(total * 4);
    const seeds = new Float32Array(total);
    const bands = new Float32Array(total);

    let cursor = 0;
    const heads = [];
    BANDS.forEach((band, bandIndex) => {
        for (let c = 0; c < band.count; c++) {
            const x = (rand() * 2 - 1) * band.xRange;
            const zBase = rand() * band.zRange;
            const yHead = (rand() * 2 - 1) * band.yHalf;
            const columnSeed = rand();
            heads.push({ x, zBase, y0: yHead, seed: columnSeed, band: bandIndex, lastY: null });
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

    return { geometry, heads };
}

// Impressive experience vocabulary: feeds the rain glyph atlas and the
// letters the highlighted words decode from. Company titles are excluded.
const EXPERIENCE_KEY_WORDS = [
    'FINITE STATE MACHINES',
    '60 FPS',
    'PS5 LOW ENERGY MODE',
    'ADDRESSABLES POOLING',
    'PSO PRE-WARMING',
    'OVERDRAW HOTSPOTS',
    'GPU BUDGETS',
    'UNITY PROFILER',
    'MEMORY LEAKS',
    'SOCKET.IO',
    'MULTIPLAYER',
    'ZERO-ALLOCATION',
    'SANRIO TINY PARK',
    'APPLOVIN LIONSDK',
    'HDRP',
    'LOCALIZATION',
];

const SECTION_WORDS = [
    ['SET THU HAN', 'UNITY', 'GAME ENGINEER', 'PLAYSTATION 5', 'WEBGL', 'SHADERS', 'MULTIPLAYER', '60 FPS'],
    ['PROJECTS', 'PROTOTYPES', 'MEGA CAT', 'DKMADS', 'MYANMAR51', 'GAME JAMS', 'PS5', 'MOBILE'],
    ['SHADERS', 'TECHNICAL ART', 'URP / HDRP', 'RENDER FEATURES', 'ARCHITECTURE', 'R&D', 'SRP', 'UNITY'],
    ['EXPERIENCE', 'WORK', 'CONSOLE', 'MOBILE', 'WEBGL', 'MULTIPLAYER', 'STUDIO', 'SHIPPED'],
    ['SKILLS', 'TECHNICAL', 'PROGRAMMING', 'GRAPHICS', 'OPTIMIZATION', 'UNITY', 'C#', 'TOOLCHAINS'],
    ['EDUCATION', 'CERTIFICATIONS', 'MECHATRONICS', 'ROBOTICS', 'AUTOMATION', 'B.ENG', '2013 - 2019', 'ENGINEERING'],
    ["LET'S BUILD", 'GREAT GAMES', 'CONTACT', 'AVAILABLE', 'GAME ENGINEERING', 'TECHNICAL ART', 'EMAIL', 'HELLO'],
];

const DIVE_FLIGHT_MS = 600;
const FX_PARTICLES = 140;
const FX_WORD_FONT = '"Fira Code", "cascadia", monospace';

function easeOutCubic(x) {
    const inv = 1 - x;
    return 1 - inv * inv * inv;
}

function easeInCubic(x) {
    return x * x * x;
}

function easeInOutCubic(x) {
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function inkCountAtStep(data, width, height, step, threshold) {
    const half = Math.floor(step / 2);
    let count = 0;
    for (let y = half; y < height; y += step) {
        const row = y * width * 4;
        for (let x = half; x < width; x += step) {
            if (data[row + x * 4 + 3] > threshold) count++;
        }
    }
    return count;
}

function inkPointsAtStep(data, width, height, step, threshold) {
    const half = Math.floor(step / 2);
    const points = [];
    for (let y = half; y < height; y += step) {
        const row = y * width * 4;
        for (let x = half; x < width; x += step) {
            if (data[row + x * 4 + 3] > threshold) points.push({ x, y });
        }
    }
    return points;
}

function sampleInkData(data, width, height, target) {
    const threshold = 48;
    if (inkCountAtStep(data, width, height, 1, threshold) < Math.min(60, target * 0.25)) {
        return null;
    }

    let chosen = null;
    for (let step = 2; step <= 18; step++) {
        if (inkCountAtStep(data, width, height, step, threshold) >= target) chosen = step;
        else if (chosen !== null) break;
    }

    let points = inkPointsAtStep(data, width, height, chosen || 1, threshold);
    if (points.length < target) {
        points = inkPointsAtStep(data, width, height, 1, threshold);
        if (!points.length) return null;
    }
    if (points.length <= target) {
        const out = points.slice();
        while (out.length < target) out.push(points[out.length % points.length]);
        return out;
    }

    const picked = new Array(target);
    for (let i = 0; i < target; i++) {
        picked[i] = points[Math.min(points.length - 1, Math.floor(((i + 0.5) * points.length) / target))];
    }
    return picked;
}

function fallbackClusterPoints(centerX, centerY, width, height, count) {
    const points = [];
    const cols = Math.max(1, Math.ceil(Math.sqrt(count * 2.4)));
    const rows = Math.max(1, Math.ceil(count / cols));
    const spanX = Math.min(width * 0.55, 620);
    const spanY = Math.min(height * 0.16, 96);
    for (let i = 0; i < count; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        points.push({
            x: centerX + ((col + 0.5) / cols - 0.5) * spanX,
            y: centerY + ((row + 0.5) / rows - 0.5) * spanY,
        });
    }
    return points;
}

function buildWordFxPoints(text, viewportW, viewportH, count) {
    const label = String(text || 'MATRIX').trim() || 'MATRIX';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const fontAt = (size) => `700 ${size}px ${FX_WORD_FONT}`;
    let size = 120;
    ctx.font = fontAt(size);
    const natural = Math.max(1, ctx.measureText(label).width);
    const maxWidth = clamp(viewportW * 0.8, 180, 820);
    size = clamp((size * maxWidth) / natural, 26, Math.min(150, viewportH * 0.22));
    ctx.font = fontAt(size);
    const metrics = ctx.measureText(label);
    const ascent = Math.max(metrics.actualBoundingBoxAscent || size * 0.76, size * 0.5);
    const descent = Math.max(metrics.actualBoundingBoxDescent || size * 0.08, size * 0.05);
    const pad = Math.ceil(size * 0.22);
    canvas.width = Math.max(2, Math.ceil(metrics.width + pad * 2));
    canvas.height = Math.max(2, Math.ceil(ascent + descent + pad * 2));

    ctx.font = fontAt(size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, canvas.width / 2, pad + ascent);

    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const points = sampleInkData(image.data, canvas.width, canvas.height, count);
    if (!points) return null;
    const center = { x: viewportW * 0.5, y: viewportH * 0.46 };
    return {
        points: points.map((p) => ({
            x: center.x - canvas.width / 2 + p.x,
            y: center.y - canvas.height / 2 + p.y,
        })),
        center,
        size,
    };
}

function transformHeadingText(text, textTransform) {
    if (textTransform === 'uppercase') return text.toUpperCase();
    if (textTransform === 'lowercase') return text.toLowerCase();
    if (textTransform === 'capitalize') {
        return text.replace(/(^|\s)(\S)/g, (match, space, ch) => space + ch.toUpperCase());
    }
    return text;
}

function wrapTextLines(ctx, text, maxWidth) {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    for (let i = 0; i < words.length; i++) {
        const candidate = current ? current + ' ' + words[i] : words[i];
        if (current && ctx.measureText(candidate).width > maxWidth) {
            lines.push(current);
            current = words[i];
        } else {
            current = candidate;
        }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [text];
}

function ancestorTranslateY(element, stopElement) {
    let total = 0;
    let node = element;
    while (node && node.nodeType === 1) {
        const transform = getComputedStyle(node).transform;
        if (transform && transform !== 'none') {
            try {
                total += new DOMMatrixReadOnly(transform).m42;
            } catch (err) {
                /* ignore unsupported transform parsing */
            }
        }
        if (node === stopElement) break;
        node = node.parentElement;
    }
    return total;
}

function getHeadingInfo(section) {
    if (!section) return null;
    const el = section.querySelector('#title, .hero-title, .section-title, .contact-title, h1, h2');
    if (!el) return null;
    const span = el.querySelector('.decode-text');
    let raw = '';
    if (span && span.dataset.original) {
        raw = span.dataset.original;
    } else if (el.id === 'title') {
        raw = el.getAttribute('aria-label') || el.textContent || '';
    } else {
        raw = el.textContent || '';
    }
    raw = raw.replace(/\s+/g, ' ').trim();
    if (!raw) return null;
    const cs = getComputedStyle(el);
    return {
        el,
        span,
        raw,
        cs,
        rect: el.getBoundingClientRect(),
        fontSize: parseFloat(cs.fontSize) || 42,
        font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
        letterSpacing: cs.letterSpacing,
        align: cs.textAlign === 'center' ? 'center' : cs.textAlign === 'right' || cs.textAlign === 'end' ? 'right' : 'left',
    };
}

function extractDomLineRects(span, source, fontSize) {
    const node = span && span.firstChild;
    if (!node || node.nodeType !== 3 || node.nodeValue.length !== source.length) return null;
    const range = document.createRange();
    const lines = [];
    let current = null;
    for (let i = 0; i < source.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rect = range.getBoundingClientRect();
        if (!rect || rect.width < 0.05) {
            if (current) current.text += source[i];
            continue;
        }
        const cy = rect.top + rect.height / 2;
        if (!current || Math.abs(cy - current.anchorCy) > Math.max(2, fontSize * 0.35)) {
            current = {
                anchorCy: cy,
                cy,
                top: rect.top,
                bottom: rect.bottom,
                left: rect.left,
                right: rect.right,
                text: source[i],
            };
            lines.push(current);
        } else {
            current.text += source[i];
            current.top = Math.min(current.top, rect.top);
            current.bottom = Math.max(current.bottom, rect.bottom);
            current.left = Math.min(current.left, rect.left);
            current.right = Math.max(current.right, rect.right);
            current.cy = (current.top + current.bottom) / 2;
        }
    }
    return lines
        .map((line) => ({ ...line, text: line.text.replace(/\s+/g, ' ').trim() }))
        .filter((line) => line.text);
}

function drawLinesMask(lines, viewportW, viewportH, font, letterSpacing) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewportW));
    canvas.height = Math.max(1, Math.ceil(viewportH));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = font;
    if ('letterSpacing' in ctx) {
        ctx.letterSpacing = letterSpacing && letterSpacing !== 'normal' ? letterSpacing : '0px';
    }
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    for (const line of lines) {
        ctx.textAlign = line.align;
        ctx.fillText(line.text, line.x, line.y);
    }
    return canvas;
}

function buildFallbackHeadingPoints(info, viewportW, viewportH, count) {
    const cs = info ? info.cs : null;
    const raw = info ? transformHeadingText(info.raw, cs.textTransform) : 'SECTION';
    const fontFamily = cs ? cs.fontFamily : FX_WORD_FONT;
    const fontWeight = cs ? cs.fontWeight : '700';
    const fontStyle = cs ? cs.fontStyle : 'normal';
    const baseSize = info ? Math.min(info.fontSize, 64, viewportH * 0.13) : 48;
    const measureCanvas = document.createElement('canvas');
    const probe = measureCanvas.getContext('2d');
    if (!probe) {
        return fallbackClusterPoints(viewportW * 0.5, viewportH * 0.32, viewportW, viewportH, count);
    }
    const fontAt = (size) => `${fontStyle} ${fontWeight} ${size}px ${fontFamily}`;
    const maxWidth = viewportW * 0.82;
    let fontSize = Math.max(20, baseSize);
    probe.font = fontAt(fontSize);
    let lines = wrapTextLines(probe, raw, maxWidth);
    let widest = Math.max(...lines.map((line) => probe.measureText(line).width), 1);
    if (widest > maxWidth) {
        fontSize = Math.max(18, (fontSize * maxWidth) / widest);
        probe.font = fontAt(fontSize);
        lines = wrapTextLines(probe, raw, maxWidth);
    }
    const lineHeight = fontSize * 1.12;
    const centerX = viewportW * 0.5;
    const firstY = viewportH * 0.3 - ((lines.length - 1) * lineHeight) / 2;
    const drawLines = lines.map((text, i) => ({
        text,
        x: centerX,
        y: firstY + i * lineHeight,
        align: 'center',
    }));
    const mask = drawLinesMask(drawLines, viewportW, viewportH, fontAt(fontSize), cs ? cs.letterSpacing : 'normal');
    if (!mask) {
        return fallbackClusterPoints(centerX, viewportH * 0.3, viewportW, viewportH, count);
    }
    const region = {
        x: Math.max(0, Math.floor(viewportW * 0.06)),
        y: Math.max(0, Math.floor(firstY - lineHeight)),
        w: Math.max(1, Math.ceil(viewportW * 0.88)),
        h: Math.max(1, Math.ceil((lines.length + 1) * lineHeight)),
    };
    region.w = Math.min(region.w, mask.width - region.x);
    region.h = Math.min(region.h, mask.height - region.y);
    if (region.w < 2 || region.h < 2) {
        return fallbackClusterPoints(centerX, viewportH * 0.3, viewportW, viewportH, count);
    }
    const ctx = mask.getContext('2d');
    const image = ctx.getImageData(region.x, region.y, region.w, region.h);
    const points = sampleInkData(image.data, region.w, region.h, count);
    if (!points) {
        return fallbackClusterPoints(centerX, viewportH * 0.3, viewportW, viewportH, count);
    }
    return points.map((p) => ({ x: region.x + p.x, y: region.y + p.y }));
}

function buildHeadingFxPoints(section, viewportW, viewportH, count) {
    const info = getHeadingInfo(section);
    if (!info) return buildFallbackHeadingPoints(null, viewportW, viewportH, count);
    const { cs, rect, fontSize } = info;
    const offsetY = ancestorTranslateY(info.el, section);
    const fullText = transformHeadingText(info.raw, cs.textTransform);
    let lines = null;

    if (info.span) {
        const domLines = extractDomLineRects(info.span, info.raw, fontSize);
        if (domLines && domLines.length) {
            lines = domLines.map((line) => {
                const width = Math.max(1, line.right - line.left);
                let x = line.left;
                if (info.align === 'center') x = (line.left + line.right) / 2;
                else if (info.align === 'right') x = line.right;
                return {
                    text: transformHeadingText(line.text, cs.textTransform),
                    x,
                    y: line.cy - offsetY,
                    align: info.align,
                    width,
                };
            });
        }
    }

    if ((!lines || !lines.length) && !info.span) {
        const width = Math.max(1, rect.width);
        let x = rect.left;
        if (info.align === 'center') x = rect.left + rect.width / 2;
        else if (info.align === 'right') x = rect.right;
        lines = [
            {
                text: fullText,
                x,
                y: rect.top + rect.height / 2 - offsetY,
                align: info.align,
                width,
            },
        ];
    }

    if (!lines || !lines.length) {
        const measure = document.createElement('canvas').getContext('2d');
        if (measure) {
            measure.font = info.font;
            if ('letterSpacing' in measure) {
                measure.letterSpacing = info.letterSpacing && info.letterSpacing !== 'normal' ? info.letterSpacing : '0px';
            }
            const maxWidth = Math.max(80, rect.width - (info.align === 'left' ? fontSize * 0.55 : 0));
            const wrapped = wrapTextLines(measure, fullText, maxWidth);
            const lineHeight = parseFloat(cs.lineHeight);
            const stepY = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : fontSize * 1.1;
            let x = rect.left;
            if (info.align === 'center') x = rect.left + rect.width / 2;
            else if (info.align === 'right') x = rect.right;
            const firstCenter = rect.top + Math.min(rect.height, stepY) / 2 - offsetY;
            lines = wrapped.map((text, i) => ({
                text,
                x,
                y: firstCenter + i * stepY,
                align: info.align,
                width: measure.measureText(text).width,
            }));
        }
    }

    if (!lines || !lines.length) return buildFallbackHeadingPoints(info, viewportW, viewportH, count);

    const pad = Math.max(5, fontSize * 0.3);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const line of lines) {
        const width = line.width || 1;
        const left = line.align === 'center' ? line.x - width / 2 : line.align === 'right' ? line.x - width : line.x;
        minX = Math.min(minX, left - pad);
        maxX = Math.max(maxX, left + width + pad);
        minY = Math.min(minY, line.y - fontSize * 0.7 - pad * 0.5);
        maxY = Math.max(maxY, line.y + fontSize * 0.7 + pad * 0.5);
    }
    const region = {
        x: Math.max(0, Math.floor(minX)),
        y: Math.max(0, Math.floor(minY)),
        w: 0,
        h: 0,
    };
    region.w = Math.min(Math.ceil(maxX), viewportW) - region.x;
    region.h = Math.min(Math.ceil(maxY), viewportH) - region.y;
    if (region.w < 4 || region.h < 4) return buildFallbackHeadingPoints(info, viewportW, viewportH, count);

    const mask = drawLinesMask(lines, viewportW, viewportH, info.font, info.letterSpacing);
    if (!mask) return buildFallbackHeadingPoints(info, viewportW, viewportH, count);
    const ctx = mask.getContext('2d');
    const image = ctx.getImageData(region.x, region.y, region.w, region.h);
    const points = sampleInkData(image.data, region.w, region.h, count);
    if (!points || inkCountAtStep(image.data, region.w, region.h, 1, 48) < Math.min(80, count * 0.45)) {
        return buildFallbackHeadingPoints(info, viewportW, viewportH, count);
    }
    return points.map((p) => ({ x: region.x + p.x, y: region.y + p.y }));
}

const FX_TOKEN_RE = /[\p{L}\p{N}]+(?:['’\-/&.+][\p{L}\p{N}]+)*#?/gu;
const FX_SKIP_SELECTOR =
    'script,style,noscript,template,svg,canvas,button,select,option,.filter-bar,.hero-actions,.hero-scroll-cue,.hero-socials,.project-category-badge,.studio-scope-badge';

// Reverse transitions land on a random real word visible in the destination
// section. Prediction runs before the deck swap, so rects are shifted to the
// destination scroll offset with in-flight transforms removed.
function pickVisibleWord(section, viewportW, viewportH, avoid) {
    if (!section) return null;
    const maxScroll = Math.max(0, docEl.scrollHeight - window.innerHeight);
    const targetScroll = clamp(section.offsetTop, 0, maxScroll);
    const shiftY = targetScroll - window.scrollY;
    const nav = document.querySelector('.site-nav');
    const navHeight = nav ? nav.offsetHeight : 0;
    const seenWords = new Set();
    const candidates = [];

    const consider = (text, r, cs) => {
        if (!text || text.trim().length < 2) return;
        if (!r || r.width < 6 || r.height < 6) return;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (cx <= 4 || cx >= viewportW - 4 || cy <= navHeight || cy >= viewportH - 4) return;
        candidates.push({
            text,
            rect: { left: r.left, top: r.top, width: r.width, height: r.height },
            fontStyle: cs.fontStyle || 'normal',
            fontWeight: cs.fontWeight || '400',
            fontSize: parseFloat(cs.fontSize) || 14,
            fontFamily: cs.fontFamily || FX_WORD_FONT,
            letterSpacing: cs.letterSpacing || 'normal',
        });
    };

    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
        const value = node.nodeValue;
        if (!value || !value.trim()) continue;
        const parent = node.parentElement;
        if (!parent) continue;
        if (parent.closest(FX_SKIP_SELECTOR)) continue;

        const wordEl = parent.closest('word');
        if (wordEl) {
            if (seenWords.has(wordEl)) continue;
            seenWords.add(wordEl);
            const wordText = wordEl.textContent.replace(/\s+/g, ' ').trim();
            if (!wordText) continue;
            const cs = getComputedStyle(wordEl);
            const rect = wordEl.getBoundingClientRect();
            const offsetY = ancestorTranslateY(wordEl, section);
            consider(
                transformHeadingText(wordText, cs.textTransform),
                { left: rect.left, top: rect.top - shiftY - offsetY, width: rect.width, height: rect.height },
                cs
            );
            continue;
        }

        let hidden = false;
        for (let el = parent; el && el !== section.parentElement; el = el.parentElement) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') {
                hidden = true;
                break;
            }
        }
        if (hidden) continue;

        const span = parent.closest('.decode-text');
        const source =
            span && span.dataset.original && span.dataset.original.length === value.length
                ? span.dataset.original
                : value;
        const cs = getComputedStyle(parent);
        const offsetY = ancestorTranslateY(parent, section);
        FX_TOKEN_RE.lastIndex = 0;
        let match;
        while ((match = FX_TOKEN_RE.exec(source))) {
            const rawToken = match[0];
            if (rawToken.length > 42) continue;
            const range = document.createRange();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + rawToken.length);
            let rect = null;
            try {
                rect = range.getBoundingClientRect();
            } catch (err) {
                rect = null;
            }
            if (!rect) continue;
            consider(
                transformHeadingText(rawToken, cs.textTransform),
                { left: rect.left, top: rect.top - shiftY - offsetY, width: rect.width, height: rect.height },
                cs
            );
        }
    }
    if (!candidates.length) return null;
    const avoidNorm = String(avoid || '').trim().toUpperCase();
    const filtered = candidates.filter((c) => c.text.trim().toUpperCase() !== avoidNorm);
    const usable = filtered.length ? filtered : candidates;
    return usable[Math.floor(Math.random() * usable.length)];
}

function buildWordTargetFxPoints(target, viewportW, viewportH, count) {
    if (!target || !target.rect) return null;
    const rect = target.rect;
    const fontSize = Math.max(8, target.fontSize || 14);
    const pad = Math.max(4, Math.min(16, fontSize * 0.45));
    const left = rect.left - pad;
    const top = rect.top - pad;
    const regionW = Math.max(8, Math.ceil(rect.width + pad * 2));
    const regionH = Math.max(8, Math.ceil(rect.height + pad * 2));
    if (left > viewportW || top > viewportH || left + regionW < 0 || top + regionH < 0) return null;
    const scale = clamp(56 / fontSize, 2, 6);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.ceil(regionW * scale));
    canvas.height = Math.max(2, Math.ceil(regionH * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.font = `${target.fontStyle} ${target.fontWeight} ${fontSize}px ${target.fontFamily}`;
    if ('letterSpacing' in ctx) {
        ctx.letterSpacing = target.letterSpacing && target.letterSpacing !== 'normal' ? target.letterSpacing : '0px';
    }
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(target.text, rect.left - left, rect.top - top + rect.height / 2);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const desired = Math.round(clamp((rect.width * rect.height) / 10, 110, count));
    if (inkCountAtStep(image.data, canvas.width, canvas.height, 1, 48) < Math.min(40, desired * 0.3)) {
        return null;
    }
    const points = sampleInkData(image.data, canvas.width, canvas.height, desired);
    if (!points) return null;
    return {
        points: points.map((p) => ({ x: left + p.x / scale, y: top + p.y / scale })),
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    };
}

function createFxOverlay() {
    if (!document.body) return null;
    const canvas = document.createElement('canvas');
    canvas.id = 'matrix-fx';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:none;pointer-events:none;z-index:4;';
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        canvas.remove();
        return null;
    }
    return { canvas, ctx, dpr: 1, cssW: 1, cssH: 1, active: false, state: null };
}

function resizeFxOverlay(fx) {
    if (!fx) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    fx.cssW = width;
    fx.cssH = height;
    fx.dpr = dpr;
    const pixelW = Math.max(1, Math.round(width * dpr));
    const pixelH = Math.max(1, Math.round(height * dpr));
    if (fx.canvas.width !== pixelW) fx.canvas.width = pixelW;
    if (fx.canvas.height !== pixelH) fx.canvas.height = pixelH;
    fx.ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!fx.active) {
        fx.ctx.clearRect(0, 0, fx.canvas.width, fx.canvas.height);
        fx.canvas.style.display = 'none';
    }
}

function clearFxOverlay(fx) {
    if (!fx) return;
    fx.active = false;
    fx.state = null;
    fx.ctx.setTransform(1, 0, 0, 1, 0, 0);
    fx.ctx.globalCompositeOperation = 'source-over';
    fx.ctx.globalAlpha = 1;
    fx.ctx.clearRect(0, 0, fx.canvas.width, fx.canvas.height);
    fx.canvas.style.display = 'none';
}

function showFxOverlay(fx) {
    if (!fx) return;
    fx.active = true;
    fx.canvas.style.display = 'block';
}

function startWordDiveFx(fx, word, options) {
    if (!fx) return;
    clearFxOverlay(fx);
    const opts = options || {};
    const width = fx.cssW;
    const height = fx.cssH;
    let wordFx = buildWordFxPoints(word, width, height, FX_PARTICLES);
    if (!wordFx) {
        wordFx = {
            points: fallbackClusterPoints(width * 0.5, height * 0.46, width, height, FX_PARTICLES),
            center: { x: width * 0.5, y: height * 0.46 },
            size: 48,
        };
    }
    const seed = ((Date.now() & 0xfffff) ^ Math.imul(wordFx.points.length, 2654435761)) >>> 0;
    const rand = mulberry32(seed);
    const particles = wordFx.points.map((point) => ({
        wx: point.x,
        wy: point.y,
        sx: point.x + (rand() * 2 - 1) * 10,
        sy: point.y - (70 + rand() * Math.max(170, height * 0.45)),
        delay: rand(),
        scatterAngle: rand() * Math.PI * 2,
        scatterDist: 0.45 + rand() * 1.05,
        swirl: rand(),
        mix: rand(),
        size: 0.78 + rand() * 0.5,
        dissolve: rand(),
        shard: 0.62 + rand() * 0.76,
    }));

    // Nexus links: each piece stays tethered to its two nearest neighbors in
    // the assembled word, forming the web that stretches during the shatter.
    const links = [];
    const seenLinks = new Set();
    const addLink = (a, b) => {
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        const key = lo * 10000 + hi;
        if (seenLinks.has(key)) return;
        seenLinks.add(key);
        links.push([lo, hi]);
    };
    for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        let first = -1;
        let second = -1;
        let firstD = Infinity;
        let secondD = Infinity;
        for (let j = 0; j < particles.length; j++) {
            if (j === i) continue;
            const b = particles[j];
            const dx = a.wx - b.wx;
            const dy = a.wy - b.wy;
            const d = dx * dx + dy * dy;
            if (d < firstD) {
                secondD = firstD;
                second = first;
                firstD = d;
                first = j;
            } else if (d < secondD) {
                secondD = d;
                second = j;
            }
        }
        if (first >= 0) addLink(i, first);
        if (second >= 0) addLink(i, second);
    }

    fx.state = {
        word,
        center: wordFx.center,
        particles,
        links,
        headingPoints: null,
        targetRect: null,
        reverseTarget: opts.target || null,
        buffers: null,
    };
}

function getFxBuffers(state) {
    if (state.buffers) return state.buffers;
    const n = state.particles.length;
    state.buffers = {
        px: new Float32Array(n),
        py: new Float32Array(n),
        pa: new Float32Array(n),
        ps: new Float32Array(n),
        pm: new Float32Array(n),
        pt: new Float32Array(n),
    };
    return state.buffers;
}

function attachHeadingFx(fx, section) {
    if (!fx || !fx.active || !fx.state) return;
    fx.state.headingPoints = buildHeadingFxPoints(section, fx.cssW, fx.cssH, FX_PARTICLES);
}

function wordScatterPosition(particle, center, minDim, d) {
    const punch = easeInCubic(d);
    const zoom = 1.16 + punch * 1.8;
    const dx = particle.wx - center.x;
    const dy = particle.wy - center.y;
    const radial = Math.atan2(dy, dx);
    const scatter = (0.22 + particle.scatterDist * 0.55) * minDim * 0.55 * easeOutCubic(d);
    return {
        x: center.x + dx * zoom + Math.cos(particle.scatterAngle + radial * 0.35) * scatter,
        y: center.y + dy * zoom + Math.sin(particle.scatterAngle + radial * 0.35) * scatter,
    };
}

function drawWordDiveFx(fx, progress) {
    if (!fx || !fx.active || !fx.state) return;
    if (progress >= 1) {
        clearFxOverlay(fx);
        return;
    }
    const state = fx.state;
    const width = fx.cssW;
    const height = fx.cssH;
    const ctx = fx.ctx;
    ctx.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);

    const T_ASSEMBLE = 0.24;
    const T_DIVE = 0.4;
    const T_SHATTER = 0.58;
    const T_FORM = 0.86;
    const center = state.center;
    const heading = state.headingPoints;
    const minDim = Math.min(width, height);
    const wordDot = clamp((minDim / 420) * 2.4, 2.1, 4.3);
    const headingDot = Math.max(1.8, wordDot * 0.72);
    const targetDotScale =
        state.reverseTarget && state.targetRect ? clamp(state.targetRect.height / 52, 0.55, 1) : 1;
    const particles = state.particles;
    const buffers = getFxBuffers(state);
    const px = buffers.px;
    const py = buffers.py;
    const pa = buffers.pa;
    const ps = buffers.ps;
    const pm = buffers.pm;
    const pt = buffers.pt;
    const frameForm = clamp((progress - T_SHATTER) / (T_FORM - T_SHATTER), 0, 1);
    const nexusPhase = progress > T_DIVE && progress <= T_FORM;
    const shardPhase = progress > T_DIVE;

    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        pa[i] = 0;
        let x = 0;
        let y = 0;
        let size = 0;
        let alpha = 0;
        let mix = 0;
        let trail = 0;

        if (progress <= T_DIVE) {
            const ramp = Math.max(0.01, T_ASSEMBLE - p.delay * 0.08);
            const local = clamp((progress - p.delay * 0.08) / ramp, 0, 1);
            const assembled = easeOutCubic(local);
            const zoom =
                progress > T_ASSEMBLE
                    ? 1 + ((progress - T_ASSEMBLE) / (T_DIVE - T_ASSEMBLE)) * 0.16
                    : 1;
            const wx = center.x + (p.wx - center.x) * zoom;
            const wy = center.y + (p.wy - center.y) * zoom;
            x = p.sx + (wx - p.sx) * assembled;
            y = p.sy + (wy - p.sy) * assembled;
            trail = local < 1 ? (1 - local) * 16 + 3 : 0;
            size = wordDot * p.size * (1 + (zoom - 1) * 0.6);
            alpha = smooth01(clamp(progress / 0.04, 0, 1)) * (0.82 + p.mix * 0.18);
            mix = 0.32 + p.mix * 0.42;
        } else if (progress <= T_SHATTER) {
            const d = clamp((progress - T_DIVE) / (T_SHATTER - T_DIVE), 0, 1);
            const point = wordScatterPosition(p, center, minDim, d);
            x = point.x;
            y = point.y;
            size = wordDot * p.size * (1 + 0.9 * easeInCubic(d)) * (1 - 0.3 * d);
            alpha = 1 - 0.22 * d;
            mix = 0.62 + p.mix * 0.35;
        } else if (progress <= T_FORM) {
            const scatter = wordScatterPosition(p, center, minDim, 1);
            const hasTarget = !heading || i < heading.length;
            if (!hasTarget) {
                const drift = smooth01(frameForm);
                x = scatter.x + Math.cos(p.scatterAngle) * drift * minDim * 0.09;
                y = scatter.y + Math.sin(p.scatterAngle) * drift * minDim * 0.09;
                size = wordDot * p.size * (1 - 0.45 * drift);
                alpha = 0.8 * (1 - drift);
                mix = 0.7;
            } else {
                const frame = frameForm;
                const local = clamp((frame - p.delay * 0.22) / (1 - p.delay * 0.22), 0, 1);
                const eased = easeInOutCubic(local);
                const target = heading
                    ? heading[i]
                    : {
                          x: width * 0.5 + (p.mix - 0.5) * width * 0.34,
                          y: height * 0.3 + (p.scatterDist - 0.95) * height * 0.12,
                      };
                const arc = Math.sin(Math.PI * local) * (0.06 + p.swirl * 0.14) * minDim * 0.5;
                const angle = p.swirl * Math.PI * 2 + local * 2.4;
                x = scatter.x + (target.x - scatter.x) * eased + Math.cos(angle) * arc;
                y = scatter.y + (target.y - scatter.y) * eased + Math.sin(angle) * arc;
                size =
                    wordDot * p.size * 0.9 * (1 - eased) +
                    headingDot * p.size * targetDotScale * eased;
                alpha = 0.8 + eased * 0.2;
                mix = 0.62 + 0.34 * eased + p.mix * 0.08;
            }
        } else {
            const hasTarget = !heading || i < heading.length;
            if (!hasTarget) continue;
            const target = heading
                ? heading[i]
                : {
                      x: width * 0.5 + (p.mix - 0.5) * width * 0.34,
                      y: height * 0.3 + (p.scatterDist - 0.95) * height * 0.12,
                  };
            const dissolveStart = T_FORM + p.dissolve * (1 - T_FORM) * 0.5;
            const local = clamp((progress - dissolveStart) / (1 - dissolveStart), 0, 1);
            const eased = smooth01(local);
            const angle = p.scatterAngle;
            x = target.x + Math.cos(angle) * eased * (8 + p.swirl * 22);
            y = target.y + Math.sin(angle) * eased * (8 + p.swirl * 22) - eased * 14;
            size = headingDot * p.size * (1 - eased * 0.65) * targetDotScale;
            alpha = 1 - eased;
            mix = 0.96;
            if (alpha <= 0.002) continue;
        }

        px[i] = x;
        py[i] = y;
        pa[i] = alpha;
        ps[i] = size;
        pm[i] = mix;
        pt[i] = trail;
    }

    if (nexusPhase && state.links && state.links.length) {
        const rampIn =
            progress <= T_SHATTER
                ? smooth01(clamp((progress - T_DIVE) / (T_SHATTER - T_DIVE), 0, 1))
                : 1;
        const rampOut = 1 - 0.82 * smooth01(frameForm);
        const netAlpha = rampIn * rampOut;
        if (netAlpha > 0.01) {
            ctx.globalAlpha = netAlpha * 0.4;
            ctx.strokeStyle = 'rgb(150, 245, 198)';
            ctx.lineWidth = Math.max(0.7, Math.min(1.4, minDim / 900));
            const maxDistSq = Math.pow(minDim * 0.52, 2);
            ctx.beginPath();
            for (let l = 0; l < state.links.length; l++) {
                const pair = state.links[l];
                const a = pair[0];
                const b = pair[1];
                if (pa[a] < 0.06 || pa[b] < 0.06) continue;
                const dx = px[a] - px[b];
                const dy = py[a] - py[b];
                if (dx * dx + dy * dy > maxDistSq) continue;
                ctx.moveTo(px[a], py[a]);
                ctx.lineTo(px[b], py[b]);
            }
            ctx.stroke();
        }
    }

    for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const a = clamp(pa[i], 0, 1);
        if (a <= 0.002) continue;
        const x = px[i];
        const y = py[i];
        const size = ps[i];
        const trail = pt[i];
        const tone = clamp(pm[i], 0, 1);
        const r = Math.round(150 + (230 - 150) * tone);
        const g = Math.round(149 + (229 - 149) * tone);
        const b = Math.round(146 + (224 - 146) * tone);

        if (shardPhase) {
            const radius = size * 1.15;
            const halfW = radius * p.shard;
            const halfH = radius / p.shard;
            ctx.globalAlpha = a * 0.16;
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            const halo = size * 2.7;
            ctx.fillRect(x - halo / 2, y - halo / 2, halo, halo);
            ctx.globalAlpha = a * 0.72;
            ctx.beginPath();
            ctx.moveTo(x, y - halfH);
            ctx.lineTo(x + halfW, y);
            ctx.lineTo(x, y + halfH);
            ctx.lineTo(x - halfW, y);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = a;
            ctx.fillStyle = tone > 0.55 ? 'rgb(225,255,210)' : 'rgb(180,245,195)';
            const core = size * 0.72;
            ctx.fillRect(x - core / 2, y - core / 2, core, core);
        } else {
            if (trail > 0) {
                ctx.globalAlpha = a * 0.26;
                ctx.fillStyle = `rgb(${r},${g},${b})`;
                ctx.fillRect(x - size * 0.35, y - trail, size * 0.7, trail);
            }
            ctx.globalAlpha = a * 0.16;
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            const halo = size * 2.7;
            ctx.fillRect(x - halo / 2, y - halo / 2, halo, halo);
            ctx.globalAlpha = a * 0.62;
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            const body = size * 1.55;
            ctx.fillRect(x - body / 2, y - body / 2, body, body);
            ctx.globalAlpha = a;
            ctx.fillStyle = tone > 0.55 ? 'rgb(225,255,210)' : 'rgb(180,245,195)';
            ctx.fillRect(x - size / 2, y - size / 2, size, size);
        }
    }

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
}

function beginFloatFx(fx, now) {
    if (!fx || !fx.state) return;
    const state = fx.state;
    if (state.float) return;
    const buffers = state.buffers;
    const rand = mulberry32(((now | 0) ^ Math.imul(state.particles.length, 2246822519)) >>> 0);
    const floats = [];
    const count = clamp(Math.round(state.particles.length * 0.06), 12, 30);
    for (let i = 0; i < count; i++) {
        const src = Math.floor((i / count) * state.particles.length) % state.particles.length;
        let x = state.center.x + (rand() * 2 - 1) * 40;
        let y = state.center.y + (rand() * 2 - 1) * 40;
        if (buffers) {
            const bx = buffers.px[src];
            const by = buffers.py[src];
            if (Number.isFinite(bx) && Number.isFinite(by)) {
                x = bx;
                y = by;
            }
        }
        floats.push({
            x: x + (rand() * 2 - 1) * 14,
            y: y + (rand() * 2 - 1) * 14,
            angle: rand() * Math.PI * 2,
            speed: 14 + rand() * 26,
            turn: (rand() - 0.5) * 2.2,
            flutter: 0.5 + rand() * 1.4,
            flap: rand() * Math.PI * 2,
            flapSpeed: 6 + rand() * 7,
            size: 2 + rand() * 2.6,
            delay: rand() * 0.25,
            life: 1.7 + rand() * 1.5,
            tone: rand(),
            alpha: 0,
            wing: 0,
            lifeT: 0,
        });
    }
    state.float = { start: now, last: now, particles: floats };
}

function drawFloatFx(fx, now) {
    if (!fx || !fx.active || !fx.state) return;
    const state = fx.state;
    const float = state.float;
    if (!float) {
        clearFxOverlay(fx);
        return;
    }
    const dt = Math.min(0.05, Math.max(0, (now - float.last) / 1000));
    float.last = now;
    const elapsed = (now - float.start) / 1000;
    const ctx = fx.ctx;
    const width = fx.cssW;
    const height = fx.cssH;
    ctx.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);

    let alive = false;
    for (let i = 0; i < float.particles.length; i++) {
        const b = float.particles[i];
        const age = elapsed - b.delay;
        if (age < 0) {
            alive = true;
            b.alpha = 0;
            continue;
        }
        const lifeT = age / b.life;
        if (lifeT >= 1) {
            b.alpha = 0;
            continue;
        }
        alive = true;
        b.lifeT = lifeT;
        b.alpha = smooth01(clamp(age / 0.3, 0, 1)) * (1 - smooth01(lifeT)) * (0.55 + b.tone * 0.45);
        b.wing = Math.abs(Math.sin(age * b.flapSpeed + b.flap));
        b.angle += b.turn * dt;
        b.x += Math.cos(b.angle) * b.speed * dt + Math.sin(age * 2.4 + b.flap) * b.flutter * dt * 22;
        b.y += Math.sin(b.angle) * b.speed * dt + Math.cos(age * 1.9 + b.flap) * b.flutter * dt * 16 - dt * 7;
    }
    if (!alive) {
        clearFxOverlay(fx);
        return;
    }

    ctx.globalCompositeOperation = 'lighter';

    // Faint nexus tethers keep the drifting pieces reading as one swarm.
    ctx.globalAlpha = 0.1;
    ctx.strokeStyle = 'rgb(150, 245, 198)';
    ctx.lineWidth = 0.8;
    const maxDist = Math.min(width, height) * 0.16;
    const maxDistSq = maxDist * maxDist;
    ctx.beginPath();
    for (let i = 0; i < float.particles.length; i++) {
        const a = float.particles[i];
        if (a.alpha <= 0.04) continue;
        for (let j = i + 1; j < float.particles.length; j++) {
            const b = float.particles[j];
            if (b.alpha <= 0.04) continue;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            if (dx * dx + dy * dy > maxDistSq) continue;
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
        }
    }
    ctx.stroke();

    for (let i = 0; i < float.particles.length; i++) {
        const b = float.particles[i];
        const a = b.alpha;
        if (a <= 0.004) continue;
        const tone = b.tone;
        const r = Math.round(150 + (230 - 150) * tone);
        const g = Math.round(149 + (229 - 149) * tone);
        const bl = Math.round(146 + (224 - 146) * tone);
        const size = b.size * (1 - b.lifeT * 0.35);
        const wing = 0.2 + b.wing * 0.8;
        const halfH = size * 1.05;
        const halfW = size * (0.55 + wing * 1.6);
        ctx.globalAlpha = a * 0.14;
        ctx.fillStyle = `rgb(${r},${g},${bl})`;
        const halo = size * 5.5;
        ctx.fillRect(b.x - halo / 2, b.y - halo / 2, halo, halo);
        ctx.globalAlpha = a * 0.7;
        ctx.fillStyle = `rgb(${r},${g},${bl})`;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - halfW, b.y - halfH);
        ctx.lineTo(b.x - halfW * 0.5, b.y);
        ctx.lineTo(b.x - halfW, b.y + halfH);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x + halfW, b.y - halfH);
        ctx.lineTo(b.x + halfW * 0.5, b.y);
        ctx.lineTo(b.x + halfW, b.y + halfH);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = a;
        ctx.fillStyle = tone > 0.55 ? 'rgb(225,255,210)' : 'rgb(180,245,195)';
        const core = size * 0.9;
        ctx.fillRect(b.x - core / 2, b.y - core / 2, core, core);
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
}

function fallbackNoWebgl() {
    diveState.onTarget = null;
    diveState.onEnter = null;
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
        uAccent: { value: new THREE.Vector3(85 / 255, 94 / 255, 102 / 255) },
        uBright: { value: new THREE.Vector3(150 / 255, 159 / 255, 166 / 255) },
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

    const rainBuilt = buildRainGeometry(THREE);
    const geometry = rainBuilt.geometry;
    const rainHeads = rainBuilt.heads;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);

    const fx = prefersReducedMotion ? null : createFxOverlay();
    if (fx) resizeFxOverlay(fx);

    // Word highlights: when a falling rain column head crosses an
    // impressive short word in the active section (bold terms, neutral
    // .exp-src spans, titles, chips - never company/studio titles, links, section
    // headings, or the God of War title), a CSS system-glitch effect
    // distorts it briefly (RGB split, slice tears). For multi-word
    // phrases only a single word is glitched at a time (e.g. just
    // "Addressables" or just "pooling" in "Addressables pooling"):
    // that word is wrapped in a span for the duration of the effect
    // and unwrapped afterwards, so the text itself is never changed
    // and surrounding layout cannot shift.
    // Only short words (<=64 chars) are candidates; long sentences/paragraphs
    // are never highlighted. A timed fallback picks random visible words if
    // no column has crossed one recently, so key terms still get seen.
    const highlightCandidates = [];
    let highlightTimer = 0;
    let lastHighlightAt = performance.now();
    let lastPassCheck = 0;
    let passCheckW = 0;
    let passCheckH = 0;
    const HIGHLIGHT_SELECTOR =
        '.hero-subtitle, b, strong, .exp-src, .project-title, .shader-title, .tech-chip, .skill-chip, .edu-degree, .cert-title, .contact-email';
    const HIGHLIGHT_EXCLUDE =
        '.company-name, .studio-group-title, .edu-institution, .section-title, .contact-title, #title, .site-footer, footer, nav, button';
    if (!prefersReducedMotion && diveState.sections) {
        if (!document.getElementById('exp-highlight-style')) {
            const style = document.createElement('style');
            style.id = 'exp-highlight-style';
            style.textContent =
                '@keyframes expGlitch{' +
                '0%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '8%{clip-path:inset(0 0 10% 0);text-shadow:-2px 0 #ff3b3b,2px 0 #4de3ff;}' +
                '16%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '24%{clip-path:inset(0 0 15% 0);text-shadow:-2px 0 #4de3ff,2px 0 #ff3b3b;}' +
                '32%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '40%{clip-path:inset(0 0 20% 0);text-shadow:-2px 0 #ff3b3b,2px 0 #4de3ff;}' +
                '48%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '56%{clip-path:inset(0 0 6% 0);text-shadow:-2px 0 #4de3ff,2px 0 #ff3b3b;}' +
                '64%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '72%{clip-path:inset(0 0 12% 0);text-shadow:-2px 0 #ff3b3b,2px 0 #4de3ff;}' +
                '100%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '}' +
                '@keyframes expGlitchWord{' +
                '0%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '8%{clip-path:inset(0 0 10% 0);text-shadow:-2px 0 #39ff14,2px 0 #4de3ff;}' +
                '16%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '24%{clip-path:inset(0 0 15% 0);text-shadow:-2px 0 #4de3ff,2px 0 #39ff14;}' +
                '32%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '40%{clip-path:inset(0 0 20% 0);text-shadow:-2px 0 #39ff14,2px 0 #4de3ff;}' +
                '48%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '56%{clip-path:inset(0 0 6% 0);text-shadow:-2px 0 #4de3ff,2px 0 #39ff14;}' +
                '64%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '72%{clip-path:inset(0 0 12% 0);text-shadow:-2px 0 #39ff14,2px 0 #4de3ff;}' +
                '100%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '}' +
                '@keyframes expGlitchActive{' +
                '0%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '8%{clip-path:inset(0 0 10% 0);text-shadow:-2px 0 #ff3b3b,2px 0 #4dd2ff;}' +
                '16%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '24%{clip-path:inset(0 0 15% 0);text-shadow:-2px 0 #4dd2ff,2px 0 #ff3b3b;}' +
                '32%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '40%{clip-path:inset(0 0 20% 0);text-shadow:-2px 0 #ff3b3b,2px 0 #4dd2ff;}' +
                '48%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '56%{clip-path:inset(0 0 6% 0);text-shadow:-2px 0 #4dd2ff,2px 0 #ff3b3b;}' +
                '64%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '72%{clip-path:inset(0 0 12% 0);text-shadow:-2px 0 #ff3b3b,2px 0 #4dd2ff;}' +
                '100%{clip-path:inset(0 0 0 0);text-shadow:0 0 0 rgba(0,0,0,0);}' +
                '}' +
                '.exp-glow{' +
                'animation:expGlitchWord 1450ms ease-out forwards;' +
                '}' +
                ':is(.btn-primary,.btn-outline,.filter-btn,.project-link-btn,.copy-btn,.nav-resume-btn,.social-icon-btn,.nav-link,button):not(.nav-link.active):not(.filter-btn.active):hover,' +
                ':is(.btn-primary,.btn-outline,.filter-btn,.project-link-btn,.copy-btn,.nav-resume-btn,.social-icon-btn,.nav-link,button):not(.nav-link.active):not(.filter-btn.active):focus-visible{' +
                'animation:expGlitch 1450ms ease-out infinite;' +
                '}' +
                '.nav-link.active,' +
                '.filter-btn.active{' +
                'animation:expGlitchActive 1450ms ease-out infinite;' +
                '}'
            document.head.appendChild(style);
        }
        diveState.sections.forEach((section) => {
            section.querySelectorAll(HIGHLIGHT_SELECTOR).forEach((el) => {
                if (el.closest('a') || el.closest(HIGHLIGHT_EXCLUDE)) return;
                // Role lines (e.g. "Junior Engineer – ... • Remote") are not
                // impressive words.
                if (el.matches('.job-role')) return;
                const original = el.textContent.replace(/\s+/g, ' ').trim();
                if (!original || original.length < 3 || original.length > 64) return;
                // Lead-in labels like "Co-op Features & PS5 LEM Optimization:"
                // (bold text that ends with a colon) are not impressive words.
                if (original.endsWith(':')) return;
                if (/(mega\s*cat|dk\s*mads|dkmads|myanmar\s*51|god of war)/i.test(original)) return;
                el.classList.add('exp-highlight');
                highlightCandidates.push({ el, original, section, cooldownUntil: 0 });
            });
        });
    }

    // Collect the glitch-eligible word tokens inside a candidate:
    // whitespace-separated tokens with at least 3 alphanumeric
    // characters including a letter, skipping anything inside links
    // or aria-hidden decorations (e.g. the "<" / ">" around titles).
    function eligibleWordTokens(el) {
        const tokens = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                const parentEl = node.parentElement;
                if (parentEl && (parentEl.closest('a') || parentEl.closest('[aria-hidden="true"]'))) {
                    return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            },
        });
        // Splitting a text node inside a flex/grid container turns each
        // run into a separate item: edge spaces are trimmed and the
        // container's min-content changes, shifting sibling layout
        // (e.g. the badge beside a shader title). Skip those tokens.
        const flexCache = new Map();
        const parentIsFlexOrGrid = (parentEl) => {
            if (!parentEl) return false;
            if (!flexCache.has(parentEl)) {
                const display = window.getComputedStyle(parentEl).display;
                flexCache.set(parentEl, display.includes('flex') || display.includes('grid'));
            }
            return flexCache.get(parentEl);
        };
        let node;
        while ((node = walker.nextNode())) {
            if (parentIsFlexOrGrid(node.parentElement)) continue;
            const text = node.nodeValue;
            const re = /\S+/g;
            let match;
            while ((match = re.exec(text))) {
                const alnum = match[0].replace(/[^A-Za-z0-9]/g, '');
                if (alnum.length >= 3 && /[A-Za-z]/.test(alnum)) {
                    tokens.push({ node, index: match.index, text: match[0] });
                }
            }
        }
        return tokens;
    }

    // Wrap a single word token in a glowing span, splitting its text
    // node so the surrounding text is preserved character-for-character.
    function wrapWordToken(token) {
        const node = token.node;
        const parent = node.parentNode;
        if (!parent) return null;
        const text = node.nodeValue;
        const before = text.slice(0, token.index);
        const after = text.slice(token.index + token.text.length);
        const span = document.createElement('span');
        span.className = 'exp-highlight exp-glow exp-word';
        span.textContent = token.text;
        if (before) parent.insertBefore(document.createTextNode(before), node);
        parent.insertBefore(span, node);
        if (after) parent.insertBefore(document.createTextNode(after), node);
        parent.removeChild(node);
        return span;
    }

    function unwrapWordSpan(span) {
        const parent = span.parentNode;
        if (!parent) return;
        parent.replaceChild(document.createTextNode(span.textContent), span);
        parent.normalize();
    }

    function clearHighlightGlow(item) {
        item.el.classList.remove('exp-glow');
        if (item._wordSpan) {
            const span = item._wordSpan;
            item._wordSpan = null;
            span.classList.remove('exp-glow', 'exp-highlight');
            unwrapWordSpan(span);
        }
    }

    function isGlowing(item) {
        return (
            item.el.classList.contains('exp-glow') ||
            !!(item._wordSpan && item._wordSpan.classList.contains('exp-glow'))
        );
    }

    function fireHighlight(item, now) {
        item.cooldownUntil = now + 10000;
        lastHighlightAt = now;
        // The rain brightens in time with the glitch so the word reads as
        // struck by the column passing through the field around it.
        boostTarget = Math.max(boostTarget, 0.55);
        clearHighlightGlow(item);
        const glowId = (item._glowId || 0) + 1;
        item._glowId = glowId;
        const scheduleClear = () => {
            window.setTimeout(() => {
                if (item._glowId === glowId) clearHighlightGlow(item);
            }, 1450);
        };
        // Multi-word phrases glitch a single word only: pick one
        // eligible word at random and glow just that word's span.
        // Phrases with no eligible word outside flex/grid containers
        // (e.g. shader titles) fall through to the whole-element glow
        // below, preserving their internal spacing and layout.
        if (item.original.includes(' ')) {
            const tokens = eligibleWordTokens(item.el);
            if (tokens.length) {
                const token = tokens[Math.floor(Math.random() * tokens.length)];
                const span = wrapWordToken(token);
                if (span) {
                    item._wordSpan = span;
                    scheduleClear();
                    return;
                }
            }
        }
        item.el.classList.remove('exp-glow');
        void item.el.offsetWidth;
        item.el.classList.add('exp-glow');
        scheduleClear();
    }

    // Fallback only: if no rain column has crossed a word for a while, pick
    // random visible words so key terms still get their moment.
    function runWordHighlights() {
        if (prefersReducedMotion || flying || !diveState.sections) return;
        const now = performance.now();
        if (now - lastHighlightAt < 2600) return;
        const activeSection = diveState.sections[diveState.targetIndex];
        if (!activeSection) return;
        const viewportH = window.innerHeight;
        const visible = highlightCandidates.filter((item) => {
            if (item.section !== activeSection || item.cooldownUntil > now) return false;
            const rect = item.el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.bottom > 70 && rect.top < viewportH - 10;
        });
        if (!visible.length) return;
        const pool = visible.slice();
        const count = Math.min(visible.length, 2 + Math.floor(Math.random() * 2));
        const picks = [];
        while (picks.length < count && pool.length) {
            picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
        }
        picks.forEach((item, i) => {
            window.setTimeout(() => fireHighlight(item, performance.now()), i * 190);
        });
    }

    const TAN_HALF_FOV = Math.tan(((FOV * Math.PI) / 180) / 2);

    function glslMod(v, m) {
        return v - m * Math.floor(v / m);
    }

    // Mirror of the vertex shader's head position for one rain column.
    function rainHeadScreen(head, time, cameraZ, density) {
        const band = BANDS[head.band];
        const df = clamp((density - head.seed) * 5, 0, 1);
        if (df <= 0.3) return null;
        const d = glslMod(head.zBase + cameraZ, band.zRange) + band.zMin;
        const y = glslMod(head.y0 - time * band.speed + band.yHalf, 2 * band.yHalf) - band.yHalf;
        const ndcX = head.x / (d * TAN_HALF_FOV * camera.aspect);
        const ndcY = y / (d * TAN_HALF_FOV);
        return {
            x: ((ndcX + 1) / 2) * window.innerWidth,
            y: ((1 - ndcY) / 2) * window.innerHeight,
        };
    }

    // Primary trigger: when a falling column head crosses into a candidate
    // word's rect, that word lights up as the rain passes through it.
    function checkRainPassHighlights(now) {
        if (prefersReducedMotion || flying || !diveState.sections || !highlightCandidates.length) return;
        if (now - lastPassCheck < 90) return;
        const gap = now - lastPassCheck;
        lastPassCheck = now;
        const activeSection = diveState.sections[diveState.targetIndex];
        if (!activeSection) return;
        const viewW = window.innerWidth;
        const viewH = window.innerHeight;
        const resized = viewW !== passCheckW || viewH !== passCheckH;
        passCheckW = viewW;
        passCheckH = viewH;

        const visible = [];
        for (const item of highlightCandidates) {
            if (item.section !== activeSection || item.cooldownUntil > now) continue;
            const rect = item.el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 70 || rect.top >= viewH - 10) continue;
            visible.push({ item, rect });
        }
        if (!visible.length) return;

        const cameraZ = -dive * TRAVEL;
        const density = densityFor(dive);
        let fired = false;
        for (const head of rainHeads) {
            const pos = rainHeadScreen(head, rainTime, cameraZ, density);
            if (!pos) {
                head.lastY = null;
                continue;
            }
            const prevY = head.lastY;
            head.lastY = pos.y;
            if (fired || prevY === null || resized || gap > 250) continue;
            if (pos.y <= prevY) continue;
            for (const entry of visible) {
                const r = entry.rect;
                if (pos.x < r.left - 4 || pos.x > r.right + 4) continue;
                if (prevY >= r.bottom || pos.y < r.top) continue;
                const glowing = highlightCandidates.reduce(
                    (n, item) => n + (isGlowing(item) ? 1 : 0),
                    0
                );
                if (glowing < 2) fireHighlight(entry.item, now);
                fired = true;
                break;
            }
        }
    }

    function startHighlightTimer() {
        if (!highlightTimer && highlightCandidates.length) {
            highlightTimer = window.setInterval(runWordHighlights, 3600);
        }
    }

    function stopHighlightTimer() {
        if (highlightTimer) {
            window.clearInterval(highlightTimer);
            highlightTimer = 0;
        }
    }

    const densityFor = (value) => BASE_DENSITY + (1 - BASE_DENSITY) * smooth01(clamp(value / 0.42, 0, 1));

    let targetDive = clamp(diveState.target, 0, 1);
    let dive = targetDive;
    let fromDive = targetDive;
    let toDive = targetDive;
    let flyStart = 0;
    let flying = false;
    let lastFxWord = '';
    let boost = 0;
    let boostTarget = 0;
    let rainTime = 0;
    let last = performance.now();
    let rafId = 0;
    let running = false;
    let resizeRaf = 0;

    function pickSectionWord(index) {
        const pool = SECTION_WORDS[index % SECTION_WORDS.length] || SECTION_WORDS[0];
        const choices = pool.length > 1 && lastFxWord ? pool.filter((word) => word !== lastFxWord) : pool;
        const usable = choices.length ? choices : pool;
        return usable[Math.floor(Math.random() * usable.length)];
    }

    diveState.onTarget = (value, direction) => {
        const next = clamp(value, 0, 1);
        targetDive = next;
        if (direction) boostTarget = Math.max(boostTarget, 0.85);
        if (prefersReducedMotion) {
            dive = next;
            fromDive = next;
            toDive = next;
            flying = false;
            renderStatic();
            return;
        }
        if (Math.abs(next - dive) < 0.0001) {
            dive = next;
            fromDive = next;
            toDive = next;
            flying = false;
            clearFxOverlay(fx);
            return;
        }
        fromDive = dive;
        toDive = next;
        flyStart = performance.now();
        flying = true;
        if (fx) {
            const dir = direction || 0;
            let word = '';
            let target = null;
            if (dir < 0 && diveState.sections) {
                const section = diveState.sections[diveState.targetIndex];
                target = pickVisibleWord(section, fx.cssW, fx.cssH, lastFxWord);
                if (target) word = target.text;
            }
            if (!word) {
                word = pickSectionWord(diveState.targetIndex);
                target = null;
            }
            lastFxWord = word;
            startWordDiveFx(fx, word, { target });
            showFxOverlay(fx);
        }
    };

    diveState.onEnter = (index, section) => {
        if (prefersReducedMotion || !fx) return;
        if (!flying || diveState.targetIndex !== index) return;
        if (fx.state && fx.state.reverseTarget) {
            const built = buildWordTargetFxPoints(fx.state.reverseTarget, fx.cssW, fx.cssH, FX_PARTICLES);
            if (built) {
                fx.state.headingPoints = built.points;
                fx.state.targetRect = built.rect;
            } else {
                fx.state.reverseTarget = null;
                fx.state.targetRect = null;
                attachHeadingFx(fx, section);
            }
            return;
        }
        attachHeadingFx(fx, section);
    };

    function renderStatic() {
        clearFxOverlay(fx);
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

        if (flying) {
            const t = clamp((now - flyStart) / DIVE_FLIGHT_MS, 0, 1);
            const eased = t * t * t * (t * (t * 6 - 15) + 10);
            dive = fromDive + (toDive - fromDive) * eased;
            if (fx && t < 1) drawWordDiveFx(fx, t);
            if (t >= 1) {
                dive = toDive;
                targetDive = toDive;
                flying = false;
                if (fx) beginFloatFx(fx, now);
            }
        } else {
            dive = targetDive;
            if (fx && fx.state && fx.state.float) drawFloatFx(fx, now);
        }
        checkRainPassHighlights(now);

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
        startHighlightTimer();
    }

    function stopLoop() {
        running = false;
        stopHighlightTimer();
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
        clearFxOverlay(fx);
        return targetDive;
    }

    function applyViewport() {
        const width = Math.max(1, window.innerWidth);
        const height = Math.max(1, window.innerHeight);
        renderer.setPixelRatio(currentDpr());
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        resizeFxOverlay(fx);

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
            clearFxOverlay(fx);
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
