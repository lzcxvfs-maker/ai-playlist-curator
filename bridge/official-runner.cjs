// Values enter through stdin, never OS command arguments, a shell or a temp PEM.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
if (process.argv[2] === 'validate') {
  try {
    const key = crypto.createPrivateKey(input.value);
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) throw Error();
    process.stdout.write('valid');
  } catch { process.exitCode = 2; }
} else {
  const cli = path.resolve(__dirname, '../node_modules/@music163/ncm-cli/dist/index.js');
  const args = process.argv.slice(2);
  if (args[0] === 'config' && args[1] === 'set') args.push('--', input.value);
  process.argv = [process.execPath, cli, ...args];
  require(cli);
}
