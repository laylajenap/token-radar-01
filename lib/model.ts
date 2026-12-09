// lib/model.ts — the radar's house model (radar-1).
// Reads only the frozen DefiLlama snapshot. No network, no wall clock:
// every date derives from the snapshot's as_of, so a run is deterministic.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  baseMultiple: number;
  growthWeight: number;
  growthMin: number;
  growthMax: number;
  maturityBase: number;
  maturitySpan: number;
  maturityCapDays: number;
  unknownAgeDays: number;
}

export const MODEL_VERSION = 'radar-1';

export const MODEL: ModelConstants = {
  baseMultiple: 0.25,
  growthWeight: 0.5,
  growthMin: -60,
  growthMax: 120,
  maturityBase: 0.6,
  maturitySpan: 0.4,
  maturityCapDays: 1095,
  unknownAgeDays: 365,
};

/** Early rows below the watchlist floor on the board. */
export const EARLY_ROWS = 160;
/** Live-token rows shown in the separate market-value view. */
export const LIVE_ROWS = 24;

export type FarmStep = string;

export interface BoardRowModel {
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: BoardRowModel;
  farm_steps: FarmStep[];
  confidence: 'high' | 'medium' | 'low';
  why_now: string;
  watch_signals: string[];
  links: { defillama: string; site: null; twitter: null };
}

export interface LiveRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  age_days: number | null;
}

export type RadarRow = BoardRow;

export interface RadarData {
  generated_at: string;
  as_of: string;
  source: string;
  floor_usd: number;
  protocols_total: number;
  watchlist_count: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export interface ExcludedRow {
  slug: string;
  name: string;
  reason: string;
}

// ---------------------------------------------------------------- dates

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Whole days from listed_at to as_of; null when the listing date is unknown. */
export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const days = Math.floor((parseDay(asOf) - parseDay(listedAt)) / DAY_MS);
  return days < 0 ? 0 : days;
}

// ---------------------------------------------------------------- model

const round4 = (x: number): number => Math.round(x * 10_000) / 10_000;

export interface ImpliedValue {
  value: number;
  growthPct: number;
  growthMultiplier: number;
  maturityMultiplier: number;
  ageDays: number | null;
}

export function impliedValue(p: SnapshotProtocol, asOf: string): ImpliedValue {
  const raw = p.change_7d === null ? 0 : p.change_7d;
  const growthPct = Math.min(MODEL.growthMax, Math.max(MODEL.growthMin, raw));
  const growthMultiplier = 1 + (growthPct / 100) * MODEL.growthWeight;
  const age = ageDays(p.listed_at, asOf);
  const ageForMaturity = age === null ? MODEL.unknownAgeDays : age;
  const maturityMultiplier =
    MODEL.maturityBase +
    (Math.min(ageForMaturity, MODEL.maturityCapDays) / MODEL.maturityCapDays) * MODEL.maturitySpan;
  const value = Math.max(
    1,
    Math.round(p.tvl_usd * MODEL.baseMultiple * growthMultiplier * maturityMultiplier),
  );
  return { value, growthPct, growthMultiplier, maturityMultiplier, ageDays: age };
}

/** A name ending in a version marker: " V2", " v3", " 2.0" and the like. */
export function isVersioned(name: string): boolean {
  return /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(name);
}

/** The snapshot records no token for this protocol (not proof it has none). */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Eligible for the early board: pre-token, not a CEX, not a versioned entry. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !isVersioned(p.name);
}

// ---------------------------------------------------------------- farm plan

function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

function holdDays(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function categoryAction(p: SnapshotProtocol, cap: number): string {
  const c = (p.category ?? '').toLowerCase();
  const chain = p.chains[0] ?? 'its main chain';
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${cap} of USDC to ${n} on ${chain} and keep the position open.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leverag')) {
    return `Provide $${cap} of liquidity to ${n}'s main pool on ${chain} and keep the position open.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${cap} of USDC to ${chain} through ${n} and use the bridged funds in its app.`;
  }
  if (c.includes('stak') || c.includes('restak')) {
    return `Stake $${cap} of the chain's staking asset through ${n} and keep the receipt.`;
  }
  if (c.includes('perpetual') || c.includes('derivat')) {
    return `Deposit $${cap} of USDC as margin on ${n} and open one small hedge.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${cap} and place one market position on ${n}.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${cap} into a ${n} vault on ${chain} and keep the shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit $${cap} of the stable asset through ${n} on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${cap} of the protocol's yield asset on ${chain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${cap} of cover from ${n} on ${chain} and keep the policy.`;
  }
  return `Deposit $${cap} of USDC into ${n} on ${chain} and keep the position open.`;
}

