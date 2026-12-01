/**
 * Portfolio Interactive Script
 * Handles URL-synced project category filtering, studio group visibility,
 * active section highlighting, and accessible email clipboard copying.
 */

document.addEventListener('DOMContentLoaded', function () {
    const filterButtons = Array.from(document.querySelectorAll('.filter-btn'));
    const projectCards = Array.from(document.querySelectorAll('.project-card'));
    const studioBlocks = Array.from(document.querySelectorAll('.studio-block'));
    const validFilters = new Set(filterButtons.map(btn => btn.getAttribute('data-filter')));
    const prefersReducedMotion =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function applyFilter(filterValue, { updateHistory = false, pushHistory = false } = {}) {
        const normalized = validFilters.has(filterValue) ? filterValue : 'all';

        filterButtons.forEach(btn => {
            const isMatch = btn.getAttribute('data-filter') === normalized;
            btn.classList.toggle('active', isMatch);
            btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        });

        projectCards.forEach(card => {
            if (card._hideTimer) {
                clearTimeout(card._hideTimer);
                card._hideTimer = null;
            }
            const categories = (card.getAttribute('data-category') || '').split(/\s+/);
            const matches = normalized === 'all' || categories.includes(normalized);
            card.setAttribute('data-hidden', matches ? 'false' : 'true');

            if (matches) {
                card.style.display = 'flex';
                if (prefersReducedMotion) {
                    card.style.opacity = '1';
                    card.style.transform = 'none';
                } else {
                    requestAnimationFrame(() => {
                        card.style.opacity = '1';
                        card.style.transform = 'translateY(0)';
                    });
                }
            } else if (prefersReducedMotion) {
                card.style.opacity = '0';
                card.style.display = 'none';
            } else {
                card.style.opacity = '0';
                card.style.transform = 'translateY(12px)';
                card._hideTimer = setTimeout(() => {
                    if (card.getAttribute('data-hidden') === 'true') {
                        card.style.display = 'none';
                    }
                }, 200);
            }
        });

        studioBlocks.forEach(block => {
            const hasVisible = block.querySelector('.project-card[data-hidden="false"]') !== null;
            block.style.display = hasVisible ? 'block' : 'none';
        });

        if (updateHistory && window.history) {
            const url = new URL(window.location.href);
            if (normalized === 'all') {
                url.searchParams.delete('filter');
            } else {
                url.searchParams.set('filter', normalized);
            }
            if (pushHistory) {
                window.history.pushState({ filter: normalized }, '', url);
            } else {
                window.history.replaceState({ filter: normalized }, '', url);
            }
        }
    }

    if (filterButtons.length > 0 && projectCards.length > 0) {
        filterButtons.forEach(btn => {
            btn.addEventListener('click', function () {
                const filterValue = this.getAttribute('data-filter');
                applyFilter(filterValue, { updateHistory: true, pushHistory: true });
            });
        });

        const initialFilter = new URLSearchParams(window.location.search).get('filter') || 'all';
        applyFilter(initialFilter, { updateHistory: false });

        window.addEventListener('popstate', function () {
            const poppedFilter = new URLSearchParams(window.location.search).get('filter') || 'all';
            applyFilter(poppedFilter, { updateHistory: false });
        });
    }

    // Sticky Navbar & Active Section Highlighting
    const navLinks = Array.from(document.querySelectorAll('.nav-link'));
    const sections = Array.from(document.querySelectorAll('section[id]'));

    function updateActiveNav() {
        const scrollY = window.pageYOffset;

        sections.forEach(current => {
            const sectionHeight = current.offsetHeight;
            const sectionTop = current.offsetTop - 120;
            const sectionId = current.getAttribute('id');

            if (scrollY > sectionTop && scrollY <= sectionTop + sectionHeight) {
                navLinks.forEach(link => {
                    const active = link.getAttribute('href') === '#' + sectionId;
                    link.classList.toggle('active', active);
                });
            }
        });
    }

    window.addEventListener('scroll', updateActiveNav, { passive: true });
    updateActiveNav();

    // Copy Email Helper (preserves button icon & reports fallback state on failure)
    const copyEmailBtn = document.getElementById('copy-email-btn');
    if (copyEmailBtn) {
        const labelEl = copyEmailBtn.querySelector('.copy-btn-label') || copyEmailBtn;
        let resetTimer = null;

        copyEmailBtn.addEventListener('click', function () {
            const email = 'setthuhan.dev@outlook.com';
            const originalLabel = labelEl.getAttribute('data-default-label') || 'Copy Email';

            if (!navigator.clipboard || !navigator.clipboard.writeText) {
                labelEl.textContent = 'Copy manually above';
                copyEmailBtn.classList.add('copy-failed');
                return;
            }

            navigator.clipboard.writeText(email).then(() => {
                if (resetTimer) clearTimeout(resetTimer);
                copyEmailBtn.classList.remove('copy-failed');
                copyEmailBtn.classList.add('copied');
                labelEl.textContent = 'Copied to Clipboard';
                resetTimer = setTimeout(() => {
                    labelEl.textContent = originalLabel;
                    copyEmailBtn.classList.remove('copied');
                }, 2200);
            }).catch(() => {
                if (resetTimer) clearTimeout(resetTimer);
                copyEmailBtn.classList.remove('copied');
                copyEmailBtn.classList.add('copy-failed');
                labelEl.textContent = 'Clipboard blocked — copy email above';
                resetTimer = setTimeout(() => {
                    labelEl.textContent = originalLabel;
                    copyEmailBtn.classList.remove('copy-failed');
                }, 3200);
            });
        });
    }
});
