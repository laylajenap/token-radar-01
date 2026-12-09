// main.ts — build the token radar from the frozen snapshot.
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot file or dir>
// Reads input/snapshot.json, writes board.json + data.js to the output dir,
// copies dashboard/ and screenshots/ there, and writes dossier.json with
// buildDossier from vendor/makefun-board.ts. Offline and deterministic:
// every date in the output comes from the snapshot's as_of, never the clock.

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boardIssue,
  buildBoard,
  buildRadar,
  dataScript,
  liveRows,
  parseSnapshot,
} from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const entryDir = dirname(fileURLToPath(import.meta.url));

function argValue(argv: string[], flag: string): string | null {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
}

function resolveInput(raw: string | null): string {
  const p = raw ?? '/input/snapshot.json';
  const abs = resolve(p);
  return statSync(abs).isDirectory() ? join(abs, 'snapshot.json') : abs;
}

function resolveOutput(argv: string[]): string {
  return resolve(argValue(argv, '--output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

function main(): void {
  const argv = process.argv.slice(2);
  const inputPath = resolveInput(argValue(argv, '--input'));
  const outputDir = resolveOutput(argv);

  const rawBytes = readFileSync(inputPath);
  const sha256 = createHash('sha256').update(rawBytes).digest('hex');
  const snapshot = parseSnapshot(JSON.parse(rawBytes.toString('utf8')));
  const captured = /fetched\s+(\S+)/.exec(snapshot.source)?.[1] ?? snapshot.as_of;

  const { rows, excluded } = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const issues = boardIssue(rows, snapshot);
  if (issues.length > 0) {
    for (const issue of issues) console.error(`gate issue: ${issue}`);
    throw new Error(`board failed the local gate self-check (${issues.length} issues)`);
  }

  const boardDoc = {
    generated_at: snapshot.as_of,
    source: `${snapshot.source} (input/snapshot.json)`,
    schema_version: '1.0',
    snapshot: {
      file: 'input/snapshot.json',
      sha256,
      captured_at: captured,
      protocols_total: snapshot.protocols.length,
      watchlist_rows: snapshot.watchlist.length,
      excluded_count: excluded.length,
    },
    rows,
    excluded,
  };

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify(boardDoc, null, 2)}\n`, 'utf8');
  writeFileSync(join(outputDir, 'data.js'), dataScript(buildRadar(snapshot, rows, live)), 'utf8');

  const dashboardSrc = join(entryDir, 'dashboard');
  const shotsSrc = join(entryDir, 'screenshots');
  if (!existsSync(dashboardSrc)) throw new Error(`missing dashboard directory: ${dashboardSrc}`);
  if (!existsSync(shotsSrc)) throw new Error(`missing screenshots directory: ${shotsSrc}`);
  cpSync(dashboardSrc, join(outputDir, 'dashboard'), { recursive: true });
  cpSync(shotsSrc, join(outputDir, 'screenshots'), { recursive: true });

  const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
  writeFileSync(join(outputDir, 'dossier.json'), dossier, 'utf8');

  const implied = rows.map((r) => r.implied_value_usd);
  console.log(`board: ${rows.length} rows (${snapshot.watchlist.length} watchlist + ${rows.length - snapshot.watchlist.length} early), ${excluded.length} excluded`);
  console.log(`implied: min $${Math.min(...implied).toLocaleString('en-US')} max $${Math.max(...implied).toLocaleString('en-US')} rank1 ${rows[0].slug}`);
  console.log(`dossier: ${Buffer.byteLength(dossier, 'utf8')} bytes -> ${join(outputDir, 'dossier.json')}`);
}

main();
