// Runs as a plain Node process (ELECTRON_RUN_AS_NODE) whenever git or ssh
// needs a username, password, token or passphrase. Prints the answer the
// user typed in the app, or exits non-zero if they cancelled.
const net = require('node:net');

const prompt = process.argv.slice(2).join(' ') || 'Password:';
// The key tells the app this is its own helper (askpass-server.js).
const key = process.env.GITOCTA_ASKPASS_KEY;
const conn = net.connect(process.env.GITOCTA_ASKPASS_SOCK, () => conn.write(JSON.stringify({ key, prompt }) + '\n'));
let buf = '';
conn.setEncoding('utf8');
conn.on('data', (d) => {
  buf += d;
});
conn.on('end', () => {
  try {
    const { value } = JSON.parse(buf);
    if (value == null) process.exit(1);
    process.stdout.write(`${value}\n`);
    process.exit(0);
  } catch {
    process.exit(1);
  }
});
conn.on('error', () => process.exit(1));
