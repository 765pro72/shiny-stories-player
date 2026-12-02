const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');

let cachedFfmpeg = undefined;

function findFfmpeg() {
  if (cachedFfmpeg !== undefined) return cachedFfmpeg;
  const candidates = [
    path.join(__dirname, 'vendor', 'ffmpeg', 'ffmpeg.exe'),
    path.join(__dirname, 'vendor', 'ffmpeg', 'ffmpeg'),
    'ffmpeg'
  ];
  for (const bin of candidates) {
    try {
      if (bin !== 'ffmpeg' && !fs.existsSync(bin)) continue;
      const r = spawnSync(bin, ['-version'], { windowsHide: true, timeout: 5000, stdio: 'ignore' });
      if (r.status === 0) {
        cachedFfmpeg = bin;
        return cachedFfmpeg;
      }
    } catch {}
  }
  cachedFfmpeg = null;
  return null;
}

function isSafeAssetKey(key) {
  return typeof key === 'string' && /^(images|sounds|movies)\/[\w/.@\-]+$/.test(key) && !key.split('/').includes('..');
}

async function resolveAssetToFile(key, tmpDir, idx, { resolveLocalFile, fetchAsset, dataRoot }) {
  if (!isSafeAssetKey(key)) return null;
  try {
    const local = resolveLocalFile?.(key);
    if (local && fs.existsSync(local)) return local;
  } catch {}
  if (typeof fetchAsset !== 'function') return null;
  try {
    const res = await fetchAsset(key, { dataRoot: typeof dataRoot === 'function' ? dataRoot() : dataRoot });
    if (!res?.bytes || !res.bytes.length) return null;
    const ext = path.extname(key) || '.bin';
    const out = path.join(tmpDir, `asset_${idx}${ext}`);
    fs.writeFileSync(out, Buffer.from(res.bytes));
    return out;
  } catch {
    return null;
  }
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function runFfmpeg(bin, args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch {}
      reject(new Error('ffmpeg 合成超时'));
    }, timeoutMs);
    proc.stderr?.on('data', chunk => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    proc.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg 退出码 ${code}: ${stderr.slice(-400)}`));
    });
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function createCardMovieExportHandler({ resolveLocalFile, fetchAsset, dataRoot }) {
  return async function handleCardMovieExport(req, res, u) {
    if (u.pathname !== '/api/card-export-movie') return false;
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return true;
    }
    if (req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host) {
          res.writeHead(403);
          res.end();
          return true;
        }
      } catch {
        res.writeHead(403);
        res.end();
        return true;
      }
    }
    const ffmpegBin = findFfmpeg();
    if (!ffmpegBin) {
      sendJson(res, 501, { ok: false, code: 'NO_FFMPEG', error: '本机未安装 ffmpeg，自动切换浏览器端合成' });
      return true;
    }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 65536) {
        sendJson(res, 413, { ok: false, error: '请求体过大' });
        return true;
      }
    }
    let input = {};
    try {
      input = body ? JSON.parse(body) : {};
    } catch {
      sendJson(res, 400, { ok: false, error: '无效的 JSON 请求' });
      return true;
    }
    if (!isSafeAssetKey(input.moviePath)) {
      sendJson(res, 400, { ok: false, error: '无效的视频路径' });
      return true;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiny-card-export-'));
    try {
      const movieFile = await resolveAssetToFile(input.moviePath, tmpDir, 0, { resolveLocalFile, fetchAsset, dataRoot });
      if (!movieFile) {
        sendJson(res, 404, { ok: false, error: '找不到卡片视频资源' });
        return true;
      }
      const voiceFile = input.voicePath
        ? await resolveAssetToFile(input.voicePath, tmpDir, 1, { resolveLocalFile, fetchAsset, dataRoot })
        : null;
      const bgmFile = input.bgmPath
        ? await resolveAssetToFile(input.bgmPath, tmpDir, 2, { resolveLocalFile, fetchAsset, dataRoot })
        : null;
      const sig = input.signature && typeof input.signature === 'object' ? input.signature : null;
      const sigFile = sig?.path
        ? await resolveAssetToFile(sig.path, tmpDir, 3, { resolveLocalFile, fetchAsset, dataRoot })
        : null;

      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', movieFile];
      let nextIdx = 1;
      const vIdx = voiceFile ? (args.push('-i', voiceFile), nextIdx++) : -1;
      const bIdx = bgmFile ? (args.push('-stream_loop', '-1', '-i', bgmFile), nextIdx++) : -1;
      const sIdx = sigFile ? (args.push('-i', sigFile), nextIdx++) : -1;

      const filters = [];
      let vMap = '0:v:0';
      let reencodeVideo = false;
      if (sIdx >= 0) {
        const sx = clampNum(sig.x, 0.04, 0.96, 0.82).toFixed(4);
        const sy = clampNum(sig.y, 0.04, 0.96, 0.84).toFixed(4);
        const sScale = clampNum(sig.scale, 0.06, 0.65, 0.22).toFixed(4);
        const sOp = clampNum(sig.opacity, 0.1, 1.0, 0.95).toFixed(3);
        const sRotDeg = clampNum(sig.rotate, -180, 180, 0);
        const rad = (sRotDeg * Math.PI / 180).toFixed(5);
        const rotFilter = Math.abs(sRotDeg) > 0.05
          ? `,rotate=${rad}:c=none:ow='rotw(${rad})':oh='roth(${rad})'`
          : '';
        filters.push(
          `[${sIdx}:v][0:v]scale2ref=w='max(8,trunc(main_w*${sScale}/2)*2)':h='ow/mdar'[sig_s][v_ref]`,
          `[sig_s]format=rgba,colorchannelmixer=aa=${sOp}${rotFilter}[sig_r]`,
          `[v_ref][sig_r]overlay=x='round(W*${sx}-w/2)':y='round(H*${sy}-h/2)':format=auto:shortest=1[vout]`
        );
        vMap = '[vout]';
        reencodeVideo = true;
      }

      const vVol = clampNum(input.voiceVolume, 0, 2, 0.9).toFixed(3);
      const bVol = clampNum(input.bgmVolume, 0, 2, 0.32).toFixed(3);
      let aMap = null;
      let copyAudio = false;
      if (vIdx >= 0 && bIdx >= 0) {
        filters.push(
          `[${vIdx}:a]volume=${vVol}[va]`,
          `[${bIdx}:a]volume=${bVol}[ba]`,
          `[va][ba]amix=inputs=2:duration=longest:dropout_transition=2:normalize=0[aout]`
        );
        aMap = '[aout]';
      } else if (vIdx >= 0) {
        filters.push(`[${vIdx}:a]volume=${vVol}[aout]`);
        aMap = '[aout]';
      } else if (bIdx >= 0) {
        filters.push(`[${bIdx}:a]volume=${bVol}[aout]`);
        aMap = '[aout]';
      } else if (input.useMovieAudio) {
        aMap = '0:a?';
        copyAudio = true;
      }

      if (filters.length) args.push('-filter_complex', filters.join(';'));
      args.push('-map', vMap);
      if (reencodeVideo) {
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p');
      } else {
        args.push('-c:v', 'copy');
      }

      if (aMap) {
        args.push('-map', aMap);
        if (copyAudio) {
          args.push('-c:a', 'copy');
        } else {
          args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
        }
      } else {
        args.push('-an');
      }

      const outFile = path.join(tmpDir, 'out.mp4');
      args.push('-movflags', '+faststart', outFile);

      await runFfmpeg(ffmpegBin, args);
      if (!fs.existsSync(outFile)) throw new Error('未生成输出文件');
      const stat = fs.statSync(outFile);
      const safeName = String(input.filename || 'card-movie.mp4').replace(/[\\/:*?"<>|]/g, '_');
      const finalName = safeName.toLowerCase().endsWith('.mp4') ? safeName : `${safeName}.mp4`;
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(finalName)}`,
        'Cache-Control': 'no-store'
      });
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(outFile);
        rs.on('error', reject);
        res.on('error', reject);
        res.on('finish', resolve);
        rs.pipe(res);
      });
      return true;
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err?.message || '视频合成失败' });
      }
      return true;
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  };
}

module.exports = { createCardMovieExportHandler, findFfmpeg };
