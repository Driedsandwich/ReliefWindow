import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { narrate } from './narration.mjs';

export const exec = promisify(execFile);
export const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
export const ffprobe = process.env.FFPROBE ?? 'ffprobe';
const frame = { width: 1920, height: 1080 };
const fps = 25;
const encode = ['-an', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast',
  '-crf', '19', '-maxrate', '2000k', '-bufsize', '4000k', '-threads', '2', '-bf', '0'];

export async function checkVideoTools() {
  await Promise.all([exec(ffmpeg, ['-version']), exec(ffprobe, ['-version'])]);
}

export function redact(value) {
  return String(value)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/(\b[\w-]*(?:seed|private[_ -]?key|passphrase|mnemonic|secret)[\w-]*["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,}]+)/gi, '$1[masked]')
    .replace(/\bs[1-9A-HJ-NP-Za-km-z]{15,35}\b/g, '[masked seed]')
    .replace(/(?:\/home\/|\/Users\/)[^/\s"'<>]+/g, '[local home]')
    .replace(/\b(?:[A-Za-z]:\\Users\\)[^\\\s"'<>]+/g, '[local home]');
}

function addCaption({ caption, color }) {
  document.querySelector('#film-caption')?.remove();
  const band = document.createElement('div');
  band.id = 'film-caption';
  Object.assign(band.style, {
    position: 'fixed', inset: 'auto 0 0', height: '148px', padding: '12px 64px',
    zIndex: '2147483646', pointerEvents: 'none', display: 'grid', placeItems: 'center',
    background: '#071521', borderTop: '2px solid #42637c', color: '#fff',
    font: '650 56px/1.08 system-ui,sans-serif', textAlign: 'center', whiteSpace: 'pre',
  });
  const copy = document.createElement('span');
  copy.textContent = caption;
  band.append(copy);
  document.documentElement.append(band);
  if (copy.getBoundingClientRect().width > 1792 || caption.split('\n').length > 2) {
    throw new Error('A caption exceeds the two-line safe area.');
  }
  let marker = document.querySelector('#film-marker');
  if (!marker) {
    marker = document.createElement('div');
    marker.id = 'film-marker';
    Object.assign(marker.style, {
      position: 'fixed', left: '0', bottom: '0', width: '24px', height: '24px',
      zIndex: '2147483647', pointerEvents: 'none',
    });
    document.documentElement.append(marker);
  }
  marker.style.backgroundColor = `rgb(${color.join(',')})`;
}

function markerFrames(frames, color, id) {
  const count = frames.length / 3;
  const matches = (index) => color.every((value, channel) =>
    Math.abs(value - frames[index * 3 + channel]) < 24);
  let start = 0;
  while (start < count && !(matches(start) && matches(start + 1) && matches(start + 2))) start++;
  let end = start;
  while (end < count && matches(end)) end++;
  if (end - start < 10) throw new Error(`Recorded caption marker is missing for ${id}.`);
  return { start: start + 1, end: end - 1 };
}

export const timecode = (seconds) => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23);

export class Film {
  constructor(browser, work, note) {
    this.browser = browser;
    this.work = work;
    this.note = note;
    this.takes = [];
    this.shots = new Map();
  }

  async take() {
    const context = await this.browser.newContext({
      viewport: frame, recordVideo: { dir: this.work, size: frame }, reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const take = { context, page, video: page.video(), markers: 0 };
    this.takes.push(take);
    return take;
  }

  async shot(take, id, { seconds, caption, voice }, { hold = 1.25, action } = {}) {
    if (this.shots.has(id)) throw new Error(`Duplicate video cue ${id}.`);
    const index = take.markers++;
    const color = [index % 4, Math.floor(index / 4) % 4, Math.floor(index / 16)].map((digit) => 48 + digit * 56);
    await take.page.evaluate(addCaption, { caption, color });
    const start = performance.now();
    await sleep(320);
    if (action) await action(take.page);
    await sleep(Math.max(200, hold * 1000 - (performance.now() - start)));
    await take.page.locator('#film-marker').evaluate((marker) => { marker.style.backgroundColor = '#000'; });
    this.shots.set(id, { take, id, seconds, caption, voice, color });
  }

  async finish(take) {
    if (take.file) return;
    await sleep(250);
    await take.context.close();
    take.file = await take.video.path();
  }

  async export(order, short, docs) {
    await Promise.all(this.takes.map((take) => this.finish(take)));
    const clips = order.map((id) => this.shots.get(id)).filter(Boolean);
    if (!clips.length) throw new Error('No captured footage was available.');
    for (const take of new Set(clips.map(({ take }) => take))) {
      const { stdout } = await exec(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-threads', '2', '-i', take.file, '-an', '-filter_threads', '1',
        '-vf', 'fps=25,crop=8:8:8:1064,scale=1:1:flags=area', '-pix_fmt', 'rgb24',
        '-f', 'rawvideo', 'pipe:1',
      ], { encoding: 'buffer' });
      take.frames = stdout;
    }
    for (let i = 0; i < clips.length; i += 2) {
      await Promise.all(clips.slice(i, i + 2).map((shot) => this.extract(shot)));
    }

    const cuts = [{ name: 'demo', clips }];
    if (short.length && short.every(({ id }) => this.shots.has(id))) {
      const excerpts = [];
      for (const { id, seconds, offset = 0, voice } of short) {
        const shot = this.shots.get(id);
        if (offset + seconds > shot.seconds) throw new Error(`Short cut exceeds the scene ${id}.`);
        const file = join(this.work, `short-${id}.mp4`);
        await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2',
          '-ss', String(offset), '-i', shot.file, '-frames:v', String(seconds * fps), ...encode, file]);
        excerpts.push({ ...shot, file, seconds, voice: voice ?? shot.voice });
      }
      cuts.push({ name: 'demo_60s', clips: excerpts });
    }

    const timings = await narrate(this.work, cuts);
    for (const cut of cuts) await this.join(cut, docs);
    await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(docs, 'demo.mp4'),
      '-frames:v', '1', join(docs, 'demo_poster.png')]);
    let start = 0;
    const captions = clips.map(({ caption, seconds }, i) => {
      const entry = `${i + 1}\n${timecode(start).replace('.', ',')} --> ${timecode(start + seconds).replace('.', ',')}\n${caption}\n`;
      start += seconds;
      return entry;
    });
    await Promise.all([
      writeFile(join(docs, 'demo_captions.srt'), captions.join('\n')),
      writeFile(join(docs, 'demo_narration.txt'), timings.demo.map(({ start, text }) => `${timecode(start)}  ${text}\n`).join('')),
    ]);
    for (const [name, cues] of Object.entries(timings)) {
      const gap = Math.min(...cues.map(({ end, sceneEnd }) => sceneEnd - end));
      this.note(`${name}: ${cues.length} Kokoro cues, minimum ${gap.toFixed(3)} s silence before scene end.`);
    }
  }

  async extract(shot) {
    const { take, color, seconds, id } = shot;
    const { start, end } = markerFrames(take.frames, color, id);
    const skip = Math.max(0, (start - fps) / fps);
    const skipped = Math.round(skip * fps);
    const speed = Math.min(1, (seconds - 0.24) * fps / (end - start));
    shot.file = join(this.work, `${id}.mp4`);
    await exec(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-ss', String(skip), '-i', take.file, '-filter_threads', '2',
      '-vf', `fps=${fps},trim=start_frame=${start - skipped}:end_frame=${end - skipped},` +
        `setpts=(PTS-STARTPTS)*${speed},fps=${fps},drawbox=x=0:y=1056:w=24:h=24:color=0x071521:t=fill,` +
        `tpad=stop_mode=clone:stop_duration=${seconds}`,
      '-frames:v', String(seconds * fps), ...encode, shot.file,
    ]);
  }

  async join({ name, clips }, docs) {
    const list = join(this.work, `${name}-concat.txt`);
    const wav = join(this.work, `${name}.wav`);
    const output = join(docs, `${name}.mp4`);
    await writeFile(list, clips.map(({ file }) => `file '${basename(file)}'\n`).join(''));
    const filter = 'loudnorm=I=-14:TP=-1.5:LRA=11';
    const { stderr } = await exec(ffmpeg, ['-hide_banner', '-i', wav, '-af', `${filter}:print_format=json`, '-f', 'null', '-']);
    const { input_i, input_tp, input_lra, input_thresh, target_offset } = JSON.parse(stderr.match(/\{[^{}]+\}/s)[0]);
    const normalize = `${filter}:measured_I=${input_i}:measured_TP=${input_tp}:measured_LRA=${input_lra}:` +
      `measured_thresh=${input_thresh}:offset=${target_offset}:linear=true`;
    await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', list, '-i', wav,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', normalize, '-ar', '48000',
      '-c:a', 'aac', '-b:a', '112k', '-movflags', '+faststart', output]);
    const { stdout } = await exec(ffprobe, [
      '-v', 'error', '-show_entries', 'stream=codec_name,width,height,r_frame_rate:format=duration,size', '-of', 'json', output,
    ]);
    const { streams: [v, a], format } = JSON.parse(stdout);
    const duration = Number(format.duration);
    const expected = clips.reduce((sum, { seconds }) => sum + seconds, 0);
    this.note(`${basename(output)}: ${v.codec_name} + ${a.codec_name}, ${v.width}x${v.height}, ${v.r_frame_rate} fps, ${duration.toFixed(2)} s, ${format.size} bytes.`);
    if (v.codec_name !== 'h264' || a.codec_name !== 'aac' || v.width !== frame.width || v.height !== frame.height ||
      Number(format.size) >= 100_000_000 || Math.abs(duration - expected) > 0.06) {
      throw new Error(`Export failed the format, size or duration checks for ${basename(output)}.`);
    }
  }
}

