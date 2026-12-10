import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { connectTestnet } from '../../src/ledger.ts';
import { checkVideoTools, Film, redact, terminal } from './capture.mjs';
import { Run, readJSON, tamperCopy } from './run.mjs';
import { dashboardScenes, donorsAndDeadline, explorerScene, keeperScenes, openDashboard, verifyScenes } from './scenes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const docs = join(root, 'docs');
const order = [
  'hook-pay', 'hook-recipient', 'motive', 'custody', 'map', 'sources', 'closed', 'refusal',
  'press', 'pay', 'resident', 'redirect-try', 'redirect',
  'government', 'prefecture', 'ngo', 'deadline', 'offline', 'keeper', 'explorer',
  'verify', 'edit', 'reject', 'trust', 'docker',
];
const short = [{ id: 'hook-pay' }, { id: 'hook-recipient' }, { id: 'motive' }, { id: 'custody' }, { id: 'press' }, { id: 'pay', duration: 5 },
  { id: 'redirect' }, { id: 'keeper' }];

async function optionalJSON(path) {
  try { return await readJSON(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--reuse')) {
    throw new Error('Use npm run video or npm run video -- --reuse PATH.');
  }
  await checkVideoTools();
  const scratch = join(root, 'scripts/video/.work');
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  await mkdir(docs, { recursive: true });
  const work = await mkdtemp(join(scratch, 'record-'));
  const data = args.length ? resolve(args[1]) : join(work, 'scenario');
  await mkdir(data, { recursive: true, mode: 0o700 });
  const run = new Run(root, data, join(docs, 'demo_run.log'));
  let browser;
  let client;
  let interrupted = false;
  let recorded = false;
  let exported = false;
  const stop = () => { interrupted = true; void run.clean(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await writeFile(run.log, '');
    browser = await chromium.launch({ headless: true });
    const build = await run.launch(['run', 'ui:build']).done;
    if (build.code !== 0 || interrupted) throw new Error('The dashboard build did not complete.');
    const film = new Film(browser, work);
    const demo = args.length ? await run.reuse() : await run.launch(['run', 'demo', '--', '--leave-expiring', '120']).done;
    if (interrupted) throw new Error('Recording interrupted.');
    if (demo.code !== 0) run.issue(`The Testnet demo exited ${demo.code}.`);
    const [report, evidence, attacks] = await Promise.all([
      optionalJSON(join(data, 'demo_report.json')),
      optionalJSON(join(data, 'evidence', 'tokyo.json')),
      optionalJSON(join(data, 'attacks_report.json')),
    ]);
    if (report && evidence && (report.networkID !== 1 || evidence.networkID !== 1 || report.addresses?.gate !== evidence.addresses?.gate)) {
      throw new Error('The run report and public evidence do not describe the same Testnet scenario.');
    }
    if (evidence) {
      run.keeperData = join(work, 'public-only');
      await mkdir(join(run.keeperData, 'evidence'), { recursive: true });
      await writeFile(join(run.keeperData, 'evidence', 'tokyo.json'), JSON.stringify(evidence, null, 2) + '\n');
    }

    const take = await film.take();
    const [firstApi, connection] = await Promise.all([
      run.api(),
      report?.leftExpiring ? connectTestnet().catch((error) => {
        run.issue(`Validated-ledger connection: ${error.message}`);
        return undefined;
      }) : undefined,
    ]);
    client = connection?.client;
    let state;
    try {
      state = await openDashboard(take, firstApi);
    } catch (error) {
      run.issue(`Pre-return dashboard: ${String(error.message).split('\n')[0]}`);
    }
    if (!state) run.issue('The donor dashboard did not load before keeper shutdown.');
    try {
      await donorsAndDeadline(film, take, run, state, report, client, demo);
    } catch (error) {
      run.issue(`Validated-ledger countdown: ${String(error.message).split('\n')[0]}`);
      if (!film.shots.has('deadline')) {
        await terminal(take, 'Validated ledger countdown', '', String(error.message));
        await film.shot(take, 'deadline', 20, 'The recording could not complete the live ledger countdown.');
      }
    }
    await film.finish(take);
    const keeperTake = await film.take();
    const receipt = await keeperScenes(film, keeperTake, run, firstApi, report?.leftExpiring, evidence);
    await film.finish(keeperTake);

    const edited = evidence ? await tamperCopy(evidence, work) : undefined;
    if (edited) run.note(`Tampered evidence copy: ${edited.change}`);
    const verify = run.launch(['run', 'verify'], run.keeperData);
    const changed = edited && run.launch(['run', 'verify'], edited.data);
    const results = Promise.all([verify.done, changed?.done]);
    const explorer = explorerScene(film, run, receipt, client);
    const nextApi = await run.api();
    await dashboardScenes(film, run, nextApi, demo, attacks?.attacks ?? []);
    await explorer;
    const [original, modified] = await results;
    await verifyScenes(film, run, original, modified, edited?.change);
    if (nextApi.origin) await run.stop(nextApi.job);

    recorded = true;
    const shortError = await film.export(order, short, docs);
    exported = true;
    if (shortError) run.issue(`The 60-second cut did not export: ${shortError.message}`);
    if (evidence) {
      const published = join(docs, 'demo_evidence', 'evidence');
      await mkdir(published, { recursive: true });
      await copyFile(join(run.keeperData, 'evidence', 'tokyo.json'), join(published, 'tokyo.json'));
    }
    run.note(run.issues.length ? `Video partial (${run.issues.length} issues). See this log for the actual results.` : 'Video complete.');
    if (run.issues.length) process.exitCode = 1;
  } catch (error) {
    run.issue(`Recorder stopped: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (client?.isConnected()) await client.disconnect();
    await browser?.close();
    await run.clean();
    if (recorded && !exported) {
      if (data === join(work, 'scenario')) await rm(data, { recursive: true, force: true });
      console.error(`Raw browser recordings remain in ${work}.`);
    } else {
      await rm(work, { recursive: true, force: true });
    }
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

main().catch((error) => {
  console.error(redact(error.message));
  process.exitCode = 1;
});
