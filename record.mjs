import puppeteer from 'puppeteer';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const HTML_FILE  = path.join(__dirname, 'explainer-doodle.html');
const FRAMES_DIR = path.join(__dirname, '_frames');
const OUT_VIDEO  = path.join(__dirname, 'contextmesh-explainer.mp4');

const W = 1280, H = 720;
const DURATION = 74_000; // ms

console.log('Launching browser…');
const browser = await puppeteer.launch({
  headless: 'shell',               // new headless mode — no DevTools overhead
  executablePath: 'C:\\Users\\srina\\.cache\\puppeteer\\chrome\\win64-148.0.7778.97\\chrome-win64\\chrome.exe',
  args: [
    `--window-size=${W},${H}`,
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--allow-file-access-from-files',
    '--disable-web-security',
    '--force-device-scale-factor=1',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
  ],
  defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
  protocolTimeout: 120_000,
});

const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });

// Inject CSS to guarantee white background even outside page bounds
await page.evaluateOnNewDocument(() => {
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.style.background = '#ffffff';
    document.body.style.background = '#ffffff';
  });
});

console.log(`Loading page…`);
await page.goto(`file:///${HTML_FILE.replace(/\\/g, '/')}`, { waitUntil: 'networkidle0' });

// Let fonts render and first animation frame settle
await new Promise(r => setTimeout(r, 1000));

// Verify background is white
const bg = await page.evaluate(() => window.getComputedStyle(document.body).background);
console.log('Body background:', bg);

// --- CDP Screencast capture ---
const client = await page.createCDPSession();
const frames = [];

await client.send('Page.startScreencast', {
  format: 'jpeg',
  quality: 93,
  maxWidth: W,
  maxHeight: H,
  everyNthFrame: 1,
});

client.on('Page.screencastFrame', async ev => {
  frames.push({ data: ev.data, ts: ev.metadata.timestamp });
  await client.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
  if (frames.length % 50 === 0) process.stdout.write(`\r  captured ${frames.length} frames…`);
});

console.log(`Recording for ${DURATION / 1000}s…`);
await new Promise(r => setTimeout(r, DURATION));

await client.send('Page.stopScreencast');
await browser.close();
process.stdout.write('\n');
console.log(`Total frames captured: ${frames.length}`);

// --- Save frames ---
if (fs.existsSync(FRAMES_DIR)) fs.rmSync(FRAMES_DIR, { recursive: true });
fs.mkdirSync(FRAMES_DIR);

// Write concat manifest with real timestamps for accurate frame pacing
const lines = [];
frames.forEach((f, i) => {
  const p = path.join(FRAMES_DIR, `f${String(i).padStart(6, '0')}.jpg`);
  fs.writeFileSync(p, Buffer.from(f.data, 'base64'));
  const dur = i < frames.length - 1
    ? Math.max(0.001, frames[i + 1].ts - f.ts).toFixed(6)
    : '0.040000';
  lines.push(`file '${p.replace(/\\/g, '/')}'`);
  lines.push(`duration ${dur}`);
});
// concat demuxer requires last entry twice (without duration)
lines.push(`file '${path.join(FRAMES_DIR, `f${String(frames.length-1).padStart(6,'0')}.jpg`).replace(/\\/g, '/')}'`);

const concatFile = path.join(__dirname, '_concat.txt');
fs.writeFileSync(concatFile, lines.join('\n'));

// --- QA: inspect first and middle frame dimensions ---
const firstFramePath = path.join(FRAMES_DIR, 'f000000.jpg');
const stats = fs.statSync(firstFramePath);
console.log(`First frame size: ${(stats.size/1024).toFixed(1)} KB`);

// --- Encode with ffmpeg ---
// Use concat demuxer for variable-rate input → output at constant 25fps
console.log('Encoding MP4…');
execSync(
  `ffmpeg -y -f concat -safe 0 -i "${concatFile}" ` +
  `-vf "scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:white,setsar=1,format=yuv420p" ` +
  `-c:v libx264 -preset slow -crf 18 -r 25 -movflags +faststart ` +
  `"${OUT_VIDEO}"`,
  { stdio: 'inherit' }
);

fs.rmSync(FRAMES_DIR, { recursive: true });
fs.rmSync(concatFile);

console.log('\n✅  Video saved to:', OUT_VIDEO);
console.log('  Verifying…');
const verify = execSync(`ffprobe -v quiet -show_entries stream=width,height,duration,r_frame_rate -of default=noprint_wrappers=1 "${OUT_VIDEO}"`).toString();
console.log(verify);
