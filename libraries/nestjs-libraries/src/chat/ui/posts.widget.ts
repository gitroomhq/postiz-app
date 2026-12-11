export const POSTS_WIDGET_URI = 'ui://postiz/posts';

// MCP Apps (SEP-1865) widget, same shape as the upload widget: a single
// self-contained HTML document in the host's sandboxed iframe. It shows the
// posts of postsListTool, or the ones schedulePostTool just created, by day,
// and opens a post's preview page on a click. It never calls the backend: a
// created post's text and pictures come from the tool input the host sends.
// A post sent to several channels is one row (each channel is its own post),
// the colors, the time zone and the display mode come from the host context
export const postsWidgetHtml = (frontendUrl: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<style>
  /* the host's theme variables (MCP Apps hostContext.styles) first, Postiz
     colors when the host sends none. data-theme comes from hostContext.theme */
  :root { color-scheme: light; --fg: var(--color-text-primary, #0e0e0e); --muted: var(--color-text-secondary, #5d5d5d); --tile: var(--color-background-secondary, #f5f7f9); --line: var(--color-border-tertiary, #e7e9eb); --bad: var(--color-text-danger, #dc2626); --brand: #612bd3; --radius: var(--border-radius-xl, 12px); --font: var(--font-sans, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif); --hover: color-mix(in srgb, var(--fg) 6%, transparent); --ring: color-mix(in srgb, var(--fg) 60%, transparent); }
  :root[data-theme="dark"] { color-scheme: dark; --fg: var(--color-text-primary, #ffffff); --muted: var(--color-text-secondary, #999999); --tile: var(--color-background-secondary, #1e1d1d); --line: var(--color-border-tertiary, #2b2b2b); --bad: var(--color-text-danger, #f87171); }
  * { box-sizing: border-box; }
  /* the padding is on #app, not on body: ChatGPT sizes the frame to the body's
     content, so a body padding is cut off at the top and the bottom */
  html, body { margin: 0; background: transparent; }
  body { color: var(--fg); font: 14px/20px var(--font); }
  #app { container-type: inline-size; padding: 24px; }
  #head:empty, #filters:empty, #foot:empty, #empty:empty, #error:empty { display: none; }
  .title { font-size: 16px; line-height: 24px; font-weight: 600; }
  .meta { margin-top: 4px; font-size: 13px; color: var(--muted); }
  .meta .bad { color: var(--bad); font-weight: 600; }
  #filters { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 16px; }
  .tile { margin-top: 16px; padding: 6px 12px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--tile); }
  .dayhead { display: flex; align-items: center; gap: 6px; padding: 14px 8px 6px; font-size: 13px; font-weight: 600; }
  .dayhead .date, .dayhead .count { font-weight: 400; color: var(--muted); }
  .dayhead .count { margin-left: auto; font-size: 12px; }
  .dayhead svg { width: 14px; height: 14px; color: var(--bad); }
  .fullscreen .dayhead { position: sticky; top: 0; z-index: 1; background: var(--tile); }
  .item + .item { border-top: 1px solid var(--line); }
  .row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "time top side" "body body side"; column-gap: 12px; row-gap: 12px; width: 100%; min-height: 44px; margin: 0; padding: 16px 8px; border: 0; border-radius: 8px; text-align: start; font: inherit; color: inherit; background: none; }
  button.row, button.sub { cursor: pointer; }
  button.row:hover, button.sub:hover, .action:hover, .seg:hover { background: var(--hover); }
  button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .time { grid-area: time; font-size: 13px; line-height: 32px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  /* on a narrow screen the state goes to a second line instead of out of the row */
  .top { grid-area: top; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; min-height: 32px; font-size: 13px; }
  /* a narrow row wraps its avatars instead of pushing them out of the tile */
  .avatars { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 14px; min-width: 0; padding-right: 6px; }
  /* the state and the arrow stay together at the end of the line */
  .tail { display: inline-flex; align-items: center; gap: 10px; flex-shrink: 0; margin-left: auto; }
  .avatars .more { font-size: 12px; color: var(--muted); }
  /* the channel's picture with its platform on the corner, like the channel
     list of the app */
  .avatar { position: relative; display: block; flex-shrink: 0; width: 32px; height: 32px; }
  .avatar .pic { display: block; width: 32px; height: 32px; border-radius: 8px; object-fit: cover; background: var(--hover); }
  .avatar .platform { position: absolute; right: -5px; bottom: -4px; width: 16px; height: 16px; border-radius: 5px; box-shadow: 0 0 0 2px var(--tile); }
  /* a brand mark (MARKS) keeps its own shape and size, never rounded or
     covered: on a solid background, its padding outside its size */
  .avatar .mark { position: absolute; right: -9px; bottom: -6px; box-sizing: content-box; padding: 1px; border-radius: 3px; background: var(--tile); }
  .channel { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .muted { flex-shrink: 0; color: var(--muted); white-space: nowrap; }
  .grow { flex: 1; }
  .status { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; font-size: 12px; color: var(--muted); white-space: nowrap; }
  .status.bad { color: var(--bad); font-weight: 600; }
  .status svg { width: 14px; height: 14px; }
  .badge { flex-shrink: 0; height: 20px; padding: 0 8px; border-radius: 6px; font-size: 12px; line-height: 20px; font-weight: 600; color: #ffffff; background: var(--brand); white-space: nowrap; }
  .end { flex-shrink: 0; width: 16px; height: 16px; color: var(--muted); transition: transform 0.15s; }
  .row[aria-expanded="true"] .end { transform: rotate(180deg); }
  .body { grid-area: body; display: block; min-width: 0; }
  .text { display: -webkit-box; line-height: 22px; overflow: hidden; white-space: pre-line; overflow-wrap: anywhere; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .fullscreen .text { -webkit-line-clamp: 3; }
  .draft .text { color: var(--muted); }
  .text:empty { display: none; }
  .error { display: block; margin-top: 8px; font-size: 13px; line-height: 18px; color: var(--bad); overflow-wrap: anywhere; }
  .thumb { grid-area: side; align-self: center; position: relative; display: flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 8px; overflow: hidden; font-size: 11px; color: var(--muted); background: var(--hover); }
  .thumb img { position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; }
  .subs { padding: 0 0 12px; }
  .sub { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 48px; margin: 0; padding: 8px 8px; border: 0; border-radius: 8px; text-align: start; font: inherit; font-size: 13px; color: inherit; background: none; }
  @container (min-width: 600px) {
    .row { grid-template-columns: 64px minmax(0, 1fr) auto; grid-template-areas: "time top side" "time body side"; column-gap: 20px; }
    .thumb { width: 56px; height: 56px; }
    .subs { padding-left: 92px; }
    .avatars { flex-wrap: nowrap; flex-shrink: 0; column-gap: 16px; }
  }
  #foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-top: 20px; }
  .action, .seg { height: 36px; padding: 0 14px; border: 1px solid var(--line); border-radius: 8px; font: inherit; font-size: 13px; font-weight: 500; color: var(--fg); background: none; cursor: pointer; }
  .seg { color: var(--muted); }
  .seg[aria-pressed="true"] { color: var(--fg); border-color: var(--ring); }
  @media (pointer: coarse) { .action, .seg, .sub { min-height: 44px; } }
  .skeleton { display: grid; gap: 10px; padding: 14px 8px; }
  .bone { display: block; height: 12px; border-radius: 6px; background: var(--hover); animation: pulse 1.4s ease-in-out infinite; }
  .bone.a { width: 35%; } .bone.b { width: 90%; } .bone.c { width: 60%; }
  @keyframes pulse { 50% { opacity: 0.5; } }
  @media (prefers-reduced-motion: reduce) { .bone, .end { animation: none; transition: none; } }
  #empty { padding: 24px 0; text-align: center; color: var(--muted); }
  #error { margin-top: 8px; color: var(--bad); }
</style>
</head>
<body>
<div id="app">
  <div id="head"></div>
  <div id="filters"></div>
  <div id="posts"><div class="tile skeleton" aria-hidden="true"><span class="bone a"></span><span class="bone b"></span><span class="bone c"></span></div></div>
  <div id="foot"></div>
  <div id="empty"></div>
  <div id="error"></div>
</div>
<script>
(function () {
  var FRONTEND = ${JSON.stringify(frontendUrl).replace(/</g, '\\u003c')};
  var SVG = 'http://www.w3.org/2000/svg';
  var STATES = { QUEUE: 'Scheduled', DRAFT: 'Draft', PUBLISHED: 'Published', ERROR: 'Failed', NOW: 'Publishing now' };
  // the type a post was created with, as the state postsListTool would list
  var TYPES = { schedule: 'QUEUE', draft: 'DRAFT', now: 'NOW' };
  // the segments of the full screen filter, in this order
  var FILTERS = [['ERROR', 'Failed'], ['QUEUE', 'Scheduled'], ['NOW', 'Publishing now'], ['DRAFT', 'Drafts'], ['PUBLISHED', 'Published'], ['MIXED', 'Mixed']];
  // Platforms that only allow their official mark, like PlatformIcon in the
  // app: its own file and shape, never rounded or covered, never under its
  // minimum height (YouTube API Services Developer Policies III.F.2)
  var MARKS = { youtube: { src: '/icons/platforms/youtube.svg', ratio: 396.533 / 277.776, minHeight: 20 } };
  // outlined 24px icons, drawn with the text color
  var ICONS = {
    check: ['M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20', 'm9 12 2 2 4-4'],
    alert: ['M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20', 'M12 8v4', 'M12 16h.01'],
    open: ['M7 7h10v10', 'M7 17 17 7'],
    chevron: ['m6 9 6 6 6-6'],
  };
  // rows inline (the hosts ask inline cards for a handful of items), rows per
  // page in full screen
  var INLINE = 5;
  var PAGE = 25;
  var NL = String.fromCharCode(10);
  var SPACES = new RegExp('[' + String.fromCharCode(9, 10, 13, 32, 160) + ']+', 'g');
  var nextId = 1;
  var pending = {};
  var input = null;
  var result = null;
  var context = {};
  var expanded = false;
  var page = PAGE;
  var filter = '';
  var opened = {};
  // the rows of the current result, built again when the result, the input or
  // the time zone changes
  var built = null;
  var parsed = {};
  var formatters = {};
  var clocks = {};
  var inputTimer = 0;
  var gaveUp = false;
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
  function openLink(url) { request('ui/open-link', { url: url }).catch(function () {}); }

  var app = document.getElementById('app');
  var head = document.getElementById('head');
  var filters = document.getElementById('filters');
  var list = document.getElementById('posts');
  var foot = document.getElementById('foot');
  var empty = document.getElementById('empty');
  var error = document.getElementById('error');
  function fail(message) {
    list.textContent = '';
    error.textContent = message;
    resize();
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(name, className) {
    var node = document.createElementNS(SVG, 'svg');
    var attributes = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    if (className) node.setAttribute('class', className);
    ICONS[name].forEach(function (d) {
      var path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      node.appendChild(path);
    });
    return node;
  }

  function own(map, key) { return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined; }

  // The host context (MCP Apps): the theme and its variables, the display
  // mode, the user's time zone and locale. Updates come partial
  function applyContext(update) {
    Object.keys(update || {}).forEach(function (key) { context[key] = update[key]; });
    var root = document.documentElement;
    var dark = context.theme ? context.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    var styles = context.styles || {};
    var variables = styles.variables || {};
    // only the spec's own variables, so a host can't replace the widget's
    Object.keys(variables).forEach(function (key) {
      if (/^--(color|font|border|shadow)-[a-z0-9-]+$/.test(key) && typeof variables[key] === 'string') root.style.setProperty(key, variables[key]);
    });
    // the host's web fonts (@font-face), for its --font-sans
    if (styles.css && typeof styles.css.fonts === 'string') {
      var fonts = document.getElementById('host-fonts') || document.head.appendChild(el('style'));
      fonts.id = 'host-fonts';
      fonts.textContent = styles.css.fonts;
    }
    app.className = context.displayMode === 'fullscreen' ? 'fullscreen' : '';
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { applyContext({}); });

  function zone() { return typeof context.timeZone === 'string' && context.timeZone ? context.timeZone : undefined; }
  function locale() { return typeof context.locale === 'string' && context.locale ? context.locale : undefined; }
  function zoneName() { return (zone() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC').split('_').join(' '); }
  // 12 or 24 hours, as the user's locale writes them; the words stay English
  // like the rest of the widget
  function clock() {
    var name = locale() || '';
    if (own(clocks, name) === undefined) {
      var cycle = null;
      try { cycle = new Intl.DateTimeFormat(name || undefined, { hour: 'numeric' }).resolvedOptions().hourCycle || null; } catch (e) { cycle = null; }
      clocks[name] = cycle ? cycle === 'h11' || cycle === 'h12' : null;
    }
    return clocks[name] === null ? undefined : clocks[name];
  }
  // every date in the user's zone, the one the host gives, else the browser's
  function formatter(options, timeZone) {
    var settings = Object.assign({ timeZone: timeZone || zone() }, options);
    if (options.hour) settings.hour12 = clock();
    var key = JSON.stringify(settings);
    if (!own(formatters, key)) {
      // a zone the browser doesn't know falls back to its own
      try { formatters[key] = new Intl.DateTimeFormat('en-US', settings); }
      catch (e) { formatters[key] = new Intl.DateTimeFormat('en-US', Object.assign({}, settings, { timeZone: undefined })); }
    }
    return formatters[key];
  }
  function format(date, options, timeZone) { return formatter(options, timeZone).format(date); }
  // the day of a date in the user's zone, as a number of days
  function day(date) {
    var parts = {};
    formatter({ year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date).forEach(function (part) { parts[part.type] = part.value; });
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000;
  }
  function time(date) { return format(date, { hour: 'numeric', minute: '2-digit' }); }
  function dateLabel(date, weekday, timeZone) {
    var options = { month: 'short', day: 'numeric' };
    if (weekday) options.weekday = 'short';
    if (format(date, { year: 'numeric' }, timeZone) !== format(new Date(), { year: 'numeric' }, timeZone)) options.year = 'numeric';
    return format(date, options, timeZone);
  }
  function relative(date) {
    var days = day(date) - day(new Date());
    var seconds = (date.getTime() - Date.now()) / 1000;
    try {
      var words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
      if (days !== 0) return words.format(days, 'day');
      if (Math.abs(seconds) >= 3600) return words.format(Math.round(seconds / 3600), 'hour');
      return words.format(Math.round(seconds / 60), 'minute');
    } catch (e) { return ''; }
  }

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
  // parsed once per text: a post repeats per date and per channel
  function text(html) {
    var source = String(html || '');
    if (own(parsed, source) === undefined) {
      var marked = source.replace(/<[/](p|li|h1|h2|h3)>|<br[^>]*>/gi, function (tag) { return tag + NL; });
      parsed[source] = (new DOMParser().parseFromString(marked, 'text/html').body.textContent || '').trim();
    }
    return parsed[source];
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
      id: post.id,
      date: utc(post.publishDate),
      state: post.state,
      error: post.error,
      text: text(post.content),
      platform: post.platform,
      channel: post.integrationName,
      channelId: post.integrationId,
      avatar: web(post.integrationPicture),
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
        id: post.postId,
        date: entry ? utc(entry.date) : null,
        state: entry ? own(TYPES, entry.type) : null,
        text: text(first.content),
        picture: picture(first.attachments),
        platform: post.platform,
        channel: post.integrationName,
        channelId: post.integration,
        avatar: web(post.integrationPicture),
        preview: web(post.previewUrl),
      };
    });
  }

  // One row per post: a repeating post comes once per date with the same id,
  // and a post sent to several channels is a post per channel with the same
  // time and text (posts that differ per channel stay apart)
  function merge(items) {
    var byId = {};
    var unique = [];
    items.forEach(function (item) {
      var seen = item.id ? own(byId, item.id) : undefined;
      if (seen) { seen.repeats++; return; }
      item.repeats = 1;
      if (item.id) byId[item.id] = item;
      unique.push(item);
    });
    var byKey = {};
    var groups = [];
    unique.forEach(function (item) {
      // without a date (a created post before its input) nothing says two are one
      var key = item.date ? Math.floor(item.date.getTime() / 60000) + '|' + item.text.replace(SPACES, ' ') : 'id|' + (item.id || unique.indexOf(item));
      var group = own(byKey, key);
      if (!group) {
        group = { key: key, date: item.date, text: item.text, picture: null, repeats: 1, items: [] };
        byKey[key] = group;
        groups.push(group);
      }
      group.items.push(item);
      group.repeats = Math.max(group.repeats, item.repeats);
      group.picture = group.picture || item.picture || null;
    });
    return groups;
  }

  // the state of a row: failed when one channel failed, else the state its
  // channels share
  function kind(group) {
    if (group.kind === undefined) {
      var first = group.items[0].state;
      group.kind = group.items.some(function (item) { return item.state === 'ERROR'; }) ? 'ERROR'
        : !group.items.every(function (item) { return item.state === first; }) ? 'MIXED'
        : own(STATES, first) ? first : '';
    }
    return group.kind;
  }

  // Scheduled is the normal state and says nothing; a failure says the most
  function status(group) {
    var state = kind(group);
    var node;
    if (state === 'NOW') return el('span', 'badge', STATES.NOW);
    if (state === 'ERROR') {
      var failed = group.items.filter(function (item) { return item.state === 'ERROR'; }).length;
      node = el('span', 'status bad');
      node.appendChild(icon('alert'));
      node.appendChild(document.createTextNode(group.items.length > 1 ? 'Failed on ' + failed + ' of ' + group.items.length : STATES.ERROR));
      return node;
    }
    if (state === 'PUBLISHED') {
      node = el('span', 'status');
      node.appendChild(icon('check'));
      node.appendChild(document.createTextNode(STATES.PUBLISHED));
      return node;
    }
    if (state === 'DRAFT') return el('span', 'status', STATES.DRAFT);
    if (state === 'MIXED') return el('span', 'status', 'Mixed');
    return null;
  }

  // The channel's picture with its platform on the corner, like the channel
  // list of the app. No picture, or one the host doesn't load, shows the
  // app's empty picture
  function avatar(item) {
    var box = el('span', 'avatar');
    var empty = FRONTEND + '/no-picture.jpg';
    var pic = el('img', 'pic');
    var fellBack = !item.avatar;
    pic.alt = item.channel || '';
    pic.addEventListener('error', function () {
      if (fellBack) { pic.style.visibility = 'hidden'; return; }
      fellBack = true;
      pic.src = empty;
    });
    pic.src = item.avatar || empty;
    box.appendChild(pic);
    if (item.platform && /^[a-z0-9-]+$/.test(item.platform)) {
      var mark = own(MARKS, item.platform);
      var logo = el('img', mark ? 'mark' : 'platform');
      logo.alt = item.platform;
      logo.addEventListener('error', function () { if (logo.parentNode) logo.parentNode.removeChild(logo); });
      logo.src = FRONTEND + (mark ? mark.src : '/icons/platforms/' + item.platform + '.png');
      if (mark) {
        logo.style.height = mark.minHeight + 'px';
        logo.style.width = (mark.minHeight * mark.ratio).toFixed(1) + 'px';
      }
      box.appendChild(logo);
    }
    return box;
  }

  function avatars(items) {
    var box = el('span', 'avatars');
    items.slice(0, 5).forEach(function (item) { box.appendChild(avatar(item)); });
    if (items.length > 5) box.appendChild(el('span', 'more', '+' + (items.length - 5)));
    return box;
  }

  function thumbnail(picture) {
    var thumb = el('span', 'thumb', picture.label);
    if (picture.src) {
      // the sandbox only loads images from the domains the resource asked for;
      // where the host refuses, the label stays
      var img = el('img');
      img.alt = '';
      img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
      img.src = picture.src;
      thumb.appendChild(img);
    }
    return thumb;
  }

  // A row: the time, the channels, the state, the text, the errors. One
  // channel opens its preview, several open the list of their channels
  function row(group, withDay) {
    var single = group.items.length === 1;
    var preview = single ? group.items[0].preview : null;
    var item = el('div', 'item' + (kind(group) === 'DRAFT' ? ' draft' : ''));
    var box = el(single && !preview ? 'div' : 'button', 'row');
    var top = el('span', 'top');
    var body = el('span', 'body');
    // an undated row sits under a "No date" heading, so its time column is empty
    box.appendChild(el('span', 'time', group.date ? time(group.date) : ''));
    top.appendChild(avatars(group.items));
    top.appendChild(el('span', 'channel', single ? group.items[0].channel || group.items[0].platform || '' : group.items.length + ' channels'));
    if (withDay && group.date) top.appendChild(el('span', 'muted', dateLabel(group.date, true)));
    if (group.repeats > 1) top.appendChild(el('span', 'muted', 'Repeats · ' + group.repeats + ' dates'));
    var tail = el('span', 'tail');
    var state = status(group);
    if (state) tail.appendChild(state);
    if (!single) tail.appendChild(icon('chevron', 'end'));
    else if (preview) tail.appendChild(icon('open', 'end'));
    if (tail.childNodes.length) top.appendChild(tail);
    box.appendChild(top);
    body.appendChild(el('span', 'text', group.text));
    group.items.forEach(function (one) {
      if (one.state === 'ERROR' && one.error) body.appendChild(el('span', 'error', (single ? '' : (one.channel || one.platform) + ': ') + String(one.error)));
    });
    box.appendChild(body);
    if (group.picture && (group.picture.src || group.picture.label)) box.appendChild(thumbnail(group.picture));
    item.appendChild(box);

    if (box.tagName === 'BUTTON') box.type = 'button';
    if (preview) {
      box.title = 'Open the preview of the post';
      box.addEventListener('click', function () { openLink(preview); });
    }
    if (!single) {
      var subs = el('div', 'subs');
      subs.hidden = !opened[group.key];
      box.setAttribute('aria-expanded', String(!subs.hidden));
      group.items.forEach(function (one) {
        var sub = el(one.preview ? 'button' : 'div', 'sub');
        sub.appendChild(avatar(one));
        sub.appendChild(el('span', 'channel', one.channel || one.platform || ''));
        sub.appendChild(el('span', 'grow'));
        var subState = status({ items: [one] });
        if (subState) sub.appendChild(subState);
        if (one.preview) {
          sub.type = 'button';
          sub.title = 'Open the preview of the post on this channel';
          sub.appendChild(icon('open', 'end'));
          sub.addEventListener('click', function () { openLink(one.preview); });
        }
        subs.appendChild(sub);
      });
      box.addEventListener('click', function () {
        opened[group.key] = subs.hidden;
        subs.hidden = !subs.hidden;
        box.setAttribute('aria-expanded', String(!subs.hidden));
        resize();
      });
      item.appendChild(subs);
    }
    return item;
  }

  function tile(heading, count, rows) {
    var section = el('section', 'tile');
    var bar = el('div', 'dayhead');
    heading.forEach(function (part) { bar.appendChild(part); });
    bar.appendChild(el('span', 'count', count + (count === 1 ? ' post' : ' posts')));
    section.appendChild(bar);
    rows.forEach(function (one) { section.appendChild(one); });
    return section;
  }

  // Today / Tomorrow / the weekday, then the date
  function dayHeading(date) {
    if (!date) return [el('span', '', 'No date')];
    var away = day(date) - day(new Date());
    var word = away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : away === -1 ? 'Yesterday' : format(date, { weekday: 'long' });
    return [el('span', '', word), el('span', 'date', dateLabel(date, false))];
  }

  // the window the posts were asked for is in UTC days, like the tool's dates
  function range() {
    var from = utc(input && input.startDate);
    var to = utc(input && input.endDate);
    return from && to ? dateLabel(from, false, 'UTC') + ' - ' + dateLabel(to, false, 'UTC') : '';
  }

  function plural(count, one, many) { return count + ' ' + (count === 1 ? one : many); }

  function renderHead(listed, groups, items) {
    var channels = items.map(function (item) { return item.channelId || item.channel; }).filter(function (id, index, all) { return all.indexOf(id) === index; }).length;
    var failed = groups.filter(function (group) { return kind(group) === 'ERROR'; }).length;
    var dated = groups.filter(function (group) { return group.date; });
    var meta = el('div', 'meta');
    var parts = [];
    var title;
    if (listed) {
      var now = Date.now();
      var upcoming = dated.length && dated.every(function (group) { return group.date.getTime() >= now; });
      var past = dated.length && dated.every(function (group) { return group.date.getTime() < now; });
      title = upcoming ? 'Upcoming posts' : past ? 'Past posts' : 'Posts';
      if (range()) parts.push(range());
      if (groups.length) parts.push(plural(groups.length, 'post', 'posts') + ' on ' + plural(channels, 'channel', 'channels'));
      if (groups.length) parts.push('times in ' + zoneName());
    } else {
      var states = groups.map(kind).filter(function (state, index, all) { return all.indexOf(state) === index; });
      var only = states.length === 1 ? states[0] : '';
      var on = ' on ' + plural(channels, 'channel', 'channels');
      title = only === 'QUEUE' ? 'Scheduled ' + plural(groups.length, 'post', 'posts') + on
        : only === 'DRAFT' ? 'Saved ' + plural(groups.length, 'draft', 'drafts') + on
        : only === 'NOW' ? 'Publishing ' + plural(groups.length, 'post', 'posts') + on
        : 'Created ' + plural(groups.length, 'post', 'posts') + on;
      var first = dated.length ? dated[0].date : null;
      if (first && only === 'QUEUE' && first.getTime() > Date.now() && relative(first)) parts.push((groups.length > 1 ? 'The first one publishes ' : 'Publishes ') + relative(first));
      if (first && only !== 'NOW') parts.push(dateLabel(first, true) + ', ' + time(first));
      if (first && only !== 'NOW') parts.push(zoneName());
    }
    head.appendChild(el('div', 'title', title));
    meta.textContent = parts.join(' · ');
    if (failed) {
      if (parts.length) meta.appendChild(document.createTextNode(' · '));
      meta.appendChild(el('span', 'bad', failed + ' failed'));
    }
    if (meta.childNodes.length) head.appendChild(meta);
  }

  // the full screen filter, when the rows are in more than one state
  function renderFilters(groups) {
    var counts = {};
    groups.forEach(function (group) { var state = kind(group) || 'QUEUE'; counts[state] = (counts[state] || 0) + 1; });
    var present = FILTERS.filter(function (pair) { return own(counts, pair[0]); });
    if (present.length < 2) { filter = ''; return; }
    [['', 'All', groups.length]].concat(present.map(function (pair) { return [pair[0], pair[1], counts[pair[0]]]; })).forEach(function (option) {
      var button = el('button', 'seg', option[1] + ' ' + option[2]);
      button.type = 'button';
      button.setAttribute('data-focus', 'filter-' + (option[0] || 'all'));
      button.setAttribute('aria-pressed', String(filter === option[0]));
      button.addEventListener('click', function () { filter = option[0]; page = PAGE; render(); });
      filters.appendChild(button);
    });
  }

  function action(label, focus, onClick) {
    var button = el('button', 'action', label);
    button.type = 'button';
    button.setAttribute('data-focus', focus);
    button.addEventListener('click', onClick);
    return button;
  }

  // Inline the list stops at a few rows: "Show all" asks the host for the full
  // screen, or grows the card when the host can't
  function showAll() {
    var modes = Array.isArray(context.availableDisplayModes) ? context.availableDisplayModes : [];
    if (modes.indexOf('fullscreen') === -1) { expanded = true; render(); return; }
    request('ui/request-display-mode', { mode: 'fullscreen' }).then(
      function (answer) {
        if (answer && answer.mode === 'fullscreen') applyContext({ displayMode: 'fullscreen' });
        else expanded = true;
        render();
      },
      function () { expanded = true; render(); }
    );
  }

  function build(output) {
    var listed = !Array.isArray(output);
    var items = listed ? output.posts.map(fromList) : fromCreated(output);
    items.sort(function (a, b) { return (a.date ? a.date.getTime() : Infinity) - (b.date ? b.date.getTime() : Infinity); });
    var groups = merge(items);
    groups.forEach(function (group) { group.day = group.date ? day(group.date) : 'none'; });
    return { listed: listed, items: items, groups: groups };
  }

  function render() {
    if (!result) return;
    var output = (result.structuredContent || {}).output;
    var broken = result.isError || !output || (!Array.isArray(output) && !Array.isArray(output.posts));
    // created posts take their date and text from the tool input: the loading
    // rows stay until it comes, or 2 seconds when the host doesn't send it
    if (!broken && Array.isArray(output) && !input && !gaveUp) {
      if (!inputTimer) inputTimer = setTimeout(function () { gaveUp = true; render(); }, 2000);
      return;
    }
    // the button that had the focus gets it back once the rows are rebuilt
    var focused = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-focus');
    head.textContent = '';
    filters.textContent = '';
    list.textContent = '';
    foot.textContent = '';
    empty.textContent = '';
    error.textContent = '';
    if (broken) {
      fail((output && output.errors && String(output.errors)) || 'The posts could not be loaded.');
      return;
    }

    if (!built) built = build(output);
    var listed = built.listed;
    var items = built.items;
    var groups = built.groups;
    var full = context.displayMode === 'fullscreen';
    renderHead(listed, groups, items);
    if (!groups.length) {
      empty.textContent = listed ? (range() ? 'No posts between ' + range().split(' - ').join(' and ') : 'No posts in this period') : 'No posts were created';
      resize();
      return;
    }

    if (full) renderFilters(groups);
    var shown = full && filter ? groups.filter(function (group) { return (kind(group) || 'QUEUE') === filter; }) : groups;
    var limit = full ? page : expanded ? Infinity : INLINE;
    // failures first, in their own tile, then the rest by day
    var failed = shown.filter(function (group) { return kind(group) === 'ERROR'; });
    var rest = shown.filter(function (group) { return kind(group) !== 'ERROR'; });
    var left = limit;
    if (failed.length) {
      var alert = el('span', '');
      alert.appendChild(icon('alert'));
      list.appendChild(tile([alert, el('span', '', 'Needs attention')], failed.length, failed.slice(0, left).map(function (group) { return row(group, true); })));
      left -= Math.min(left, failed.length);
    }
    var totals = {};
    rest.forEach(function (group) { totals[group.day] = (totals[group.day] || 0) + 1; });
    var days = [];
    rest.slice(0, left).forEach(function (group) {
      var last = days[days.length - 1];
      if (last && last.key === group.day) last.groups.push(group);
      else days.push({ key: group.day, date: group.date, groups: [group] });
    });
    days.forEach(function (one) {
      list.appendChild(tile(dayHeading(one.date), totals[one.key], one.groups.map(function (group) { return row(group, false); })));
    });

    var hidden = shown.length - Math.min(limit, shown.length);
    if (hidden > 0) {
      foot.appendChild(full
        ? action('Show ' + Math.min(PAGE, hidden) + ' more', 'more', function () { page += PAGE; render(); })
        : action('Show all ' + plural(shown.length, 'post', 'posts'), 'more', showAll));
    }
    foot.appendChild(action('Open calendar', 'calendar', function () { openLink(FRONTEND + '/launches'); }));
    var again = focused ? app.querySelector('[data-focus="' + focused + '"]') : null;
    if (again) again.focus();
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
      built = null;
      render();
    }
    if (data.method === 'ui/notifications/tool-result') {
      result = data.params || {};
      built = null;
      render();
    }
    if (data.method === 'ui/notifications/host-context-changed') {
      var before = [context.displayMode, context.timeZone, context.locale].join('|');
      applyContext(data.params || {});
      // a theme restyles in place; the mode, the zone or the clock rebuild the rows
      if ([context.displayMode, context.timeZone, context.locale].join('|') !== before) {
        built = null;
        render();
      }
      resize();
    }
    // Requests from the host (ui/resource-teardown, ping) need an answer
    if (data.id !== undefined && data.method) send({ id: data.id, result: {} });
  });

  applyContext({});
  request('ui/initialize', {
    appInfo: { name: 'postiz-posts', version: '1.1.0' },
    // the spec asks the view to say which display modes it can show
    appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
    protocolVersion: '2026-01-26',
  }).then(
    function (initialized) {
      applyContext((initialized && initialized.hostContext) || {});
      notify('ui/notifications/initialized', {});
      render();
      resize();
    },
    function () { fail('This app cannot display the posts widget.'); }
  );
})();
</script>
</body>
</html>`;
