# Methodology — Token Radar (model radar-1)

## Snapshot

The board is built from one frozen file, `input/snapshot.json`:

- source: DefiLlama `https://api.llama.fi/protocols`, fetched `2026-11-14T01:18:33.201Z`
- `as_of`: `2026-11-14`
- sha256: `42a71213519479f3a180cc5010cbbf6bd18a2447fa0ad29e4c5122b6c9184393`
- 758 protocols, each with ten fields: slug, name, category, chains, tvl_usd,
  change_7d, mcap_usd, listed_at, gecko_id, symbol.

The program never fetches live data. The snapshot is the only input, and the
run is deterministic: `generated_at` is the snapshot's `as_of`, never the clock.

## Watchlist and screening

The watchlist is the snapshot's own 40 slugs: TVL at or above the $50,000,000
floor, no token recorded (`gecko_id` null and `symbol` null), not a versioned
entry (name ending in a version marker such as ` V2` or ` 2.0`), and not a
wrapped, staked or bridged product (category Bridge / Canonical Bridge /
Liquid Staking / Liquid Restaking / Restaked BTC / CEX, a whole word
`wrapped` / `staked` / `staking` in the name, or a name starting with an
exchange name).

The board holds all 40 watchlist protocols plus 160 early ones below the
floor: pre-token (`mcap_usd`, `gecko_id` and `symbol` all null), category
other than CEX, name not versioned, ordered by TVL descending, top 160.
200 rows in total. The other 558 protocols are listed in `board.json` under
`excluded` with one primary reason each (`already_traded`, `wrapped_token`,
`versioned`, `cex`, `liquid_staking`, `bridge`, `below_floor_with_token`,
`watchlist_excluded`, `early_cutoff`). `watchlist_excluded` marks a protocol
at or above the floor that records no token yet is not on the house
watchlist — screened out by the house's parent-protocol rule, which the ten
snapshot fields do not carry. `early_cutoff` marks a rankable protocol below
the floor that fell outside the top 160 by TVL.

“Records no token” is the honest wording throughout: the snapshot records no
token for a protocol, which is not proof the protocol has none.

## Implied value (the model)

For a protocol with TVL `T`, 7-day change `g` (percent) and age `a` in days
from `listed_at` to `as_of`:

- growth is clamped: `g' = clamp(g, -60, +120)`; missing change counts as 0.
- `growth_multiplier = 1 + (g' / 100) * 0.5`
- `maturity = 0.6 + min(a, 1095) / 1095 * 0.4`; unknown age uses 365 days
  for maturity only (`age_days` stays null in the output).
- `implied_value_usd = max(1, round(T * 0.25 * growth_multiplier * maturity))`

Constants: `base_multiple 0.25`, `growth_weight 0.5`, maturity base 0.6 over
1095 days. Rows are ranked by implied value descending, ties broken by slug
ascending. The implied value is the entry's own model estimate, never a
market valuation.

## Confidence

Confidence rates data quality and completeness, not airdrop odds: `high`
when the listing date and the 7-day change are both present and TVL is at or
above the floor; `low` when both are missing; `medium` otherwise.

## Farm plan

Each row carries six steps derived from its own data: a fresh offline-seeded
wallet; one category-shaped action (lending, liquidity, bridge, staking,
perpetuals, prediction, vault, stable, RWA, insurance, or a plain deposit);
a weekly qualifying action; a hold of 30–60 days by age; a check of the
protocol's official points page before any claim (never pay to claim); and a
farm log. Capital scales with TVL: $250 at $5B+, $150 at $1B+, $100 at
$100M+, $50 below.

## Live tokens

A separate view lists the 24 largest protocols whose token already trades,
by market cap (`mcap_usd`), CEX excluded. Those figures are market values,
not model estimates, and they never enter the board's ranking.

## Reproduce

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-clean-kit/input/snapshot.json
```

Node 22.18+ (or newer), standard library only, no install. The run writes
`out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and
`out/dossier.json`. Two runs to different output directories produce
byte-identical `board.json`, `data.js` and `dossier.json`.
