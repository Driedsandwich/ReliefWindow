import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { setup } from './accounts.ts';
import { lockRun, writeJSON } from './local.ts';
import type { Attack } from './attacks.ts';
import { modeFromReport, modeLabel, parseMode } from './currency.ts';
import type { Mode } from './currency.ts';
import { planRlusd } from './funding.ts';
import { damageSource } from './damage.ts';
import { runDemo } from './demo.ts';
import type { PublicEvidence } from './demo.ts';
import { configureWeatherMarket, weatherWallet } from './weather-market.ts';
import { hostedFacilitator, startVendor } from './x402/server.ts';
import type { FacilitatorCall } from './x402/server.ts';
import { wellbianModeLabel } from './x402/wellbian.ts';
import { prepareWellbianSource, wellbianSourceConfig } from './x402/wellbian-source.ts';
import { connectTestnet, Ledger, ReliefError, rpcError } from './ledger.ts';

const command = process.argv[2];
const data = resolve(process.env.RELIEF_DATA_DIR ?? '.');
if (!['keeper', 'roles', 'verify'].includes(command ?? '') && existsSync(join(data, '.env'))) loadEnvFile(join(data, '.env'));
const evidencePath = join(data, 'evidence', 'tokyo.json');
const reportPath = resolve(data, process.env.REPORT_FILE || 'demo_report.json');
const attackPath = join(data, 'attacks_report.json');
const replayFile = join(data, 'evidence', 'attack_attempts.json');
const privateRoot = resolve(process.env.RELIEF_PRIVATE_DIR || join(data, '.relief'));
const vendorFile = join(privateRoot, '.env.weather-vendor');
const weatherOrigin = process.env.WEATHER_VENDOR_ORIGIN;
const readEvidence = () => JSON.parse(readFileSync(evidencePath, 'utf8')) as PublicEvidence;
const startedAt = new Date().toISOString();
const ledgerTxs: Ledger['transactions'] = [];
const attacks: Attack[] = [];
// demo, attacks and run-all start in the default Testnet RLUSD. The other commands take the mode from the run report.
let mode: Mode = 'A';
const report: Record<string, unknown> = { schemaVersion: 2, mode, startedAt, transactions: ledgerTxs };
const notes: string[] = [];
const note = (line: string) => {
  notes.push(line);
  console.log(line);
};