/** Six steps, each derived from the protocol's own data — no hardcoded names. */
export function farmSteps(p: SnapshotProtocol, asOf: string): FarmStep[] {
  const cap = capitalFor(p.tvl_usd);
  const hold = holdDays(ageDays(p.listed_at, asOf));
  return [
    `Open a fresh wallet for ${p.name} with its seed written down offline and never reused elsewhere, then fund it only with the $${cap} farming capital. Cost: $0. Time: 10 minutes.`,
    `${categoryAction(p, cap)} Cost: network gas only. Time: 15 minutes.`,
    `Repeat one qualifying action on ${p.name} every week — a deposit, a swap or a vote inside its app — and keep every receipt. Cost: network gas only. Time: 10 minutes a week.`,
    `Hold the position for ${hold} days without withdrawing so the activity reads as real use instead of a one-off deposit. Cost: $0. Time: ${hold} days.`,
    `Before withdrawing, check ${p.name}'s official points or rewards page and claim only from links the protocol itself publishes; never pay to claim. Cost: $0. Time: 10 minutes.`,
    `Record the wallet, dates and transaction hashes for ${p.name} in a farm log so the whole run can be checked later. Cost: $0. Time: 5 minutes.`,
  ];
}

// ---------------------------------------------------------------- row text

function fmtUsd(v: number): string {
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (v >= 1_000_000) return `$${Math.round(v / 1_000_000)}M`;
  return `$${Math.round(v / 1_000)}K`;
}

function confidenceFor(p: SnapshotProtocol, floorUsd: number): BoardRow['confidence'] {
  const hasListed = p.listed_at !== null;
  const hasGrowth = p.change_7d !== null;
  if (hasListed && hasGrowth && p.tvl_usd >= floorUsd) return 'high';
  if (!hasListed && !hasGrowth) return 'low';
  return 'medium';
}

function whyNow(p: SnapshotProtocol, age: number | null): string {
  const growth =
    p.change_7d === null
      ? '7d change not reported'
      : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in 7 days`;
  const agePart =
    age === null ? 'tracked since an unknown date' : `tracked since ${p.listed_at} (${age} days)`;
  return `${fmtUsd(p.tvl_usd)} TVL, ${growth}, ${agePart}, and records no token.`;
}

function watchSignals(p: SnapshotProtocol, floorUsd: number): string[] {
  const signals = ['Token announcement'];
  signals.push(p.tvl_usd >= floorUsd ? 'TVL falls below $50M' : 'TVL rises above $50M');
  if (p.change_7d === null) signals.push('TVL 7d change turns negative');
  else if (p.change_7d >= 0) signals.push('TVL 7d turns negative');
  else signals.push('TVL 7d keeps falling');
  return signals;
}

function toRow(p: SnapshotProtocol, snapshot: Snapshot): BoardRow {
  const iv = impliedValue(p, snapshot.as_of);
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: iv.ageDays,
    implied_value_usd: iv.value,
    model: {
      base_multiple: MODEL.baseMultiple,
      growth_pct: round4(iv.growthPct),
      growth_multiplier: round4(iv.growthMultiplier),
      maturity_multiplier: round4(iv.maturityMultiplier),
      age_days: iv.ageDays,
    },
    farm_steps: farmSteps(p, snapshot.as_of),
    confidence: confidenceFor(p, snapshot.floor_usd),
    why_now: whyNow(p, iv.ageDays),
    watch_signals: watchSignals(p, snapshot.floor_usd),
    links: { defillama: `https://defillama.com/protocol/${p.slug}`, site: null, twitter: null },
  };
}

// ---------------------------------------------------------------- board

const EXCHANGE_START = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const LIQUID_STAKING = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const BRIDGE_CATS = new Set(['Bridge', 'Canonical Bridge']);

