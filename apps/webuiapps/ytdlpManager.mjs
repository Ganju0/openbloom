/**
 * Self-managed yt-dlp helper for YouTube / video search, instant 1080p stream proxying,
 * and a persistent full-video library with live download progress.
 *
 * Binary resolution order:
 *  1. <OPENROOM_DATA_DIR>/bin/yt-dlp (auto-downloaded on first use if missing)
 *  2. yt-dlp on PATH
 */

import fs from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { getRootDataDir } from './dataStore.mjs';

const execFileAsync = promisify(execFile);

const MAX_CACHE_BYTES = 250 * 1024 * 1024; // 250 MB LRU cap for legacy clip cache
const STREAM_TTL_MS = 3 * 60 * 60 * 1000; // Re-resolve direct upstream URLs after 3 hours

let downloadInFlight = null;

/** token -> { sourceUrl, title, duration, videoUrl, audioUrl, headers, mime, resolvedAt } */
const streamRegistry = new Map();

/** id -> { id, sourceUrl, title, status, percent, stage, speed, eta, url, error, updatedAt } */
const activeDownloads = new Map();

function getBinPath() {
  const name = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  return join(getRootDataDir(), 'bin', name);
}

function getCacheDir() {
  return join(getRootDataDir(), 'cache', 'yt');
}

function getLibraryDir(userDir) {
  return join(userDir || getRootDataDir(), 'videos');
}

function getReleaseUrl() {
  if (process.platform === 'darwin') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos';
  }
  if (process.platform === 'win32') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
  }
  if (process.arch === 'arm64') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64';
  }
  return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
}

