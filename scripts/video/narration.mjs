import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./narration.py', import.meta.url));
const models = process.env.KOKORO_MODEL_DIR ?? fileURLToPath(new URL('./.work/kokoro/', import.meta.url));
const python = process.env.KOKORO_PYTHON ?? 'python3';

export async function checkNarrator() {
  await exec(python, [script, '--check', models]);
}

export async function narrate(work, cuts) {
  const plan = join(work, 'narration-plan.json');
  await writeFile(plan, JSON.stringify(Object.fromEntries(cuts.map(({ name, clips }) =>
    [name, clips.map(({ id, seconds, voice }) => ({ id, seconds, text: voice }))]))));
  await exec(python, [script, models, plan], { timeout: 600_000 });
  return JSON.parse(await readFile(join(work, 'narration-timing.json'), 'utf8'));
}
