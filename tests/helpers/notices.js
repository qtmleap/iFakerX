// Records the notices of a page. Their shadow roots are closed, so nothing but this hook can read them.
export function recordNotices(window) {
  const roots = [];
  const attach = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (options) {
    const root = attach.call(this, options);
    roots.push({ host: this, mode: options.mode, root });
    return root;
  };
  return { roots, get shown() { return roots.filter(({ host }) => host.isConnected).flatMap(({ root }) => [...root.children].map(line => line.textContent)); } };
}
