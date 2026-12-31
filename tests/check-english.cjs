const fs = require('node:fs');
const path = require('node:path');

// Multilingual parser fixtures in transcript.test.cjs are intentionally excluded.
const roots = ['src', 'tests/preview', 'releases', '.github', 'styles.css', 'README.md', 'TUTORIAL.md', 'CHANGELOG.md', 'RELEASE_COPY.md', 'manifest.json'];
const findings = [];
function scan(relativePath) {
  const absolutePath = path.join(__dirname, '..', relativePath);
  if (fs.statSync(absolutePath).isDirectory()) {
    for (const entry of fs.readdirSync(absolutePath)) scan(path.join(relativePath, entry));
    return;
  }
  fs.readFileSync(absolutePath, 'utf8').split(/\r?\n/).forEach((text, index) => {
    if (/\p{Script=Han}/u.test(text)) findings.push({ file: relativePath, line: index + 1, text });
  });
}
roots.forEach(scan);
if (findings.length) {
  console.error(JSON.stringify(findings, null, 2));
  process.exitCode = 1;
} else {
  console.log('English text check passed: no Chinese text in plugin source, preview, or documentation.');
}
