// Launch Radar (conviction-2) — entry for the token-radar-01 bounty.
//
// Reads the sealed DefiLlama snapshot, ranks every pre-token protocol
// on the watchlist (plus an early radar below the floor) by a stated
// implied-value model, and writes board.json, data.js, dashboard/,
// screenshots/ and dossier.json to the output directory.
//
// The model, in one line per factor:
//   implied = TVL x 0.21 x growth x maturity
// 0.21 is the snapshot's own live-token median market-cap/TVL, so a
// pre-token protocol is valued like a typical listed peer, not like a
// promise. Growth uses the 7-day TVL change, clamped and damped,
// because one week is mostly noise. Maturity rises with age: a young
// protocol has had less time to prove its TVL will stay.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const MODEL = {
  base_multiple: 0.21,
  growth_weight: 0.35,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1095,
  unknown_age_days: 365,
};
const MODEL_VERSION = 'conviction-2';
const EARLY_ROWS = 160;
const LIVE_ROWS = 24;
const DAY_MS = 86_400_000;

interface Protocol {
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

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols)) {
    throw new Error('snapshot.json is not the shape this radar scores');
  }
  const protocols = (raw.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains)
      ? p.chains.filter((c): c is string => typeof c === 'string')
      : [],
    tvl_usd: num(p.tvl_usd) ?? 0,
    change_7d: num(p.change_7d),
    mcap_usd: num(p.mcap_usd),
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return {
    as_of: raw.as_of,
    source: typeof raw.source === 'string' ? raw.source : '',
    floor_usd: num(raw.floor_usd) ?? 50_000_000,
    protocols,
    watchlist: Array.isArray(raw.watchlist)
      ? raw.watchlist.filter((s): s is string => typeof s === 'string')
      : [],
  };
}

function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(listedAt);
  const end = Date.parse(asOf);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function score(p: Protocol, asOf: string) {
  const growthPct = Math.min(
    MODEL.growth_cap,
    Math.max(MODEL.growth_floor, p.change_7d ?? 0),
  );
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const age = ageDays(asOf, p.listed_at);
  const maturityAge = Math.min(age ?? MODEL.unknown_age_days, MODEL.maturity_days);
  const maturityMult =
    MODEL.maturity_floor + (maturityAge / MODEL.maturity_days) * MODEL.maturity_range;
  const implied = Math.max(
    1,
    Math.round(p.tvl_usd * MODEL.base_multiple * growthMult * maturityMult),
  );
  return { implied, growthPct, growthMult, maturityMult, age };
}

function isPreToken(p: Protocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

function capitalFor(p: Protocol): number {
  if (p.tvl_usd >= 5e9) return 250;
  if (p.tvl_usd >= 1e9) return 150;
  if (p.tvl_usd >= 1e8) return 100;
  return 50;
}

function actionFor(p: Protocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge'))
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative'))
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction'))
    return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator'))
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable'))
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa'))
    return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('basis'))
    return `Open a delta-neutral basis position of $${capital} on ${name} and keep both legs balanced.`;
  if (c.includes('chain'))
    return `Bridge $${capital} of USDC to ${chain} and use two different apps there, starting with its main DEX.`;
  if (c.includes('cedefi'))
    return `Deposit $${capital} into ${name} on ${chain} and complete its account verification if it asks.`;
  if (c.includes('option'))
    return `Deposit $${capital} of USDC on ${name} and buy one small, far-dated option position.`;
  if (c.includes('nft'))
    return `Buy one floor-priced NFT through ${name} on ${chain} with part of the $${capital} and hold it.`;
  if (c.includes('gaming') || c.includes('game'))
    return `Create your ${name} account, fund it with $${capital} on ${chain} and finish the first quest line.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

function farmSteps(p: Protocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p);
  const hold = age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const steps: Array<[string, string, string]> = [
    [
      `Verify ${p.name}'s official site and contract addresses from its own documentation before connecting any wallet; bookmark that page and ignore lookalike links.`,
      'nothing but attention',
      '10 minutes',
    ],
    [
      'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      'under $3 of gas for the first transaction',
      '5 minutes',
    ],
    [
      actionFor(p, capital, chain),
      `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      '15 minutes to set up',
    ],
    [
      'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      'about $2 of gas a week',
      '10 minutes a week',
    ],
    [
      `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      `the $${capital} stays in the position`,
      `${hold} days`,
    ],
    [
      "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      'no fee to check, and never pay to claim',
      '10 minutes',
    ],
    [
      `Vary the activity: use a second feature of ${p.name} (a different pool, vault or product) so the wallet reads as a real user, not a single repeated deposit.`,
      'about $3 of gas',
      '15 minutes',
    ],
    [
      'Set an exit rule now: unwind if TVL falls by half, the team goes silent for a month, or a token launches without a claim for early users.',
      'nothing; the rule protects the capital',
      '5 minutes to write down',
    ],
    [
      'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      'nothing but the log',
      '5 minutes',
    ],
  ];
  return steps.map(([text, cost, time]) => {
    const s = `${text} Cost: ${cost}. Time: ${time}.`;
    return s.length > 600 ? `${s.slice(0, 596)}...` : s;
  });
}

function buildBoard(snap: Snapshot) {
  const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Protocol>();
  for (const slug of snap.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snap.protocols
    .filter(
      (p) =>
        !chosen.has(p.slug) &&
        isPreToken(p) &&
        p.category !== 'CEX' &&
        !VERSIONED.test(p.name) &&
        p.tvl_usd < snap.floor_usd,
    )
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, ...score(p, snap.as_of) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: MODEL.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age),
  }));
}

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json')
  ? inputArg
  : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`launch radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snap);

const covered = new Set(board.map((r) => r.slug));
const missing = snap.watchlist.filter((slug) => !covered.has(slug));
if (missing.length > 0 || board.length < 100) {
  process.stderr.write(
    `launch radar: board misses ${missing.length} watchlist rows, ${board.length} rows total\n`,
  );
  process.exit(1);
}

const live = snap.protocols
  .filter((p) => !isPreToken(p) && p.category !== 'CEX')
  .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
  .slice(0, LIVE_ROWS)
  .map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    change_7d: p.change_7d,
  }));

const radar = {
  as_of: snap.as_of,
  source: snap.source,
  floor_usd: snap.floor_usd,
  model: MODEL,
  model_version: MODEL_VERSION,
  watchlist_size: snap.watchlist.length,
  board_size: board.length,
  early_size: board.filter((r) => !snap.watchlist.includes(r.slug)).length,
  live_size: live.length,
  rows: board.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    category: r.category,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    mcap_usd: r.mcap_usd,
    listed_at: r.listed_at,
    age_days: r.age_days,
    implied_value_usd: r.implied_value_usd,
    growth_multiplier: r.model.growth_multiplier,
    maturity_multiplier: r.model.maturity_multiplier,
    farm_steps: r.farm_steps,
  })),
  live,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);
copyDir(join(HERE, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(HERE, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`launch radar: only ${shots.length} screenshots\n`);
  process.exit(1);
}
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
// Summary for the operator; the dossier above is the last file written.
const top = board.slice(0, 3).map((r) => `#${r.rank} ${r.name}`).join(', ');
process.stdout.write(
  `launch radar (conviction-2): watchlist covered, top of the board: ${top}\n` +
    `launch radar: ${snap.protocols.length} protocols, ${snap.watchlist.length} watchlist, ` +
    `${board.length} rows (${radar.early_size} early, ${live.length} live set aside)\n`,
);
