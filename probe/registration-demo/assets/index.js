(function () {
  'use strict';
  var search = document.getElementById('search');
  var category = document.getElementById('category');
  var provenance = document.getElementById('provenance');
  var count = document.getElementById('count');
  var items = Array.prototype.slice.call(document.querySelectorAll('li[data-id]'));
  function apply() {
    var query = search.value.trim().toLowerCase();
    var shown = 0;
    items.forEach(function (item) {
      var match = (!query || item.dataset.search.indexOf(query) !== -1) &&
        (!category.value || item.dataset.category === category.value) &&
        (!provenance.value || item.dataset.provenance === provenance.value);
      item.hidden = !match;
      if (match) shown += 1;
    });
    count.textContent = shown + ' / ' + items.length + ' 件';
  }
  search.addEventListener('input', apply);
  category.addEventListener('change', apply);
  provenance.addEventListener('change', apply);
  document.getElementById('clear').addEventListener('click', function () {
    search.value = '';
    category.value = '';
    provenance.value = '';
    apply();
  });
  apply();
})();
