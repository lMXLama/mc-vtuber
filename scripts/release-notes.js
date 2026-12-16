// Prints the CHANGELOG.md section of one version (used as the release text, which the
// app shows in Settings → Updates).
const fs = require('fs');
const path = require('path');
const version = process.argv[2];
const md = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
const parts = md.split(/^## /m).slice(1);
const hit = parts.find((p) => p.split('\n')[0].trim().replace(/^v/, '') === version);
process.stdout.write(hit ? hit.split('\n').slice(1).join('\n').trim() : `Version ${version}`);