function writtenReport(): unknown {
  try {
    return JSON.parse(readFileSync(reportPath, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

// The mode of the run on disk. CURRENCY_MODE, when set, overrides the report.
const currencyMode = () => modeFromReport(writtenReport());

async function main() {
  if (command === 'api' || (command === 'attacks' && process.argv[3])) {
    const { client } = await connectTestnet(note);
    try {
      const { runAttack, serveApi } = await import('./api.ts');
      const config = { client, readEvidence, privateRoot, replayFile, attackFile: attackPath, currencyMode };
      if (command === 'attacks') {
        const { attackNames } = await import('./replay.ts');
        const attack = attackNames.find((item) => item === process.argv[3]);
        if (!attack) throw new ReliefError(`Choose an attack from ${attackNames.join(', ')}.`);
        const { transaction, details } = await runAttack(config, attack);
        console.log(`${attack} ${transaction.result} ${transaction.explorer ?? transaction.hash}`);
        if (details) console.log(JSON.stringify(details, null, 2));
        return;
      }
      console.error(modeLabel(currencyMode()));
      const host = process.env.API_HOST ?? '127.0.0.1';
      const port = Number(process.env.API_PORT ?? 3000);
      const server = await serveApi({ ...config, host, port, uiOrigin: process.env.UI_ORIGIN });
      console.log(`Relief API listening on http://${host}:${port}.`);
      await onShutdown();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    } finally {
      await client.disconnect();
    }
    return;
  }
  if (command === 'vendor') {
    const config = getWellbianConfig();
    const wellbian = config && await loadWellbianSource(config);
    const { client } = await connectTestnet(note);
    try {
      const vendor = await startVendor({ wallet: weatherWallet(vendorFile), ledger: client, facilitator: hostedFacilitator(),
        assets: ['RLUSD', 'XRP'], port: Number(process.env.WEATHER_PORT ?? 8080),
        host: process.env.WEATHER_HOST, publicOrigin: weatherOrigin, wellbian });
      console.log(`Weather vendor online at ${vendor.origin}.`);
      if (vendor.wellbian) console.log(wellbianModeLabel(vendor.wellbian.mode));
      await onShutdown();
      await vendor.close();
    } finally {
      await client.disconnect();
    }
    return;
  }
  if (command === 'keeper') {
    const watch = keeperWatch(process.argv.slice(3));
    if (!watch && process.argv.slice(3).join(' ') !== '--new-wallet') throw new ReliefError('Use keeper --new-wallet.');
    const { addresses, startLedger } = readEvidence();
    console.error(modeLabel(currencyMode()));
    const { runKeeper } = await import('./keeper.ts');
    const { client } = await connectTestnet(note);
    try {
      await runKeeper(client, addresses, startLedger.index, console.log, watch ? { watch } : {});
    } finally {
      await client.disconnect();
    }
    return;
  }
  if (command === 'roles') {
    const { auditRoles } = await import('./roles.ts');
    const evidence = readEvidence();
    const roleMode = currencyMode();
    console.error(modeLabel(roleMode));
    const { client } = await connectTestnet();
    try {
      const audit = await auditRoles(client, evidence, roleMode);
      console.log(`Operator role audit at validated ledger ${audit.snapshot.index}`);
      console.table(audit.rows);
      for (const { role, ok, explanation } of audit.checks) console.log(ok ? `PASS ${role}` : `FAIL ${role}. ${explanation}`);
      console.log(audit.custodyNote);
      if (!audit.passed) throw new ReliefError('Operator role audit failed. See the failed checks above.');
    } finally {
      await client.disconnect();
    }
    return;
  }
  if (command === 'verify') {
    const evidence = readEvidence();
    const verifyMode = currencyMode();
    console.error(modeLabel(verifyMode));
    const { verifyRun, printConservation, printRepeatEvent, verifyEvidenceCards, verifyReportAssets } = await import('./verify.ts');
    if (process.argv[3] === '--offline') {
      const { rebuiltCards } = verifyEvidenceCards(evidence);
      console.log(`Verified ${rebuiltCards.size} signed evidence cards offline. Ledger checks require Testnet.`);
      const offlineReport = existsSync(reportPath) ? readReport(false) : undefined;
      const offlineItem = (offlineReport as { offlineClaim?: unknown } | undefined)?.offlineClaim;
      const { requiresOfflineClaim } = await import('./offline.ts');
      if (!offlineItem && requiresOfflineClaim(offlineReport)) throw new ReliefError('This run relayed a pre-signed claim, but its record is missing.');
      if (offlineItem) {
        const { checkPresignedClaim } = await import('./offline.ts');
        const tx = checkPresignedClaim(offlineItem as never);
        console.log(`Pre-signed claim bytes match their hash and the resident's signature (Ticket ${tx.TicketSequence}, no ledger deadline).`);
      }
      return;
    }
    const { client } = await connectTestnet();
    try {
      const audit = await verifyRun(client, evidence, verifyMode);
      const written = existsSync(reportPath) ? readReport(verifyMode === 'A') : undefined;
      if (verifyMode === 'A') verifyReportAssets(evidence, verifyMode, written);
      if (written) {
        const { verifyRepeatReport } = await import('./repeat.ts');
        verifyRepeatReport(audit, written, evidence.addresses);
      }
      let offlineLines: string[] = [];
      const offlineItem = (written as { offlineClaim?: unknown } | undefined)?.offlineClaim;
      const { requiresOfflineClaim, ticketClaimsAtGate } = await import('./offline.ts');
      if (!offlineItem && requiresOfflineClaim(written)) throw new ReliefError('This run relayed a pre-signed claim, but its record is missing.');
      const gateAddress = (evidence.addresses as Record<string, unknown>).gate;
      if (typeof gateAddress === 'string') {
        const onTickets = await ticketClaimsAtGate(client, gateAddress);
        const recorded = (offlineItem as { claimHash?: unknown } | undefined)?.claimHash;
        if (onTickets.some((hash) => hash !== recorded)) {
          throw new ReliefError('A claim sent on a Ticket reached the gate account, but the run has no matching pre-signed claim record.');
        }
        if (offlineItem && !onTickets.includes(recorded as string)) {
          throw new ReliefError("The pre-signed claim record does not match a claim at this run's gate account.");
        }
      }
      if (offlineItem) {
        const { verifyOfflineClaim } = await import('./offline.ts');
        offlineLines = await verifyOfflineClaim(client, offlineItem as never,
          Object.values(evidence.addresses).flatMap((value) => typeof value === 'string' ? [value] : []));
      }
      if (process.argv[3] === '--block') {
        const card = audit.blockCards.find(({ cellId }) => cellId === process.argv[4]);
        if (!card) throw new ReliefError('Choose a block ID from the public evidence cards.');
        console.log(JSON.stringify({ snapshot: audit.snapshot, ...card }, null, 2));
      } else if (process.argv.includes('--json')) console.log(JSON.stringify(audit, null, 2));
      else {
        printConservation(audit);
        printRepeatEvent(audit);
        for (const line of offlineLines) console.log(line);
      }
    } finally {
      await client.disconnect();
    }
    return;
  }
  if (command !== 'demo' && command !== 'run-all' && command !== 'attacks') throw new ReliefError('Use demo, vendor, api, attacks, verify, roles, or keeper.');
  mode = parseMode();
  report.mode = mode;
  const runMode = mode;
  console.error(modeLabel(runMode));
  damageSource();

  const args = process.argv.slice(3);
  const leaveExpiring = args.length ? Number(args[1]) : undefined;
  if (args.length && (command !== 'demo' || args.length !== 2 || args[0] !== '--leave-expiring' ||
      !Number.isSafeInteger(leaveExpiring) || leaveExpiring! < 30 || leaveExpiring! > 86_400)) {
    throw new ReliefError('Use demo --leave-expiring SECONDS with a deadline from 30 to 86400 seconds.');
  }
  const repeatEvent = process.env.REPEAT_EVENT === '1';
  if (repeatEvent && args.length) throw new ReliefError('REPEAT_EVENT=1 cannot be combined with --leave-expiring.');
  const sourceConfig = getWellbianConfig();
  const wellbian = sourceConfig && !weatherOrigin ? await loadWellbianSource(sourceConfig) : undefined;
  const unlock = lockRun(privateRoot);
  try {
    const { client, endpoint, serverVersion } = await connectTestnet(note);
    let stopVendor: (() => Promise<void>) | undefined;
    try {
      Object.assign(report, { networkID: 1, endpoint, serverVersion, node: process.version, xrpl: '5.4.0', evidenceFile: 'evidence/tokyo.json' });
      const ledger = new Ledger(client, ledgerTxs, note);
      const state = resolve(process.env.RELIEF_STATE_DIR ?? join(privateRoot, 'runs', randomUUID()));
      const plan = await planRlusd(ledger, runMode, damageSource());
      if (plan) report.rlusdPlan = plan;
      const { wallets, addresses, operator } = await setup(ledger, join(state, '.env.wallets'), undefined, plan?.fundXrp);
      report.addresses = addresses;
      const evidence = await runDemo(ledger, wallets, addresses, report, attacks, (value) => writeJSON(evidencePath, value), async () => {
        const buyer = weatherWallet(join(state, '.env.weather-buyer'));
        const wallet = weatherWallet(vendorFile);
        const market = await configureWeatherMarket(ledger, buyer, wallet);
        if (weatherOrigin) return { market, buyer, origin: weatherOrigin };
        const vendorLedger = await connectTestnet();
        stopVendor = () => vendorLedger.client.disconnect();
        const facilitatorCalls: FacilitatorCall[] = [];
        report.facilitatorCalls = facilitatorCalls;
        const vendor = await startVendor({ wallet, ledger: vendorLedger.client, assets: ['RLUSD', 'XRP'],
          facilitator: hostedFacilitator(facilitatorCalls), wellbian });
        stopVendor = async () => {
          await vendor.close();
          await vendorLedger.client.disconnect();
        };
        return { market, buyer, origin: vendor.origin };
      }, operator, leaveExpiring, sourceConfig?.schedule, { mode: runMode, plan }, repeatEvent);
      note('8. Verify the public evidence and donor conservation from the validated ledger');
      const { verifyRun, printConservation, printRepeatEvent } = await import('./verify.ts');
      const audit = await verifyRun(client, evidence, runMode);
      report.audit = audit;
      printConservation(audit, note);
      printRepeatEvent(audit, note);
      report.status = 'complete';
    } finally {
      try { await stopVendor?.(); } finally { await client.disconnect(); }
    }
  } catch (error) {
    report.status = 'failed';
    report.error = readableError(error);
    throw error;
  } finally {
    const resultCounts: Record<string, number> = {};
    for (const { result } of ledgerTxs) {
      const code = result ?? 'unresolved';
      resultCounts[code] = (resultCounts[code] ?? 0) + 1;
    }
    Object.assign(report, { completedAt: new Date().toISOString(), resultCounts, notes });
    try {
      writeJSON(reportPath, report);
      writeJSON(attackPath, {
        schemaVersion: 2, mode, networkID: 1, status: report.status, startedAt, completedAt: report.completedAt,
        gate: (report.addresses as PublicEvidence['addresses'] | undefined)?.gate, attacks,
      });
    } finally {
      unlock();
    }
  }
}

// Reads the written report. Only mode A has always required it to parse.
function readReport(strict: boolean) {
  try {
    return JSON.parse(readFileSync(reportPath, 'utf8')) as unknown;
  } catch (error) {
    if (strict) throw error;
  }
}

// keeper --watch [--new-wallet] [--interval SECONDS] [--timeout SECONDS]. Returns undefined when --watch is absent.
function keeperWatch(args: string[]) {
  if (!args.includes('--watch')) return;
  const value = (flag: string, fallback: number, min: number, max: number) => {
    const at = args.indexOf(flag);
    if (at < 0) return fallback;
    const number = Number(args[at + 1]);
    if (!Number.isSafeInteger(number) || number < min || number > max) throw new ReliefError(`Use ${flag} with whole seconds from ${min} to ${max}.`);
    return number;
  };
  const intervalSec = value('--interval', 15, 1, 600);
  const timeoutSec = value('--timeout', 86_400, 30, 604_800);
  const known = new Set(['--watch', '--new-wallet']);
  const rest = args.filter((arg, i) => !known.has(arg) && !['--interval', '--timeout'].includes(arg) &&
    !['--interval', '--timeout'].includes(args[i - 1] ?? ''));
  if (rest.length) throw new ReliefError('Use keeper --watch [--interval SECONDS] [--timeout SECONDS].');
  return { intervalSec, timeoutSec };
}

function getWellbianConfig() {
  if (process.env.WEATHER_SOURCE !== 'wellbian') return;
  try {
    return wellbianSourceConfig();
  } catch (error) {
    throw new ReliefError(error instanceof Error ? error.message : 'Invalid Wellbian source configuration');
  }
}

async function loadWellbianSource(config: ReturnType<typeof wellbianSourceConfig>) {
  try {
    return await prepareWellbianSource(config);
  } catch (error) {
    throw new ReliefError(error instanceof Error ? error.message : 'Unable to load Wellbian weather');
  }
}

function onShutdown() {
  return new Promise<void>((done) => {
    process.once('SIGINT', done);
    process.once('SIGTERM', done);
  });
}

function readableError(error: unknown) {
  return error instanceof ReliefError ? error.message : `Run failed${rpcError(error) ? ` (${rpcError(error)})` : ''}.`;
}

main().catch((error: unknown) => {
  console.error(readableError(error));
  process.exitCode = 1;
});
