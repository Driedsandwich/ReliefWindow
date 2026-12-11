import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { connectTestnet } from '../../src/ledger.ts';
import { checkVideoTools, Film, redact } from './capture.mjs';
import { checkNarrator } from './narration.mjs';
import { Run, readJSON, tamperCopy } from './run.mjs';
import {
  donorScenes, eligibilityScenes, endScenes, expiryScenes, failureScene, keeperScene, openDashboard,
  order, payoutScenes, short, titleShots, verifyScenes,
} from './scenes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const docs = join(root, 'docs');
const evidenceFile = join('evidence', 'tokyo.json');
const currencyMode = process.env.CURRENCY_MODE || 'A';

async function captureDashboard(film, run, step) {
  return run.retry(step, async () => {
    const api = await run.api();
    const take = await film.take();
    try {
      return { api, take, state: await openDashboard(take, api) };
    } catch (error) {
      await film.finish(take);
      await run.stop(api.job);
      throw error;
    }
  });
}

async function main() {
  if (process.argv.length > 2) throw new Error('Use npm run video for a fresh Testnet recording.');
  await Promise.all([checkVideoTools(), checkNarrator()]);
  const scratch = join(root, 'scripts/video/.work');
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  await mkdir(docs, { recursive: true });
  const work = await mkdtemp(join(scratch, 'record-'));
  const run = new Run(root, undefined, join(work, 'demo_run.log'));
  const connect = () => connectTestnet((line) => run.note(line));
  const browser = await chromium.launch({ headless: true });
  const film = new Film(browser, work, (line) => run.note(line));
  const stop = () => {
    process.exitCode = 1;
    void run.clean();
    void browser.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await writeFile(run.log, '');
    run.note(`Recording workspace: scripts/video/.work/${work.split('/').at(-1)}/`);
    const build = await run.launch(['run', 'ui:build'], work).done;
    if (build.code !== 0) throw new Error('The dashboard build did not complete.');

    const notes = await film.take();
    let succeeded = false;
    try {
      const { report, attacks, evidence } = await run.retry('complete Testnet demo', async (attempt) => {
        run.data = join(work, `scenario-${attempt}`);
        await mkdir(run.data, { recursive: true, mode: 0o700 });
        const demo = await run.launch(['run', 'demo', '--', '--leave-expiring', '120']).done;
        const reportFile = 'demo_report.json';
        const attackFile = 'attacks_report.json';
        const results = join(work, `reports-${attempt}`);
        await mkdir(results, { mode: 0o700 });
        for (const name of [reportFile, attackFile]) {
          await copyFile(join(run.data, name), join(results, name)).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
        }
        const report = await readJSON(join(results, reportFile)).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (demo.code !== 0 || report?.status !== 'complete') {
          throw new Error(report?.error ?? run.commandFailure(demo, 'The Testnet demo did not complete.'));
        }
        const [attacks, evidence] = await Promise.all([
          readJSON(join(results, attackFile)), readJSON(join(run.data, evidenceFile)),
        ]);
        if (report.networkID !== 1 || attacks.networkID !== 1 || evidence.networkID !== 1 ||
          report.addresses?.gate !== evidence.addresses?.gate || attacks.gate !== evidence.addresses?.gate ||
          attacks.completedAt !== report.completedAt || !report.leftExpiring) {
          throw new Error('Report, attacks and live NGO grant do not match this Testnet run.');
        }
        return { report, attacks: attacks.attacks, evidence };
      });

      const asset = report.asset?.name;
      if (!asset || report.leftExpiring.asset?.name !== asset || report.mode !== currencyMode) {
        throw new Error('The run report asset does not match the NGO grant or CURRENCY_MODE.');
      }
      run.note(`Settlement asset: ${asset} (CURRENCY_MODE=${report.mode}).`);

      run.keeperData = join(work, 'public-only');
      await mkdir(join(run.keeperData, 'evidence'), { recursive: true });
      await copyFile(join(run.data, evidenceFile), join(run.keeperData, evidenceFile));

      // Capture the still-locked escrow and expiry first, while the window is live.
      const before = await captureDashboard(film, run, 'pre-return dashboard');
      const headline = await titleShots(film, notes, before.take);
      const { claim, claimHash } = await eligibilityScenes(film, run, before.take, notes, report, attacks, before.state);
      await donorScenes(film, run, before.take, before.state, report, claimHash);
      await film.finish(before.take);
      await expiryScenes(film, run, notes, before.api, report.leftExpiring, connect, asset);
      await keeperScene(film, run, notes, report.leftExpiring, evidence, connect, asset);

      const after = await captureDashboard(film, run, 'post-return dashboard');
      try {
        await payoutScenes(film, run, after.take, notes, attacks, claim, asset);
        await film.finish(after.take);
      } finally {
        await run.stop(after.api.job);
      }
      await verifyScenes(film, run, notes, await tamperCopy(evidence, work));
      await endScenes(film, notes, headline);
      succeeded = true;
    } catch (error) {
      await run.clean();
      const reason = redact(error.message).split('\n')[0];
      run.note(`Recording stopped: ${reason}`);
      await failureScene(film, notes, new Error(reason));
      process.exitCode = 1;
    }

    await film.export(order, succeeded ? short : [], docs);
    if (succeeded) {
      const published = join(docs, 'demo_evidence');
      await mkdir(join(published, 'evidence'), { recursive: true });
      await copyFile(join(run.keeperData, evidenceFile), join(published, evidenceFile));
    }
    run.note(succeeded ? 'Video complete.' : 'Partial footage exported.');
  } finally {
    await browser.close();
    await run.clean();
    // The application owns its temporary fixture wallets. The recorder never reads or copies them.
    await Promise.all([1, 2].map((attempt) => rm(join(work, `scenario-${attempt}`), { recursive: true, force: true })));
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

main().catch((error) => {
  console.error(redact(error.message));
  process.exitCode = 1;
});
