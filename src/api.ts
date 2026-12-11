import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { rippleTimeToISOTime, type Client } from 'xrpl';
import type { Attack } from './attacks.ts';
import { attackCheck } from './attack-results.ts';
import type { PublicEvidence } from './demo.ts';
import { tokyoGrid } from './damage.ts';
import { Ledger, ledgerHead, ReliefError, type TxRecord } from './ledger.ts';
import { lockRun, RunBusy, writeJSON } from './local.ts';
import { attackNames, replayAttack, ReplayUnavailable, type AttackName } from './replay.ts';
import { readEvents } from './trail.ts';
import type { Mode } from './currency.ts';
import { verifyRun } from './verify.ts';
import { auditRoles } from './roles.ts';
import { trustLists } from './trust.ts';
import { serveUi } from './ui-static.ts';

type Config = {
  readEvidence: () => PublicEvidence; privateRoot: string; replayFile: string; client: Client;
  host: string; port: number; uiOrigin?: string; attackFile: string;
  // Read on every request, so a newly written run report changes the mode without a restart.
  currencyMode: () => Mode;
};

function readForGate<T>(file: string, gate: string): T | undefined {
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as T & { gate: string };
    if (stored.gate === gate) return stored;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

type Replays = { attempts: TxRecord[]; results?: Partial<Record<AttackName, TxRecord>> };

export async function runAttack(config: Pick<Config, 'client' | 'readEvidence' | 'privateRoot' | 'replayFile'>, name: AttackName) {
  const unlock = lockRun(config.privateRoot);
  try {
    const evidence = config.readEvidence();
    const ledger = new Ledger(config.client);
    const outcome = await replayAttack(ledger, config.privateRoot, evidence, name);
    const { hash } = outcome;
    const transaction = ledger.transactions.find((tx) => tx.hash === hash)!;
    const gate = evidence.addresses.gate;
    const previous = readForGate<Replays>(config.replayFile, gate);
    const attempts = [...(previous?.attempts ?? []), ...ledger.transactions.filter((tx) => !tx.validated)];
    writeJSON(config.replayFile, { gate, attempts: attempts.slice(-100), results: { ...previous?.results, [name]: transaction } });
    return {
      attack: name, transaction, result: transaction.result, check: attackCheck(name, transaction, true),
      details: 'details' in outcome ? outcome.details : undefined,
    };
  } finally {
    unlock();
  }
}

async function ribbon(config: Config, evidence: PublicEvidence, limit: number) {
  const snapshot = await ledgerHead(config.client);
  const { addresses, startLedger, weatherMarket, submittedAttempts = [] } = evidence;
  const accounts = [...Object.values(addresses), ...(weatherMarket ? [weatherMarket.buyer, weatherMarket.vendor] : [])];
  const events = await readEvents(config.client, [...new Set(accounts)], startLedger.index, snapshot.index);
  const transactions: TxRecord[] = events.map(({ transaction, hash, explorer, ledgerIndex, meta }) => ({
    label: transaction.TransactionType, type: transaction.TransactionType, account: transaction.Account,
    hash, explorer, ledgerIndex, result: meta.TransactionResult, validated: true, submittedAt: null,
    ledgerCloseTime: typeof transaction.date === 'number' ? rippleTimeToISOTime(transaction.date) : undefined,
  }));
  const byHash = new Map([
    ...[...submittedAttempts, ...(readForGate<Replays>(config.replayFile, addresses.gate)?.attempts ?? [])].map((tx) => [tx.hash, { ...tx, explorer: null }] as const),
    ...transactions.map((tx) => [tx.hash, tx] as const),
  ]);
  const time = (tx: TxRecord) => tx.ledgerCloseTime ?? tx.submittedAt ?? '';
  const recent = [...byHash.values()].reverse().sort((a, b) => time(b).localeCompare(time(a)));
  return { snapshot, transactions: recent.slice(0, limit) };
}

export async function serveApi(config: Config) {
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const hostOrigin = `http://${req.headers.host}`;
    const allowedOrigin = origin && (origin === config.uiOrigin || origin === hostOrigin);
    const reply = (status: number, body?: unknown) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...(allowedOrigin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'OPTIONS' && allowedOrigin) return reply(204);
      if (req.method === 'GET' && url.pathname === '/health') return reply(200, { ready: true });
      if (req.method === 'GET' && url.pathname === '/state') {
        const evidence = config.readEvidence();
        const { snapshot, asset, gate, approvedCells, perDonor, claims, claimAttempts, blockCards } = await verifyRun(config.client, evidence, config.currencyMode());
        const blocks = evidence.cards.map((card) => ({
          cellId: card.cellId, tier: card.tier, scoreBps: card.scoreBps,
          opened: Object.hasOwn(approvedCells, card.cellId), approval: approvedCells[card.cellId],
        }));
        return reply(200, { snapshot, asset, gate, blocks, evidenceCards: blockCards, donors: perDonor, claims, claimAttempts,
          ...(evidence.damageSource === 'tokyo-open-data' ? { publicGrid: tokyoGrid } : {}),
        });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/block/')) {
        const evidence = config.readEvidence();
        const id = url.pathname.slice('/block/'.length);
        if (!evidence.cards.some(({ cellId }) => cellId === id)) return reply(404, { error: 'Unknown block.' });
        const { snapshot, blockCards } = await verifyRun(config.client, evidence, config.currencyMode());
        return reply(200, { snapshot, ...blockCards.find(({ cellId }) => cellId === id) });
      }
      if (req.method === 'GET' && url.pathname === '/roles') {
        const audit = await auditRoles(config.client, config.readEvidence(), config.currencyMode());
        return reply(audit.passed ? 200 : 409, audit);
      }
      if (req.method === 'GET' && url.pathname === '/trust') {
        const gate = config.readEvidence().addresses.gate;
        const report = readForGate<{ attacks: Attack[] }>(config.attackFile, gate);
        const replays = readForGate<Replays>(config.replayFile, gate);
        return reply(200, await trustLists(config.client, report?.attacks ?? [], replays?.results ?? {}));
      }
      if (req.method === 'GET' && url.pathname === '/tx') {
        const limit = Number(url.searchParams.get('limit') ?? 50);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) return reply(400, { error: 'Use a limit from 1 to 100.' });
        return reply(200, await ribbon(config, config.readEvidence(), limit));
      }
      if (req.method === 'POST' && url.pathname.startsWith('/attack/')) {
        if (origin && !allowedOrigin) return reply(403, { error: 'Origin is outside the local UI configuration.' });
        const name = url.pathname.slice('/attack/'.length);
        const attack = attackNames.find((item) => item === name);
        if (!attack) return reply(404, { error: 'Unknown attack.', attacks: attackNames });
        return reply(200, await runAttack(config, attack));
      }
      if (await serveUi(url.pathname, req.method, res)) return;
      reply(404, { error: 'Unknown route.' });
    } catch (error) {
      if (error instanceof RunBusy || error instanceof ReplayUnavailable || (error as NodeJS.ErrnoException).code === 'ENOENT') {
        return reply(409, { error: error instanceof ReliefError ? error.message : 'Run the Testnet demo to create evidence.' });
      }
      reply(503, { error: error instanceof ReliefError ? error.message : 'Testnet data or evidence is unavailable.' });
    }
  });
  server.listen(config.port, config.host);
  await once(server, 'listening');
  return server;
}
