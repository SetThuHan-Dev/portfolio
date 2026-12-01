// Breaks HTML into individual characters, and words,
// while preserving the full accessible heading text and respecting reduced motion.

function letterer(element) {
	if (!document.createTreeWalker) return false;

	var letter, letterElm, parent, wordElm, letters, walker, node;
	walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, null, false);

	while ((node = walker.nextNode())) {
		if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim()) {
			letters = node.nodeValue.split('').reverse();
			wordElm = document.createElement('word');
			wordElm.setAttribute('aria-hidden', 'true');
			node.nodeValue = '';
			parent = node.parentNode;

			while ((letter = letters.pop())) {
				letterElm = document.createElement('letter');
				letterElm.className = 'initial';
				letterElm.setAttribute('aria-hidden', 'true');
				letterElm.textContent = letter;

				if (letter === ' ') {
					parent.insertBefore(wordElm, node);
					wordElm = document.createElement('word');
					wordElm.setAttribute('aria-hidden', 'true');
					parent.insertBefore(letterElm, node);
				} else {
					wordElm.appendChild(letterElm);
				}
			}
			parent.insertBefore(wordElm, node);
		}
	}
	return true;
}

var lettersWrap = document.getElementById('title');
var prefersReducedMotion =
	window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

if (lettersWrap && !prefersReducedMotion) {
	var originalText = lettersWrap.textContent.trim();
	if (originalText) {
		lettersWrap.setAttribute('aria-label', originalText);
	}

	if (letterer(lettersWrap)) {
		lettersWrap.style.display = 'block';
		var letters = lettersWrap.getElementsByTagName('letter');
		var delay = 0;
		var delayJump = 33;

		for (var i = 0; i < letters.length; i++) {
			doTimer(letters[i], delay);
			delay += delayJump;
			if (letters[i].textContent === ' ') {
				delay += delayJump * 3;
			}
		}
	}
}

function doTimer(letter, delay) {
	setTimeout(function () {
		letter.removeAttribute('class');
	}, delay);
}
