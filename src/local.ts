import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ReliefError } from './ledger.ts';

export class RunBusy extends ReliefError {}

export function lockRun(privateRoot: string) {
  mkdirSync(privateRoot, { recursive: true, mode: 0o700 });
  const path = join(privateRoot, 'active.lock');
  let fd: number;
  try {
    fd = openSync(path, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new RunBusy('Another demo or attack is running.');
    throw error;
  }
  return () => {
    closeSync(fd);
    unlinkSync(path);
  };
}

export function writeJSON(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  renameSync(temporary, path);
}