function excludedReason(p: SnapshotProtocol, floorUsd: number): string {
  if (p.category === 'CEX') return 'cex';
  if (isVersioned(p.name)) return 'versioned';
  if (p.category !== null && LIQUID_STAKING.has(p.category)) return 'liquid_staking';
  if (p.category !== null && BRIDGE_CATS.has(p.category)) return 'bridge';
  if (WRAPPED_WORD.test(p.name) || EXCHANGE_START.test(p.name)) return 'wrapped_token';
  if (!isPreToken(p)) return p.tvl_usd >= floorUsd ? 'already_traded' : 'below_floor_with_token';
  // Pre-token and at/above the floor, yet not on the house watchlist: the
  // house screened it out by a rule invisible in the ten fields (a parent
  // protocol). It is neither an early row nor a watchlist row.
  if (p.tvl_usd >= floorUsd) return 'watchlist_excluded';
  return 'early_cutoff';
}

export interface BuiltBoard {
  rows: BoardRow[];
  excluded: ExcludedRow[];
}

/**
 * The board: every watchlist protocol plus the 160 largest rankable
 * pre-token protocols below the floor, ranked by implied value desc
 * (ties broken by slug asc), ranks 1..N.
 */
export function buildBoard(snapshot: Snapshot): BuiltBoard {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchSet = new Set(snapshot.watchlist);
  const watchRows = snapshot.watchlist.map((slug) => {
    const p = bySlug.get(slug);
    if (!p) throw new Error(`buildBoard: watchlist slug not in snapshot: ${slug}`);
    return p;
  });
  const early = snapshot.protocols
    .filter((p) => !watchSet.has(p.slug) && p.tvl_usd < snapshot.floor_usd && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, EARLY_ROWS);
  const rows = [...watchRows, ...early]
    .map((p) => toRow(p, snapshot))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  const onBoard = new Set(rows.map((r) => r.slug));
  const excluded = snapshot.protocols
    .filter((p) => !onBoard.has(p.slug))
    .map((p) => ({ slug: p.slug, name: p.name, reason: excludedReason(p, snapshot.floor_usd) }));
  return { rows, excluded };
}

/** The 24 largest live-token protocols by market cap (CEX excluded). */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
    .slice(0, LIVE_ROWS)
    .map((p, i) => ({
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      age_days: ageDays(p.listed_at, snapshot.as_of),
    }));
}

export function buildRadar(snapshot: Snapshot, rows: BoardRow[], live: LiveRow[]): RadarData {
  return {
    generated_at: snapshot.as_of,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocols_total: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
    rows,
    live,
  };
}

/** The dashboard's data file: a plain script that sets window.RADAR. */
export function dataScript(data: RadarData): string {
  return `window.RADAR=${JSON.stringify(data)};\n`;
}

// ---------------------------------------------------------------- parsing

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

