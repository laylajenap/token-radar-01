'use strict';
/* Token Radar dashboard: renders window.RADAR (written by main.ts) fully offline.
   Views: board (#/), live tokens (#/live), protocol detail (#/protocol/<slug>).
   Board filters live in the hash, e.g. #/?confidence=high, so a filtered
   view is a plain URL. No network requests: links are built at click time. */

const R = window.RADAR;
const FLOOR = R.floor_usd;
const MAX_IMPLIED = R.rows.length ? R.rows[0].implied_value_usd : 1;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
};

const fmtInt = (v) => (v === null || v === undefined ? '—' : Math.round(v).toLocaleString('en-US'));
const fmtUsd = (v) => {
  if (v === null || v === undefined) return '—';
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(v);
};
const fmtPct = (v) => {
  if (v === null || v === undefined) return '—';
  return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
};
const fmtAge = (v) => (v === null || v === undefined ? '—' : v + 'd');
const statusOf = (row) => (row.tvl_usd >= FLOOR ? 'watchlist' : 'early');
const dlaLink = (slug) => 'https:' + '//defillama.com/protocol/' + slug;

let search = '';
let sortKey = 'implied_value_usd';
let sortDir = -1;

/* ------------------------------------------------------------ hash state */

function parseHash() {
  const h = location.hash || '#/';
  if (h.indexOf('#/protocol/') === 0) {
    return { view: 'detail', slug: decodeURIComponent(h.slice(11).split('?')[0]) };
  }
  if (h.indexOf('#/live') === 0) return { view: 'live' };
  const q = h.indexOf('#/?') === 0 ? new URLSearchParams(h.slice(3)) : new URLSearchParams();
  return {
    view: 'board',
    filters: {
      status: q.get('status') || 'all',
      confidence: q.get('confidence') || 'all',
      category: q.get('category') || 'all',
      tvl: q.get('tvl') || 'all',
    },
  };
}

function setFilter(key, value) {
  const cur = parseHash();
  const f = cur.view === 'board' ? cur.filters : { status: 'all', confidence: 'all', category: 'all', tvl: 'all' };
  f[key] = value;
  const q = new URLSearchParams();
  for (const k of ['status', 'confidence', 'category', 'tvl']) {
    if (f[k] && f[k] !== 'all') q.set(k, f[k]);
  }
  const s = q.toString();
  location.hash = s ? '#/?' + s : '#/';
}

/* ------------------------------------------------------------ filtering */

function applyFilters(rows, f) {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => {
    if (f.status !== 'all' && statusOf(r) !== f.status) return false;
    if (f.confidence !== 'all' && r.confidence !== f.confidence) return false;
    if (f.category !== 'all' && r.category !== f.category) return false;
    if (f.tvl === '50' && r.tvl_usd < 50_000_000) return false;
    if (f.tvl === '10' && (r.tvl_usd < 10_000_000 || r.tvl_usd >= 50_000_000)) return false;
    if (f.tvl === '5' && r.tvl_usd >= 10_000_000) return false;
    if (q) {
      const hay = (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });
}

function sortRows(rows) {
  const k = sortKey;
  const d = sortDir;
  const val = (r) => {
    const v = r[k];
    if (v === null || v === undefined) return k === 'name' || k === 'category' ? '' : -Infinity;
    return v;
  };
  return rows.slice().sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va < vb) return -d;
    if (va > vb) return d;
    return a.slug < b.slug ? -1 : 1;
  });
}

/* ------------------------------------------------------------ board view */

function chipState(f) {
  document.querySelectorAll('#controls [data-f]').forEach((b) => {
    b.classList.toggle('on', f[b.dataset.f] === b.dataset.v);
  });
  $('f-cat').value = f.category;
  $('f-tvl').value = f.tvl;
}

