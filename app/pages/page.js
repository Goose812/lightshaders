// The app's own page, while it waits for the server or when something is wrong. The app calls show() (src/main.rs); the page
// can call nothing back: its two buttons are links that the app sees being followed.
window.show = function (s) {
  const $ = (id) => document.getElementById(id);
  const failed = !s.wait, was = document.body.dataset.state;
  document.documentElement.lang = s.lang;
  document.body.dataset.state = failed ? 'failed' : 'waiting';
  $('title').textContent = s.title;
  if ($('text').textContent !== s.text) $('text').textContent = s.text;
  $('bar').hidden = failed;
  $('buttons').hidden = !s.retry;
  $('retry').textContent = s.retry || '';
  $('logs').textContent = s.logs || '';
  $('logs').hidden = !s.logs;
  $('more').hidden = !s.log;
  $('moreTitle').textContent = s.more || '';
  $('log').textContent = s.log || '';
  if (s.log) { $('more').ontoggle = () => { $('log').scrollTop = $('log').scrollHeight; }; $('log').scrollTop = $('log').scrollHeight; }      // (why is at its end)
  if (failed && was !== 'failed') $('retry').focus();
  if (!failed && was === 'failed') $('title').focus();      // (the button that was pressed is gone)
};
