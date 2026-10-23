try {
  const version = browser.runtime.getManifest()?.version;
  if (typeof version === 'string' && /^\d+(?:\.\d+){0,3}$/.test(version)) {
    document.getElementById('version').textContent = `v${version}`;
  }
} catch {}
