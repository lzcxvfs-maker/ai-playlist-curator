const fs = require('node:fs');
const path = require('node:path');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function loadSdk() {
  return {
    api: require('@neteasecloudmusicapienhanced/api'),
    generateConfig: require('@neteasecloudmusicapienhanced/api/generateConfig'),
    generateDeviceId: require('@neteasecloudmusicapienhanced/api/util').generateDeviceId,
  };
}

async function initializeSdk(dataDir, loader = loadSdk) {
  const temp = path.join(dataDir, 'bridge-temp');
  fs.mkdirSync(temp, { recursive: true });
  // Several SDK modules capture os.tmpdir() at require time. Set ALL variants
  // before importing any SDK code (TMPDIR is needed outside Windows).
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = temp;
  const anonymousToken = path.join(temp, 'anonymous_token');
  if (!fs.existsSync(anonymousToken)) fs.writeFileSync(anonymousToken, '', { flag: 'wx' });

  // This local bridge uses the normal direct connection, including bootstrap.
  // Do not change the user's system proxy or enable IP/unblock workarounds.
  process.env.ENABLE_GENERAL_UNBLOCK = 'false';
  process.env.ENABLE_RANDOM_CN_IP = 'false';
  const axios = require('axios').default;
  axios.defaults.timeout = 15000;
  axios.defaults.proxy = false;

  const sdk = loader();
  global.deviceId = sdk.generateDeviceId();
  // generateConfig catches individual bootstrap failures itself. Record the
  // resulting cache state, rather than treating a resolved promise as success.
  // Its upstream error logging can include full Axios request objects; only
  // retain safe diagnostic messages during startup, before serving requests.
  const diagnostics = [];
  const originalLog = console.log;
  console.log = (...args) => {
    const error = args.find(value => value instanceof Error || value?.body?.code);
    if (error) {
      const code = error.body?.code ?? error.code;
      const message = error instanceof Error ? error.message : 'SDK initialization request failed';
      diagnostics.push({ message, ...(code !== undefined ? { code } : {}) });
      originalLog('[Netease SDK initialization]', message, code ?? '');
    } else {
      originalLog(...args);
    }
  };
  try {
    await sdk.generateConfig();
  } finally {
    console.log = originalLog;
  }
  const publicKey = readJson(path.join(temp, 'xeapi_public_key'));
  const neapiKey = readJson(path.join(temp, 'neapi_key'));
  const caches = {
    anonymous_token: Boolean(fs.readFileSync(anonymousToken, 'utf8').trim()),
    xeapi_public_key: Boolean(
      typeof publicKey?.sk === 'string' && publicKey.sk.trim() &&
      typeof publicKey.publicKey === 'string' && Buffer.from(publicKey.publicKey, 'base64').length === 32 &&
      ['number', 'string'].includes(typeof publicKey.version) && String(publicKey.version).length,
    ),
    neapi_key: Boolean(neapiKey?.encryptKey && neapiKey?.decryptKey && neapiKey?.keyBlob),
  };
  const state = { caches, audio_ready: caches.xeapi_public_key, network: 'direct', diagnostics };
  return { api: sdk.api, state };
}

module.exports = { initializeSdk };
