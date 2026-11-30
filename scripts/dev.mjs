#!/usr/bin/env node
// Dev-режим: Fastify (tsx watch, 127.0.0.1:9001) + Vite (127.0.0.1:5173,
// прокси /api → 9001). Одна команда `pnpm dev`; Ctrl+C гасит оба процесса.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = dirname(dirname(fileURLToPath(import.meta.url)));
const bin = (name) => join(appDir, 'node_modules', '.bin', name);

const children = [];
let shuttingDown = false;

function stop(code) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }
    process.exit(code);
  }, 2000).unref();
}

function run(name, args) {
  const child = spawn(bin(name), args, { cwd: appDir, stdio: 'inherit', env: process.env });
  children.push(child);

  child.on('error', (error) => {
    console.error(`[dev] не удалось запустить ${name}: ${error.message}`);
    stop(1);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) {
      return;
    }
    console.error(`[dev] ${name} завершился (code=${code}, signal=${signal})`);
    stop(code ?? 1);
  });
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));

console.log('[dev] API:  http://127.0.0.1:9001');
console.log('[dev] SPA:  http://127.0.0.1:5173 (прокси /api → 9001)');

run('tsx', ['watch', 'src/server.ts']);
run('vite', []);
