const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { initializeSdk } = require('./sdk.cjs');
const root = path.resolve(__dirname, '..');

// A deliberately small local gateway. No unblockmusic, upload or generic proxy APIs.
const allowed = new Set(['search', 'cloudsearch', 'song_detail', 'song_url_v1', 'login_qr_key', 'login_qr_create', 'login_qr_check', 'login_status', 'logout', 'user_playlist', 'likelist', 'playlist_detail', 'playlist_track_all', 'playlist_create', 'playlist_tracks', 'recommend_songs']);

function resolveBridgePort(explicitPort) {
  if (explicitPort !== undefined && explicitPort !== null && explicitPort !== '') {
    const parsed = Number(explicitPort);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
      throw new Error(`Invalid bridge port: ${explicitPort}`);
    }
    return parsed;
  }
  const raw = process.env.CURATOR_BRIDGE_PORT ?? process.env.TUNESEEK_BRIDGE_PORT ?? process.env.BRIDGE_PORT;
  if (raw !== undefined && String(raw).trim() !== '') {
    const parsed = Number(String(raw).trim());
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
      throw new Error(`Invalid bridge port environment value: ${raw}`);
    }
    return parsed;
  }
  return 8766;
}

async function start({ dataDir = process.env.CURATOR_DATA_DIR || path.join(root, 'data'), port, loadSdk } = {}) {
  const listenPort = resolveBridgePort(port);
  dataDir = path.resolve(dataDir);
  const { api, state } = await initializeSdk(dataDir, loadSdk);
  const secretFile = path.join(dataDir, 'bridge-token');
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, require('node:crypto').randomBytes(32).toString('hex'), { flag: 'wx' });
  const secret = fs.readFileSync(secretFile, 'utf8').trim();
  if (!secret) throw new Error('Local bridge token is empty');
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers['x-bridge-token'] !== secret) {
      res.writeHead(403); return res.end(JSON.stringify({ message: 'Local bridge authentication required' }));
    }
    const route = req.url.slice(1);
    if (req.method === 'POST' && route === 'health') {
      return res.end(JSON.stringify({ code: 200, ...state }));
    }
    if (req.method !== 'POST' || !allowed.has(route)) {
      res.writeHead(404); return res.end(JSON.stringify({ message: 'Unsupported operation' }));
    }
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 1024 * 1024) throw new Error('Request too large');
      }
      const params = JSON.parse(raw || '{}');
      if (route === 'song_url_v1' && !state.audio_ready) {
        res.writeHead(503);
        return res.end(JSON.stringify({ code: 503, error: 'SDK_INIT_INCOMPLETE', message: '网易云 SDK 音频初始化失败：未取得有效 xeapi 公钥。请查看 logs/bridge.log，确认可直连网易云后重启应用；也可导入已获授权的本地音频。' }));
      }
      // Preserve each SDK endpoint's default transport (song_url_v1: xeapi).
      // Callers cannot inject a proxy, domain, IP header or crypto downgrade.
      const query = { ...params };
      for (const key of ['crypto', 'proxy', 'realIP', 'ip', 'headers', 'domain', 'ua', 'checkToken', 'e_r']) delete query[key];
      const result = await api[route]({ ...query, unblock: 'false', randomCNIP: false, proxy: false, timeout: 30000, timestamp: Date.now() });
      // playlist_tracks in 4.41.1 wraps the request response once more.
      const body = result.body?.body?.code !== undefined ? result.body.body : result.body;
      res.end(JSON.stringify(body));
    } catch (error) {
      res.writeHead(502);
      res.end(JSON.stringify({ code: error.body?.code ?? 502, message: error.body?.message || error.body?.msg || error.message || '网易云接口暂不可用' }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', resolve);
  });
  console.log(`Netease gateway listening on 127.0.0.1:${server.address().port}; SDK caches: ${JSON.stringify(state.caches)}; network: direct`);
  return { server, state };
}

if (require.main === module) {
  start().catch(error => {
    console.error('Netease gateway startup failed; check the project cache directory and bridge port:', error.code || error.message);
    process.exitCode = 1;
  });
}
module.exports = { start, resolveBridgePort };
