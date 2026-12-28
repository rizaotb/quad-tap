import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_DIR, 'dist');
const OUT_HTML = path.join(DIST_DIR, 'quad-tap.html');

const MODULE_ORDER = [
  'src/core/config.js',
  'src/core/storage.js',
  'src/core/scoring.js',
  'src/core/cup.js',
  'src/core/input.js',
  'src/core/bots.js',
  'src/core/audio.js',
  'src/ui/layout.js',
  'src/ui/renderer.js',
  'src/ui/menuEffects.js',
  'src/games/tapRace.js',
  'src/games/timingBar.js',
  'src/games/sumoPush.js',
  'src/games/runRace.js',
  'src/games/sushiStack.js',
  'src/games/meteorDodge.js',
  'src/games/hotPotato.js',
  'src/games/balloonPump.js',
  'src/games/registry.js',
  'src/ui/screens.js',
  'src/main.js'
];

function resolveModId(fromId, spec) {
  const dir = path.posix.dirname(fromId);
  return path.posix.normalize(path.posix.join(dir, spec));
}

function transformModule(modId, src) {
  const exportNames = new Set();

  let code = src.replace(
    /import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]\s*;?/g,
    (_, bindings, spec) => {
      const target = resolveModId(modId, spec);
      const mapped = bindings
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((part) => {
          const m = part.match(/^(\w+)\s+as\s+(\w+)$/);
          return m ? `${m[1]}: ${m[2]}` : part;
        })
        .join(', ');
      return `const { ${mapped} } = __req(${JSON.stringify(target)});`;
    }
  );

  code = code.replace(/export\s+function\s+(\w+)/g, (_, name) => {
    exportNames.add(name);
    return `function ${name}`;
  });

  code = code.replace(/export\s+class\s+(\w+)/g, (_, name) => {
    exportNames.add(name);
    return `class ${name}`;
  });

  code = code.replace(/export\s+(const|let|var)\s+(\w+)/g, (_, kw, name) => {
    exportNames.add(name);
    return `${kw} ${name}`;
  });

  const exportLines = [...exportNames]
    .map((n) => `__exports.${n} = ${n};`)
    .join('\n');

  return `__define(${JSON.stringify(modId)}, function(__req, __exports) {\n${code}\n${exportLines}\n});`;
}

const css = fs.readFileSync(path.join(PROJECT_DIR, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(PROJECT_DIR, 'index.html'), 'utf8');

const bundledModules = MODULE_ORDER.map((id) => {
  const src = fs.readFileSync(path.join(PROJECT_DIR, id), 'utf8');
  return transformModule(id, src);
}).join('\n\n');

const runtime = `(function() {
  try {
    const __factories = Object.create(null);
    const __cache = Object.create(null);
    function __define(id, fn) { __factories[id] = fn; }
    function __req(id) {
      if (__cache[id]) return __cache[id];
      const exp = {};
      __cache[id] = exp;
      if (!__factories[id]) throw new Error('Missing bundled module: ' + id);
      __factories[id](__req, exp);
      return exp;
    }
${bundledModules}
    __req('src/main.js');
    if (document.readyState !== 'loading' && !window.__app234) {
      window.dispatchEvent(new Event('DOMContentLoaded'));
    }
  } catch (err) {
    const pre = document.createElement('pre');
    pre.style.cssText = 'color:#ff758f;background:#0d1117;padding:20px;font:14px monospace;white-space:pre-wrap;position:relative;z-index:9999;';
    pre.textContent = 'Uygulama başlatma hatası: ' + (err && err.stack ? err.stack : String(err));
    document.body.prepend(pre);
  }
})();`;

const safeRuntime = runtime
  .replace(
    "if ('serviceWorker' in navigator && location.protocol !== 'file:')",
    "if (false && 'serviceWorker' in navigator)"
  )
  .replace(
    'window.__app234 = new App();',
    `if (!window.__app234) {
      const __syncH = () => {
        const h = window.innerHeight;
        const px = (h > 260 ? h : 720) + 'px';
        document.documentElement.style.height = px;
        document.body.style.height = px;
      };
      __syncH();
      window.addEventListener('resize', __syncH);
      window.__app234 = new App();
    }`
  );

const iframeSafeCss = `
/* Standalone & Android WebView full-viewport fill */
html, body, .app-root {
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  overflow: hidden;
}
`;

fs.mkdirSync(DIST_DIR, { recursive: true });

const outHtml = html
  .replace(/<link rel="icon"[^>]*>\s*/g, '')
  .replace(/<link rel="manifest"[^>]*>\s*/g, '')
  .replace(
    /<link rel="stylesheet" href="\.\/styles\.css"\s*\/>/,
    `<style>\n${css}\n${iframeSafeCss}\n  </style>`
  )
  .replace(
    /<script type="module" src="\.\/src\/main\.js"><\/script>/,
    `<script>\n${safeRuntime}\n  </script>`
  );

fs.writeFileSync(OUT_HTML, outHtml, 'utf8');
console.log('Built standalone HTML:', OUT_HTML, `(${Buffer.byteLength(outHtml, 'utf8')} bytes)`);
