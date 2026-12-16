// Copies the browser libraries the page needs into web/vendor, so the app ships only
// those files (no node_modules at runtime, no npm needed to run it).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nm = (...p) => path.join(root, 'node_modules', ...p);
const out = (...p) => path.join(root, 'web', 'vendor', ...p);

const files = [
  [nm('three/build/three.module.js'), out('three/three.module.js')],
  [nm('three/build/three.core.js'), out('three/three.core.js')],
  [nm('three/examples/jsm/controls/OrbitControls.js'), out('three/addons/controls/OrbitControls.js')],
  [nm('three/examples/jsm/loaders/GLTFLoader.js'), out('three/addons/loaders/GLTFLoader.js')],
  [nm('three/examples/jsm/utils/BufferGeometryUtils.js'), out('three/addons/utils/BufferGeometryUtils.js')],
  [nm('three/examples/jsm/utils/SkeletonUtils.js'), out('three/addons/utils/SkeletonUtils.js')],
  [nm('@pixiv/three-vrm/lib/three-vrm.module.min.js'), out('three-vrm/three-vrm.module.js')],
  [nm('@mediapipe/tasks-vision/vision_bundle.mjs'), out('mediapipe/vision_bundle.mjs')],
  [nm('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'), out('fonts/inter-latin.woff2')],
  [nm('@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2'), out('fonts/inter-latin-ext.woff2')],
];
for (const f of fs.readdirSync(nm('@mediapipe/tasks-vision/wasm'))) {
  files.push([nm('@mediapipe/tasks-vision/wasm', f), out('mediapipe/wasm', f)]);
}

fs.rmSync(out(), { recursive: true, force: true });
for (const [from, to] of files) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}
console.log(`vendor: copied ${files.length} files to web/vendor`);