function renderBoard() {
  const { filters } = parseHash();
  chipState(filters);
  const filtered = sortRows(applyFilters(R.rows, filters));
  $('count').textContent =
    'Showing ' + filtered.length + ' of ' + R.rows.length + ' rows · ' +
    R.watchlist_count + ' watchlist · ' + (R.rows.length - R.watchlist_count) + ' early';
  const tb = $('rows');
  tb.replaceChildren();
  for (const r of filtered) {
    const tr = document.createElement('tr');
    const tdRank = el('td', 'num', String(r.rank));
    const tdName = el('td', 'name');
    const a = el('a', null, r.name);
    a.href = '#/protocol/' + r.slug;
    tdName.appendChild(a);
    tdName.appendChild(el('span', 'badge ' + statusOf(r), statusOf(r)));
    tdName.appendChild(document.createElement('br'));
    tdName.appendChild(el('span', 'slug', r.slug));
    const tdCat = el('td', null, r.category || '—');
    const chains = r.chains.length > 2
      ? r.chains.slice(0, 2).join(', ') + ' +' + (r.chains.length - 2)
      : r.chains.join(', ');
    const tdChains = el('td', null, chains || '—');
    const tdTvl = el('td', 'num', fmtUsd(r.tvl_usd));
    const tdChg = el('td', 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), fmtPct(r.change_7d));
    const tdAge = el('td', 'num', fmtAge(r.age_days));
    const tdImp = el('td', 'num');
    tdImp.appendChild(el('div', null, fmtUsd(r.implied_value_usd)));
    const bar = el('div', 'bar');
    const fill = el('i');
    fill.style.width = Math.max(1, Math.round((r.implied_value_usd / MAX_IMPLIED) * 100)) + '%';
    bar.appendChild(fill);
    tdImp.appendChild(bar);
    const tdConf = el('td', 'conf-' + r.confidence, r.confidence);
    tr.append(tdRank, tdName, tdCat, tdChains, tdTvl, tdChg, tdAge, tdImp, tdConf);
    tb.appendChild(tr);
  }
  if (!filtered.length) {
    const tr = document.createElement('tr');
    const td = el('td', null, 'No protocols match these filters.');
    td.colSpan = 9;
    tr.appendChild(td);
    tb.appendChild(tr);
  }
  document.querySelectorAll('#board th').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === sortKey);
  });
}

/* ------------------------------------------------------------ live view */

function renderLive() {
  const tb = $('liverows');
  tb.replaceChildren();
  for (const r of R.live) {
    const tr = document.createElement('tr');
    tr.append(
      el('td', 'num', String(r.rank)),
      el('td', 'name', r.name + '  ·  ' + r.slug),
      el('td', null, r.category || '—'),
      el('td', 'num', fmtUsd(r.tvl_usd)),
      el('td', 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), fmtPct(r.change_7d)),
      el('td', 'num', fmtUsd(r.mcap_usd)),
      el('td', 'mono', r.symbol || '—'),
    );
    tb.appendChild(tr);
  }
}

/* ------------------------------------------------------------ detail view */

function risksFor(r) {
  const out = [];
  if (r.change_7d !== null && r.change_7d < 0) out.push('TVL fell ' + Math.abs(r.change_7d).toFixed(1) + '% in the last 7 days.');
  if (r.change_7d === null) out.push('No 7-day TVL change reported for this protocol.');
  if (r.age_days === null) out.push('Listing date unknown, so maturity is estimated at 365 days.');
  if (r.tvl_usd < FLOOR) out.push('Below the $50M watchlist floor — smaller and earlier than the watchlist.');
  if (r.confidence === 'low') out.push('Low confidence: both the listing date and the 7-day change are missing.');
  if (!out.length) out.push('No red flags in the snapshot: TVL is growing or flat, age is known, size is at or above the floor.');
  return out;
}

