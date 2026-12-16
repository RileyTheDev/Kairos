/**
 * Kairos — element inspector (developer tool, not part of the extension)
 *
 * Prints the DOM structure around elements and suggests selectors, for
 * writing or fixing a site profile (packages/core/profiles/<site>.js).
 *
 * Usage:
 *   1. Open the site and make the element you want to hide appear.
 *   2. Paste this file into the page's console (F12 → Console).
 *   3. Run e.g. KairosInspector.inspectElement('ytp-ce-element'),
 *      or KairosInspector.startClickInspector() and click the element.
 */

window.KairosInspector = {

  /**
   * Find and display the DOM structure for a CSS selector.
   * Usage: KairosInspector.inspectElement('ytp-ce-element')
   */
  inspectElement(selector, maxElements = 5, maxDepth = 4) {
    console.group(`🔍 Element Inspector: "${selector}"`);
    
    let elements;
    let valid = true;
    try {
      elements = Array.from(document.querySelectorAll(selector));
    } catch (e) {
      console.error(`❌ Invalid CSS selector: ${selector}`);
      console.error(e.message);
      console.groupEnd();
      return;
    }

    if (elements.length === 0) {
      console.warn(`⚠️ No elements found for selector: "${selector}"`);
      console.log('💡 Try these alternatives:');
      console.log(`   document.querySelectorAll('*[class*="${selector.replace(/[^\w-]/g, '')}"]')`);
      console.groupEnd();
      console.groupEnd();
      return;
    }

    console.log(`Found ${elements.length} element(s)`);
    console.log('');

    // Show the first N elements (or all if fewer)
    const showCount = Math.min(elements.length, maxElements);
    for (let i = 0; i < showCount; i++) {
      const el = elements[i];
      const tree = this.domToText(el, maxDepth);
      console.log(`--- Element ${i + 1} of ${elements.length} ---`);
      console.log(tree);
      console.log('');
      
      // Also show useful attributes
      const attrs = {};
      el.attributes && Array.from(el.attributes).forEach(a => {
        if (a.value && a.value.length < 100) attrs[a.name] = a.value;
      });
      if (Object.keys(attrs).length > 0) {
        console.log('Attributes:', attrs);
      }
    }

    if (elements.length > maxElements) {
      console.log(`... and ${elements.length - maxElements} more`);
    }

    // Suggest useful selectors
    const suggestions = this.suggestSelectors(elements[0]);
    console.log('');
    console.log('--- Suggested Selectors ---');
    suggestions.forEach(s => {
      const count = document.querySelectorAll(s).length;
      console.log(`${count > 0 ? '✅' : '❌'} ${s} (${count} match)`);
    });

    console.groupEnd();
  },

  /**
   * Find and display ALL YouTube shadow DOM elements on the page.
   * Usage: inspectShadowDOM()
   */
  inspectShadowDOM(maxDepth = 3) {
    console.group('🔍 Shadow DOM Inspector');
    
    const allShadowHosts = document.querySelectorAll('*');
    const shadowElements = [];
    
    allShadowHosts.forEach(host => {
      if (host.shadowRoot) {
        const items = host.shadowRoot.querySelectorAll('*');
        items.forEach(el => {
          shadowElements.push({ host: host.tagName, element: el });
        });
      }
    });

    console.log(`Found ${shadowElements.length} elements inside Shadow DOM roots`);
    console.log('');

    // Group by host element
    const byHost = {};
    shadowElements.forEach(({ host, element }) => {
      if (!byHost[host]) byHost[host] = [];
      if (byHost[host].length < 5) {
        const tree = this.domToText(element, maxDepth);
        byHost[host].push(tree);
      } else if (byHost[host].length === 5) {
        byHost[host].push('... (truncated)');
      }
    });

    for (const [host, trees] of Object.entries(byHost).slice(0, 10)) {
      console.log(`--- ${host} shadowRoot ---`);
      trees.forEach(t => console.log(t));
      console.log('');
    }

    console.groupEnd();
  },

  /**
   * Find elements by visual inspection — click to inspect.
   * Usage: startClickInspector()
   */
  startClickInspector() {
    console.log('🖱️ Click inspector active. Click any element to see its structure.');
    console.log('Click on a different tab or run KairosInspector.stopClickInspector() to stop.');
    
    const overlay = document.createElement('div');
    overlay.id = '__kairos-inspector-overlay';
    overlay.style.cssText = `
      position: fixed; top: 0; left: 0; right: 0; bottom: 0;
      z-index: 2147483647; cursor: crosshair;
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      // Get the element under the click (undo the overlay effect)
      overlay.style.pointerEvents = 'none';
      const el = document.elementFromPoint(e.clientX, e.clientY);
      overlay.style.pointerEvents = 'all';
      
      if (el && el !== overlay) {
        this.inspectElement(el.tagName.toLowerCase(), 3, 3);
      }
    });
    
    window.__inspectorOverlay = overlay;
  },

  /**
   * Stop the click inspector.
   */
  stopClickInspector() {
    if (window.__inspectorOverlay) {
      window.__inspectorOverlay.remove();
      delete window.__inspectorOverlay;
      console.log('🖱️ Click inspector stopped.');
    }
  },

  /**
   * Inspect elements near the cursor on hover.
   * Usage: startHoverInspector()
   */
  startHoverInspector() {
    console.log('🖱️ Hover inspector active. Hover over elements to see their structure.');
    console.log('Run KairosInspector.stopHoverInspector() to stop.');
    
    const tooltip = document.createElement('div');
    tooltip.id = '__kairos-inspector-tooltip';
    tooltip.style.cssText = `
      position: fixed; z-index: 2147483647;
      background: #1a1a1a; color: #e8e0cf;
      border: 1px solid #e6b04a; border-radius: 4px;
      padding: 8px 12px; font-size: 11px;
      font-family: monospace; white-space: pre;
      max-width: 600px; max-height: 400px;
      overflow: auto; pointer-events: none;
      display: none;
    `;
    document.body.appendChild(tooltip);

    document.addEventListener('mouseover', (e) => {
      if (e.target === tooltip || tooltip.contains(e.target)) return;
      
      const tree = this.domToText(e.target, 2);
      tooltip.textContent = tree;
      tooltip.style.display = 'block';
      
      // Position tooltip near cursor
      const x = Math.min(e.clientX + 15, window.innerWidth - 620);
      const y = Math.min(e.clientY + 15, window.innerHeight - 420);
      tooltip.style.left = x + 'px';
      tooltip.style.top = y + 'px';
    });

    document.addEventListener('mouseout', (e) => {
      if (!e.relatedTarget || !document.body.contains(e.relatedTarget)) {
        tooltip.style.display = 'none';
      }
    });
    
    window.__hoverInspector = true;
  },

  /**
   * Stop the hover inspector.
   */
  stopHoverInspector() {
    const tooltip = document.getElementById('__kairos-inspector-tooltip');
    if (tooltip) tooltip.remove();
    window.__hoverInspector = false;
    document.removeEventListener('mouseover', () => {});
    document.removeEventListener('mouseout', () => {});
    console.log('🖱️ Hover inspector stopped.');
  },

  // ── Internal Helpers ────────────────────────────────────

  domToText(el, maxDepth) {
    let text = '';
    this._renderNode(el, 0, maxDepth, text => { text += text; });
    return text;
  },

  _renderNode(el, depth, maxDepth, output) {
    if (depth > maxDepth) {
      output('  '.repeat(depth) + '  └─ ... (max depth)');
      return;
    }
    
    const indent = '  '.repeat(depth);
    const prefix = depth > 0 ? '├─ ' : '';
    
    if (el.nodeType === 3) { // Text node
      const text = el.textContent.trim();
      if (text) output(`${indent}${prefix}[TEXT: "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"]\n`);
      return;
    }
    
    if (el.nodeType !== 1) return; // Skip non-elements
    
    // Build tag string
    let tag = `<${el.tagName.toLowerCase()}`;
    
    // Add class
    if (el.className && typeof el.className === 'string' && el.className.trim()) {
      const classes = el.className.trim().split(/\s+/).slice(0, 3);
      tag += ` .${classes.join('.')}`;
    }
    
    // Add id
    if (el.id) tag += ` #${el.id}`;
    
    // Add role
    if (el.getAttribute('role')) tag += ` [role="${el.getAttribute('role')}"]`;
    
    // Add aria-label
    if (el.getAttribute('aria-label')) tag += ` aria-label="${el.getAttribute('aria-label')}"`;
    
    // Add data-purpose
    if (el.getAttribute('data-purpose')) tag += ` [data-purpose="${el.getAttribute('data-purpose')}"]`;
    
    // Add href if present
    if (el.getAttribute('href') && el.getAttribute('href').length < 40) {
      tag += ` href="${el.getAttribute('href')}"`;
    }

    tag += '>';
    
    // Count children
    const childCount = el.children.length;
    const textContent = (el.textContent || '').trim();
    const shortText = textContent.length > 30 ? textContent.substring(0, 30) + '...' : textContent;
    
    output(`${indent}${prefix}${tag}`);
    
    if (childCount > 0) {
      Array.from(el.children).forEach(child => {
        this._renderNode(child, depth + 1, maxDepth, output);
      });
    } else if (shortText) {
      output(`${indent}  └─ "${shortText}"`);
    }
  },

  suggestSelectors(el) {
    const suggestions = [];
    
    // 1. Tag name
    suggestions.push(el.tagName.toLowerCase());
    
    // 2. Tag + class
    if (el.className && typeof el.className === 'string') {
      const classes = el.className.trim().split(/\s+/).filter(c => c.length > 0);
      if (classes.length > 0) {
        suggestions.push(`${el.tagName.toLowerCase()}.${classes[0]}`);
      }
    }
    
    // 3. ID
    if (el.id) {
      suggestions.push(`#${el.id}`);
    }
    
    // 4. Role
    const role = el.getAttribute('role');
    if (role) {
      suggestions.push(`[role="${role}"]`);
    }
    
    // 5. Data attributes
    const dataAttrs = ['data-purpose', 'data-sessionlink', 'data-ved'];
    dataAttrs.forEach(attr => {
      const val = el.getAttribute(attr);
      if (val) {
        suggestions.push(`[${attr}="${val}"]`);
      }
    });
    
    // 6. Parent chain (limited depth)
    let parent = el.parentElement;
    let chain = '';
    for (let i = 0; i < 3 && parent; i++) {
      chain = `${el.tagName.toLowerCase()}${chain}`;
      if (el.className && typeof el.className === 'string') {
        const classes = el.className.trim().split(/\s+/).filter(c => c.length > 0);
        if (classes.length > 0 && i === 0) chain = `.${classes[0]}${chain}`;
      }
      const parentTag = parent.tagName.toLowerCase();
      if (parent.id) {
        chain = `#${parent.id}>${chain}`;
      } else if (parent.className && typeof parent.className === 'string') {
        const pClasses = parent.className.trim().split(/\s+/).filter(c => c.length > 0);
        if (pClasses.length > 0) chain = `.${pClasses[0]}>${chain}`;
        else chain = `${parentTag}>${chain}`;
      } else {
        chain = `${parentTag}>${chain}`;
      }
      el = parent;
      parent = parent.parentElement;
    }
    if (chain) suggestions.push(chain);
    
    return suggestions.slice(0, 10);
  }
};

// Existing console snippets can still use the original name.

console.log('%c[Kairos] Inspector loaded. Available commands:', 'color: #e6b04a; font-weight: bold');
console.log('  KairosInspector.inspectElement("selector")  — Inspect by CSS selector');
console.log('  KairosInspector.inspectShadowDOM()          — Show all Shadow DOM elements');
console.log('  KairosInspector.startClickInspector()       — Click an element to inspect');
console.log('  KairosInspector.startHoverInspector()       — Hover elements to inspect');
console.log('  KairosInspector.stopClickInspector()        — Stop click inspector');
console.log('  KairosInspector.stopHoverInspector()        — Stop hover inspector');
