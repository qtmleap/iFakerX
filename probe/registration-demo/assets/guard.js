(function () {
  'use strict';
  var block = function (event) { event.preventDefault(); };
  window.addEventListener('submit', block, true);
  document.addEventListener('submit', block, true);
  var proto = window.HTMLFormElement && window.HTMLFormElement.prototype;
  if (!proto) return;
  ['submit', 'requestSubmit'].forEach(function (name) {
    Object.defineProperty(proto, name, { value: function () {}, configurable: true, writable: true });
  });
})();
