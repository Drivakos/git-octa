// Local "private" Git host: smart HTTP via git http-backend, behind basic auth.
import http from 'node:http';
import { spawn } from 'node:child_process';
// An optional third argument adds accepted user:password pairs, comma-separated
// (a GitHub token, a Bitbucket API token).
const [root, port, extra = ''] = process.argv.slice(2);
const accepted = ['alice:s3cret', ...extra.split(',')]
  .filter(Boolean)
  .map((c) => 'Basic ' + Buffer.from(c).toString('base64'));
http
  .createServer((req, res) => {
    if (!accepted.includes(req.headers.authorization)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="private"' });
      return res.end('auth required');
    }
    const url = new URL(req.url, 'http://localhost');
    const cgi = spawn('git', ['http-backend'], {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method,
        CONTENT_TYPE: req.headers['content-type'] || '',
        HTTP_CONTENT_ENCODING: req.headers['content-encoding'] || '',
        HTTP_GIT_PROTOCOL: req.headers['git-protocol'] || '',
        REMOTE_USER: 'alice',
        REMOTE_ADDR: '127.0.0.1',
      },
    });
    req.pipe(cgi.stdin);
    let buf = Buffer.alloc(0);
    let headersDone = false;
    cgi.stdout.on('data', (d) => {
      if (headersDone) return res.write(d);
      buf = Buffer.concat([buf, d]);
      const i = buf.indexOf('\r\n\r\n');
      if (i === -1) return;
      headersDone = true;
      const headers = {};
      let status = 200;
      for (const line of buf.slice(0, i).toString().split('\r\n')) {
        const [k, ...v] = line.split(':');
        const val = v.join(':').trim();
        if (k.toLowerCase() === 'status') status = parseInt(val, 10);
        else headers[k] = val;
      }
      res.writeHead(status, headers);
      res.write(buf.slice(i + 4));
    });
    cgi.stdout.on('end', () => res.end());
  })
  .listen(Number(port), '127.0.0.1', () => console.log('listening', port));
