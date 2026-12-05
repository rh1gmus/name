import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { serve } from '@hono/node-server';
import open from 'open';
import { createApp } from './app.js';

const HELP = `name-md: NAME (Not Another Markdown Editor), a Word-style editor for a folder of Markdown files

Usage: name-md [folder] [options]

  folder            Folder to edit (default: current folder)
  --port <n>        Port to listen on (default: 4317, next free if taken)
  --token <t>       Fixed access token (default: random each run)
  --no-open         Do not open the browser
  -h, --help        Show this help
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string' },
    token: { type: 'string' },
    'no-open': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const root = path.resolve(positionals[0] ?? '.');
if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`Not a folder: ${root}`);
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
// Built layout: dist/server/cli.js next to dist/client. In dev (tsx) the
// client is served by Vite instead, so it may not exist.
const clientDir = path.resolve(here, '../client');
const token = values.token ?? randomBytes(18).toString('base64url');
const { app } = createApp({ root, token, clientDir: existsSync(clientDir) ? clientDir : undefined });

function start(port: number, attemptsLeft: number) {
  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    const url = `http://127.0.0.1:${info.port}/auth?token=${encodeURIComponent(token)}`;
    console.log(`\nNAME is editing ${root}`);
    console.log(`Open: ${url}\n`);
    console.log('Press Ctrl+C to stop.');
    if (!values['no-open']) void open(url);
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0 && !values.port) start(port + 1, attemptsLeft - 1);
    else {
      console.error(err.message);
      process.exit(1);
    }
  });
}

start(Number(values.port ?? 4317), 20);
