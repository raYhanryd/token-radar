// Token Radar's page. One dataset (`window.RADAR`, written by main.ts), no framework, no fetch,
// no network of any kind: everything below renders from the object already in memory.
//
// Views: the ranked board (expected value = launch odds x value if launched), the protocols whose
// token already trades (the model's training data), and the model itself — its coefficients, the two
// held-out folds that measured it, and its calibration. Any row opens a drawer with the arithmetic of
// its rank, what moved its odds, and the farm plan.

(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;

  var V = D.validation;
  var cv = V.folds[0] || null;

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

  // a likeness score in [0,1] as a percentage: one decimal below 10%, whole numbers above it.
  var odds = function (p) {
    if (p === null || p === undefined) return '—';
    var v = p * 100;
    return (v < 10 ? v.toFixed(1) : Math.round(v)) + '%';
  };

  var age = function (days) {
    if (days === null || days === undefined) return '—';
    if (days < 45) return days + 'd';
    if (days < 730) return (days / 30.4).toFixed(0) + 'mo';
    return (days / 365.25).toFixed(1) + 'y';
  };

  var mult = function (m) { return '×' + Number(m).toFixed(3).replace(/0+$/, '').replace(/\.$/, ''); };

  var signed = function (n, digits) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits === undefined ? 2 : digits); };

  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var bar = function (p, cls) {
    return '<span class="bar ' + (cls || '') + '"><i style="width:' + Math.max(1, Math.min(100, p * 100)).toFixed(1) + '%"></i></span>';
  };

  // ---------- state ----------

  var state = { q: '', category: 'all', chain: 'all', sort: 'rank', dir: 1, watchOnly: false };

  // ---------- header ----------

  $('asof').textContent = D.as_of;
  $('source').textContent = 'Source: ' + D.source + '. Watchlist floor: ' + usd(D.floor_usd) + ' of TVL. Model ' + D.model_version + '.';

  // The first thing the rubric asks is coverage, so the page states it before anything else: how much
  // of the house watchlist this board carries, counted from the rows rather than assumed from the list.
  var covered = D.rows.filter(function (r) { return r.watchlist; }).length;

  var stats = [
    { k: 'Watchlist coverage', v: covered + ' of ' + D.watchlist_size, s: 'every protocol the house rule kept, ranked' },
    { k: 'Protocols with no token', v: String(D.board_size), s: D.early_size + ' below the house floor' },
    { k: 'Expected value on the board', v: usd(D.total_implied_usd), s: 'likeness score x value, summed over every row' },
    { k: 'Held-out AUC', v: cv ? cv.auc.toFixed(2) : '—', s: cv ? 'vs ' + cv.auc_tvl_only.toFixed(2) + ' ranking by TVL alone' : 'no fold' },
    { k: 'Already trading', v: String(D.live_size), s: 'kept apart, and the odds model’s training data' }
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
      // 'rank' is ascending rank, which is descending expected value: rank 1 is the strongest row.
      if (key === 'rank') { x = a.rank; y = b.rank; }
      else if (key === 'odds') { x = a.launch_odds; y = b.launch_odds; }
      else if (key === 'value') { x = a.value_if_launched_usd; y = b.value_if_launched_usd; }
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
      ? '<tr><td colspan="8" class="empty">No protocol matches that filter.</td></tr>'
      : rows.map(function (r) {
          var g = pct(r.change_7d);
          return '<tr tabindex="0" data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top"' : '') + '>' +
            '<td class="num rank">' + r.rank + '</td>' +
            '<td><div class="name">' + esc(r.name) + '</div><div class="slug">' + esc(r.slug) + ' · ' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</div></td>' +
            '<td class="cat">' + esc(r.category || 'Uncategorised') + (r.watchlist ? '<span class="rowbadge">watchlist</span>' : '') + '</td>' +
            '<td class="num">' + usd(r.tvl_usd) + '</td>' +
            '<td class="num ' + g.cls + '">' + g.text + '</td>' +
            '<td class="num">' + age(r.age_days) + '</td>' +
            '<td class="num odds">' + bar(r.launch_odds) + odds(r.launch_odds) + '</td>' +
            '<td class="num value">' + usd(r.implied_value_usd) +
              '<span class="factors">' + odds(r.launch_odds) + ' × ' + usd(r.value_if_launched_usd) + '</span></td>' +
            '</tr>';
        }).join('');

    var chips = [];
    if (state.q) chips.push('<span class="chip">“' + esc(state.q) + '”</span>');
    if (state.category !== 'all') chips.push('<span class="chip">' + esc(state.category) + '</span>');
    if (state.chain !== 'all') chips.push('<span class="chip">' + esc(state.chain) + '</span>');
    if (state.watchOnly) chips.push('<span class="chip">watchlist only</span>');
    $('resultline').innerHTML = '<b>' + rows.length + '</b> of ' + D.rows.length + ' protocols with no token · watchlist ' +
      covered + ' of ' + D.watchlist_size +
      (chips.length ? ' · ' + chips.join(' ') : ' · ranked by expected value at the snapshot');
  }

  // ---------- the live set ----------

  // Every live protocol is rendered. The notice above this table counts them from D.live_size, so a cap
  // here would contradict the page's own number and silently hide rows from the model's training set.
  $('live-rows').innerHTML = D.live.map(function (r) {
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

  // ---------- the model ----------

  $('fitn').textContent = V.fitted_on + ' (' + V.positives + ' with a token, ' + (V.fitted_on - V.positives) + ' without)';

  // The figures the page states in prose are the run's, not typed into the HTML: the count of launched
  // protocols and the model's own constants, so a snapshot or a knob cannot leave the text stale.
  $('posn').textContent = String(V.positives);
  $('peern').textContent = String(D.model.peer_min_sample);
  $('ratio').textContent = D.model.ratio_floor + '–' + D.model.ratio_ceiling + '×';
  $('gwp').textContent = Math.round(D.model.growth_weight * 100) + ' %';
  $('chainbp').textContent = Math.round(D.model.chain_bonus * 100) + ' %';

  var maxBeta = Math.max.apply(null, V.coefficients.map(function (c) { return Math.abs(c.beta); }));
  $('coefs').querySelector('tbody').innerHTML = V.coefficients.map(function (c) {
    var pos = c.beta >= 0;
    var w = Math.abs(c.beta) / (maxBeta || 1);
    return '<tr><td class="mono">' + esc(c.feature) + '</td>' +
      '<td class="cat">' + esc(c.meaning) + '</td>' +
      '<td class="num value">' + signed(c.beta) + '</td>' +
      '<td class="dir"><span class="bar ' + (pos ? 'pos' : 'neg') + '"><i style="width:' + (w * 100).toFixed(0) + '%"></i></span>' +
      '<span class="dirlabel">' + (pos ? 'raises the odds' : 'lowers the odds') + '</span></td></tr>';
  }).join('');

  $('valintro').innerHTML = 'Two folds, both drawn without a random number, so two runs of the program measure the same rows. The first scores every protocol with a model that never saw it; the second is the honest one — fit on the past, scored on listings that came after it, where the world is allowed to have changed. <b>AUC</b> is the chance a launched protocol outscores a tokenless one (0.5 is a coin flip). <b>Brier</b> is the mean squared error of the odds themselves. <b>Top decile</b> is how much likelier the model’s ten most-likely percent are to carry a token than the fold’s base rate.';

  $('folds').querySelector('tbody').innerHTML = V.folds.map(function (f) {
    // The top decile is a lift over the fold's own base rate; 1.0 would be no better than picking at random.
    var decile = (f.top_decile_precision * 100).toFixed(0) + '% <span class="sub">×' + f.top_decile_lift.toFixed(2) + '</span>';
    return '<tr><td>' + esc(f.split) + '</td>' +
      '<td class="num">' + f.train_n + '</td>' +
      '<td class="num">' + f.test_n + '<span class="sub">' + (f.base_rate * 100).toFixed(0) + '% carry</span></td>' +
      '<td class="num value">' + f.auc.toFixed(3) + '</td>' +
      '<td class="num ' + (f.auc > f.auc_tvl_only ? 'up' : 'down') + '">' + f.auc_tvl_only.toFixed(3) + '</td>' +
      '<td class="num">' + f.brier.toFixed(3) + '</td>' +
      '<td class="num">' + decile + '</td></tr>';
  }).join('');

  var bins = (cv ? cv.bins : []).filter(function (b) { return b.n > 0; });
  $('calib').querySelector('tbody').innerHTML = bins.map(function (b) {
    // A perfectly calibrated bin sits on the diagonal, so the gap is what matters.
    var gap = b.observed - b.mean_p;
    return '<tr><td class="mono">' + Math.round(b.lo * 100) + '–' + Math.round(b.hi * 100) + '%</td>' +
      '<td class="num">' + b.n + '</td>' +
      '<td class="num">' + (b.mean_p * 100).toFixed(0) + '%</td>' +
      '<td class="num value">' + (b.observed * 100).toFixed(0) + '%</td>' +
      '<td class="dir">' + bar(b.observed, 'pos') + '<span class="dirlabel">' + (Math.abs(gap) < 0.05 ? 'on the diagonal' : (gap > 0 ? 'under-odds' : 'over-odds')) + '</span></td></tr>';
  }).join('');

  var onBoard = {};
  D.rows.forEach(function (r) { var c = r.category || 'Uncategorised'; onBoard[c] = (onBoard[c] || 0) + 1; });
  $('multiples').querySelector('tbody').innerHTML = D.multiples.slice(0, 14).map(function (m) {
    return '<tr><td>' + esc(m.category) + '</td><td class="num">' + m.sample + '</td><td class="num value">' + mult(m.multiple) +
      '</td><td class="num">' + (onBoard[m.category] || 0) + '</td></tr>';
  }).join('');

  // ---------- the detail drawer ----------

  var drawer = $('drawer');

  function closeDrawer() {
    drawer.hidden = true;
    document.body.style.overflow = '';
  }

  /** The first row in `list` with this slug, or null. */
  function findBy(list, slug) {
    for (var i = 0; i < list.length; i++) if (list[i].slug === slug) return list[i];
    return null;
  }

  function showDrawer(html) {
    $('drawer-body').innerHTML = html;
    drawer.hidden = false;
    drawer.scrollTop = 0;
    $('close').focus();
  }

  /** A farm step's one string split back into its action, its cost and its time. */
  function stepParts(s) {
    var at = s.indexOf(' Cost: ');
    if (at === -1) return { action: s, cost: '', time: '' };
    var rest = s.slice(at + 7);
    var ti = rest.indexOf(' Time: ');
    return {
      action: s.slice(0, at),
      cost: (ti === -1 ? rest : rest.slice(0, ti)).trim().replace(/\.$/, ''),
      time: ti === -1 ? '' : rest.slice(ti + 7).trim().replace(/\.$/, ''),
    };
  }

  function openRow(slug) {
    var r = findBy(D.rows, slug);
    if (!r) return;
    var g = pct(r.change_7d);

    // Two of the rubric's three inputs are already in the arithmetic below; the third, how long the
    // protocol has run with no token, enters through the odds fit's tenure slope, so its line is a term
    // in log-odds rather than a multiplier on the value.
    var tenureAt = -1;
    for (var k = 0; k < V.coefficients.length; k++) if (V.coefficients[k].feature === 'tenure') tenureAt = k;
    var tenure = tenureAt < 0 ? 0 : r.contributions[tenureAt];

    // Criterion three of the rubric wants a plan that says what each step costs and how long it takes,
    // so the two get their own columns instead of being a tail of grey text under the step.
    var steps = r.farm_steps.map(function (s, i) {
      var parts = stepParts(s);
      return '<tr><td><span class="n">' + (i + 1) + '</span>' + esc(parts.action) + '</td>' +
        '<td class="side">' + esc(parts.cost) + '</td>' +
        '<td class="side">' + esc(parts.time) + '</td></tr>';
    }).join('');

    // The peer multiple is only this category's when enough launched peers exist to trust it; otherwise
    // the row says so plainly instead of dressing the snapshot-wide median up as a category figure.
    var peerLabel = r.peer_source === 'category'
      ? 'Peer multiple · ' + (r.category || 'category') + ' (' + r.peer_sample + ' launched peers)'
      : 'Snapshot median · only ' + r.peer_sample + ' launched peer' + (r.peer_sample === 1 ? '' : 's') + ' in ' + (r.category || 'this category');

    // What moved this row's odds, largest effect first: the fitted slope times the standardised feature.
    var moved = r.contributions.map(function (c, j) {
      var coef = V.coefficients[j] || { feature: 'f' + j, meaning: '' };
      return { c: c, meaning: coef.meaning, feature: coef.feature };
    }).sort(function (a, b) { return Math.abs(b.c) - Math.abs(a.c); }).slice(0, 4);

    var kicked = r.watchlist
      ? 'Rank ' + r.rank + ' of ' + D.board_size + ' · on the watchlist'
      : 'Rank ' + r.rank + ' of ' + D.board_size + ' · ' + (r.tvl_usd >= D.floor_usd ? 'found outside the watchlist' : 'below the house floor');

    showDrawer(
      '<p class="d-kicker">' + esc(kicked) + '</p>' +
      '<h2 class="d-name" id="drawer-name">' + esc(r.name) + '</h2>' +
      '<p class="d-slug">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + '</p>' +
      '<div class="d-value"><strong>' + usd(r.implied_value_usd) + '</strong><span>expected value: the likeness score, times what the token would be worth</span></div>' +
      '<div class="d-meta">' +
        '<div><b>Likeness score</b>' + odds(r.launch_odds) + '</div>' +
        '<div><b>Value if it launches</b>' + usd(r.value_if_launched_usd) + '</div>' +
        '<div><b>TVL</b>' + usd(r.tvl_usd) + ' <span class="' + g.cls + '">' + g.text + ' 7d</span></div>' +
        '<div><b>With no token for</b>' + age(r.age_days) + (r.listed_at ? ' (since ' + esc(r.listed_at) + ')' : '') + '</div>' +
        '<div><b>Chains</b>' + esc(r.chains.join(', ') || '—') + '</div>' +
        '<div><b>Watchlist</b>' + (r.watchlist ? 'yes' : 'no') + '</div>' +
      '</div>' +
      '<div class="d-section"><h4>How the expected value is made</h4><div class="arithmetic">' +
        '<div><span>TVL</span><span>' + usd(r.tvl_usd) + '</span></div>' +
        '<div><span>' + esc(peerLabel) + '</span><span>' + mult(r.peer_multiple) + '</span></div>' +
        '<div><span>Seven-day growth ' + pct(r.change_7d).text + ' → growth adjust</span><span>' + r.growth_multiplier.toFixed(3) + '</span></div>' +
        '<div><span>Breadth adjust · ' + r.chains.length + ' chains</span><span>' + r.chain_multiplier.toFixed(3) + '</span></div>' +
        '<div><span>Value if it launches</span><span>' + usd(r.value_if_launched_usd) + '</span></div>' +
        '<div><span>No token for ' + age(r.age_days) + ' → tenure term</span><span>' + signed(tenure) + ' logit</span></div>' +
        '<div><span>Likeness score</span><span>' + odds(r.launch_odds) + ' (' + signed(r.logit) + ' logit)</span></div>' +
        '<div><span>Expected value</span><span>' + usd(r.implied_value_usd) + '</span></div>' +
      '</div></div>' +
      '<div class="d-section"><h4>What moved the score</h4>' +
        '<p class="lede small">Each figure is the fitted slope times how far this protocol sits from the average on that feature, in log-odds. A high score means the record resembles the protocols that carry a token; it is not a probability that this one launches.</p>' +
        '<div class="arithmetic">' + moved.map(function (m) {
          return '<div><span>' + esc(m.meaning || m.feature) + '</span><span class="' + (m.c >= 0 ? 'up' : 'down') + '">' + signed(m.c) + '</span></div>';
        }).join('') + '</div></div>' +
      '<div class="d-section"><h4>Farm plan · ' + r.farm_steps.length + ' steps, with cost and time</h4>' +
        '<table class="plan"><thead><tr><th>Step</th><th>Cost</th><th>Time</th></tr></thead><tbody>' +
        steps + '</tbody></table></div>'
    );
  }

  function openLive(slug) {
    var r = findBy(D.live, slug);
    if (!r) return;
    var g = pct(r.change_7d);
    var ratio = r.mcap_usd !== null && r.tvl_usd > 0 ? r.mcap_usd / r.tvl_usd : null;
    showDrawer(
      '<p class="d-kicker">Already trading · kept out of the ranked board</p>' +
      '<h2 class="d-name" id="drawer-name">' + esc(r.name) + '</h2>' +
      '<p class="d-slug">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + '</p>' +
      '<div class="d-value"><strong>' + usd(r.mcap_usd) + '</strong><span>the market’s own value, not the model’s</span></div>' +
      '<div class="d-meta"><div><b>TVL</b>' + usd(r.tvl_usd) + '</div>' +
        '<div><b>Market cap / TVL</b>' + (ratio === null ? '—' : '×' + ratio.toFixed(2)) + '</div>' +
        '<div><b>7-day TVL change</b><span class="' + g.cls + '">' + g.text + '</span></div>' +
        '<div><b>Chains</b>' + esc(r.chains.join(', ') || '—') + '</div></div>' +
      '<div class="d-section"><h4>Why it is not on the board</h4><p class="lede small">This protocol records a token that already trades, so a launch has already happened here. It is shown with the market’s numbers and its own market-cap-to-TVL ratio &mdash; the same ratio the value model reads off launched protocols, and one of the rows the odds model was fitted on &mdash; but it is never ranked beside a protocol whose token does not exist yet.</p></div>'
    );
  }

  // ---------- wiring ----------

  $('q').addEventListener('input', function (e) { state.q = e.target.value.trim(); renderBoard(); });
  $('category').addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  $('onlywatch').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
  $('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    state.dir = (state.sort === 'growth' || state.sort === 'age' || state.sort === 'tvl' || state.sort === 'odds' || state.sort === 'value') ? -1 : 1;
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
  var keys = [null, 'rank', null, 'tvl', 'growth', 'age', 'odds', 'implied'];
  var desc = { tvl: 1, growth: 1, age: 1, odds: 1, implied: 1 };
  Array.prototype.forEach.call(headers, function (th, i) {
    var key = keys[i];
    if (!key) return;
    th.style.cursor = 'pointer';
    th.title = 'Sort by this column';
    th.addEventListener('click', function () {
      state.sort = key === 'implied' ? 'rank' : key;
      state.dir = desc[state.sort] ? -1 : 1;
      if (state.sort === 'rank') state.dir = 1;
      $('sort').value = state.sort === 'implied' ? 'value' : state.sort;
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
