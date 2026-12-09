import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import babel from '@babel/core';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');
}

function collectJsFiles(dirRel) {
  const results = [];
  const abs = path.resolve(rootDir, dirRel);
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const childRel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(childRel));
    } else if (entry.name.endsWith('.js')) {
      results.push(childRel);
    }
  }
  return results;
}

const checks = [];
function check(name, fn) {
  try {
    fn();
    checks.push({ name, ok: true });
    console.log(`SPEC PASS: ${name}`);
  } catch (err) {
    checks.push({ name, ok: false, err });
    console.error(`SPEC FAIL: ${name}\n`, err);
  }
}

// 1. Metadata & version consistency (spec.md §1 & §6)
check('spec §1/§6: package.json, appinfo.json, index.html, manifest.json, apps.json share identical version and app ID', () => {
  const pkg = JSON.parse(readText('package.json'));
  const appinfo = JSON.parse(readText('assets/appinfo.json'));
  const manifest = JSON.parse(readText('twitch.neo.manifest.json'));
  const appsFeed = JSON.parse(readText('apps.json'));
  const html = readText('src/index.html');

  assert.equal(appinfo.id, 'tv.twitch.neo');
  assert.equal(appinfo.version, pkg.version, 'assets/appinfo.json version must match package.json');
  assert.equal(appinfo.vendorExtension?.allowCrossDomain, true, 'allowCrossDomain must stay enabled');
  assert.equal(appinfo.disableBackHistoryAPI, true, 'disableBackHistoryAPI must stay enabled');
  assert.equal(appinfo.enablePigScreenSaver, false, 'enablePigScreenSaver must stay false');
  assert(html.includes(`>v${pkg.version}<`), `src/index.html must display >v${pkg.version}< badge`);

  assert.equal(manifest.version, pkg.version, 'twitch.neo.manifest.json version must match package.json');
  assert.equal(manifest.ipkUrl, `tv.twitch.neo_${pkg.version}_all.ipk`);

  const pkgEntry = appsFeed.packages?.[0]?.manifest;
  assert(pkgEntry, 'apps.json must contain primary package manifest');
  assert.equal(pkgEntry.version, pkg.version, 'apps.json version must match package.json');
  assert(appsFeed.packages[0].manifestUrl.includes(`v${pkg.version}/twitch.neo.manifest.json`));
  assert(pkgEntry.ipkUrl.includes(`v${pkg.version}/tv.twitch.neo_${pkg.version}_all.ipk`));
});

// 2. Module Map symbol contract enforcement directly from spec.md §2
check('spec §2: all documented module paths and exported/core symbols in spec.md exist in source', () => {
  const spec = readText('spec.md');
  const section2Match = spec.match(/## 2\. Module Map[\s\S]*?(?=\n## 3\.)/);
  assert(section2Match, 'spec.md must contain Section 2 Module Map');

  const rows = section2Match[0].split(/\r?\n/).filter(l => l.startsWith('| `src/'));
  assert(rows.length >= 8, 'Expected at least 8 documented src/ modules in spec.md §2');

  for (const row of rows) {
    const cols = row.split('|').map(c => c.trim());
    const fileMatch = cols[1]?.match(/`([^`]+)`/);
    assert(fileMatch, `Invalid module cell in spec.md: ${row}`);
    const relPath = fileMatch[1];
    const source = readText(relPath);

    const symbols = [...(cols[2] || '').matchAll(/`([^`]+)`/g)].map(m => m[1]);
    for (const sym of symbols) {
      if (sym.includes('(') || sym.includes(' ')) continue;
      const exportRe = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|var|class)\\s+${sym}\\b|\\bclass\\s+${sym}\\b`);
      assert(exportRe.test(source), `Symbol \`${sym}\` documented in spec.md missing in ${relPath}`);
    }
  }
});

// 3. Chrome 53 Babel transpile verification for all src/**/*.js (spec.md §1)
check('spec §1: all src/**/*.js modules transpile cleanly for LG webOS Chrome 53', () => {
  const jsFiles = collectJsFiles('src');
  assert(jsFiles.length >= 8);
  for (const relPath of jsFiles) {
    const src = readText(relPath);
    const out = babel.transformSync(src, {
      filename: path.resolve(rootDir, relPath),
      presets: [['@babel/preset-env', { targets: { chrome: '53' }, modules: 'commonjs' }]]
    });
    assert(out && out.code, `Failed Chrome 53 Babel compile for ${relPath}`);
  }
});

// 4. Core AdBlock, Decoder, UI & Keycode Invariants (spec.md §3, §4, §5)
check('spec §3-§5: proxy, Hls.js bounds, keycodes, CSS grid containment, and view IDs match spec', () => {
  const proxySrc = readText('src/api/reyohoho_proxy.js');
  assert(proxySrc.includes('lb-as.cdn-perfprod.com/playlist/{channel}.m3u8%3F'), 'PerfProd URL must keep percent encoding');
  assert(!/usherParams\s*=\s*new URLSearchParams\([\s\S]{0,250}\bauth\s*:/.test(proxySrc), 'usherParams must never send user auth');

  const playerSrc = readText('src/player/tv_player.js');
  assert(playerSrc.includes('enableWorker: false'), 'webOS requires enableWorker: false');
  assert(playerSrc.includes('_cleanPipelineRestart('), 'HEVC<->AVC switch requires _cleanPipelineRestart');

  const navSrc = readText('src/navigation/spatial_nav.js');
  for (const kc of ['461', '403', '404', '405', '413']) {
    assert(navSrc.includes(kc), `spatial_nav.js missing webOS keycode ${kc}`);
  }

  const gridCss = readText('src/style/grid.css');
  assert(gridCss.includes('contain: layout style paint'), 'grid.css cards must retain layout/style/paint containment');
  assert(gridCss.includes('content-visibility: auto'), 'grid.css cards must retain content-visibility: auto');

  const html = readText('src/index.html');
  for (const id of ['view-home', 'view-following', 'view-browse', 'view-category-streams', 'view-search', 'view-settings', 'view-auth', 'player-container']) {
    assert(html.includes(`id="${id}"`), `src/index.html missing required view container #${id}`);
  }
});

const failed = checks.filter(c => !c.ok);
console.log(`\nSpec Summary: ${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length > 0) process.exit(1);
