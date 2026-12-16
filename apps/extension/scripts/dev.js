#!/usr/bin/env node
/**
 * npm run dev: copies packages/ into the extension (and again on every change
 * there), then runs the extension in a temporary Firefox profile with web-ext,
 * which reloads it when a file in this folder changes.
 */
'use strict';

const path = require('path');
const { spawn } = require('child_process');

process.argv.push('--watch');
require('./sync-packages.js');

const args = ['web-ext', 'run', '--source-dir', '.', '--browser-console', ...process.argv.slice(2).filter(a => a !== '--watch')];
const child = spawn('npx', args, { cwd: path.join(__dirname, '..'), stdio: 'inherit', shell: process.platform === 'win32' });
child.on('exit', code => process.exit(code ?? 0));
