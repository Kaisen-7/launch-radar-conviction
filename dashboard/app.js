// Launch Radar dashboard: renders window.RADAR (data.js, written by
// main.ts) as a ranked, filterable board with a detail view per
// protocol. No network: every byte shown comes from data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var state = { q: '', category: '', chain: '', tab: 'pre-token', selected: null };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else if (k === 'class') node.className = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function fmtUsd(n) {
    if (n === null || n === undefined) return '—';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function fmtPct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  // Recompute a row from the stated model, so the page proves the
  // board's number instead of merely repeating it.
  function impliedOf(row) {
    var m = DATA.model;
    var growth = Math.min(
      m.growth_cap,
      Math.max(m.growth_floor, row.change_7d || 0),
    );
    var growthMult = 1 + (growth / 100) * m.growth_weight;
    var age =
      row.age_days === null || row.age_days === undefined
        ? m.unknown_age_days
        : row.age_days;
    var maturity =
      m.maturity_floor +
      (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) *
        m.maturity_range;
    return Math.max(
      1,
      Math.round(row.tvl_usd * m.base_multiple * growthMult * maturity),
    );
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) {
      if (r.category) seen[r.category] = true;
    });
    return Object.keys(seen).sort();
  }

  function chains() {
    var seen = {};
    DATA.rows.forEach(function (r) {
      (r.chains || []).forEach(function (c) {
        seen[c] = true;
      });
    });
    return Object.keys(seen).sort();
  }

  function filtered() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category && r.category !== state.category) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0)
        return false;
      if (
        q &&
        r.name.toLowerCase().indexOf(q) < 0 &&
        r.slug.toLowerCase().indexOf(q) < 0
      )
        return false;
      return true;
    });
  }

  function selectRow(slug) {
    state.selected = slug;
    render();
    var detail = document.getElementById('detail');
    if (detail) detail.scrollIntoView({ block: 'nearest' });
  }

  function boardTable(rows) {
    var head = el('tr', null, [
      el('th', { text: '#' }),
      el('th', { text: 'Protocol' }),
      el('th', { text: 'Category' }),
      el('th', { text: 'Chains' }),
      el('th', { text: 'TVL', class: 'num' }),
      el('th', { text: '7d', class: 'num' }),
      el('th', { text: 'Implied value', class: 'num' }),
    ]);
    var body = rows.map(function (r) {
      var tr = el(
        'tr',
        {
          class: r.slug === state.selected ? 'selected' : '',
          tabindex: '0',
          role: 'button',
          'aria-label': 'Show farm plan for ' + r.name,
        },
        [
          el('td', { text: String(r.rank) }),
          el('td', { text: r.name, class: 'name' }),
          el('td', { text: r.category || '—' }),
          el('td', { text: (r.chains || []).slice(0, 3).join(', ') }),
          el('td', { text: fmtUsd(r.tvl_usd), class: 'num' }),
          el('td', { text: fmtPct(r.change_7d), class: 'num' }),
          el('td', { text: fmtUsd(r.implied_value_usd), class: 'num strong' }),
        ],
      );
      tr.addEventListener('click', function () {
        selectRow(r.slug);
      });
      tr.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          selectRow(r.slug);
        }
      });
      return tr;
    });
    return el('table', { class: 'board' }, [
      el('caption', {
        class: 'sub',
        text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.',
      }),
      el('thead', null, [head]),
      el('tbody', null, body),
    ]);
  }

  function liveTable() {
    var head = el('tr', null, [
      el('th', { text: 'Protocol' }),
      el('th', { text: 'Category' }),
      el('th', { text: 'TVL', class: 'num' }),
      el('th', { text: 'Market cap', class: 'num' }),
    ]);
    var body = DATA.live.map(function (r) {
      return el('tr', null, [
        el('td', { text: r.name, class: 'name' }),
        el('td', { text: r.category || '—' }),
        el('td', { text: fmtUsd(r.tvl_usd), class: 'num' }),
        el('td', { text: fmtUsd(r.mcap_usd), class: 'num strong' }),
      ]);
    });
    return el('table', { class: 'board' }, [
      el('caption', {
        class: 'sub',
        text: 'Token live: these already trade, so market cap is a fact, not a model. Set aside from the ranking; their median market-cap/TVL calibrates the model.',
      }),
      el('thead', null, [head]),
      el('tbody', null, body),
    ]);
  }

  function detailPanel() {
    var row = null;
    DATA.rows.forEach(function (r) {
      if (r.slug === state.selected) row = r;
    });
    if (!row) {
      return el('section', { class: 'panel', id: 'detail' }, [
        el('h2', { text: 'Farm plan' }),
        el('p', {
          class: 'sub',
          text: 'Select a protocol on the board to see why it ranks there and the exact steps to farm it: verify official links, fund a fresh wallet, act weekly, hold, claim only from the protocol itself, and exit on stated rules.',
        }),
      ]);
    }
    var check = impliedOf(row);
    var facts = [
      ['Rank', '#' + row.rank + ' of ' + DATA.board_size],
      ['Category', row.category || '—'],
      ['Chains', (row.chains || []).join(', ') || '—'],
      ['TVL', fmtUsd(row.tvl_usd)],
      ['7-day TVL change', fmtPct(row.change_7d)],
      ['Age', row.age_days === null ? 'unknown' : row.age_days + ' days'],
      ['Implied value', fmtUsd(row.implied_value_usd)],
      [
        'Model check',
        check === row.implied_value_usd
          ? 'page recomputes the same number'
          : 'page recomputes ' + fmtUsd(check),
      ],
    ];
    return el('section', { class: 'panel', id: 'detail' }, [
      el('h2', { text: row.name }),
      el(
        'dl',
        { class: 'facts' },
        facts.reduce(function (acc, pair) {
          acc.push(el('dt', { text: pair[0] }));
          acc.push(el('dd', { text: pair[1] }));
          return acc;
        }, []),
      ),
      el('h3', { text: 'Farm plan' }),
      el(
        'ol',
        { class: 'steps' },
        (row.farm_steps || []).map(function (step) {
          return el('li', { text: step });
        }),
      ),
    ]);
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' }, [
      el('h2', { text: 'How implied value is computed' }),
      el('p', {
        text:
          'Implied value = TVL × ' +
          m.base_multiple +
          ' × growth × maturity. The base multiple is the snapshot\u2019s live-token median market-cap/TVL, so a pre-token protocol is valued like a typical listed peer. Growth is the 7-day TVL change clamped to [' +
          m.growth_floor +
          '%, +' +
          m.growth_cap +
          '%] and weighted at ' +
          m.growth_weight +
          ', because one week is mostly noise. Maturity rises from ' +
          m.maturity_floor +
          ' to ' +
          (m.maturity_floor + m.maturity_range).toFixed(2) +
          ' over ' +
          m.maturity_days +
          ' days of age. Same function for every protocol; no name is special-cased. An estimate, not a price and not a promise that a token will launch.',
      }),
    ]);
  }

  function controls() {
    var search = el('input', {
      type: 'search',
      placeholder: 'Filter by name…',
      'aria-label': 'Filter by name',
      value: state.q,
    });
    search.addEventListener('input', function () {
      state.q = search.value;
      renderTableOnly();
    });
    function picker(label, values, current, onPick) {
      var sel = el('select', { 'aria-label': label });
      sel.appendChild(el('option', { value: '', text: label + ': all' }));
      values.forEach(function (v) {
        var opt = el('option', { value: v, text: v });
        if (v === current) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', function () {
        onPick(sel.value);
        render();
      });
      return sel;
    }
    var tabs = el('div', { class: 'tabs', role: 'tablist' }, [
      tabButton('pre-token', 'Pre-token board'),
      tabButton('live', 'Live tokens'),
    ]);
    return el('div', { class: 'controls' }, [
      tabs,
      search,
      picker('Category', categories(), state.category, function (v) {
        state.category = v;
      }),
      picker('Chain', chains(), state.chain, function (v) {
        state.chain = v;
      }),
    ]);
  }

  function tabButton(tab, label) {
    var btn = el('button', {
      type: 'button',
      class: state.tab === tab ? 'tab active' : 'tab',
      text: label,
    });
    btn.addEventListener('click', function () {
      state.tab = tab;
      render();
    });
    return btn;
  }

  function renderTableOnly() {
    var holder = document.getElementById('table-holder');
    if (!holder) return;
    holder.textContent = '';
    var rows = filtered();
    holder.appendChild(
      rows.length
        ? boardTable(rows)
        : el('p', { class: 'sub', text: 'No protocol matches that filter.' }),
    );
  }

  function render() {
    var app = document.getElementById('board');
    app.textContent = '';
    var header = el('header', null, [
      el('p', { class: 'eyebrow', text: DATA.model_version + ' model · snapshot ' + DATA.as_of }),
      el('h1', {
        text:
          'Launch Radar: ' +
          DATA.watchlist_size +
          ' watchlist protocols, ranked by implied value',
      }),
      el('p', {
        class: 'sub',
        text:
          'Every protocol with at least $' +
          Math.round(DATA.floor_usd / 1e6) +
          'M of TVL and no token on record, plus an early radar of ' +
          DATA.early_size +
          ' pre-token protocols below that floor. Implied value is a calibrated model, not a promise.',
      }),
    ]);
    app.appendChild(header);
    app.appendChild(controls());
    if (state.tab === 'live') {
      app.appendChild(liveTable());
    } else {
      var holder = el('div', { id: 'table-holder' });
      app.appendChild(holder);
      renderTableOnly();
      app.appendChild(detailPanel());
      app.appendChild(modelPanel());
    }
    app.setAttribute('aria-busy', 'false');
  }

  render();
})();
