import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { redact } from './capture.mjs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const appEnv = { ...process.env, CURRENCY_MODE: 'B', WEATHER_HOST: '127.0.0.1', WEATHER_PORT: '0' };
for (const key of ['RELIEF_DATA_DIR', 'RELIEF_PRIVATE_DIR', 'RELIEF_STATE_DIR', 'REPORT_FILE', 'WEATHER_VENDOR_ORIGIN', 'UI_ORIGIN']) {
  delete appEnv[key];
}

export async function readJSON(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

export class Run {
  constructor(root, data, log) {
    this.root = root;
    this.data = data;
    this.log = log;
    this.issues = [];
    this.running = new Set();
    this.writes = Promise.resolve();
  }

  note(line) {
    const safe = redact(line);
    console.log(safe);
    this.writes = this.writes.then(() => appendFile(this.log, safe + '\n'));
  }

  issue(line) {
    const safe = redact(line);
    this.issues.push(safe);
    this.note(safe);
  }

  launch(args, data = this.data, extra = {}) {
    const prompt = ['npm', ...args].join(' ');
    this.note(`$ ${prompt}`);
    const child = spawn(npm, args, {
      cwd: this.root, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...appEnv, RELIEF_DATA_DIR: data, RELIEF_PRIVATE_DIR: join(data, '.relief'), ...extra },
    });
    const result = { child, prompt, output: '', code: undefined };
    this.running.add(result);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      let line = '';
      stream.on('data', (chunk) => {
        const pieces = (line + chunk).split('\n');
        line = pieces.pop();
        for (const piece of pieces) {
          result.output += redact(piece) + '\n';
          this.note(piece);
        }
      });
      stream.on('end', () => {
        if (!line) return;
        result.output += redact(line) + '\n';
        this.note(line);
      });
    }
    result.done = new Promise((resolve) => {
      child.once('error', (error) => {
        result.output += redact(error.message);
        this.note(error.message);
      });
      child.once('close', (code, signal) => {
        result.code = code ?? (signal === 'SIGTERM' ? 143 : 1);
        this.running.delete(result);
        this.note(`[${prompt}] exit ${result.code}`);
        resolve(result);
      });
    });
    return result;
  }

  async stop(job, grace = 6000) {
    if (job.code !== undefined) return job.done;
    const signal = (name) => {
      try {
        if (process.platform === 'win32') job.child.kill(name);
        else process.kill(-job.child.pid, name);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    };
    signal('SIGTERM');
    const timer = setTimeout(() => signal('SIGKILL'), grace);
    try { return await job.done; } finally { clearTimeout(timer); }
  }

  async clean() {
    await Promise.all([...this.running].map((job) => this.stop(job)));
    await this.writes;
  }

  async api() {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const job = this.launch(['run', 'api'], this.data, { API_HOST: '127.0.0.1', API_PORT: String(port) });
    const until = Date.now() + 28000;
    while (Date.now() < until && job.code === undefined) {
      if (await healthy(origin)) return { origin, job };
      await sleep(350);
    }
    await this.stop(job);
    return { job };
  }

  async outage(api) {
    if (!api?.origin) return undefined;
    await this.stop(api.job);
    const observed = await fetch(api.origin + '/health', { signal: AbortSignal.timeout(2500) })
      .then((response) => `HTTP ${response.status}`, (error) => error.cause?.code ?? error.name);
    const line = `GET ${api.origin}/health → ${observed}`;
    this.note(line);
    if (observed !== 'ECONNREFUSED') this.issue('Could not confirm an offline API with a refused connection.');
    return line;
  }

  async reuse() {
    const report = await readJSON(join(this.data, 'demo_report.json'));
    const age = Date.now() - Date.parse(report.completedAt);
    if (!Number.isFinite(age) || age < -1000 || age > 5 * 60_000 || report.networkID !== 1 || report.mode !== 'B') {
      throw new Error('Reuse requires a Mode B Testnet run completed within the past five minutes.');
    }
    const output = redact(await readFile(join(this.data, 'demo.log'), 'utf8'));
    this.note('Reused freshly captured Mode B Testnet command output.');
    this.note(output.trim());
    return { prompt: 'npm run demo -- --leave-expiring 120', code: report.status === 'complete' ? 0 : 1, output };
  }
}

export async function tamperCopy(evidence, work) {
  const copy = structuredClone(evidence);
  const { reading } = copy.cards[0].inputs[0];
  const original = reading.value;
  reading.value += original < 100 ? 1 : -1;
  const data = join(work, 'tampered');
  await mkdir(join(data, 'evidence'), { recursive: true });
  await writeFile(join(data, 'evidence', 'tokyo.json'), JSON.stringify(copy, null, 2) + '\n');
  return { data, change: `${reading.cellId ?? copy.cards[0].cellId} / ${reading.source}: reading.value ${original} → ${reading.value}` };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function healthy(origin) {
  try {
    const response = await fetch(origin + '/health', { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}