export function findYtDlp() {
  const localBin = getBinPath();
  if (fs.existsSync(localBin)) {
    try {
      fs.accessSync(localBin, fs.constants.X_OK);
      return localBin;
    } catch {
      try {
        fs.chmodSync(localBin, 0o755);
        return localBin;
      } catch {
        // fall through
      }
    }
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(cmd, ['yt-dlp'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split(/\r?\n/)[0]
      ?.trim();
    if (found && fs.existsSync(found)) return found;
  } catch {
    // not on PATH
  }
  return null;
}

function findFfmpeg() {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(cmd, ['ffmpeg'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split(/\r?\n/)[0]
      ?.trim();
    if (found && fs.existsSync(found)) return found;
  } catch {
    // not on PATH
  }
  return null;
}

export function getYtDlpStatus() {
  const bin = findYtDlp();
  return {
    installed: Boolean(bin),
    path: bin,
    ffmpegInstalled: Boolean(findFfmpeg()),
    localBinPath: getBinPath(),
    platform: `${process.platform}-${process.arch}`,
  };
}

export async function ensureYtDlp() {
  const existing = findYtDlp();
  if (existing) return existing;

  if (downloadInFlight) return downloadInFlight;
  downloadInFlight = (async () => {
    const binPath = getBinPath();
    fs.mkdirSync(join(getRootDataDir(), 'bin'), { recursive: true });
    const url = getReleaseUrl();
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Failed to download yt-dlp (${res.status}) from ${url}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100_000) {
      throw new Error('Downloaded yt-dlp binary looks incomplete');
    }
    const tmp = `${binPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, buf);
    if (process.platform !== 'win32') {
      fs.chmodSync(tmp, 0o755);
    }
    fs.renameSync(tmp, binPath);
    return binPath;
  })();

  try {
    return await downloadInFlight;
  } finally {
    downloadInFlight = null;
  }
}

export function isSafePublicVideoUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function cookieArgs() {
  const cookies = process.env.YT_DLP_COOKIES?.trim();
  return cookies && fs.existsSync(cookies) ? ['--cookies', cookies] : [];
}

function urlHash(cleanUrl) {
  return createHash('sha256').update(cleanUrl).digest('hex').slice(0, 16);
}

export async function searchVideos(query, limit = 5) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return [];
  const count = Math.max(1, Math.min(10, Number(limit) || 5));
  const bin = await ensureYtDlp();
  const args = [
    '--flat-playlist',
    '--dump-json',
    '--no-warnings',
    '--skip-download',
    ...cookieArgs(),
    `ytsearch${count}:${cleanQuery}`,
  ];
  const { stdout } = await execFileAsync(bin, args, {
    timeout: 25_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const items = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      const id = String(obj.id || '');
      const url =
        typeof obj.webpage_url === 'string' && obj.webpage_url
          ? obj.webpage_url
          : typeof obj.url === 'string' && obj.url.startsWith('http')
            ? obj.url
            : id
              ? `https://www.youtube.com/watch?v=${id}`
              : '';
      if (!url) continue;
      items.push({
        id,
        title: String(obj.title || 'Untitled'),
        channel: String(obj.channel || obj.uploader || ''),
        duration: typeof obj.duration === 'number' ? Math.round(obj.duration) : null,
        url,
      });
    } catch {
      // skip malformed line
    }
  }
  return items;
}

/**
 * Resolve a public video URL into an instant 1080p stream proxy endpoint (`/api/yt/stream/<token>.mp4`).
 * If the video already exists in the user's persistent Video Library, returns that local file immediately.
 */
export async function resolveVideoStream(rawUrl, userDir = null, onProgress = null) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!isSafePublicVideoUrl(cleanUrl)) {
    throw new Error('Only public http/https video URLs are allowed.');
  }

  // Fast path: already saved in user's Video Library!
  const id = urlHash(cleanUrl);
  const libExisting = findLibraryVideoById(id, userDir);
  if (libExisting) {
    onProgress?.({ stage: 'library', percent: 100, title: libExisting.title });
    return {
      id,
      title: libExisting.title,
      duration: libExisting.duration,
      url: libExisting.url,
      mode: 'library',
      cached: true,
    };
  }

  // Fast path: recently resolved stream token still fresh
  const cachedEntry = streamRegistry.get(id);
  if (cachedEntry && Date.now() - cachedEntry.resolvedAt < STREAM_TTL_MS) {
    onProgress?.({ stage: 'ready', percent: 100, title: cachedEntry.title });
    return {
      id,
      title: cachedEntry.title,
      duration: cachedEntry.duration,
      url: `/api/yt/stream/${id}.mp4`,
      mode: 'stream',
      cached: true,
    };
  }

  onProgress?.({ stage: 'resolving', percent: 15, title: '' });
  const bin = await ensureYtDlp();
  const hasFfmpeg = Boolean(findFfmpeg());
  const formatSelector = hasFfmpeg
    ? 'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080][vcodec^=avc]+bestaudio/best[height<=1080][ext=mp4]/best[height<=1080]/best'
    : 'best[height<=1080][ext=mp4]/best[height<=1080]/best';

  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      bin,
      [
        '--no-playlist',
        '--no-warnings',
        '--dump-single-json',
        '--skip-download',
        '-f',
        formatSelector,
        ...cookieArgs(),
        cleanUrl,
      ],
      { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
    ));
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err ? String(err.stderr || '').trim() : '';
    const detail = stderr
      ? stderr.split(/\r?\n/).slice(-3).join(' | ')
      : err instanceof Error
        ? err.message
        : String(err);
    throw new Error(`yt-dlp resolve failed: ${detail.slice(0, 260)}`);
  }

  const info = JSON.parse(stdout);
  const title = String(info.title || 'Untitled');
  const duration = typeof info.duration === 'number' ? Math.round(info.duration) : null;

  let videoUrl = '';
  let audioUrl = '';
  let headers = info.http_headers || {};
  let mime = 'video/mp4';

  if (Array.isArray(info.requested_formats) && info.requested_formats.length > 0) {
    const vFmt = info.requested_formats.find((f) => f.vcodec && f.vcodec !== 'none') || info.requested_formats[0];
    const aFmt = info.requested_formats.find((f) => f.acodec && f.acodec !== 'none' && f !== vFmt);
    videoUrl = String(vFmt?.url || '');
    audioUrl = String(aFmt?.url || '');
    headers = vFmt?.http_headers || headers;
    if (vFmt?.ext === 'webm' && !hasFfmpeg) mime = 'video/webm';
  } else if (typeof info.url === 'string' && info.url) {
    videoUrl = info.url;
    if (info.ext === 'webm') mime = 'video/webm';
  }

  if (!videoUrl) {
    throw new Error('Could not resolve a playable stream URL for this video.');
  }

  streamRegistry.set(id, {
    id,
    sourceUrl: cleanUrl,
    title,
    duration,
    videoUrl,
    audioUrl,
    headers,
    mime,
    resolvedAt: Date.now(),
  });

  onProgress?.({ stage: 'ready', percent: 100, title });
  return {
    id,
    title,
    duration,
    url: `/api/yt/stream/${id}.mp4`,
    mode: 'stream',
    cached: false,
  };
}