const terminalHTML = `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  *{box-sizing:border-box} html{color-scheme:dark;background:radial-gradient(ellipse at top right,#163850,#0a1d2c 57%,#071521);color:#edf8ff}
  body{width:1690px;margin:75px auto 0;font-family:system-ui,sans-serif}
  header{font-size:41px;font-weight:700;color:#a2d7f8;margin-bottom:16px}
  h1{font-size:66px;line-height:1.04;margin:0 0 32px;letter-spacing:-1.7px;text-wrap:balance}
  pre{padding:32px 40px;margin:0;min-height:114px;border:2px solid #42637c;border-radius:18px;background:#081620;
    font:500 40px/1.27 "DejaVu Sans Mono",monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  #prompt{color:#94dfff;font-weight:700} #status{color:#a8ebbd} #status.error{color:#ffbb9e}
  .headline{display:grid;align-content:center;height:790px}
  .headline h1{font-size:111px;line-height:1.04;max-width:1620px;margin:20px 0 0;letter-spacing:-5px}
  [hidden]{display:none}
</style><header>ReliefWindow · XRPL Testnet</header><h1></h1>
<pre><span id="prompt"></span><span id="output"></span><span id="status"></span></pre>`;

export async function terminal(take, heading, { prompt = '', lines = [], status = '', headline = false } = {}) {
  await take.page.setContent(terminalHTML);
  return updateTerminal(take, heading, { prompt, lines, status, headline });
}

export async function updateTerminal(take, heading, { prompt = '', lines = [], status = '', headline = false } = {}) {
  const count = await take.page.evaluate(({ heading, prompt, lines, status, headline }) => {
    document.body.classList.toggle('headline', headline);
    document.querySelector('h1').textContent = heading;
    document.querySelector('pre').hidden = headline;
    document.querySelector('#prompt').textContent = prompt ? `$ ${prompt}\n` : '';
    document.querySelector('#output').textContent = lines.length ? lines.join('\n') + (status ? '\n' : '') : '';
    const label = document.querySelector('#status');
    label.textContent = status;
    label.classList.toggle('error', /exit [1-9]|failed/i.test(status));
    if (headline) return 0;
    const box = document.querySelector('pre');
    if (box.getBoundingClientRect().bottom >= 920) throw new Error('Terminal exceeds the safe area.');
    const style = getComputedStyle(box);
    return Math.round((box.clientHeight - 64) / parseFloat(style.lineHeight));
  }, { heading: redact(heading), prompt: redact(prompt), lines: lines.map(redact), status: redact(status), headline });
  if (count > 18) throw new Error('Terminal exceeds 18 visible lines.');
  return count;
}
