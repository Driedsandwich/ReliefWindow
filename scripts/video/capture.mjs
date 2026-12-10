import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const dimensions = { width: 1920, height: 1080 };
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
const ffprobe = process.env.FFPROBE ?? 'ffprobe';

export async function checkVideoTools() {
  await Promise.all([exec(ffmpeg, ['-version']), exec(ffprobe, ['-version'])]);
}

export function redact(value) {
  return String(value)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/(\b[\w-]*(?:seed|private[_ -]?key|passphrase|mnemonic|secret)[\w-]*["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,}]+)/gi, '$1[masked]')
    .replace(/\bs[1-9A-HJ-NP-Za-km-z]{15,35}\b/g, '[masked seed]');
}

function addCaption({ text, markerColor }) {
  let caption = document.querySelector('#relief-video-caption');
  if (!caption) {
    caption = document.createElement('div');
    caption.id = 'relief-video-caption';
    Object.assign(caption.style, {
      position: 'fixed', inset: 'auto 7% 34px', margin: '0 auto', width: 'fit-content',
      maxWidth: '86vw', zIndex: '2147483647', pointerEvents: 'none', padding: '16px 30px',
      border: '1px solid #57778e', borderRadius: '12px', background: '#071521',
      boxShadow: '0 6px 26px #0008', color: 'white', textAlign: 'center',
      font: '700 38px/1.22 system-ui, sans-serif', boxSizing: 'border-box',
    });
    document.documentElement.append(caption);
  }
  caption.textContent = text;
  let marker = document.querySelector('#relief-video-marker');
  if (!marker) {
    marker = document.createElement('div');
    marker.id = 'relief-video-marker';
    Object.assign(marker.style, {
      position: 'fixed', left: '0', bottom: '0', width: '16px', height: '16px',
      zIndex: '2147483647', pointerEvents: 'none',
    });
    document.documentElement.append(marker);
  }
  marker.style.backgroundColor = `rgb(${markerColor.join(',')})`;
}

function markEnd() {
  document.querySelector('#relief-video-marker').style.backgroundColor = '#000000';
}

function colorFor(index) {
  return [index % 4, Math.floor(index / 4) % 4, Math.floor(index / 16)].map((digit) => 40 + digit * 55);
}

function markerFrames(frames, color, id) {
  const matches = (index) => color.every((value, channel) =>
    Math.abs(value - frames[index * 3 + channel]) < 26);
  const count = frames.length / 3;
  let start = 0;
  while (start < count && !(matches(start) && matches(start + 1) && matches(start + 2))) start++;
  let end = start;
  while (end < count && matches(end)) end++;
  if (end - start < 10) throw new Error(`Recorded caption marker is missing for ${id}.`);
  return { start, end };
}

export class Film {
  constructor(browser, work) {
    this.browser = browser;
    this.work = work;
    this.takes = [];
    this.shots = new Map();
  }

  async take() {
    const context = await this.browser.newContext({
      viewport: dimensions, recordVideo: { dir: this.work, size: dimensions }, reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const take = { context, page, video: page.video(), nextMarker: 0 };
    this.takes.push(take);
    return take;
  }

  async shot(take, id, seconds, caption, { hold = 1.7, action } = {}) {
    if (this.shots.has(id)) throw new Error(`Duplicate video cue ${id}`);
    const color = colorFor(take.nextMarker++);
    await take.page.evaluate(addCaption, { text: caption, markerColor: color });
    await sleep(280);
    const start = performance.now();
    if (action) await action(take.page);
    await sleep(Math.max(250, hold * 1000 - (performance.now() - start)));
    await take.page.evaluate(markEnd);
    this.shots.set(id, { take, id, seconds, caption, color });
  }

  async finish(take) {
    if (take.file) return;
    // Keep the last composed frame available even if the page has become static.
    await sleep(320);
    await take.context.close();
    take.file = await take.video.path();
  }

  async export(order, short, docs) {
    await Promise.all(this.takes.map((take) => this.finish(take)));
    const clips = order.map((id) => {
      const shot = this.shots.get(id);
      if (!shot) throw new Error(`Missing video cue ${id}`);
      return shot;
    });
    for (const take of new Set(clips.map(({ take }) => take))) {
      const { stdout } = await exec(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-i', take.file, '-an', '-filter_threads', '1',
        '-vf', 'fps=25,crop=8:8:4:1068,scale=1:1:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1',
      ], { encoding: 'buffer' });
      take.frames = stdout;
    }
    for (let i = 0; i < clips.length; i += 2) {
      await Promise.all(clips.slice(i, i + 2).map(async (shot) => {
        const { take, color, seconds, id } = shot;
        const marker = markerFrames(take.frames, color, id);
        const start = marker.start + 1;
        const end = Math.min(marker.end - 1, start + seconds * 25);
        shot.file = join(this.work, `${id}.mp4`);
        await exec(ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-y', '-i', take.file, '-an', '-filter_threads', '2', '-vf',
          `fps=25,trim=start_frame=${start}:end_frame=${end},setpts=PTS-STARTPTS,` +
            `drawbox=x=0:y=1064:w=16:h=16:color=0x071521:t=fill,tpad=stop_mode=clone:stop_duration=${seconds}`,
          '-frames:v', String(seconds * 25), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast',
          '-crf', '20', '-maxrate', '1500k', '-bufsize', '3000k', '-threads', '2', '-bf', '0', shot.file,
        ]);
      }));
    }
    await mkdir(docs, { recursive: true });
    await this.join(clips.map(({ id }) => ({ id })), join(docs, 'demo.mp4'));

    let start = 0;
    const cues = clips.map(({ seconds, caption }) => {
      const cue = { start: timecode(start), end: timecode(start + seconds), caption };
      start += seconds;
      return cue;
    });
    await Promise.all([
      writeFile(join(docs, 'demo_captions.srt'), cues.map((cue, i) =>
        `${i + 1}\n${cue.start} --> ${cue.end}\n${cue.caption}\n`).join('\n')),
      writeFile(join(docs, 'demo_narration.txt'), cues.map(({ start, caption }) =>
        `${start.replace(',', '.')}  ${caption}\n`).join('')),
    ]);
    try {
      await this.join(short, join(docs, 'demo_60s.mp4'));
    } catch (error) {
      return error;
    }
  }

  async join(clips, output) {
    const list = join(this.work, 'concat.txt');
    await writeFile(list, clips.map(({ id, duration }) =>
      `file '${id}.mp4'\n${duration ? `outpoint ${duration}\n` : ''}`).join(''));
    await exec(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', list,
      '-c', 'copy', '-movflags', '+faststart', output,
    ]);
    const { stdout } = await exec(ffprobe, [
      '-v', 'error', '-show_entries', 'stream=codec_name,width,height,r_frame_rate:format=duration,size', '-of', 'json', output,
    ]);
    const { streams: [video], format } = JSON.parse(stdout);
    const [numerator, denominator] = video.r_frame_rate.split('/').map(Number);
    const duration = Number(format.duration);
    const expected = clips.reduce((sum, { id, duration }) => sum + (duration ?? this.shots.get(id).seconds), 0);
    console.log(`${output}: ${video.codec_name}, ${video.width}x${video.height}, ${video.r_frame_rate} fps, ${duration.toFixed(2)} seconds, ${format.size} bytes`);
    if (video.codec_name !== 'h264' || video.width !== 1920 || video.height !== 1080 ||
      numerator / denominator > 30 || Number(format.size) > 60_000_000 || Math.abs(duration - expected) > 0.06) {
      throw new Error(`Export did not meet the requested video limits: ${output}`);
    }
  }
}

function timecode(seconds) {
  return new Date(seconds * 1000).toISOString().slice(11, 23).replace('.', ',');
}

const terminalHTML = `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  *{box-sizing:border-box} html{color-scheme:dark;background:#071521;color:#e7f2fb}
  body{margin:96px auto 0;width:1580px;font-family:system-ui,sans-serif}
  h1{font-size:58px;margin:0 0 30px;letter-spacing:-1px}
  main{border:1px solid #3b6179;border-radius:20px;overflow:hidden;background:#101f2e}
  header{padding:19px 42px;background:#193449;color:#a9d7fb;font-weight:650;font-size:25px}
  pre{padding:30px 42px 36px;margin:0;font:500 27px/1.43 ui-monospace,monospace;white-space:pre-wrap;
    overflow-wrap:anywhere;max-height:650px;overflow:hidden}
  #prompt{color:#93e0fb;font-weight:700} #status{color:#add7af} #status.error{color:#ffba9e}
</style><h1></h1><main><header>ReliefWindow · XRPL Testnet</header>
<pre><span id="prompt"></span><br><span id="output"></span><span id="status"></span></pre></main>`;

export async function terminal(take, heading, prompt, output = '', status = '') {
  await take.page.setContent(terminalHTML);
  await take.page.evaluate(({ heading, prompt, output, status }) => {
    document.querySelector('h1').textContent = heading;
    document.querySelector('#prompt').textContent = prompt ? `$ ${prompt}` : '';
    document.querySelector('#output').textContent = output && `${output.trim()}\n`;
    const label = document.querySelector('#status');
    label.textContent = status;
    label.classList.toggle('error', /exit [1-9]|unavailable/i.test(status));
  }, { heading, prompt: redact(prompt), output: redact(output), status: redact(status) });
}

export async function highlight(page, selector) {
  await page.evaluate((selector) => {
    document.querySelectorAll('[data-film-focus]').forEach((element) => element.removeAttribute('data-film-focus'));
    if (!document.querySelector('#relief-video-focus')) {
      const style = document.createElement('style');
      style.id = 'relief-video-focus';
      style.textContent = '[data-film-focus]{outline:4px solid #227bd3!important;outline-offset:5px;border-radius:8px;scroll-margin:36px}';
      document.head.append(style);
    }
    const element = document.querySelector(selector);
    element?.setAttribute('data-film-focus', '');
    if (element) element.scrollIntoView({ block: 'center', behavior: 'instant' });
    else window.scrollTo(0, 0);
  }, selector);
}