function buildFfmpegHeaderArg(headers) {
  if (!headers || typeof headers !== 'object') return null;
  const lines = [];
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v !== 'string') continue;
    const lower = k.toLowerCase();
    if (lower === 'user-agent' || lower === 'referer' || lower === 'cookie' || lower === 'origin') {
      lines.push(`${k}: ${v}`);
    }
  }
  return lines.length > 0 ? `${lines.join('\r\n')}\r\n` : null;
}

/**
 * Stream a resolved token to an HTTP response.
 * - Single muxed stream: direct HTTP Range proxy (instant seek & loop).
 * - Separate 1080p video + audio streams: zero-reencode `ffmpeg -c copy` fragmented MP4 pipe.
 */
export async function streamResolvedVideo(tokenFileName, req, res) {
  const m = /^([a-f0-9]{16})\.(mp4|webm)$/.exec(tokenFileName || '');
  if (!m) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Stream not found' }));
    return;
  }
  const id = m[1];
  let entry = streamRegistry.get(id);
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Stream expired or not found' }));
    return;
  }
  if (Date.now() - entry.resolvedAt >= STREAM_TTL_MS && entry.sourceUrl) {
    try {
      await resolveVideoStream(entry.sourceUrl);
      entry = streamRegistry.get(id) || entry;
    } catch {
      // keep existing entry as best effort
    }
  }

  // Case 1: Dual 1080p DASH streams -> zero-reencode fragmented MP4 mux via ffmpeg
  const ffmpegBin = entry.audioUrl ? findFfmpeg() : null;
  if (entry.audioUrl && ffmpegBin) {
    const headerArg = buildFfmpegHeaderArg(entry.headers);
    const ffArgs = [
      '-loglevel',
      'error',
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '5',
      ...(headerArg ? ['-headers', headerArg] : []),
      '-i',
      entry.videoUrl,
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '5',
      ...(headerArg ? ['-headers', headerArg] : []),
      '-i',
      entry.audioUrl,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c',
      'copy',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1',
    ];

    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store',
    });

    const child = spawn(ffmpegBin, ffArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    const killChild = () => {
      if (!child.killed) {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    };
    res.on('close', killChild);
    req.on('aborted', killChild);
    child.stdout.pipe(res);
    child.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    child.on('close', () => {
      if (!res.writableEnded) res.end();
    });
    return;
  }

  // Case 2: Single progressive stream -> direct HTTP Range proxy
  const upstreamHeaders = {};
  for (const [k, v] of Object.entries(entry.headers || {})) {
    if (typeof v === 'string') upstreamHeaders[k] = v;
  }
  if (typeof req.headers.range === 'string') {
    upstreamHeaders.Range = req.headers.range;
  }

  const controller = new AbortController();
  const abortUpstream = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortUpstream);

  try {
    const upstream = await fetch(entry.videoUrl, {
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: controller.signal,
    });
    const respHeaders = {
      'Content-Type': upstream.headers.get('content-type') || entry.mime || 'video/mp4',
      'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
      'Cache-Control': 'no-store',
    };
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) respHeaders['Content-Length'] = contentLength;
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) respHeaders['Content-Range'] = contentRange;

    res.writeHead(upstream.status, respHeaders);
    if (!upstream.body) {
      res.end();
      return;
    }
    const reader = upstream.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || res.destroyed || res.writableEnded) break;
        res.write(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      if (!res.writableEnded) res.end();
    }
  } catch {
    if (!res.headersSent && !res.writableEnded) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upstream video stream interrupted' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    res.off('close', abortUpstream);
  }
}

// ---------------------------------------------------------------------------
// Persistent Full-Video Library (<userDataDir>/videos/) with live progress
// ---------------------------------------------------------------------------

