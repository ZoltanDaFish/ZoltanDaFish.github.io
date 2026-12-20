// Trailz driver licenses, rebuilt from the game's Unity prefabs (Features/Driverlicense/Prefabs/Variants).
// The prefabs were resolved offline into flat draw lists (licenses.json): every Image is a textured mesh in
// license units with its vertex colour, material and mask depth; TMP text is pre-rendered from the Calps font
// with each text material's outline and drop shadow. This file only plays them back, the way the UI draws them:
//   in hierarchy order, blending in linear colour, Mask = stencil (alpha-tested), RectMask2D = clip rect.
// Shaders are ports of DriverLicense_HoloGrapihc and DriverLicense_HueShift; both read the license's world
// normal, which swings with DrivingLicenseViewSecondIdleAnimation (a 12 s loop, ±13° yaw, ±4° pitch).
// Max-level badges use BadgeLevel5 (the hue-shift shader over Badge_Level_5_Holo_Texture), as in the game.
// Clicking a license opens it on its own over a 90% black backdrop, with sharper textures (hd/).
(function () {
  const grid = document.querySelector('canvas[data-licenses]');
  if (!grid) return;
  const base = grid.dataset.licenses;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!grid.getContext('webgl2')) {
    grid.replaceWith(Object.assign(document.createElement('img'), { src: grid.dataset.fallback, alt: grid.getAttribute('aria-label') }));
    return;
  }

  // card frame in license units (body is 1026 × 617 around y = 108, plus the avatar poking out the top)
  const FRAME = { x: -560, y: -230, w: 1120, h: 690 };
  const CAM = 3200;          // camera distance in license units: gentle perspective on the turn
  const GAP = 0.06;          // gap between cards, as a fraction of a cell
  const NAMES = {
    NightCity: 'Night City', ThrowUpKrod: 'K-Rod throw-up', BlueThrowUp: 'Blue throw-up', CruiseTicket: 'Cruise ticket',
    Mountain: 'Mountain', LoveLetter: 'Love letter', MotherBoard: 'Motherboard', Circles: 'Holographic circles',
    Map: 'Map', Popcorn: 'Popcorn', SubwayCard: 'Subway card', CinemaTicket: 'Cinema ticket',
    Ace: 'Ace', Dice: 'Dice', PistonPop: 'Piston Pop', GasStation: 'Gas station',
  };

  const VERT = `#version 300 es
in vec4 a;                 // x, y in license units; u, v
uniform vec4 q;            // license rotation (Unity quaternion)
uniform vec4 cell;         // cell centre (ndc) and units -> ndc scale
out vec2 uv, pos;
vec3 rot(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
void main() {
  uv = a.zw; pos = a.xy;
  vec3 p = rot(q, vec3(a.xy, 0.0));
  float w = (${CAM.toFixed(1)} + p.z) / ${CAM.toFixed(1)};
  gl_Position = vec4((cell.xy * w + p.xy * cell.zw), 0.0, w);
}`;

  const FRAG = `#version 300 es
precision highp float;
in vec2 uv, pos;
out vec4 o;
uniform sampler2D tex, shineTex, holoTex;
uniform vec4 color;        // vertex colour, linear
uniform int shader;        // 0 ui, 1 holo, 2 hue
uniform int mode;          // holo: 0 solid, 1 softlight, 2 add; hue: 1 = with holo texture
uniform vec3 normal;       // world normal of the license
uniform vec4 clip;         // RectMask2D, license units
uniform bool alphaTest;
uniform vec4 c1, c2, c3, c4, c5;
uniform vec2 noiseScale, mainParallax;
uniform float parallaxStrength, effectStrength;
uniform vec3 disp;         // amount, noise scale, parallax amount

vec4 softLight(vec4 a, vec4 b) { return (1.0 - 2.0 * b) * a * a + 2.0 * b * a; }

// DriverLicense_HoloGrapihc
vec4 holo() {
  vec2 parallax = normal.xy * parallaxStrength;
  vec2 UV = fract(uv);
  vec2 noiseUV = UV * noiseScale + parallax;
  vec2 dispUV = UV * disp.y + parallax * disp.z;
  vec2 gx = dFdx(uv * noiseScale), gy = dFdy(uv * noiseScale);
  noiseUV.x += textureGrad(shineTex, dispUV, dFdx(uv * disp.y), dFdy(uv * disp.y)).g * disp.x;
  float n = textureGrad(shineTex, noiseUV, gx, gy).r;
  vec4 g = mix(
    mix(mix(c1, c2, smoothstep(0.0, 0.25, n)), mix(c2, c3, smoothstep(0.25, 0.5, n)), smoothstep(0.25, 0.5, n)),
    mix(mix(c3, c4, smoothstep(0.5, 0.75, n)), c5, smoothstep(0.75, 1.0, n)),
    smoothstep(0.5, 1.0, n));
  // fract() wraps the sprite like the game does; take the mip level from the unwrapped uv so the wrap seam
  // doesn't drop to the smallest mip
  vec2 mt = uv + parallax * mainParallax;
  vec4 m0 = textureGrad(tex, fract(mt), dFdx(mt), dFdy(mt));
  vec4 col;
  if (mode == 0) {
    col = color + vec4(g.rgb, 1.0) * effectStrength;
    col.a = m0.a * color.a * g.a;
  } else if (mode == 1) {
    vec4 m = m0 * color;
    col = softLight(m, vec4(g.rgb, 1.0) * effectStrength);
    col.a = m.a * color.a * g.a;
  } else {
    col = m0 + vec4(g.rgb, 1.0) * effectStrength;
    col.a = m0.a * color.a * g.a;
  }
  return col;
}

vec3 hueDegrees(vec3 c, float offset) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 P = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 Q = mix(vec4(P.xyw, c.r), vec4(c.r, P.yzx), step(P.x, c.r));
  float D = Q.x - min(Q.w, Q.y), E = 1e-10;
  vec3 hsv = vec3(abs(Q.z + (Q.w - Q.y) / (6.0 * D + E)), D / (Q.x + E), D == 0.0 ? Q.x : Q.x + E);
  float h = hsv.x + offset / 360.0;
  hsv.x = h < 0.0 ? h + 1.0 : h > 1.0 ? h - 1.0 : h;
  vec4 K2 = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 P2 = abs(fract(hsv.xxx + K2.xyz) * 6.0 - K2.www);
  return hsv.z * mix(K2.xxx, clamp(P2 - K2.xxx, 0.0, 1.0), hsv.y);
}

// DriverLicense_HueShift
vec4 hue() {
  float offset = normal.x * effectStrength;
  vec4 m = texture(tex, uv);
  if (mode == 1) {
    float mask = step(m.r, 0.5);
    m = mix(m, m * color, mask);
    m.rgb *= hueDegrees(texture(holoTex, uv).rgb, offset);
    return m;
  }
  return vec4(hueDegrees(m.rgb, offset), m.a);
}

void main() {
  if (pos.x < clip.x || pos.y < clip.y || pos.x > clip.z || pos.y > clip.w) discard;
  vec4 c = shader == 1 ? holo() : shader == 2 ? hue() : texture(tex, uv) * color;
  if (alphaTest && c.a < 0.001) discard;
  o = vec4(max(c.rgb, 0.0), clamp(c.a, 0.0, 1.0));
}`;

  // the scene is drawn into a linear sRGB target, then encoded for the canvas here
  const BLIT_V = `#version 300 es
in vec4 a; out vec2 uv; void main() { uv = a.zw; gl_Position = vec4(a.xy, 0.0, 1.0); }`;
  const BLIT_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tex;
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() { vec4 c = texture(tex, uv); o = vec4(toSrgb(c.rgb / max(c.a, 1e-5)) * c.a, c.a); }`;

  const lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const linear = c => [lin(c[0]), lin(c[1]), lin(c[2]), c[3]];

  // the idle loop, sampled at time t
  let data;
  function idle(t) {
    const { fps, duration, q } = data.idle;
    const n = q.length / 4;
    const f = ((t % duration) + duration) % duration * fps;
    const i = Math.floor(f) % n, j = (i + 1) % n, s = f - Math.floor(f);
    const r = [0, 1, 2, 3].map(k => q[i * 4 + k] * (1 - s) + q[j * 4 + k] * s);
    const len = Math.hypot(...r);
    return r.map(v => v / len);
  }
  const rotate = (q, v) => {
    const t = [2 * (q[1] * v[2] - q[2] * v[1]), 2 * (q[2] * v[0] - q[0] * v[2]), 2 * (q[0] * v[1] - q[1] * v[0])];
    return [v[0] + q[3] * t[0] + (q[1] * t[2] - q[2] * t[1]), v[1] + q[3] * t[1] + (q[2] * t[0] - q[0] * t[2]), v[2] + q[3] * t[2] + (q[0] * t[1] - q[1] * t[0])];
  };
  const phase = li => still ? li * 1.7 + 2.5 : li * 2.3;
  const cols = () => grid.clientWidth < 640 ? 2 : grid.clientWidth < 1000 ? 3 : 4;

  // one WebGL renderer per canvas: the grid draws every license, the zoom view one
  function renderer(canvas, hd) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true });
    function program(vs, fs) {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
      return { p, u };
    }
    const scene = program(VERT, FRAG), blit = program(BLIT_V, BLIT_F);
    const white = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

    const textures = [];   // id -> texture, or a promise while it loads
    function loadTexture(id) {
      if (textures[id]) return textures[id];
      const info = data.textures[id];
      return textures[id] = new Promise((ok, fail) => {
        const img = new Image();
        img.onload = () => {
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);          // Unity UVs start bottom left
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
          gl.texImage2D(gl.TEXTURE_2D, 0, info.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          const wrap = info.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
          ok(textures[id] = t);
        };
        img.onerror = fail;
        img.src = base + (hd && info.hd || info.src);
      });
    }
    const texturesOf = draws => [...new Set(draws.flatMap(d => [d.tex, d.stencil, d.holo]).filter(i => i >= 0))];

    // one vertex buffer for everything; each draw remembers its range
    const all = [];
    const draws = data.licenses.map(l => l.draws.map(d => {
      if (d.unmask) return d;
      const first = all.length / 4;
      all.push(...d.v);
      const out = { ...d, first, count: d.v.length / 4, color: linear(d.c) };
      delete out.v;
      if (d.shader === 'holo') out.colors = d.colors.map(linear);
      return out;
    }));
    all.push(-1, -1, 0, 0, 1, -1, 1, 0, 1, 1, 1, 1, -1, -1, 0, 0, 1, 1, 1, 1, -1, 1, 0, 1);
    const blitFirst = all.length / 4 - 6;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(all), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

    let fbo, msaa, resolveFbo, resolveTex, size = [0, 0];
    function targets(w, h) {
      if (size[0] === w && size[1] === h) return;
      size = [w, h];
      const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
      msaa = msaa || { color: gl.createRenderbuffer(), stencil: gl.createRenderbuffer() };
      gl.bindRenderbuffer(gl.RENDERBUFFER, msaa.color);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.SRGB8_ALPHA8, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, msaa.stencil);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, w, h);
      fbo = fbo || gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaa.color);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, msaa.stencil);
      resolveTex = resolveTex || gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, resolveTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      resolveFbo = resolveFbo || gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, resolveTex, 0);
    }

    function drawOne(d, alphaTest) {
      const u = scene.u;
      const tex = id => id >= 0 && textures[id] instanceof WebGLTexture ? textures[id] : white;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex(d.tex));
      gl.uniform4fv(u.color, d.color);
      gl.uniform1i(u.alphaTest, alphaTest);
      gl.uniform4fv(u.clip, d.clip || [-1e9, -1e9, 1e9, 1e9]);
      if (d.shader === 'holo') {
        gl.uniform1i(u.shader, 1);
        gl.uniform1i(u.mode, { solid: 0, soft: 1, add: 2 }[d.mode]);
        d.colors.forEach((c, i) => gl.uniform4fv(u['c' + (i + 1)], c));
        gl.uniform2fv(u.noiseScale, d.noise);
        gl.uniform2fv(u.mainParallax, d.mainParallax);
        gl.uniform1f(u.parallaxStrength, d.parallax);
        gl.uniform1f(u.effectStrength, d.strength);
        gl.uniform3fv(u.disp, d.disp.map(v => v || 0));
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, tex(d.stencil));
      } else if (d.shader === 'hue') {
        gl.uniform1i(u.shader, 2);
        gl.uniform1i(u.mode, d.holo === -1 ? 0 : 1);
        gl.uniform1f(u.effectStrength, d.strength);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, tex(d.holo));
      } else gl.uniform1i(u.shader, 0);
      gl.drawArrays(gl.TRIANGLES, d.first, d.count);
    }

    // which licenses, laid out how: a list of [license index, cols, rows]
    function draw(time, list, ncols) {
      const rows = Math.ceil(list.length / ncols);
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      targets(w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clearStencil(0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.STENCIL_TEST);
      gl.useProgram(scene.p);
      const u = scene.u;
      gl.uniform1i(u.tex, 0); gl.uniform1i(u.shineTex, 1); gl.uniform1i(u.holoTex, 2);
      // units -> ndc, with square pixels: ky = kx * w / h
      const cellW = 2 / ncols, cellH = 2 / rows;
      const gap = list.length > 1 ? GAP : 0.02;
      const kx = (1 - gap) * Math.min(cellW / FRAME.w, (cellH / FRAME.h) * (h / w)), ky = kx * w / h;
      const ox = FRAME.x + FRAME.w / 2, oy = FRAME.y + FRAME.h / 2;   // keep the frame centred in its cell

      list.forEach((li, slot) => {
        const cx = -1 + cellW * (slot % ncols + 0.5), cy = 1 - cellH * (Math.floor(slot / ncols) + 0.5);
        const q = idle((still ? 0 : time / 1000) + phase(li));
        const n = rotate(q, [0, 0, -1]);
        gl.uniform4f(u.q, ...q);
        gl.uniform4f(u.cell, cx - ox * kx, cy - oy * ky, kx, ky);
        gl.uniform3f(u.normal, n[0], n[1], n[2]);
        const masks = [];
        for (const d of draws[li]) {
          if (d.unmask) {
            // undo the mask's stencil write
            const m = masks.pop();
            gl.colorMask(false, false, false, false);
            gl.stencilFunc(gl.EQUAL, m.depth + 1, 0xff);
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.DECR);
            drawOne(m, true);
            gl.colorMask(true, true, true, true);
            continue;
          }
          if (d.mask) {
            masks.push(d);
            gl.colorMask(d.show, d.show, d.show, d.show);
            gl.stencilFunc(gl.EQUAL, d.depth, 0xff);
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
            drawOne(d, true);
            gl.colorMask(true, true, true, true);
            continue;
          }
          gl.stencilFunc(gl.EQUAL, d.depth, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
          drawOne(d, false);
        }
      });

      // resolve the multisampled linear image and encode it to sRGB on the canvas
      gl.disable(gl.STENCIL_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolveFbo);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.useProgram(blit.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, resolveTex);
      gl.uniform1i(blit.u.tex, 0);
      gl.drawArrays(gl.TRIANGLES, blitFirst, 6);
    }

    // load what a set of licenses needs; resolves once all of it is on the GPU
    const load = list => Promise.all(texturesOf(list.flatMap(li => draws[li])).map(loadTexture));
    return { draw, load };
  }

  // ---------- the grid, with a button over every license ----------
  const wrap = document.createElement('div');
  wrap.className = 'licenses-wrap';
  grid.replaceWith(wrap);
  wrap.append(grid);
  const buttons = document.createElement('div');
  buttons.className = 'licenses-buttons';
  wrap.append(buttons);

  let gridView, zoomView, ready = false, visible = false, all = [];
  function layout() {
    const c = cols(), rows = Math.ceil(all.length / c);
    const want = `${c * FRAME.w} / ${rows * FRAME.h}`;
    if (grid.style.aspectRatio !== want) grid.style.aspectRatio = want;
    buttons.style.gridTemplateColumns = `repeat(${c}, 1fr)`;
    return c;
  }

  async function init() {
    data = await fetch(base + 'licenses.json').then(r => r.json());
    all = data.licenses.map((_, i) => i);
    try { gridView = renderer(grid, false); } catch (e) { console.error('licenses', e.message); return; }
    data.licenses.forEach((l, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `Zoom into the ${NAMES[l.id] || l.id} license`);
      b.addEventListener('click', () => open(i, b));
      buttons.append(b);
    });
    layout();
    await gridView.load(all);
    ready = true;
    if (still) gridView.draw(0, all, layout());
  }

  // ---------- zoom ----------
  let modal, zoomCanvas, zoomed = -1, zoomReady = -1, returnFocus;
  function buildModal() {
    modal = document.createElement('div');
    modal.className = 'license-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.hidden = true;
    zoomCanvas = document.createElement('canvas');
    zoomCanvas.setAttribute('role', 'img');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'license-modal-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    close.addEventListener('click', shut);
    modal.append(zoomCanvas, close);
    // a click anywhere but the license itself closes it
    modal.addEventListener('click', e => { if (e.target === modal) shut(); });
    addEventListener('keydown', e => { if (e.key === 'Escape' && zoomed >= 0) shut(); });
    document.body.append(modal);
    zoomView = renderer(zoomCanvas, true);
  }
  function sizeZoom() {
    const k = Math.min(innerWidth * 0.94 / FRAME.w, innerHeight * 0.9 / FRAME.h) * 0.8;
    zoomCanvas.style.width = `${Math.round(FRAME.w * k)}px`;
    zoomCanvas.style.height = `${Math.round(FRAME.h * k)}px`;
  }
  async function open(i, from) {
    if (!modal) buildModal();
    returnFocus = from;
    zoomed = i;
    const name = NAMES[data.licenses[i].id] || data.licenses[i].id;
    modal.setAttribute('aria-label', `${name} driver license`);
    zoomCanvas.setAttribute('aria-label', `${name} driver license, zoomed in`);
    sizeZoom();
    modal.hidden = false;
    document.documentElement.classList.add('license-open');
    modal.querySelector('.license-modal-close').focus();
    // the backdrop comes up at once; the license as soon as its textures are in
    zoomReady = -1;
    const ctx = zoomCanvas.getContext('webgl2');
    ctx.clearColor(0, 0, 0, 0); ctx.clear(ctx.COLOR_BUFFER_BIT);
    await zoomView.load([i]);
    if (zoomed !== i) return;
    zoomReady = i;
    zoomView.draw(performance.now(), [i], 1);
  }
  function shut() {
    zoomed = zoomReady = -1;
    modal.hidden = true;
    document.documentElement.classList.remove('license-open');
    returnFocus?.focus();
  }
  addEventListener('resize', () => {
    if (zoomed >= 0) { sizeZoom(); if (zoomReady === zoomed) zoomView.draw(performance.now(), [zoomed], 1); }
    if (ready && still && visible) gridView.draw(0, all, layout());
  });

  // load when the grid is a screen away; animate only what is on screen, at 30fps like the cards
  new IntersectionObserver((entries, obs) => {
    if (entries.some(e => e.isIntersecting)) { obs.disconnect(); init(); }
  }, { rootMargin: '100% 0px' }).observe(grid);
  new IntersectionObserver(entries => {
    visible = entries[0].isIntersecting;
    if (ready && still && visible) gridView.draw(0, all, layout());
  }).observe(grid);

  if (!still) {
    let last = 0;
    (function frame(now) {
      if (now - last > 30) {
        last = now;
        if (zoomed >= 0) { if (zoomReady === zoomed) zoomView.draw(now, [zoomed], 1); }
        else if (ready && visible) gridView.draw(now, all, layout());
      }
      requestAnimationFrame(frame);
    })(performance.now());
  }
})();
