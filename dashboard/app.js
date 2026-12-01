// Token Radar's page. One dataset (`window.RADAR`, written by main.ts), no framework, no fetch,
// no network of any kind: everything below renders from the object already in memory.
//
// The page has three views — the ranked board, the protocols whose token already trades, and the
// model — and one detail view: any row opens a drawer with the arithmetic of its rank and the farm
// plan the board states for it. Sort and filter are the controls above the board.

(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;

  var $ = function (id) { return document.getElementById(id); };

  // ---------- formatting ----------

  var usd = function (n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  };

  var pct = function (v) {
    if (v === null || v === undefined) return { text: '—', cls: 'flat' };
    var cls = v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
    var sign = v > 0 ? '+' : '';
    return { text: sign + v.toFixed(1) + '%', cls: cls };
  };

  var age = function (days) {
    if (days === null || days === undefined) return '—';
    if (days < 45) return days + 'd';
    if (days < 730) return (days / 30.4).toFixed(0) + 'mo';
    return (days / 365.25).toFixed(1) + 'y';
  };

  var mult = function (m) { return '×' + Number(m).toFixed(3).replace(/0+$/, '').replace(/\.$/, ''); };

  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // ---------- state ----------

  var state = { q: '', category: 'all', chain: 'all', sort: 'rank', dir: 1, watchOnly: false };

  // ---------- header ----------

  $('asof').textContent = D.as_of;
  $('source').textContent = 'Source: ' + D.source + '. Watchlist floor: ' + usd(D.floor_usd) + ' of TVL. Model ' + D.model_version + '.';

  var stats = [
    { k: 'Pre-token protocols', v: String(D.board_size), s: D.early_size + ' found below the house floor' },
    { k: 'On the watchlist', v: String(D.watchlist_size), s: 'the floor; every one is on the board' },
    { k: 'Implied value on the board', v: usd(D.total_implied_usd), s: 'sum of every row, at this snapshot' },
    { k: 'Already trading', v: String(D.live_size), s: 'kept apart, never ranked with the rest' }
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div><dt>' + esc(s.k) + '</dt><dd>' + esc(s.v) + '<small>' + esc(s.s) + '</small></dd></div>';
  }).join('');

  // ---------- filters ----------

  var cats = {};
  D.rows.forEach(function (r) { var c = r.category || 'Uncategorised'; cats[c] = (cats[c] || 0) + 1; });
  var catNames = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a] || a.localeCompare(b); });
  $('category').innerHTML = '<option value="all">Every category (' + D.rows.length + ')</option>' +
    catNames.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>'; }).join('');

  var chains = {};
  D.rows.forEach(function (r) { r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; }); });
  var chainNames = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a] || a.localeCompare(b); });
  $('chain').innerHTML = '<option value="all">Every chain (' + chainNames.length + ')</option>' +
    chainNames.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>'; }).join('');

  // ---------- the board ----------

  function visible() {
    var q = state.q.toLowerCase();
    var out = D.rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      var x, y;
      if (key === 'name') { return state.dir * a.name.localeCompare(b.name); }
      // 'rank' is ascending rank, which is descending implied value: rank 1 is the most valuable row.
      if (key === 'rank') { x = a.rank; y = b.rank; }
      else if (key === 'tvl') { x = a.tvl_usd; y = b.tvl_usd; }
      else if (key === 'growth') { x = a.change_7d === null ? -1e9 : a.change_7d; y = b.change_7d === null ? -1e9 : b.change_7d; }
      else if (key === 'age') { x = a.age_days === null ? -1 : a.age_days; y = b.age_days === null ? -1 : b.age_days; }
      else { x = a.implied_value_usd; y = b.implied_value_usd; }
      return state.dir * (x - y) || a.rank - b.rank;
    });
    return out;
  }

  function renderBoard() {
    var rows = visible();
    $('rows').innerHTML = rows.length === 0
      ? '<tr><td colspan="7" class="empty">No protocol matches that filter.</td></tr>'
      : rows.map(function (r) {
          var g = pct(r.change_7d);
          return '<tr tabindex="0" data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top"' : '') + '>' +
            '<td class="num rank">' + r.rank + '</td>' +
            '<td><div class="name">' + esc(r.name) + '</div><div class="slug">' + esc(r.slug) + ' · ' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</div></td>' +
            '<td class="cat">' + esc(r.category || 'Uncategorised') + (r.watchlist ? '<span class="rowbadge">watchlist</span>' : '') + '</td>' +
            '<td class="num">' + usd(r.tvl_usd) + '</td>' +
            '<td class="num ' + g.cls + '">' + g.text + '</td>' +
            '<td class="num">' + age(r.age_days) + '</td>' +
            '<td class="num value">' + usd(r.implied_value_usd) +
              '<span class="factors">' + mult(r.peer_multiple) + ' × ' + r.growth_multiplier.toFixed(2) + ' × ' + r.tenure_multiplier.toFixed(2) + '</span></td>' +
            '</tr>';
        }).join('');

    var chips = [];
    if (state.q) chips.push('<span class="chip">“' + esc(state.q) + '”</span>');
    if (state.category !== 'all') chips.push('<span class="chip">' + esc(state.category) + '</span>');
    if (state.chain !== 'all') chips.push('<span class="chip">' + esc(state.chain) + '</span>');
    if (state.watchOnly) chips.push('<span class="chip">watchlist only</span>');
    $('resultline').innerHTML = '<b>' + rows.length + '</b> of ' + D.rows.length + ' pre-token protocols' +
      (chips.length ? ' · ' + chips.join(' ') : ' · ranked by implied value at the snapshot');
  }

  // ---------- the live set ----------

  $('live-rows').innerHTML = D.live.slice(0, 120).map(function (r) {
    var g = pct(r.change_7d);
    var ratio = r.mcap_usd !== null && r.tvl_usd > 0 ? r.mcap_usd / r.tvl_usd : null;
    return '<tr tabindex="0" data-live="' + esc(r.slug) + '">' +
      '<td><div class="name">' + esc(r.name) + '</div><div class="slug">' + esc(r.slug) + '</div></td>' +
      '<td class="cat">' + esc(r.category || 'Uncategorised') + '</td>' +
      '<td class="num">' + usd(r.tvl_usd) + '</td>' +
      '<td class="num">' + usd(r.mcap_usd) + '</td>' +
      '<td class="num">' + (ratio === null ? '—' : '×' + ratio.toFixed(2)) + '</td>' +
      '<td class="num ' + g.cls + '">' + g.text + '</td></tr>';
  }).join('');

  // ---------- the model's peer multiples ----------

  var onBoard = {};
  D.rows.forEach(function (r) { var c = r.category || 'Uncategorised'; onBoard[c] = (onBoard[c] || 0) + 1; });
  var top = D.multiples.slice(0, 16);
  $('multiples').innerHTML = top.map(function (m) {
    return '<tr><td>' + esc(m.category) + '</td><td class="num">' + m.sample + '</td><td class="num value">' + mult(m.multiple) +
      '</td><td class="num">' + (onBoard[m.category] || 0) + '</td></tr>';
  }).join('');

  // ---------- the detail drawer ----------

  var drawer = $('drawer');

  function closeDrawer() {
    drawer.hidden = true;
    document.body.style.overflow = '';
  }

  function openRow(slug) {
    var r = null;
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { r = D.rows[i]; break; }
    if (!r) return;
    var g = pct(r.change_7d);

    var steps = r.farm_steps.map(function (s) {
      var at = s.indexOf(' Cost: ');
      var action = at === -1 ? s : s.slice(0, at);
      var tail = '';
      if (at !== -1) {
        var parts = s.slice(at + 7).split('Time: ');
        var cost = parts[0].trim().replace(/\.$/, '');
        var took = (parts[1] || '').trim().replace(/\.$/, '');
        tail = cost + (took ? ' · ' + took : '');
      }
      return '<li>' + esc(action) + (tail ? '<em>' + esc(tail) + '</em>' : '') + '</li>';
    }).join('');

    // The peer multiple is only this category's when enough launched peers exist to trust it; otherwise
    // the row says so plainly instead of dressing the snapshot-wide median up as a category figure.
    var peerLabel = r.peer_source === 'category'
      ? 'Peer multiple · ' + (r.category || 'category') + ' (' + r.peer_sample + ' launched peers)'
      : 'Snapshot median · only ' + r.peer_sample + ' launched peer' + (r.peer_sample === 1 ? '' : 's') + ' in ' + (r.category || 'this category');

    var kicker = r.watchlist
      ? 'Rank ' + r.rank + ' of ' + D.board_size + ' · on the watchlist'
      : 'Rank ' + r.rank + ' of ' + D.board_size + ' · ' + (r.tvl_usd >= D.floor_usd ? 'found outside the watchlist' : 'below the house floor');

    $('drawer-body').innerHTML =
      '<p class="d-kicker">' + esc(kicker) + '</p>' +
      '<h2 class="d-name" id="drawer-name">' + esc(r.name) + '</h2>' +
      '<p class="d-slug">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + '</p>' +
      '<div class="d-value"><strong>' + usd(r.implied_value_usd) + '</strong><span>implied value if its record stayed as it is</span></div>' +
      '<div class="d-meta">' +
        '<div><b>TVL</b>' + usd(r.tvl_usd) + '</div>' +
        '<div><b>7-day TVL change</b><span class="' + g.cls + '">' + g.text + '</span></div>' +
        '<div><b>With no token for</b>' + age(r.age_days) + (r.listed_at ? ' (since ' + esc(r.listed_at) + ')' : '') + '</div>' +
        '<div><b>Chains</b>' + esc(r.chains.join(', ') || '—') + '</div>' +
      '</div>' +
      '<div class="d-section"><h4>How the number is made</h4><div class="arithmetic">' +
        '<div><span>TVL</span><span>' + usd(r.tvl_usd) + '</span></div>' +
        '<div><span>' + esc(peerLabel) + '</span><span>' + mult(r.peer_multiple) + '</span></div>' +
        '<div><span>Growth adjust</span><span>' + r.growth_multiplier.toFixed(3) + '</span></div>' +
        '<div><span>Tenure adjust</span><span>' + r.tenure_multiplier.toFixed(3) + '</span></div>' +
        '<div><span>Breadth adjust</span><span>' + r.chain_multiplier.toFixed(3) + '</span></div>' +
        '<div><span>Implied value</span><span>' + usd(r.implied_value_usd) + '</span></div>' +
      '</div></div>' +
      '<div class="d-section"><h4>Farm plan · ' + r.farm_steps.length + ' steps</h4><ol class="steps">' + steps + '</ol></div>';

    drawer.hidden = false;
    drawer.scrollTop = 0;
    $('close').focus();
  }

  function openLive(slug) {
    var r = null;
    for (var i = 0; i < D.live.length; i++) if (D.live[i].slug === slug) { r = D.live[i]; break; }
    if (!r) return;
    var g = pct(r.change_7d);
    var ratio = r.mcap_usd !== null && r.tvl_usd > 0 ? r.mcap_usd / r.tvl_usd : null;
    $('drawer-body').innerHTML =
      '<p class="d-kicker">Already trading · kept out of the ranked board</p>' +
      '<h2 class="d-name" id="drawer-name">' + esc(r.name) + '</h2>' +
      '<p class="d-slug">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + '</p>' +
      '<div class="d-value"><strong>' + usd(r.mcap_usd) + '</strong><span>the market’s own value, not the model’s</span></div>' +
      '<div class="d-meta"><div><b>TVL</b>' + usd(r.tvl_usd) + '</div>' +
        '<div><b>Market cap / TVL</b>' + (ratio === null ? '—' : '×' + ratio.toFixed(2)) + '</div>' +
        '<div><b>7-day TVL change</b><span class="' + g.cls + '">' + g.text + '</span></div>' +
        '<div><b>Chains</b>' + esc(r.chains.join(', ') || '—') + '</div></div>' +
      '<div class="d-section"><h4>Why it is not on the board</h4><p class="lede">This protocol records a token that already trades, so a launch has already happened here. It is shown with the market’s numbers and its own market-cap-to-TVL ratio — the same ratio the model reads off launched protocols when it prices a category — but it is never ranked beside a protocol whose token does not exist yet.</p></div>';
    drawer.hidden = false;
    drawer.scrollTop = 0;
    $('close').focus();
  }

  // ---------- wiring ----------

  $('q').addEventListener('input', function (e) { state.q = e.target.value.trim(); renderBoard(); });
  $('category').addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  $('onlywatch').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
  $('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    state.dir = (state.sort === 'growth' || state.sort === 'age' || state.sort === 'tvl') ? -1 : 1;
    renderBoard();
  });

  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openRow(tr.getAttribute('data-slug'));
  });
  $('rows').addEventListener('keydown', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openRow(tr.getAttribute('data-slug')); }
  });
  $('live-rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-live]');
    if (tr) openLive(tr.getAttribute('data-live'));
  });
  $('live-rows').addEventListener('keydown', function (e) {
    var tr = e.target.closest('tr[data-live]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openLive(tr.getAttribute('data-live')); }
  });

  $('close').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !drawer.hidden) closeDrawer(); });

  // Column headers sort too: the select above is the labelled control, the headers the shortcut.
  var headers = document.querySelectorAll('#board thead th');
  var keys = [null, 'rank', null, 'tvl', 'growth', null, 'implied'];
  Array.prototype.forEach.call(headers, function (th, i) {
    var key = keys[i];
    if (!key) return;
    th.style.cursor = 'pointer';
    th.title = 'Sort by this column';
    th.addEventListener('click', function () {
      state.sort = key === 'implied' ? 'rank' : key;
      state.dir = (state.sort === 'tvl' || state.sort === 'growth') ? -1 : 1;
      $('sort').value = state.sort === 'rank' ? 'rank' : state.sort;
      renderBoard();
    });
  });

  // Tabs
  var tabs = document.querySelectorAll('.tabs button');
  Array.prototype.forEach.call(tabs, function (tab) {
    tab.addEventListener('click', function () {
      var view = tab.getAttribute('data-view');
      Array.prototype.forEach.call(tabs, function (t) { t.setAttribute('aria-selected', String(t === tab)); });
      Array.prototype.forEach.call(document.querySelectorAll('.pane'), function (p) { p.hidden = true; });
      $('pane-' + view).hidden = false;
      closeDrawer();
      $('tab-' + view).focus();
    });
  });

  renderBoard();
})();
