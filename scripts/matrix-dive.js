/* Matrix Dive — UI layer: scroll reveal, decode-in headings, depth HUD,
   and (further below) the Three.js glyph rain driven by native scroll. */

const docEl = document.documentElement;
const prefersReducedMotion = !!(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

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

function initMatrix() {
    // Three.js rain field is mounted here; intentionally inert until the scene ships.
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
