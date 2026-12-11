export const POSTS_WIDGET_URI = 'ui://postiz/posts';

// MCP Apps (SEP-1865) widget, same shape as the upload widget: a single
// self-contained HTML document in the host's sandboxed iframe. It shows the
// posts of postsListTool, or the ones schedulePostTool just created, by day,
// and opens a post's preview page on a click. It never calls the backend: a
// created post's text and pictures come from the tool input the host sends
export const postsWidgetHtml = (frontendUrl: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root { color-scheme: light dark; --bg: #ffffff; --fg: #0e0e0e; --muted: #777b7f; --border: #eaecee; --hover: #f4f6f8; --accent: #612bd3; --up: #32d583; --down: #f97066; --bad: #cf222e; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1a1919; --fg: #ffffff; --muted: #999999; --border: #2b2b2b; --hover: #201f1f; --bad: #f85149; } }
  * { box-sizing: border-box; }
  /* the padding is on #app, not on body: ChatGPT sizes the frame to the body's
     content, so a body padding is cut off at the top and the bottom */
  body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  #app { padding: 24px; }
  #head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; }
  #head b { font-weight: 600; }
  #head span { color: var(--muted); font-size: 12px; }
  #head:empty { display: none; }
  .day { margin: 16px 0 6px; font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .post { display: flex; gap: 12px; width: 100%; margin: 0; padding: 14px 16px; border: 1px solid var(--border); border-radius: 8px; text-align: start; font: inherit; color: inherit; background: var(--bg); }
  .post + .post { margin-top: 8px; }
  button.post { cursor: pointer; }
  button.post:hover { background: var(--hover); }
  .time { flex-shrink: 0; width: 64px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .body { flex: 1; min-width: 0; }
  .who { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; }
  .who img { width: 16px; height: 16px; border-radius: 4px; flex-shrink: 0; }
  .channel { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { flex-shrink: 0; padding: 0 6px; border-radius: 6px; font-size: 11px; font-weight: 600; color: var(--muted); background: rgba(127, 127, 127, 0.12); }
  .badge.QUEUE, .badge.NOW { color: var(--accent); background: rgba(97, 43, 211, 0.12); }
  .badge.PUBLISHED { color: var(--up); background: rgba(50, 213, 131, 0.1); }
  .badge.ERROR { color: var(--down); background: rgba(249, 112, 102, 0.1); }
  .open { margin-left: auto; flex-shrink: 0; color: var(--muted); }
  .text { margin-top: 4px; white-space: pre-line; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .text:empty { display: none; }
  .note { margin-top: 4px; font-size: 12px; color: var(--bad); }
  .note:empty { display: none; }
  .thumb { position: relative; flex-shrink: 0; width: 56px; height: 56px; border-radius: 6px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: rgba(127, 127, 127, 0.12); color: var(--muted); font-size: 11px; }
  .thumb img { position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; }
  #more { display: block; margin: 10px auto 0; padding: 6px 12px; border: 1px solid var(--border); border-radius: 6px; cursor: pointer; font: inherit; font-size: 12px; color: inherit; background: var(--bg); }
  #more:hover { background: var(--hover); }
  #empty { margin-top: 8px; color: var(--muted); }
  #empty:empty, #error:empty { display: none; }
  #error { color: var(--bad); }
</style>
</head>
<body>
<div id="app">
  <div id="head"></div>
  <div id="posts"></div>
  <div id="empty"></div>
  <div id="error"></div>
</div>
<script>
(function () {
  var FRONTEND = ${JSON.stringify(frontendUrl).replace(/</g, '\\u003c')};
  var STATES = { QUEUE: 'Scheduled', DRAFT: 'Draft', PUBLISHED: 'Published', ERROR: 'Failed', NOW: 'Publishing now' };
  // the type a post was created with, as the state postsListTool would list
  var TYPES = { schedule: 'QUEUE', draft: 'DRAFT', now: 'NOW' };
  var CREATED = { QUEUE: 'scheduled', DRAFT: 'saved as draft', NOW: 'publishing now' };
  var PAGE = 25;
  var NL = String.fromCharCode(10);
  var nextId = 1;
  var pending = {};
  var input = null;
  var result = null;
  var shown = PAGE;
  function web(url) { return typeof url === 'string' && /^https?:[/][/]/i.test(url) ? url : null; }

  function send(message) { window.parent.postMessage(Object.assign({ jsonrpc: '2.0' }, message), '*'); }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      send({ id: id, method: method, params: params });
    });
  }
  function notify(method, params) { send({ method: method, params: params }); }
  // rounded up: a height rounded down leaves the host's frame a scrollbar
  function resize() { notify('ui/notifications/size-changed', { height: Math.ceil(document.body.getBoundingClientRect().height) }); }

  var head = document.getElementById('head');
  var list = document.getElementById('posts');
  var empty = document.getElementById('empty');
  var error = document.getElementById('error');
  function fail(message) { error.textContent = message; resize(); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function own(map, key) { return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined; }

  // The tools send UTC times, some without the zone or the time. Safari only
  // parses the full ISO form, so it is completed to one
  function utc(value) {
    if (typeof value !== 'string' || !value) return null;
    var iso = value.trim().replace(' ', 'T');
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(iso)) iso += 'T00:00:00';
    var date = new Date(/[zZ]$|[+-][0-9]{2}:?[0-9]{2}$/.test(iso) ? iso : iso + 'Z');
    return isNaN(date.getTime()) ? null : date;
  }

  // The post text is HTML: parsed into an inert document (nothing in it runs or
  // loads) and shown as text, a line per paragraph
  function text(html) {
    var marked = String(html || '').replace(/<[/](p|li|h1|h2|h3)>|<br[^>]*>/gi, function (tag) { return tag + NL; });
    var parsed = new DOMParser().parseFromString(marked, 'text/html');
    return (parsed.body.textContent || '').trim();
  }

  function picture(attachments) {
    var first = (attachments || [])[0];
    if (!first) return null;
    var path = typeof first === 'string' ? first : first.path;
    if (/[.](jpe?g|png|gif|webp|avif)([?#]|$)/i.test(String(path))) return { src: web(path) };
    return { src: web(first.thumbnail), label: 'Video' };
  }

  function fromList(post) {
    return {
      date: utc(post.publishDate),
      state: post.state,
      error: post.error,
      content: post.content,
      platform: post.platform,
      channel: post.integrationName,
      preview: FRONTEND + '/p/' + encodeURIComponent(post.id) + '?share=true',
    };
  }

  // schedulePostTool answers a post per channel entry of the request, in the
  // order of the request: each one takes the first entry of its channel left
  function fromCreated(created) {
    var asked = (input && Array.isArray(input.socialPost) ? input.socialPost : []).slice();
    return created.map(function (post) {
      var at = -1;
      for (var index = 0; index < asked.length; index++) {
        if (asked[index] && asked[index].integrationId === post.integration) { at = index; break; }
      }
      var entry = at === -1 ? null : asked.splice(at, 1)[0];
      var first = (entry && entry.postsAndComments && entry.postsAndComments[0]) || {};
      return {
        date: entry ? utc(entry.date) : null,
        state: entry ? own(TYPES, entry.type) : null,
        content: first.content,
        picture: picture(first.attachments),
        platform: post.platform,
        channel: post.integrationName,
        preview: web(post.previewUrl),
      };
    });
  }

  function row(post) {
    var box = el(post.preview ? 'button' : 'div', 'post');
    var body = el('div', 'body');
    var who = el('div', 'who');
    box.appendChild(el('div', 'time', post.date ? post.date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''));
    if (post.platform && /^[a-z0-9-]+$/.test(post.platform)) {
      var icon = el('img');
      icon.alt = '';
      icon.addEventListener('error', function () { if (icon.parentNode) icon.parentNode.removeChild(icon); });
      icon.src = FRONTEND + '/icons/platforms/' + post.platform + '.png';
      who.appendChild(icon);
    }
    who.appendChild(el('span', 'channel', post.channel || post.platform || ''));
    if (own(STATES, post.state)) who.appendChild(el('span', 'badge ' + post.state, own(STATES, post.state)));
    if (post.preview) {
      who.appendChild(el('span', 'open', 'Preview ↗'));
      box.type = 'button';
      box.title = 'Open the preview of the post';
      box.addEventListener('click', function () { request('ui/open-link', { url: post.preview }).catch(function () {}); });
    }
    body.appendChild(who);
    body.appendChild(el('div', 'text', text(post.content)));
    body.appendChild(el('div', 'note', post.state === 'ERROR' && post.error ? String(post.error) : ''));
    box.appendChild(body);
    if (post.picture && (post.picture.src || post.picture.label)) {
      var thumb = el('div', 'thumb', post.picture.label);
      if (post.picture.src) {
        // the sandbox only loads images from the domains the resource asked for;
        // where the host refuses, the label stays
        var img = el('img');
        img.alt = '';
        img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
        img.src = post.picture.src;
        thumb.appendChild(img);
      }
      box.appendChild(thumb);
    }
    return box;
  }

  // the window is in UTC days, as the tool takes it
  function range() {
    var from = utc(input && input.startDate);
    var to = utc(input && input.endDate);
    var options = { month: 'short', day: 'numeric', timeZone: 'UTC' };
    return from && to ? from.toLocaleDateString(undefined, options) + ' - ' + to.toLocaleDateString(undefined, options) : '';
  }

  function render() {
    if (!result) return;
    var output = (result.structuredContent || {}).output;
    head.textContent = '';
    list.textContent = '';
    empty.textContent = '';
    error.textContent = '';
    if (result.isError || !output || (!Array.isArray(output) && !Array.isArray(output.posts))) {
      fail((output && output.errors && String(output.errors)) || 'The posts could not be loaded.');
      return;
    }

    var listed = !Array.isArray(output);
    var posts = listed ? output.posts.map(fromList) : fromCreated(output);
    posts.sort(function (a, b) { return (a.date ? a.date.getTime() : Infinity) - (b.date ? b.date.getTime() : Infinity); });

    var states = posts.map(function (post) { return post.state; }).filter(function (state, index, all) { return all.indexOf(state) === index; });
    var done = !listed && states.length === 1 && own(CREATED, states[0]) ? ' ' + own(CREATED, states[0]) : listed ? '' : ' created';
    head.appendChild(el('b', '', posts.length + (posts.length === 1 ? ' post' : ' posts') + done));
    if (listed && range()) head.appendChild(el('span', '', range()));
    if (listed && !posts.length) empty.textContent = 'There are no posts in this period.';

    var lastDay = null;
    var thisYear = new Date().getFullYear();
    posts.slice(0, shown).forEach(function (post) {
      var label = post.date
        ? post.date.toLocaleDateString(undefined, post.date.getFullYear() === thisYear
          ? { weekday: 'short', month: 'short', day: 'numeric' }
          : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
        : 'No date';
      if (label !== lastDay) {
        list.appendChild(el('div', 'day', label));
        lastDay = label;
      }
      list.appendChild(row(post));
    });
    if (posts.length > shown) {
      var more = el('button', '', 'Show ' + (posts.length - shown) + ' more');
      more.id = 'more';
      more.type = 'button';
      more.addEventListener('click', function () { shown = posts.length; render(); });
      list.appendChild(more);
    }
    resize();
  }

  // the text wraps again when the width changes (display mode, window)
  var frame = 0;
  window.addEventListener('resize', function () {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(resize);
  });

  window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.jsonrpc !== '2.0') return;
    if (data.id !== undefined && !data.method) {
      var waiting = pending[data.id];
      if (!waiting) return;
      delete pending[data.id];
      if (data.error) waiting.reject(new Error(data.error.message || 'The host rejected the request'));
      else waiting.resolve(data.result);
      return;
    }
    // the input can come after the result, either one renders what is known
    if (data.method === 'ui/notifications/tool-input') {
      input = (data.params && data.params.arguments) || {};
      render();
    }
    if (data.method === 'ui/notifications/tool-result') {
      result = data.params || {};
      render();
    }
    // Requests from the host (ui/resource-teardown, ping) need an answer
    if (data.id !== undefined && data.method) send({ id: data.id, result: {} });
  });

  request('ui/initialize', {
    appInfo: { name: 'postiz-posts', version: '1.0.0' },
    appCapabilities: {},
    protocolVersion: '2026-01-26',
  }).then(
    function () { notify('ui/notifications/initialized', {}); resize(); },
    function () { fail('This app cannot display the posts widget.'); }
  );
})();
</script>
</body>
</html>`;
