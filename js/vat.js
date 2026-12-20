// VAT crowd viewer: a Trailz crowd character (low-poly mesh + vertex animation textures) played
// back the way the game's OpenVatSimpleCrowd shader does it. Each column of the VAT is one vertex,
// each row one frame; the colour is that vertex's offset in cm from the rest pose, remapped 0..1
// between the export's min and max. The normals texture holds the matching normal per frame.
// Packed from the Unity repo by _tools/vat/export.mjs. Drag the model to turn it.
(function () {
  const fig = document.querySelector('[data-vat]');
  if (!fig) return;
  const base = fig.dataset.vat;
  const canvas = fig.querySelector('canvas');
  const playBtn = fig.querySelector('.vat-play');
  const scrub = fig.querySelector('.vat-scrub');
  const readout = fig.querySelector('.vat-frame');
  const heads = fig.querySelectorAll('.vat-playhead');
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true });
  if (!gl) { fig.querySelector('.vat-stage').hidden = true; return; }

  const VERT = `#version 300 es
in vec3 pos; in vec3 nrm; in vec2 uv0; in vec2 uv1;
uniform sampler2D vat, vnrm;
uniform float frame;
uniform float rows;      // rows in the original texture; the files are cropped to the animated ones
uniform vec3 vmin, vmax;
uniform mat4 mvp;
uniform float yaw;
out vec2 uv; out vec3 n;
void main() {
  ivec2 size = textureSize(vat, 0);
  // the game's VatCore: uv1.y moves down one row per frame. Counted from the top, that row is
  // (1 - uv1.y) * rows + frame; the texture was uploaded flipped, so texel rows count from the bottom
  float top = floor((1.0 - uv1.y) * rows + frame);
  ivec2 px = ivec2(clamp(uv1.x * float(size.x), 0.0, float(size.x - 1)),
                   clamp(float(size.y) - 1.0 - top, 0.0, float(size.y - 1)));
  vec3 p = pos + mix(vmin, vmax, texelFetch(vat, px, 0).rgb);
  n = texelFetch(vnrm, px, 0).rgb * 2.0 - 1.0;
  uv = uv0;
  gl_Position = mvp * vec4(p, 1.0);
}`;
  const FRAG = `#version 300 es
precision highp float;
in vec2 uv; in vec3 n; out vec4 o;
uniform sampler2D color;
uniform vec3 light;
void main() {
  // plain lighting: one soft key light plus ambient
  vec3 base = texture(color, uv).rgb;
  float d = max(dot(normalize(light), normalize(n)), 0.0);
  o = vec4(base * (0.45 + 0.65 * d), 1.0);
}`;

  function program() {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    ['pos', 'nrm', 'uv0', 'uv1'].forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  const texture = (img, data) => new Promise((ok, fail) => {
    const im = new Image();
    im.onload = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, im);
      // data textures are read texel by texel; the colour map is filtered
      const f = data ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      ok(t);
    };
    im.onerror = fail;
    im.src = base + img;
  });

  // column-major perspective * view * model
  function matrix(aspect, yaw, pitch, b) {
    const c = b[0].map((v, i) => (v + b[1][i]) / 2);
    const r = Math.hypot(...b[0].map((v, i) => b[1][i] - v)) / 2;
    const fov = 0.6, dist = r / Math.sin(fov / 2) * 1.02;
    const f = 1 / Math.tan(fov / 2), near = dist - r * 1.5, far = dist + r * 1.5;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // model: centre, turn about y, tilt about x, push back
    const R = [cy, sp * sy, -cp * sy, 0, 0, cp, sp, 0, sy, -sp * cy, cp * cy, 0, 0, 0, 0, 1];
    const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -c[0], -c[1], -c[2], 1];
    const V = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -dist, 1];
    const P = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    const mul = (a, m) => { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * m[j * 4 + k]; return o; };
    return mul(P, mul(V, mul(R, T)));
  }

  let meta, prog, count, tex = {}, frame = 0, playing = false, last = 0, yaw = 0.5, pitch = 0.12, visible = false, ready = false;
  let LOOP = 1;      // frames in the animation (each character's vat.json); later rows hold the rest pose
  const FPS = 30;
  const picker = fig.querySelector('.vat-picker');
  const imgs = fig.querySelectorAll('.vat-tex img');
  const cache = {};  // id -> { meta, vao, tex }

  async function loadCharacter(id) {
    if (cache[id]) return cache[id];
    const dir = id + '/';
    const [m, bin] = await Promise.all([fetch(base + dir + 'vat.json').then(r => r.json()), fetch(base + dir + 'mesh.bin').then(r => r.arrayBuffer())]);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(bin, 0, m.vertices * 10), gl.STATIC_DRAW);
    [[0, 3, 0], [1, 3, 12], [2, 2, 24], [3, 2, 32]].forEach(([i, n, off]) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, off);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(bin, m.vertices * 40, m.indices), gl.STATIC_DRAW);
    const t = {};
    [t.vat, t.vnrm, t.color] = await Promise.all([texture(dir + 'vat.png', true), texture(dir + 'vnrm.png', true), texture(dir + 'color.webp', false)]);
    return cache[id] = { meta: m, vao, tex: t };
  }

  async function show(id) {
    const c = await loadCharacter(id);
    meta = c.meta; tex = c.tex; count = meta.indices; LOOP = meta.loop;
    gl.bindVertexArray(c.vao);
    imgs.forEach((img, i) => { img.width = meta.width; img.height = meta.loop; img.src = base + id + (i ? '/vnrm.png' : '/vat.png'); });
    picker.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === id));
    scrub.max = LOOP - 1;
    frame = 0;
    ready = true;
    draw();
  }

  async function init() {
    try {
      prog = program();
      const list = await fetch(base + 'characters.json').then(r => r.json());
      for (const ch of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.id = ch.id;
        b.textContent = ch.label;
        b.addEventListener('click', () => show(ch.id));
        picker.append(b);
      }
      await show(list[0].id);
    } catch (e) { console.error('vat', e.message); }
  }

  function draw() {
    if (!ready) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(prog);
    const u = n => gl.getUniformLocation(prog, n);
    gl.uniformMatrix4fv(u('mvp'), false, matrix(w / h, yaw, pitch, meta.bounds));
    gl.uniform1f(u('frame'), Math.floor(frame));
    gl.uniform1f(u('rows'), meta.height);
    gl.uniform3fv(u('vmin'), meta.min);
    gl.uniform3fv(u('vmax'), meta.max);
    gl.uniform3f(u('light'), 0.5, 0.8, 0.6);
    [['vat', tex.vat], ['vnrm', tex.vnrm], ['color', tex.color]].forEach(([n, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(u(n), i);
    });
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    // the row being read, on the textures beside the model
    const f = Math.floor(frame);
    heads.forEach(hd => { hd.style.top = `${(f + 0.5) / LOOP * 100}%`; });
    scrub.value = f;
    readout.textContent = `Frame ${f + 1} / ${LOOP}`;
  }

  function setPlaying(on) {
    playing = on;
    playBtn.textContent = on ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', on);
    last = performance.now();
    if (on) requestAnimationFrame(tick);
  }
  function tick(now) {
    if (!playing) return;
    if (visible) {
      frame = (frame + (now - last) / 1000 * FPS) % LOOP;
      draw();
    }
    last = now;
    requestAnimationFrame(tick);
  }
  playBtn.addEventListener('click', () => ready && setPlaying(!playing));
  scrub.addEventListener('input', () => { if (playing) setPlaying(false); frame = +scrub.value; draw(); });

  // drag to turn the model
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
    pitch = Math.max(-0.6, Math.min(0.9, drag.pitch + (e.clientY - drag.y) * 0.01));
    draw();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  addEventListener('resize', draw);

  new IntersectionObserver((entries, obs) => {
    if (entries.some(e => e.isIntersecting)) { obs.disconnect(); init(); }
  }, { rootMargin: '100% 0px' }).observe(canvas);
  new IntersectionObserver(entries => { visible = entries[0].isIntersecting; }).observe(canvas);
})();
