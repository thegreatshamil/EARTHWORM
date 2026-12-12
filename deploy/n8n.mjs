import { spawn } from 'node:child_process';
import { createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workflowPath = '/opt/earthworm/workflow.json';
const workflowId = JSON.parse(readFileSync(workflowPath, 'utf8')).id;
const secret = JSON.parse(readFileSync('/etc/secrets/earthworm-n8n.json', 'utf8'));
const auth = Buffer.from(`Bearer ${secret.webhookToken}`);
const database = new URL(secret.databaseUrl);
const upstream = '127.0.0.1';
const n8nPort = 5678;
const env = {
  ...process.env,
  DB_TYPE: 'postgresdb',
  DB_POSTGRESDB_HOST: database.hostname,
  DB_POSTGRESDB_PORT: database.port || '5432',
  DB_POSTGRESDB_DATABASE: decodeURIComponent(database.pathname.slice(1)),
  DB_POSTGRESDB_USER: decodeURIComponent(database.username),
  DB_POSTGRESDB_PASSWORD: decodeURIComponent(database.password),
  N8N_ENCRYPTION_KEY: secret.encryptionKey,
  N8N_LISTEN_ADDRESS: upstream,
  N8N_PORT: String(n8nPort),
  N8N_DISABLE_UI: 'true',
  N8N_PUBLIC_API_DISABLED: 'true',
  N8N_DIAGNOSTICS_ENABLED: 'false',
  EXECUTIONS_DATA_SAVE_ON_SUCCESS: 'none',
  EXECUTIONS_DATA_SAVE_ON_ERROR: 'none',
};

function run(args, capture = false, commandEnv = env) {
  return new Promise((resolve, reject) => {
    const child = spawn('n8n', args, {
      env: commandEnv,
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    });
    let stdout = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`n8n ${args[0]} failed`));
    });
  });
}

function credentialsForImport() {
  if (!secret.sealedCredentials) return secret.credentials;
  const { iv, tag, ciphertext } = secret.sealedCredentials;
  const key = createHash('sha256').update(secret.encryptionKey).digest();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8'));
}

async function start() {
  const active = (await run(['list:workflow', '--active=true', '--onlyId'], true)).split(/\r?\n/);
  const isActive = active.includes(workflowId);
  const exists = isActive || (await run(['list:workflow', '--onlyId'], true)).split(/\r?\n/).includes(workflowId);

  if (!exists || secret.reimportCredentials) {
    const dir = mkdtempSync(join(tmpdir(), 'earthworm-n8n-'));
    try {
      const path = join(dir, 'credentials.json');
      writeFileSync(path, JSON.stringify(credentialsForImport()), { mode: 0o600 });
      await run(['import:credentials', `--input=${path}`], false, {
        ...env,
        N8N_ENV_FEAT_ENCRYPTION_KEY_ROTATION: 'false',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (!exists) await run(['import:workflow', `--input=${workflowPath}`]);
  if (!isActive) await run(['publish:workflow', `--id=${workflowId}`]);

  const n8n = spawn('n8n', ['start'], { env, stdio: 'inherit' });
  n8n.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGTERM', () => n8n.kill('SIGTERM'));
  process.on('SIGINT', () => n8n.kill('SIGINT'));
}

createServer((incoming, outgoing) => {
  const path = incoming.url;
  const health = path === '/healthz' && incoming.method === 'GET';
  const webhook = path === '/webhook/earthworm' && ['GET', 'POST'].includes(incoming.method);
  if (!health && !webhook) {
    outgoing.writeHead(404).end();
    return;
  }
  if (webhook) {
    const actual = Buffer.from(incoming.headers.authorization || '');
    if (actual.length !== auth.length || !timingSafeEqual(actual, auth)) {
      outgoing.writeHead(401).end();
      return;
    }
  }
  const headers = { ...incoming.headers, host: `${upstream}:${n8nPort}` };
  delete headers.authorization;
  const isHealth = health || incoming.method === 'GET';
  const upstreamRequest = request({
    host: upstream,
    port: n8nPort,
    path: isHealth ? '/healthz/readiness' : path,
    method: incoming.method,
    headers,
  }, (response) => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.pipe(outgoing);
  });
  upstreamRequest.on('error', () => outgoing.writeHead(503).end());
  incoming.pipe(upstreamRequest);
}).listen(Number(process.env.PORT || 10000), '0.0.0.0');

await start();
