export const ANALYTICS_WIDGET_URI = 'ui://postiz/analytics';

// MCP Apps (SEP-1865) widget, same shape as the upload widget: a single
// self-contained HTML document in the host's sandboxed iframe. It draws the
// result of integrationAnalyticsTool / postAnalyticsTool the way the analytics
// page of the app does (a tile per metric, the chart of the picked tile, the
// splits), so it never calls the backend. The tile rules mirror
// analytics.metric.tsx. For a post it also shows which post it is (the platform
// icon comes from the app) and its totals as bars, as a post has no history
export const analyticsWidgetHtml = (frontendUrl: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root { color-scheme: light dark; --bg: #ffffff; --fg: #0e0e0e; --muted: #777b7f; --border: #eaecee; --tile: #f5f7f9; --hover: #eceef1; --accent: #612bd3; --up: #32d583; --down: #f97066; --bad: #cf222e; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1a1919; --fg: #ffffff; --muted: #999999; --border: #2b2b2b; --tile: #1e1d1d; --hover: #252424; --bad: #f85149; } }
  * { box-sizing: border-box; }
  /* the padding is on #app, not on body: ChatGPT sizes the frame to the body's
     content, so a body padding is cut off at the top and the bottom */
  body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  #app { padding: 24px; }
  #head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 12px; }
  #head b { font-weight: 600; }
  #head span { color: var(--muted); font-size: 12px; }
  #head:empty { display: none; }
  #tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
  #tiles:empty { display: none; }
  .tile { position: relative; display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; padding: 16px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; text-align: start; font: inherit; color: inherit; background: var(--tile); }
  button.tile { cursor: pointer; }
  button.tile:hover, .tile.on { background: var(--hover); }
  .tile.on::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--accent); }
  .label { font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .value { font-size: 24px; line-height: 30px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .context { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 18px; font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; }
  .context span { overflow: hidden; text-overflow: ellipsis; }
  .context:empty { display: none; }
  .context .change { flex-shrink: 0; padding: 0 6px; border-radius: 6px; font-weight: 600; }
  .change.up { color: var(--up); background: rgba(50, 213, 131, 0.1); }
  .change.down { color: var(--down); background: rgba(249, 112, 102, 0.1); }
  .panel { position: relative; margin-top: 16px; padding: 16px; border: 1px solid var(--border); border-radius: 8px; }
  .panel .title { font-weight: 600; font-size: 13px; margin-bottom: 8px; }
  #chart svg { display: block; width: 100%; height: 220px; overflow: visible; touch-action: pan-y; }
  #chart text { fill: var(--muted); font-size: 11px; }
  #chart .grid { stroke: var(--border); }
  #tip { position: absolute; z-index: 1; display: none; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); font-size: 12px; white-space: nowrap; pointer-events: none; }
  #tip b { display: block; font-variant-numeric: tabular-nums; }
  .bar { position: relative; display: flex; justify-content: space-between; gap: 8px; margin-top: 4px; padding: 6px 8px; border-radius: 6px; font-size: 12px; overflow: hidden; }
  .bar i { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 6px; background: rgba(97, 43, 211, 0.15); }
  .bar span { position: relative; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar span + span { flex-shrink: 0; font-variant-numeric: tabular-nums; }
  #empty { color: var(--muted); }
  #empty:empty, #error:empty { display: none; }
  #error { color: var(--bad); }
  .card { display: block; width: 100%; margin: 0 0 12px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 8px; text-align: start; font: inherit; color: inherit; background: var(--tile); }
  button.card { cursor: pointer; }
  button.card:hover { background: var(--hover); }
  .who { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; }
  /* platform icons are never rounded: a brand mark keeps its shape (MARKS) */
  .who img { width: 20px; height: 20px; flex-shrink: 0; object-fit: contain; }
  .channel { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .when { flex-shrink: 0; color: var(--muted); }
  .open { margin-left: auto; flex-shrink: 0; color: var(--muted); }
  .text { margin-top: 6px; white-space: pre-line; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .text:empty { display: none; }
</style>
</head>
<body>
<div id="app">
  <div id="head"></div>
  <div id="post"></div>
  <div id="tiles"></div>
  <div id="chart" class="panel" hidden></div>
  <div id="totals"></div>
  <div id="splits"></div>
  <div id="empty"></div>
  <div id="error"></div>
</div>
<script>
(function () {
  var SVG = 'http://www.w3.org/2000/svg';
  var FRONTEND = ${JSON.stringify(frontendUrl).replace(/</g, '\\u003c')};
  var NL = String.fromCharCode(10);
  // Platforms that only allow their official mark, like PlatformIcon in the
  // app: its own file and shape, never rounded or covered, never under its
  // minimum height (YouTube API Services Developer Policies III.F.2)
  var MARKS = { youtube: { src: '/icons/platforms/youtube.svg', ratio: 396.533 / 277.776, minHeight: 20 } };
  var nextId = 1;
  var pending = {};
  var days = null;
  var metrics = [];
  var post = null;
  var picked = -1;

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
  var postBox = document.getElementById('post');
  var tiles = document.getElementById('tiles');
  var chart = document.getElementById('chart');
  var totals = document.getElementById('totals');
  var splits = document.getElementById('splits');
  var empty = document.getElementById('empty');
  var error = document.getElementById('error');
  function fail(message) { error.textContent = message; resize(); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function svg(tag, attributes) {
    var node = document.createElementNS(SVG, tag);
    Object.keys(attributes).forEach(function (key) { node.setAttribute(key, attributes[key]); });
    return node;
  }

  function web(url) { return typeof url === 'string' && /^https?:[/][/]/i.test(url) ? url : null; }

  // The tools send UTC times without the zone. Safari only parses the full ISO
  // form, so it is completed to one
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

  function num(value) { var n = Number(value); return isFinite(n) ? n : 0; }
  function isSeries(metric) { return (metric.data || []).length > 1 && !metric.notDaily; }

  // The metric's value for the whole period: the total the tool sent, or the
  // data points by the metric's aggregation
  function total(metric) {
    if (metric.total !== undefined && metric.total !== '') return num(metric.total);
    var values = (metric.data || []).map(function (p) { return Number(p.total); }).filter(function (p) { return isFinite(p); });
    if (!values.length) return 0;
    if (metric.aggregation === 'latest') return values[values.length - 1];
    var sum = values.reduce(function (all, p) { return all + p; }, 0);
    return metric.average || metric.aggregation === 'average' ? sum / values.length : sum;
  }

  // 284K in tiles, the exact value in tooltips
  function format(value, metric, compact) {
    if (metric.ratio) return (num(value) * 100).toFixed(2) + '%';
    if (metric.average) return num(value).toFixed(2) + '%';
    return new Intl.NumberFormat(undefined, compact ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2 }).format(num(value));
  }

  // a day (2026-12-11) is shown as that day wherever the user is
  function day(date) {
    var value = String(date);
    var parsed = new Date(value);
    if (isNaN(parsed.getTime())) return value;
    var options = { month: 'short', day: 'numeric' };
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) options.timeZone = 'UTC';
    return parsed.toLocaleDateString(undefined, options);
  }

  // The day the platform counted the totals, when every metric is a single
  // total (a post's lifetime counts) of the same day: said once, in the head,
  // unless the head says "Last N days"
  function countedOn() {
    if (days && metrics.some(function (metric) { return isSeries(metric) || metric.previous; })) return '';
    var dates = metrics.map(function (metric) { return (metric.data || []).length === 1 ? String(metric.data[0].date) : ''; });
    return dates.length && dates[0] && dates.every(function (date) { return date === dates[0]; }) ? dates[0] : '';
  }

  // The line under a tile's value: the change against the previous period when
  // the platform gave one, otherwise what the value means
  function context(metric, value) {
    var box = el('div', 'context');
    var previous = metric.previous ? num(metric.previous.total) : 0;
    if (metric.previous && previous) {
      var change = ((value - previous) / previous) * 100;
      var vs = el('span', '', 'vs. ' + format(previous, metric, true));
      vs.title = metric.previous.from + ' - ' + metric.previous.to;
      box.appendChild(el('span', 'change ' + (change >= 0 ? 'up' : 'down'), (change >= 0 ? '▲ ' : '▼ ') + (Math.abs(change) >= 1000 ? '>999' : Math.abs(change).toFixed(1)) + '%'));
      box.appendChild(vs);
      return box;
    }
    if (isSeries(metric)) {
      box.appendChild(el('span', '', metric.aggregation === 'latest' ? 'Latest value'
        : metric.average ? 'Average'
        : metric.aggregation === 'average' ? 'Average per day'
        : format(value / metric.data.length, metric, true) + ' per day'));
      return box;
    }
    // the biggest part of the first split, when the metric has one
    var parts = ((metric.breakdowns || [])[0] || {}).values || [];
    var sum = parts.reduce(function (all, p) { return all + num(p.total); }, 0);
    var biggest = parts.slice().sort(function (a, b) { return num(b.total) - num(a.total); })[0];
    if (biggest && sum) {
      box.appendChild(el('span', '', biggest.label + ' ' + Math.round((num(biggest.total) / sum) * 100) + '%'));
      return box;
    }
    // a single total (a post's lifetime count): there is no history to chart,
    // the line says when the platform counted it, unless the head already does
    var points = metric.data || [];
    if (points.length === 1 && !countedOn()) box.appendChild(el('span', '', 'As of ' + day(points[0].date)));
    return box;
  }

  function renderHead() {
    head.textContent = '';
    if (!metrics.length) return;
    head.appendChild(el('b', '', post ? 'Post analytics' : 'Analytics'));
    // lifetime totals (most posts) don't cover the period that was asked for
    var periodic = metrics.some(function (metric) { return isSeries(metric) || metric.previous; });
    if (days && periodic) head.appendChild(el('span', '', 'Last ' + days + ' days'));
    else if (countedOn()) head.appendChild(el('span', '', 'As of ' + day(countedOn())));
  }

  // which post the analytics are for: its channel, time and text
  function renderPost() {
    postBox.textContent = '';
    if (!post) return;
    var preview = web(post.previewUrl);
    var card = el(preview ? 'button' : 'div', 'card');
    var who = el('div', 'who');
    if (post.platform && /^[a-z0-9-]+$/.test(post.platform)) {
      var icon = el('img');
      icon.alt = '';
      icon.addEventListener('error', function () { if (icon.parentNode) icon.parentNode.removeChild(icon); });
      var mark = Object.prototype.hasOwnProperty.call(MARKS, post.platform) ? MARKS[post.platform] : null;
      icon.src = FRONTEND + (mark ? mark.src : '/icons/platforms/' + post.platform + '.png');
      if (mark) {
        icon.style.height = mark.minHeight + 'px';
        icon.style.width = (mark.minHeight * mark.ratio).toFixed(1) + 'px';
      }
      who.appendChild(icon);
    }
    who.appendChild(el('span', 'channel', post.integrationName || post.platform || ''));
    var date = utc(post.publishDate);
    if (date) {
      var options = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
      if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
      who.appendChild(el('span', 'when', date.toLocaleString(undefined, options)));
    }
    if (preview) {
      who.appendChild(el('span', 'open', 'Preview ↗'));
      card.type = 'button';
      card.title = 'Open the preview of the post';
      card.addEventListener('click', function () { request('ui/open-link', { url: preview }).catch(function () {}); });
    }
    card.appendChild(who);
    card.appendChild(el('div', 'text', text(post.content)));
    postBox.appendChild(card);
  }

  function renderTiles() {
    tiles.textContent = '';
    metrics.forEach(function (metric, index) {
      var value = total(metric);
      // a metric with a point per day is a button that shows itself in the chart
      var tile = el(isSeries(metric) ? 'button' : 'div', 'tile' + (index === picked ? ' on' : ''));
      var shown = el('div', 'value', format(value, metric, true));
      shown.title = format(value, metric, false);
      tile.appendChild(el('div', 'label', metric.label));
      tile.appendChild(shown);
      tile.appendChild(context(metric, value));
      if (isSeries(metric)) {
        tile.type = 'button';
        tile.addEventListener('click', function () {
          picked = index;
          renderTiles();
          renderChart();
          resize();
        });
      }
      tiles.appendChild(tile);
    });
  }

  function renderChart() {
    chart.textContent = '';
    var metric = metrics[picked];
    chart.hidden = !metric;
    if (!metric) return;
    var values = metric.data.map(function (p) { return num(p.total); });
    var width = Math.max(chart.clientWidth - 32, 200);
    var height = 220;
    var left = 44;
    var right = 8;
    var top = 8;
    var bottom = 24;
    var max = Math.max.apply(null, values);
    var min = Math.min(0, Math.min.apply(null, values));
    if (max === min) max = min + 1;
    var step = (width - left - right) / (values.length - 1);
    var x = function (index) { return left + index * step; };
    var y = function (value) { return top + (1 - (value - min) / (max - min)) * (height - top - bottom); };

    var picture = svg('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': metric.label });
    var defs = svg('defs', {});
    var gradient = svg('linearGradient', { id: 'fill', x1: '0', y1: '0', x2: '0', y2: '1' });
    gradient.appendChild(svg('stop', { offset: '0', 'stop-color': '#612bd3', 'stop-opacity': '0.15' }));
    gradient.appendChild(svg('stop', { offset: '1', 'stop-color': '#612bd3', 'stop-opacity': '0' }));
    defs.appendChild(gradient);
    picture.appendChild(defs);

    [max, (max + min) / 2, min].forEach(function (value) {
      picture.appendChild(svg('line', { class: 'grid', x1: left, x2: width - right, y1: y(value), y2: y(value) }));
      var label = svg('text', { x: left - 6, y: y(value) + 4, 'text-anchor': 'end' });
      label.textContent = format(value, metric, true);
      picture.appendChild(label);
    });
    // the first, middle and last day, once each (two points have no middle)
    [0, Math.floor((values.length - 1) / 2), values.length - 1].filter(function (index, at, all) { return all.indexOf(index) === at; }).forEach(function (index) {
      var label = svg('text', { x: x(index), y: height - 6, 'text-anchor': index === 0 ? 'start' : index === values.length - 1 ? 'end' : 'middle' });
      label.textContent = day(metric.data[index].date);
      picture.appendChild(label);
    });

    var line = values.map(function (value, index) { return (index ? 'L' : 'M') + x(index) + ',' + y(value); }).join(' ');
    picture.appendChild(svg('path', { d: line + ' L' + x(values.length - 1) + ',' + y(min) + ' L' + x(0) + ',' + y(min) + ' Z', fill: 'url(#fill)' }));
    picture.appendChild(svg('path', { d: line, fill: 'none', stroke: '#612bd3', 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));

    var guide = svg('line', { class: 'grid', y1: top, y2: height - bottom, visibility: 'hidden' });
    var dot = svg('circle', { r: '4', fill: '#612bd3', visibility: 'hidden' });
    picture.appendChild(guide);
    picture.appendChild(dot);

    var tip = el('div');
    tip.id = 'tip';
    function hide() { guide.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; }
    picture.addEventListener('pointermove', function (event) {
      var box = picture.getBoundingClientRect();
      var at = ((event.clientX - box.left) / box.width) * width;
      var index = Math.max(0, Math.min(values.length - 1, Math.round((at - left) / step)));
      guide.setAttribute('x1', x(index));
      guide.setAttribute('x2', x(index));
      guide.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x(index));
      dot.setAttribute('cy', y(values[index]));
      dot.setAttribute('visibility', 'visible');
      tip.textContent = day(metric.data[index].date);
      tip.appendChild(el('b', '', format(values[index], metric, false)));
      tip.style.display = 'block';
      // above the point, or under it when the top of the chart is too close
      var panel = chart.getBoundingClientRect();
      var pointX = box.left - panel.left + (x(index) / width) * box.width;
      var pointY = box.top - panel.top + (y(values[index]) / height) * box.height;
      var above = pointY - tip.offsetHeight - 10;
      tip.style.left = Math.max(0, Math.min(chart.clientWidth - tip.offsetWidth, pointX - tip.offsetWidth / 2)) + 'px';
      tip.style.top = (above < 0 ? pointY + 10 : above) + 'px';
    });
    picture.addEventListener('pointerleave', hide);

    chart.appendChild(el('div', 'title', metric.label));
    chart.appendChild(picture);
    chart.appendChild(tip);
  }

  // A post's lifetime totals have no history to chart: the counts side by side
  // instead, as bars against the biggest one. Rates, averages and running
  // counts (followers) are left out, they are not on the same scale
  function renderTotals() {
    totals.textContent = '';
    if (!post || metrics.some(isSeries)) return;
    var counts = metrics
      .filter(function (metric) { return !metric.ratio && !metric.average && metric.aggregation !== 'average' && metric.aggregation !== 'latest'; })
      .map(function (metric) { return { metric: metric, value: total(metric) }; })
      .sort(function (a, b) { return b.value - a.value; });
    if (counts.length < 2 || counts[0].value <= 0) return;
    var panel = el('div', 'panel');
    panel.appendChild(el('div', 'title', 'Totals'));
    counts.forEach(function (item) {
      var bar = el('div', 'bar');
      var fill = el('i');
      fill.style.width = (item.value > 0 ? Math.max(1, Math.round((item.value / counts[0].value) * 100)) : 0) + '%';
      bar.appendChild(fill);
      var count = el('span', '', format(item.value, item.metric, true));
      count.title = format(item.value, item.metric, false);
      bar.appendChild(el('span', '', item.metric.label));
      bar.appendChild(count);
      panel.appendChild(bar);
    });
    totals.appendChild(panel);
  }

  function renderSplits() {
    splits.textContent = '';
    metrics.forEach(function (metric) {
      (metric.breakdowns || []).forEach(function (split) {
        // like the app: the parts of a split are counts, and an empty part is left out
        var values = (split.values || []).filter(function (p) { return num(p.total) > 0; }).sort(function (a, b) { return num(b.total) - num(a.total); }).slice(0, 8);
        var sum = values.reduce(function (all, p) { return all + num(p.total); }, 0);
        if (!values.length) return;
        var panel = el('div', 'panel');
        panel.appendChild(el('div', 'title', metric.label + ' by ' + split.label));
        values.forEach(function (part) {
          var bar = el('div', 'bar');
          var fill = el('i');
          fill.style.width = (sum ? Math.round((num(part.total) / sum) * 100) : 0) + '%';
          bar.appendChild(fill);
          var count = el('span', '', format(part.total, {}, true));
          count.title = format(part.total, {}, false);
          bar.appendChild(el('span', '', part.label));
          bar.appendChild(count);
          panel.appendChild(bar);
        });
        splits.appendChild(panel);
      });
    });
  }

  function render() {
    renderHead();
    renderPost();
    renderTiles();
    renderChart();
    renderTotals();
    renderSplits();
    resize();
  }

  function show(result) {
    var output = ((result && result.structuredContent) || {}).output || {};
    var failed = result && result.isError ? 'The analytics could not be loaded.' : output.errors ? String(output.errors) : '';
    // a later result replaces an earlier one, an error included
    metrics = !failed && Array.isArray(output.analytics) ? output.analytics : [];
    post = !failed && output.post && typeof output.post === 'object' ? output.post : null;
    picked = -1;
    for (var index = 0; index < metrics.length; index++) {
      if (isSeries(metrics[index])) { picked = index; break; }
    }
    empty.textContent = metrics.length || failed ? '' : 'There are no analytics for this period: the platform has no data for it, or the channel has to be reconnected.';
    error.textContent = failed;
    render();
  }

  // the width changes with the display mode (inline, fullscreen) and the window
  var frame = 0;
  window.addEventListener('resize', function () {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(function () { renderChart(); resize(); });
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
    if (data.method === 'ui/notifications/tool-input') {
      var asked = (data.params && data.params.arguments) || {};
      days = Number(asked.days) || 7;
      renderHead();
      resize();
    }
    if (data.method === 'ui/notifications/tool-result') show(data.params);
    // Requests from the host (ui/resource-teardown, ping) need an answer
    if (data.id !== undefined && data.method) send({ id: data.id, result: {} });
  });

  request('ui/initialize', {
    appInfo: { name: 'postiz-analytics', version: '1.0.0' },
    appCapabilities: {},
    protocolVersion: '2026-01-26',
  }).then(
    function () { notify('ui/notifications/initialized', {}); resize(); },
    function () { fail('This app cannot display the analytics widget.'); }
  );
})();
</script>
</body>
</html>`;
