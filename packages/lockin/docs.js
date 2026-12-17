#!/usr/bin/env node
/**
 * Keeps the examples in docs/LOCK_IN.md in step with lockin.js. A block
 * preceded by <!-- lockin:NAME --> is replaced with the generated text:
 *
 *   node packages/lockin/docs.js           # rewrite the guide (npm run lockin:docs)
 *   node packages/lockin/docs.js --check   # exit 1 if it differs (the unit test does the same)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const L = require('./lockin.js');

const GUIDE = path.join(__dirname, '../../docs/LOCK_IN.md');
const ALL = { browsers: ['chrome', 'edge', 'brave', 'firefox'] };

/** name → [fence language, text] */
const BLOCKS = {
  reg: ['reg', L.toReg(ALL).replace(/\r\n/g, '\n').trimEnd()],
  'undo-reg': ['reg', L.toUndoReg(ALL).replace(/\r\n/g, '\n').trimEnd()],
  'chrome-linux': ['json', L.toChromiumJson('chrome', ALL).trimEnd()],
  firefox: ['json', L.toFirefoxJson(ALL).trimEnd()],
};

function render(text) {
  return text.replace(/<!-- lockin:([\w-]+) -->\n```[\w-]*\n[\s\S]*?\n```/g, (whole, name) => {
    if (!BLOCKS[name]) throw new Error(`docs/LOCK_IN.md: unknown block ${name}`);
    const [lang, body] = BLOCKS[name];
    return `<!-- lockin:${name} -->\n\`\`\`${lang}\n${body}\n\`\`\``;
  });
}

if (require.main === module) {
  const text = fs.readFileSync(GUIDE, 'utf8');
  const next = render(text);
  if (process.argv.includes('--check')) {
    if (next !== text) { console.error('docs/LOCK_IN.md is out of date: run npm run lockin:docs'); process.exit(1); }
  } else if (next !== text) {
    fs.writeFileSync(GUIDE, next);
    console.log('docs/LOCK_IN.md updated');
  } else {
    console.log('docs/LOCK_IN.md is up to date');
  }
}

module.exports = { GUIDE, BLOCKS, render };