/** Strict validation of the frozen snapshot; throws on anything unexpected. */
export function parseSnapshot(raw: unknown): Snapshot {
  if (!isRecord(raw)) throw new Error('parseSnapshot: top level is not an object');
  const { as_of, source, floor_usd, protocols, watchlist } = raw;
  if (typeof as_of !== 'string' || !DATE_RE.test(as_of)) {
    throw new Error('parseSnapshot: as_of must be a YYYY-MM-DD string');
  }
  if (typeof source !== 'string' || source.length === 0) {
    throw new Error('parseSnapshot: source must be a non-empty string');
  }
  if (typeof floor_usd !== 'number' || !Number.isFinite(floor_usd) || floor_usd <= 0) {
    throw new Error('parseSnapshot: floor_usd must be a positive number');
  }
  if (!Array.isArray(protocols) || protocols.length === 0) {
    throw new Error('parseSnapshot: protocols must be a non-empty array');
  }
  if (!isStringArray(watchlist) || watchlist.length === 0) {
    throw new Error('parseSnapshot: watchlist must be a non-empty string array');
  }
  const seen = new Set<string>();
  const parsed: SnapshotProtocol[] = protocols.map((p, i) => {
    if (!isRecord(p)) throw new Error(`parseSnapshot: protocols[${i}] is not an object`);
    const keys = Object.keys(p).sort();
    const want = [
      'category',
      'chains',
      'change_7d',
      'gecko_id',
      'listed_at',
      'mcap_usd',
      'name',
      'slug',
      'symbol',
      'tvl_usd',
    ];
    if (keys.join(',') !== want.join(',')) {
      throw new Error(`parseSnapshot: protocols[${i}] must carry exactly the ten snapshot fields`);
    }
    const { slug, name, category, chains, tvl_usd, change_7d, mcap_usd, listed_at, gecko_id, symbol } =
      p;
    if (typeof slug !== 'string' || slug.length === 0) {
      throw new Error(`parseSnapshot: protocols[${i}].slug must be a non-empty string`);
    }
    if (seen.has(slug)) throw new Error(`parseSnapshot: duplicate slug ${slug}`);
    seen.add(slug);
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error(`parseSnapshot: protocols[${i}].name must be a non-empty string`);
    }
    if (category !== null && typeof category !== 'string') {
      throw new Error(`parseSnapshot: protocols[${i}].category must be a string or null`);
    }
    if (!isStringArray(chains)) {
      throw new Error(`parseSnapshot: protocols[${i}].chains must be a string array`);
    }
    if (typeof tvl_usd !== 'number' || !Number.isFinite(tvl_usd) || tvl_usd < 0) {
      throw new Error(`parseSnapshot: protocols[${i}].tvl_usd must be a non-negative number`);
    }
    if (change_7d !== null && typeof change_7d !== 'number') {
      throw new Error(`parseSnapshot: protocols[${i}].change_7d must be a number or null`);
    }
    if (mcap_usd !== null && typeof mcap_usd !== 'number') {
      throw new Error(`parseSnapshot: protocols[${i}].mcap_usd must be a number or null`);
    }
    if (listed_at !== null && (typeof listed_at !== 'string' || !DATE_RE.test(listed_at))) {
      throw new Error(`parseSnapshot: protocols[${i}].listed_at must be YYYY-MM-DD or null`);
    }
    if (gecko_id !== null && typeof gecko_id !== 'string') {
      throw new Error(`parseSnapshot: protocols[${i}].gecko_id must be a string or null`);
    }
    if (symbol !== null && typeof symbol !== 'string') {
      throw new Error(`parseSnapshot: protocols[${i}].symbol must be a string or null`);
    }
    return {
      slug,
      name,
      category: category as string | null,
      chains: chains as string[],
      tvl_usd: tvl_usd as number,
      change_7d: change_7d as number | null,
      mcap_usd: mcap_usd as number | null,
      listed_at: listed_at as string | null,
      gecko_id: gecko_id as string | null,
      symbol: symbol as string | null,
    };
  });
  for (const w of watchlist as string[]) {
    if (!seen.has(w)) throw new Error(`parseSnapshot: watchlist slug not in protocols: ${w}`);
  }
  return { as_of, source, floor_usd, protocols: parsed, watchlist: watchlist as string[] };
}

// ---------------------------------------------------------------- gate self-check

/**
 * Local mirror of the gate's board checks. Returns issue strings; empty means pass.
 */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string[] {
  const issues: string[] = [];
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  if (rows.length < 100) issues.push(`rows: only ${rows.length}, need at least 100`);
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.slug)) issues.push(`duplicate slug: ${r.slug}`);
    seen.add(r.slug);
    if (!slugs.has(r.slug)) issues.push(`slug not in snapshot: ${r.slug}`);
    if (!Number.isInteger(r.rank) || r.rank < 1) issues.push(`bad rank for ${r.slug}: ${r.rank}`);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      issues.push(`bad implied_value_usd for ${r.slug}: ${r.implied_value_usd}`);
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      issues.push(`farm_steps count for ${r.slug}: ${r.farm_steps?.length}`);
    } else {
      for (const s of r.farm_steps) {
        const t = s.trim();
        if (t.length < 20 || t.length > 600) {
          issues.push(`farm_step length ${t.length} for ${r.slug}`);
        }
      }
    }
  }
  const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) {
      issues.push(`ranks are not exactly 1..${rows.length}`);
      break;
    }
  }
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) {
      issues.push(`implied_value_usd rises at rank ${byRank[i].rank}`);
      break;
    }
  }
  if (rows.length > 1 && rows.every((r) => r.implied_value_usd === rows[0].implied_value_usd)) {
    issues.push('all implied values are identical');
  }
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) issues.push(`watchlist not covered: ${w}`);
  }
  return issues;
}