function renderDetail(slug) {
  const box = $('view-detail');
  box.replaceChildren();
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) {
    box.appendChild(el('p', null, 'No board row for slug “' + slug + '”.'));
    return;
  }
  const back = el('a', 'back', '← Back to board');
  back.href = '#/';
  box.appendChild(back);
  const h = el('h2', null, r.name + ' ');
  h.appendChild(el('span', 'badge ' + statusOf(r), statusOf(r)));
  box.appendChild(h);
  box.appendChild(el('p', 'sub',
    (r.category || 'Uncategorised') + ' · ' + (r.chains.join(', ') || 'no chains listed') +
    ' · rank #' + r.rank + ' of ' + R.rows.length + ' · slug ' + r.slug));
  const kpis = el('div', 'kpis');
  const kpi = (k, v, d) => {
    const n = el('div', 'kpi');
    n.append(el('div', 'k', k), el('div', 'v', v), el('div', 'd', d));
    return n;
  };
  kpis.append(
    kpi('TVL', fmtUsd(r.tvl_usd), 'snapshot ' + R.as_of),
    kpi('TVL 7d', fmtPct(r.change_7d), 'change over 7 days'),
    kpi('Age tracked', fmtAge(r.age_days), r.listed_at ? 'since ' + r.listed_at : 'listing date unknown'),
    kpi('Implied value', fmtUsd(r.implied_value_usd), 'model estimate, not market value'),
  );
  box.appendChild(kpis);
  const base = r.tvl_usd * r.model.base_multiple;
  const math = el('div', 'math');
  const b = document.createElement('b');
  b.textContent = fmtUsd(r.implied_value_usd);
  math.append(
    document.createTextNode('TVL ' + fmtUsd(r.tvl_usd) + ' × 0.25 = ' + fmtUsd(base) + ' base  →  × growth '),
    document.createTextNode(String(r.model.growth_multiplier.toFixed(4))),
    document.createTextNode('  →  × maturity ' + r.model.maturity_multiplier.toFixed(4) + '  =  '),
    b,
  );
  box.appendChild(el('h3', null, 'How the value is built'));
  box.appendChild(math);
  box.appendChild(el('h3', null, 'Why now'));
  box.appendChild(el('p', null, r.why_now + ' The snapshot carries no token for it, which is not proof it has none.'));
  box.appendChild(el('h3', null, 'Farm plan'));
  const ol = el('ol', 'farm');
  for (const s of r.farm_steps) ol.appendChild(el('li', null, s));
  box.appendChild(ol);
  box.appendChild(el('h3', null, 'Risks'));
  const ul = el('ul', 'signals');
  for (const s of risksFor(r)) ul.appendChild(el('li', 'risk', s));
  box.appendChild(ul);
  box.appendChild(el('h3', null, 'Watch signals — re-evaluate when'));
  const ul2 = el('ul', 'signals');
  for (const s of r.watch_signals) ul2.appendChild(el('li', null, s));
  box.appendChild(ul2);
  box.appendChild(el('h3', null, 'Links'));
  const p = el('p');
  const a = el('a', null, 'DefiLlama protocol page');
  a.href = dlaLink(r.slug);
  a.target = '_blank';
  a.rel = 'noopener';
  p.appendChild(a);
  p.appendChild(document.createTextNode(' · Site: not listed · Twitter: not listed (never guessed).'));
  box.appendChild(p);
}

/* ------------------------------------------------------------ routing */

function route() {
  const st = parseHash();
  $('view-board').hidden = st.view !== 'board';
  $('view-live').hidden = st.view !== 'live';
  $('view-detail').hidden = st.view !== 'detail';
  $('controls').style.display = st.view === 'board' ? '' : 'none';
  $('tab-board').classList.toggle('on', st.view === 'board' || st.view === 'detail');
  $('tab-live').classList.toggle('on', st.view === 'live');
  if (st.view === 'board') renderBoard();
  if (st.view === 'live') renderLive();
  if (st.view === 'detail') renderDetail(st.slug);
}

/* ------------------------------------------------------------ init */

function init() {
  if (!window.RADAR || !Array.isArray(R.rows)) {
    $('meta').textContent = 'data.js failed to load — the dashboard needs its data file beside it.';
    return;
  }
  $('meta').textContent =
    'Snapshot ' + R.as_of + ' · ' + R.protocols_total + ' protocols · floor $50M · board ' + R.rows.length +
    ' rows (' + R.watchlist_count + ' watchlist + ' + (R.rows.length - R.watchlist_count) +
    ' early) · generated ' + R.generated_at;
  const cats = Array.from(new Set(R.rows.map((r) => r.category).filter(Boolean))).sort();
  for (const c of cats) {
    const o = el('option', null, c);
    o.value = c;
    $('f-cat').appendChild(o);
  }
  document.querySelectorAll('#controls [data-f]').forEach((b) => {
    b.addEventListener('click', () => setFilter(b.dataset.f, b.dataset.v));
  });
  $('f-cat').addEventListener('change', (e) => setFilter('category', e.target.value));
  $('f-tvl').addEventListener('change', (e) => setFilter('tvl', e.target.value));
  $('q').addEventListener('input', (e) => { search = e.target.value; renderBoard(); });
  $('reset').addEventListener('click', () => {
    search = '';
    $('q').value = '';
    location.hash = '#/';
    if (parseHash().view === 'board') renderBoard();
  });
  document.querySelectorAll('#board th').forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (sortKey === k) sortDir = -sortDir;
      else { sortKey = k; sortDir = k === 'rank' || k === 'name' || k === 'category' ? 1 : -1; }
      renderBoard();
    });
  });
  window.addEventListener('hashchange', route);
  route();
}

init();
