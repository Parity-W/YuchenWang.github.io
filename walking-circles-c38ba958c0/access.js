/* A share link carries the gallery key and optional aggregate report counts in its fragment.
   Browsers do not send fragments to the web server. The public files contain only the
   fingerprint, readable UI templates, and encrypted photographs/video from the report. */
(() => {
  'use strict';
  const gate = document.documentElement;
  const pageName = gate.dataset.page;
  const expectedDigest = gate.dataset.keySha256;
  const folder = new URL('./', location.href);
  const fields = new URLSearchParams(location.hash.slice(1));
  const suppliedKey = fields.get('k');
  const heading = document.getElementById('gate-heading');
  const status = document.getElementById('gate-status');

  function message(title, detail) {
    heading.textContent = title;
    status.textContent = detail;
  }

  function sameCollection(input) {
    const url = new URL(input, location.href);
    if (url.origin !== folder.origin || !url.pathname.startsWith(folder.pathname)) return null;
    const leaf = url.pathname.slice(folder.pathname.length);
    return ['', 'index.html', 'organise.html'].includes(leaf) ? url : null;
  }

  function buildShareURL(input, invite) {
    const url = sameCollection(input);
    if (!url) throw new TypeError('Only pages in this collection can be shared.');
    const result = new URLSearchParams(fields);
    const destination = url.hash.slice(1);
    if (destination.includes('=')) {
      for (const [name, value] of new URLSearchParams(destination)) result.set(name, value);
    } else if (destination) {
      result.set('section', decodeURIComponent(destination));
    }
    result.set('k', suppliedKey);
    if (invite !== undefined) result.set('invite', invite);
    url.hash = result.toString();
    return url.href;
  }

  function installLinks() {
    function wire(link) {
      const raw = link.getAttribute('href');
      if (!raw || raw.startsWith('#') || !sameCollection(raw)) return;
      const target = buildShareURL(raw);
      if (link.href !== target) link.href = target;
    }
    function scan(node) {
      if (node.nodeType !== 1) return;
      if (node.matches('a[href]')) wire(node);
      node.querySelectorAll('a[href]').forEach(wire);
    }
    scan(document.documentElement);
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') {
          if (record.target.matches('a[href]')) wire(record.target);
        } else {
          record.addedNodes.forEach(scan);
        }
      }
    }).observe(document.documentElement, {subtree:true, childList:true, attributes:true, attributeFilter:['href']});
    document.addEventListener('click', event => {
      const anchor = event.target.closest?.('a[href^="#"]');
      if (!anchor || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const name = anchor.getAttribute('href').slice(1);
      if (!name || name.includes('=')) return;
      const section = document.getElementById(decodeURIComponent(name));
      if (section) { event.preventDefault(); section.scrollIntoView(); }
    });
    const targetSection = fields.get('section');
    if (targetSection) requestAnimationFrame(() => document.getElementById(targetSection)?.scrollIntoView());
  }

  async function fetchPublic(path) {
    const response = await fetch(new URL(path, folder), {referrerPolicy:'no-referrer', credentials:'omit'});
    if (!response.ok) throw new Error('A page resource was unavailable.');
    return response;
  }

  function createMediaReader(files, key) {
    const cache = new Map();
    async function loadFile(file) {
      const parts = await Promise.all(file.parts.map(async path => {
        const response = await fetchPublic(path);
        return new Uint8Array(await response.arrayBuffer());
      }));
      const ciphertext = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        ciphertext.set(part, offset);
        offset += part.length;
      }
      const content = await crypto.subtle.decrypt(
        {name:'AES-GCM', iv:ciphertext.subarray(0,12)}, key, ciphertext.subarray(12)
      );
      return URL.createObjectURL(new Blob([content], {type:file.type}));
    }
    return input => {
      const url = new URL(input, folder);
      if (url.origin !== folder.origin || !url.pathname.startsWith(folder.pathname)) return Promise.reject(new Error('Unknown gallery file.'));
      const path = decodeURIComponent(url.pathname.slice(folder.pathname.length));
      const file = files[path];
      if (!file) return Promise.reject(new Error('This file is unavailable.'));
      if (!cache.has(path)) {
        const response = loadFile(file);
        cache.set(path, response);
        response.catch(() => cache.delete(path));
      }
      return cache.get(path);
    };
  }

  async function open() {
    if (!/^[\w-]{43}$/.test(suppliedKey) || !crypto.subtle) throw new Error('Invalid key.');
    const keyBytes = Uint8Array.from(atob(suppliedKey.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
    const digest = await crypto.subtle.digest('SHA-256', keyBytes);
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== expectedDigest) throw new Error('Incorrect access key.');

    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
    const template = pageName === 'planner' ? './templates/planner.html.txt' : './templates/report.html.txt';
    const [html, manifest] = await Promise.all([
      fetchPublic(template + '?v=' + encodeURIComponent(gate.dataset.templateVersion)).then(response => response.text()),
      fetchPublic('./media-sources.json').then(response => response.json())
    ]);
    window.walkAsset = createMediaReader(manifest.assets, key);
    window.walkShareURL = buildShareURL;
    window.walkInstallLinks = installLinks;
    document.open();
    document.write(html);
    document.close();
  }

  if (!suppliedKey) return;
  message('Opening your link…', 'Loading the page.');
  open().catch(() => message('This link could not be opened', 'Check that the full address was copied, then reload. If it still does not open, ask the organiser to resend the link.'));
})();
