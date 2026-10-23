(() => {
  const form = document.getElementById('signup');
  const status = document.getElementById('status');
  form.addEventListener('submit', event => {
    event.preventDefault();
    status.textContent = 'これは架空の撮影用デモです。入力内容は送信も保存もされず、この端末内にとどまります。';
  });
  form.addEventListener('reset', () => {
    status.textContent = '';
  });
})();