function cleanupPartialFiles(dir, id) {
  try {
    for (const f of fs.readdirSync(dir)) {
      if (f.startsWith(`${id}.`) && (f.endsWith('.part') || /\.f\d+\./.test(f) || f.endsWith('.ytdl'))) {
        try {
          fs.unlinkSync(join(dir, f));
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

function findLibraryVideoById(id, userDir) {
  const dir = getLibraryDir(userDir);
  if (!fs.existsSync(dir)) return null;
  const mediaFile = fs
    .readdirSync(dir)
    .find((f) => f.startsWith(`${id}.`) && /\.(mp4|webm|mkv)$/.test(f) && !/\.f\d+\./.test(f));
  if (!mediaFile) return null;
  const fullPath = join(dir, mediaFile);
  const stat = fs.statSync(fullPath);
  if (stat.size <= 0) return null;
  let meta = {};
  const metaPath = join(dir, `${id}.json`);
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    } catch {
      // ignore
    }
  }
  return {
    id,
    fileName: mediaFile,
    title: String(meta.title || mediaFile),
    sourceUrl: String(meta.sourceUrl || ''),
    duration: typeof meta.duration === 'number' ? meta.duration : null,
    sizeBytes: stat.size,
    createdAt: Number(meta.createdAt || stat.mtimeMs),
    url: `/api/yt/library/media/${encodeURIComponent(mediaFile)}`,
  };
}

export function listLibraryVideos(userDir) {
  const dir = getLibraryDir(userDir);
  if (!fs.existsSync(dir)) return [];
  const seen = new Set();
  const items = [];
  for (const f of fs.readdirSync(dir)) {
    const m = /^([a-f0-9]{16})\.(mp4|webm|mkv)$/.exec(f);
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]);
    const item = findLibraryVideoById(m[1], userDir);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export function getLibraryMediaFile(fileName, userDir) {
  if (!/^[a-f0-9]{16}\.(mp4|webm|mkv)$/.test(fileName || '')) return null;
  const full = join(getLibraryDir(userDir), fileName);
  if (!fs.existsSync(full)) return null;
  return full;
}

export function deleteLibraryVideo(fileName, userDir) {
  if (!/^[a-f0-9]{16}\.(mp4|webm|mkv)$/.test(fileName || '')) return false;
  const dir = getLibraryDir(userDir);
  const id = fileName.slice(0, 16);
  const full = join(dir, fileName);
  let removed = false;
  if (fs.existsSync(full)) {
    fs.unlinkSync(full);
    removed = true;
  }
  const metaPath = join(dir, `${id}.json`);
  if (fs.existsSync(metaPath)) {
    try {
      fs.unlinkSync(metaPath);
    } catch {
      // ignore
    }
  }
  return removed;
}

export function getLibraryDownloads() {
  const now = Date.now();
  const list = [];
  for (const [id, entry] of activeDownloads.entries()) {
    if (entry.status !== 'downloading' && now - entry.updatedAt > 60_000) {
      activeDownloads.delete(id);
      continue;
    }
    list.push(entry);
  }
  return list;
}

/**
 * Download a full-length 1080p video into the user's persistent Video Library with live progress.
 */
export async function saveVideoToLibrary(rawUrl, userDir, onProgress = null) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!isSafePublicVideoUrl(cleanUrl)) {
    throw new Error('Only public http/https video URLs are allowed.');
  }
  const id = urlHash(cleanUrl);
  const existing = findLibraryVideoById(id, userDir);
  if (existing) {
    onProgress?.({ stage: 'done', percent: 100, title: existing.title });
    return { ...existing, cached: true };
  }

  const bin = await ensureYtDlp();
  const dir = getLibraryDir(userDir);
  fs.mkdirSync(dir, { recursive: true });
  cleanupPartialFiles(dir, id);

  // Quick title/duration probe
  let title = 'Saved Video';
  let duration = null;
  try {
    const { stdout } = await execFileAsync(
      bin,
      [
        '--no-playlist',
        '--no-warnings',
        '--skip-download',
        '--print',
        '%(title)s\n%(duration)s',
        ...cookieArgs(),
        cleanUrl,
      ],
      { timeout: 15_000, maxBuffer: 1024 * 1024 },
    );
    const lines = stdout.trim().split(/\r?\n/);
    if (lines[0]) title = lines[0].trim();
    const d = Number(lines[1]);
    if (Number.isFinite(d) && d > 0) duration = Math.round(d);
  } catch {
    // proceed without title
  }

  const updateState = (patch) => {
    const prev = activeDownloads.get(id) || {
      id,
      sourceUrl: cleanUrl,
      title,
      status: 'downloading',
      percent: 0,
      stage: 'starting',
      speed: '',
      eta: '',
      url: '',
      error: '',
      updatedAt: Date.now(),
    };
    const next = { ...prev, ...patch, updatedAt: Date.now() };
    activeDownloads.set(id, next);
    onProgress?.(next);
  };

  updateState({ status: 'downloading', stage: 'downloading', percent: 2 });

  const outTemplate = join(dir, `${id}.%(ext)s`);
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--progress',
    '-f',
    'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080][ext=mp4]/best[height<=1080]/best',
    '--merge-output-format',
    'mp4',
    '-o',
    outTemplate,
    ...cookieArgs(),
    cleanUrl,
  ];

  await new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrTail = '';
    const parseLine = (line) => {
      const pctMatch = /\[download\]\s+(\d+(?:\.\d+)?)%(?:.*?at\s+(\S+))?(?:.*?ETA\s+(\S+))?/.exec(
        line,
      );
      if (pctMatch) {
        const percent = Math.max(0, Math.min(99, Math.round(Number(pctMatch[1]))));
        updateState({
          stage: 'downloading',
          percent,
          speed: pctMatch[2] || '',
          eta: pctMatch[3] || '',
        });
      } else if (/\[Merger\]|Merging formats/i.test(line)) {
        updateState({ stage: 'merging', percent: 99, speed: '', eta: '' });
      }
    };

    let stdoutBuf = '';
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf-8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const l of lines) parseLine(l);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf-8');
      stderrTail = (stderrTail + text).slice(-1200);
      for (const l of text.split(/\r?\n/)) parseLine(l);
    });
    child.on('error', (err) => {
      cleanupPartialFiles(dir, id);
      updateState({ status: 'error', error: err.message });
      reject(err);
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        cleanupPartialFiles(dir, id);
        const detail = stderrTail.trim().split(/\r?\n/).slice(-3).join(' | ') || `exit ${code}`;
        updateState({ status: 'error', error: detail.slice(0, 260) });
        reject(new Error(`yt-dlp download failed: ${detail.slice(0, 260)}`));
      }
    });
  });

  cleanupPartialFiles(dir, id);
  const produced = fs
    .readdirSync(dir)
    .find((f) => f.startsWith(`${id}.`) && /\.(mp4|webm|mkv)$/.test(f) && !/\.f\d+\./.test(f));
  if (!produced) {
    updateState({ status: 'error', error: 'Download did not produce a playable file.' });
    throw new Error('Download did not produce a playable file.');
  }

  fs.writeFileSync(
    join(dir, `${id}.json`),
    JSON.stringify({ id, title, sourceUrl: cleanUrl, duration, createdAt: Date.now() }, null, 2),
    'utf-8',
  );

  const saved = findLibraryVideoById(id, userDir);
  updateState({ status: 'done', stage: 'done', percent: 100, url: saved?.url || '' });
  return { ...saved, cached: false };
}

// ---------------------------------------------------------------------------
// Legacy clip cache helpers (kept for backwards compatibility)
// ---------------------------------------------------------------------------

function pruneCacheDir(cacheDir) {
  try {
    const entries = fs
      .readdirSync(cacheDir)
      .filter((f) => /\.(mp4|webm|mkv)$/.test(f))
      .map((f) => {
        const full = join(cacheDir, f);
        const st = fs.statSync(full);
        return { full, size: st.size, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    let total = 0;
    for (const item of entries) {
      total += item.size;
      if (total > MAX_CACHE_BYTES) {
        fs.unlinkSync(item.full);
      }
    }
  } catch {
    // ignore
  }
}

export async function fetchVideoClip(rawUrl, userDir = null, onProgress = null) {
  // Default to instant 1080p stream resolution (or local library hit)
  return resolveVideoStream(rawUrl, userDir, onProgress);
}

export function getCachedMediaFile(fileName) {
  if (!/^[a-f0-9]{16}\.(mp4|webm|mkv)$/.test(fileName || '')) return null;
  const full = join(getCacheDir(), fileName);
  if (!fs.existsSync(full)) return null;
  return full;
}

export { pruneCacheDir };
