// =====================================================================
//  Фоновый поток: распаковка запечённого тайла и сборка 3D-геометрии.
//  Запускается из Blob вместе с earcut (работает и с диска, file://).
//  На выходе — готовые типизированные массивы для three.js (transfer).
// =====================================================================
window.TPM_GEO_WORKER = function () {
  "use strict";
  // ---------- чтение двоичного формата (varint/zigzag) ----------
  let B, P;
  const u8 = () => B[P++];
  const vr = () => { let r = 0, s = 0, c; do { c = B[P++]; r += (c & 0x7f) * Math.pow(2, s); s += 7; } while (c >= 0x80); return r; };
  const sv = () => { const n = vr(); return n % 2 ? -(n + 1) / 2 : n / 2; };
  const u24 = () => (B[P++] << 16) | (B[P++] << 8) | B[P++];
  const pts = () => { const n = vr(), o = new Float32Array(n * 2); let x = 0, y = 0; for (let i = 0; i < n; i++) { x += sv(); y += sv(); o[i * 2] = x / 10; o[i * 2 + 1] = y / 10; } return o; };
  const td = new TextDecoder();
  const str = () => { const n = vr(), s = td.decode(B.subarray(P, P + n)); P += n; return s; };

  // ---------- сборщик геометрии ----------
  // drape — плоские слои (земля, дороги, вода): треугольники режутся по сетке рельефа и ложатся на неё.
  // off — смещение по высоте для твёрдых объектов: число (здание целиком на одной отметке) или
  // функция (x, y, z) (настил моста над долиной). Вершины без off получают высоту земли под собой.
  class Geo {
    constructor(withExtra, drape) { this.p = []; this.n = []; this.c = []; this.i = []; this.e = withExtra ? [] : null; this.f = []; this.off = null; this.drape = !!drape; }
    get vc() { return this.p.length / 3; }
    v(x, y, z, nx, ny, nz, r, g, b, a, eu, ev) {
      let fx = 0;
      if (this.off !== null) { y += typeof this.off === "number" ? this.off : this.off(x, y, z); fx = 1; }
      this.p.push(x, y, z); this.n.push(nx * 127 | 0, ny * 127 | 0, nz * 127 | 0, 0); this.c.push(r, g, b, a); this.f.push(fx);
      if (this.e) this.e.push(eu, ev);
    }
    tri(a, b, c) { this.i.push(a, b, c); }
    terrain() {
      const Pp = this.p, F = this.f, n0 = Pp.length / 3, need = new Uint8Array(n0), I = this.i, keep = [];
      if (!this.drape) { for (let k = 0; k < n0; k++) if (!F[k]) Pp[k * 3 + 1] += hT(Pp[k * 3], Pp[k * 3 + 2]); return; }
      const s = TER.s, gx = TER.x0 - OX, gz = TER.z0 - OZ, nn = [0, 0, 0];
      const U = (k) => (Pp[k * 3] - gx) / s, W = (k) => (Pp[k * 3 + 2] - gz) / s;
      const inside = (f0, f1, f2) => { const lo = Math.min(f0, f1, f2), hi = Math.max(f0, f1, f2); return Math.floor(lo) + 1 < hi; };
      const Cc = this.c, Nn = this.n;
      const rec = (k) => [Pp[k * 3], Pp[k * 3 + 1], Pp[k * 3 + 2], Cc[k * 4], Cc[k * 4 + 1], Cc[k * 4 + 2], Cc[k * 4 + 3]];
      const lerp = (p, q, t) => { const o = new Array(7); for (let m = 0; m < 7; m++) o[m] = p[m] + (q[m] - p[m]) * t; return o; };
      const fam = [(v) => (v[0] - gx) / s, (v) => (v[2] - gz) / s, (v) => (v[0] - gx) / s + (v[2] - gz) / s];
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t], b = I[t + 1], c = I[t + 2];
        if (F[a] || F[b] || F[c]) { keep.push(a, b, c); if (!F[a]) need[a] = 1; if (!F[b]) need[b] = 1; if (!F[c]) need[c] = 1; continue; }
        const ua = U(a), ub = U(b), uc = U(c), wa = W(a), wb = W(b), wc = W(c);
        if (!inside(ua, ub, uc) && !inside(wa, wb, wc) && !inside(ua + wa, ub + wb, uc + wc)) { keep.push(a, b, c); need[a] = need[b] = need[c] = 1; continue; }
        // разрезать по линиям сетки: вертикали, горизонтали, диагонали клеток
        let polys = [[rec(a), rec(b), rec(c)]];
        for (const F2 of fam) {
          const nxt = [];
          for (let poly of polys) {
            let lo = Infinity, hi = -Infinity; for (const v of poly) { const f = F2(v); if (f < lo) lo = f; if (f > hi) hi = f; }
            for (let k = Math.floor(lo) + 1; k < hi && poly.length >= 3; k++) {
              const A = [], Bq = [];
              for (let m = 0; m < poly.length; m++) {
                const p = poly[m], q = poly[(m + 1) % poly.length], fp = F2(p) - k, fq = F2(q) - k;
                if (fp < -1e-7) A.push(p); else if (fp > 1e-7) Bq.push(p); else { A.push(p); Bq.push(p); } // точка на линии — в обе части
                if ((fp < -1e-7 && fq > 1e-7) || (fp > 1e-7 && fq < -1e-7)) { const r = lerp(p, q, fp / (fp - fq)); A.push(r); Bq.push(r); }
              }
              if (A.length >= 3) nxt.push(A);
              poly = Bq;
            }
            if (poly.length >= 3) nxt.push(poly);
          }
          polys = nxt;
        }
        for (const poly of polys) {
          const base = Pp.length / 3;
          for (const v of poly) {
            nT(v[0], v[2], nn);
            Pp.push(v[0], v[1] + hT(v[0], v[2]), v[2]); Nn.push(nn[0] * 127 | 0, nn[1] * 127 | 0, nn[2] * 127 | 0, 0); Cc.push(v[3] | 0, v[4] | 0, v[5] | 0, v[6] | 0); F.push(1);
          }
          for (let m = 1; m < poly.length - 1; m++) keep.push(base, base + m, base + m + 1);
        }
      }
      for (let k = 0; k < n0; k++) if (need[k]) { const x = Pp[k * 3], z = Pp[k * 3 + 2]; Pp[k * 3 + 1] += hT(x, z); if (Nn[k * 4 + 1] > 100) { nT(x, z, nn); Nn[k * 4] = nn[0] * 127 | 0; Nn[k * 4 + 1] = nn[1] * 127 | 0; Nn[k * 4 + 2] = nn[2] * 127 | 0; } }
      this.i = keep;
    }
    pack() {
      if (TER) this.terrain();
      const vc = this.vc, p = new Float32Array(this.p), I = vc > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i);
      const ch = TILEM ? chunkSort(p, I, TILEM) : null;
      return { p, n: new Int8Array(this.n), c: new Uint8Array(this.c), e: this.e ? new Int16Array(this.e) : null, i: I, ch };
    }
  }
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
  // Оптимизация отрисовки: треугольники тайла сортируются по ячейкам CH×CH (по центру треугольника),
  // ch — таблица ячеек [начало, число индексов, центр x, y, z, радиус]. Главный поток делает из каждой
  // ячейки отдельный меш со своей ограничивающей сферой — three.js рисует только ячейки в кадре.
  let TILEM = 0;
  const CH = 5;
  function chunkSort(P, I, T) {
    const cell = T / CH, nt = I.length / 3, cid = new Uint8Array(nt), cnt = new Uint32Array(CH * CH);
    const cl = (v) => { const k = Math.floor(v / cell); return k < 0 ? 0 : k >= CH ? CH - 1 : k; };
    for (let t = 0; t < nt; t++) {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      const k = cl((P[a + 2] + P[b + 2] + P[c + 2]) / 3) * CH + cl((P[a] + P[b] + P[c]) / 3);
      cid[t] = k; cnt[k]++;
    }
    const start = new Uint32Array(CH * CH), fill = new Uint32Array(CH * CH);
    for (let k = 1; k < CH * CH; k++) start[k] = start[k - 1] + cnt[k - 1] * 3;
    const src = I.slice();
    for (let t = 0; t < nt; t++) { const k = cid[t], o = start[k] + fill[k]++ * 3; I[o] = src[t * 3]; I[o + 1] = src[t * 3 + 1]; I[o + 2] = src[t * 3 + 2]; }
    const out = [];
    for (let k = 0; k < CH * CH; k++) {
      if (!cnt[k]) continue;
      let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
      for (let j = start[k], e = start[k] + cnt[k] * 3; j < e; j++) {
        const v = I[j] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      out.push(start[k], cnt[k] * 3, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 1);
    }
    return new Float32Array(out);
  }
  // деревья: высота земли под каждым и признак «одиночное» (в радиусе 9 м меньше двух соседей;
  // породы дендрария — коды 85..161 — посажены нарочно и одиночными не считаются)
  function treeExtra(tr) {
    const n = tr.length / 3, Y = new Float32Array(n), iso = new Uint8Array(n), G = 9, grid = new Map();
    for (let i = 0; i < n; i++) { Y[i] = hT(tr[i * 3], tr[i * 3 + 1]); const k = Math.floor(tr[i * 3] / G) * 4096 + Math.floor(tr[i * 3 + 1] / G); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(i); }
    for (let i = 0; i < n; i++) {
      const x = tr[i * 3], z = tr[i * 3 + 1], gx = Math.floor(x / G), gz = Math.floor(z / G); let cnt = 0;
      for (let a = -1; a <= 1 && cnt < 2; a++) for (let b = -1; b <= 1 && cnt < 2; b++) {
        const l = grid.get((gx + a) * 4096 + gz + b);
        if (l) for (const j of l) { if (j === i) continue; const dx = tr[j * 3] - x, dz = tr[j * 3 + 1] - z; if (dx * dx + dz * dz < G * G && ++cnt >= 2) break; }
      }
      const u = Math.round(tr[i * 3 + 2] * 85) - 85;
      iso[i] = cnt < 2 && !(u >= 0 && u < 77) ? 1 : 0;
    }
    return { Y, iso };
  }

  // ---------- рельеф (сетка из js/terrain.js, координаты тайла) ----------
  let TER = null, OX = 0, OZ = 0;
  function hT(x, z) {
    if (!TER) return 0;
    let u = (x + OX - TER.x0) / TER.s, v = (z + OZ - TER.z0) / TER.s;
    u = u < 0 ? 0 : u > TER.W - 1.0001 ? TER.W - 1.0001 : u; v = v < 0 ? 0 : v > TER.H - 1.0001 ? TER.H - 1.0001 : v;
    const i = u | 0, j = v | 0, fx = u - i, fz = v - j, H = TER.Hn, W = TER.W;
    const a = H[j * W + i], b = H[j * W + i + 1], c = H[(j + 1) * W + i], d = H[(j + 1) * W + i + 1];
    return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }
  // нормаль склона; наклон для освещения чуть усилен — «отмывка» рельефа
  function nT(x, z, o) {
    const e = 3, dx = (hT(x + e, z) - hT(x - e, z)) / (2 * e) * 4, dz = (hT(x, z + e) - hT(x, z - e)) / (2 * e) * 4, L = Math.hypot(dx, 1, dz);
    o[0] = -dx / L; o[1] = 1 / L; o[2] = -dz / L; return o;
  }
  // опора моста: настил идёт по прямой между съездами, а не по дну долины под ним
  function baseFn(b) {
    const [ax, az, bx, bz] = b, ha = hT(ax, az), hb = hT(bx, bz), dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    return (x, y, z) => { if (y < 0.05) return hT(x, z); const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)); return ha + (hb - ha) * t; };
  }
  const footMin = (fp) => { let m = Infinity; for (let i = 0; i < fp.length; i += 2) m = Math.min(m, hT(fp[i], fp[i + 1])); return m; };
  const centerH = (fp) => { let x = 0, z = 0; const n = fp.length / 2; for (let i = 0; i < fp.length; i += 2) { x += fp[i]; z += fp[i + 1]; } return hT(x / n, z / n); };

  // ---------- палитра земли (день) ----------
  const GCOL = { base: [156, 150, 124], 0: [150, 150, 118], 1: [168, 162, 150], 2: [150, 146, 138], 3: [126, 150, 84], 4: [88, 120, 62],
    5: [150, 152, 96], 6: [196, 180, 136], 7: [122, 140, 96], 8: [62, 108, 140], 9: [98, 150, 72], 10: [172, 162, 138], 11: [100, 136, 108],
    12: [130, 130, 128], 13: [150, 152, 124], 14: [178, 160, 120], 16: [140, 142, 118], 17: [112, 146, 76],
    18: [150, 132, 104], 19: [176, 174, 168], 20: [110, 140, 78] }; // 18 — пустырь, 19 — бетонная площадка, 20 — сад во дворе
  const GY = { 5: 0.01, 13: 0.012, 0: 0.02, 1: 0.024, 2: 0.026, 16: 0.028, 10: 0.03, 7: 0.032, 9: 0.05, 14: 0.05, 6: 0.034, 11: 0.036, 12: 0.04, 3: 0.044, 17: 0.046, 4: 0.048, 8: 0.06, 18: 0.03, 19: 0.034, 20: 0.05 };
  // дороги: ширина (м), цвет асфальта, высота
  const RW = { 0: 24, 1: 22, 2: 18, 3: 14, 4: 11, 5: 7.5, 6: 4.5, 7: 3, 8: 2.4, 9: 4.2, 10: 3.2, 11: 45, 12: 20, 13: 22, 14: 9, 15: 3 };
  const RC = { 0: [78, 78, 82], 1: [80, 80, 84], 2: [86, 86, 90], 3: [92, 91, 93], 4: [100, 98, 98], 5: [110, 107, 104], 6: [126, 122, 116],
    7: [150, 136, 106], 8: [200, 188, 152], 9: [122, 106, 92], 10: [112, 104, 98], 11: [96, 96, 98], 12: [112, 112, 112], 13: [62, 108, 140], 14: [62, 108, 140], 15: [70, 116, 146] };
  const SIDEWALK = [182, 176, 164];
  const GARDEN = [[108, 140, 76], [100, 134, 70], [116, 146, 82], [96, 128, 68], [112, 138, 74]];

  function hash(a, b) { let h = (a * 374761393 + b * 668265263) >>> 0; h = (h ^ (h >>> 13)) * 1274126177 >>> 0; return (h ^ (h >>> 16)) >>> 0; }

  const sarea = (r) => { let a = 0; const n = r.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1]; } return a; };
  function polyFill(G, rings, y, col, vary) {
    // MVT: внешний контур по часовой (площадь > 0), за ним его дырки (площадь < 0)
    const groups = [];
    for (const r of rings) {
      if (r.length < 6) continue;
      if (sarea(r) > 0 || !groups.length) groups.push([r]); else groups[groups.length - 1].push(r);
    }
    const k = 1 + vary;
    for (const g of groups) {
      let flat = g[0], holes = [];
      if (g.length > 1) {
        let len = 0; for (const r of g) len += r.length;
        flat = new Float32Array(len); let o = 0;
        for (let i = 0; i < g.length; i++) { if (i) holes.push(o / 2); flat.set(g[i], o); o += g[i].length; }
      }
      const idx = self.earcut(flat, holes.length ? holes : null);
      const base = G.vc, n = flat.length / 2;
      for (let i = 0; i < n; i++) G.v(flat[i * 2], y, flat[i * 2 + 1], 0, 1, 0, clamp(col[0] * k), clamp(col[1] * k), clamp(col[2] * k), 255);
      for (let i = 0; i < idx.length; i += 3) G.tri(base + idx[i], base + idx[i + 2], base + idx[i + 1]);
    }
  }

  // лента вдоль линии (митры + квадратные концы)
  function strip(G, l, w, y, col, ext, H) {
    const n = l.length / 2; if (n < 2) return;
    const hw = w / 2;
    const px = new Float32Array(n), pz = new Float32Array(n);
    for (let i = 0; i < n; i++) { px[i] = l[i * 2]; pz[i] = l[i * 2 + 1]; }
    // удлиняем концы на полширины (стыки на перекрёстках без щелей)
    if (ext) {
      let dx = px[1] - px[0], dz = pz[1] - pz[0], L = Math.hypot(dx, dz) || 1; px[0] -= dx / L * hw; pz[0] -= dz / L * hw;
      dx = px[n - 1] - px[n - 2]; dz = pz[n - 1] - pz[n - 2]; L = Math.hypot(dx, dz) || 1; px[n - 1] += dx / L * hw; pz[n - 1] += dz / L * hw;
    }
    const base = G.vc;
    for (let i = 0; i < n; i++) {
      let nx = 0, nz = 0;
      if (i > 0) { const dx = px[i] - px[i - 1], dz = pz[i] - pz[i - 1], L = Math.hypot(dx, dz) || 1; nx += -dz / L; nz += dx / L; }
      if (i < n - 1) { const dx = px[i + 1] - px[i], dz = pz[i + 1] - pz[i], L = Math.hypot(dx, dz) || 1; nx += -dz / L; nz += dx / L; }
      let L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L;
      // длина митры
      let m = 1;
      if (i > 0 && i < n - 1) { const dx = px[i + 1] - px[i], dz = pz[i + 1] - pz[i], l2 = Math.hypot(dx, dz) || 1; const c = nx * (-dz / l2) + nz * (dx / l2); m = Math.min(2.5, 1 / Math.max(0.3, c)); }
      const yy = y + (H ? H[i] : 0);
      G.v(px[i] + nx * hw * m, yy, pz[i] + nz * hw * m, 0, 1, 0, col[0], col[1], col[2], 255);
      G.v(px[i] - nx * hw * m, yy, pz[i] - nz * hw * m, 0, 1, 0, col[0], col[1], col[2], 255);
    }
    for (let i = 0; i < n - 1; i++) { const a = base + i * 2; G.tri(a, a + 2, a + 1); G.tri(a + 1, a + 2, a + 3); }
  }
  // пунктир (разметка)
  function dashes(G, l, off, w, y, col, dash, gap, H, skip) {
    const n = l.length / 2;
    let acc = 0;
    for (let i = 0; i < n - 1; i++) {
      const x0 = l[i * 2], z0 = l[i * 2 + 1], x1 = l[i * 2 + 2], z1 = l[i * 2 + 3];
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); if (L < 0.01) continue;
      const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
      let t = acc;
      while (t < L) {
        const t1 = Math.min(L, t + dash);
        if (t1 > t) {
          const ax = x0 + ux * t + nx * off, az = z0 + uz * t + nz * off, bx = x0 + ux * t1 + nx * off, bz = z0 + uz * t1 + nz * off;
          if (!skip || !skip((ax + bx) / 2, (az + bz) / 2)) {
            const base = G.vc, hw = w / 2, ya = y + (H ? H[i] + (H[i + 1] - H[i]) * t / L : 0), yb = y + (H ? H[i] + (H[i + 1] - H[i]) * t1 / L : 0);
            G.v(ax + nx * hw, ya, az + nz * hw, 0, 1, 0, col[0], col[1], col[2], 255); G.v(ax - nx * hw, ya, az - nz * hw, 0, 1, 0, col[0], col[1], col[2], 255);
            G.v(bx + nx * hw, yb, bz + nz * hw, 0, 1, 0, col[0], col[1], col[2], 255); G.v(bx - nx * hw, yb, bz - nz * hw, 0, 1, 0, col[0], col[1], col[2], 255);
            G.tri(base, base + 2, base + 1); G.tri(base + 1, base + 2, base + 3);
          }
        }
        t += dash + gap;
      }
      acc = t - L;
    }
  }

  // ---------- многоуровневые дороги ----------
  // Мосты и эстакады поднимаются плавными пандусами от свободных концов (соседние куски
  // моста и края тайла считаются продолжением), тоннели уходят вниз; высота зависит от
  // длины всей цепочки моста: мостик через арык — чуть выше земли, путепровод — 6–7 м,
  // второй ярус развязки (layer ≥ 2) — до 13 м.
  const sm01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  // мост или тоннель из двух-трёх вершин: высота считается в вершинах, и без промежуточных точек
  // короткий мост выходил плоским (обе вершины — съезды с нулевой высотой)
  function densify(l, step) {
    const o = [l[0], l[1]];
    for (let i = 2; i < l.length; i += 2) {
      const x0 = l[i - 2], z0 = l[i - 1], x1 = l[i], z1 = l[i + 1], k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
      for (let j = 1; j <= k; j++) o.push(x0 + (x1 - x0) * j / k, z0 + (z1 - z0) * j / k);
    }
    return new Float32Array(o);
  }
  // пересекает ли линия наземную дорогу или пути (не мост и не тоннель)
  function crosses(L, l) {
    const X = (ax, az, bx, bz, cx, cz, dx, dz) => { const d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx); if (!d) return false; const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d, u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d; return t > 0 && t < 1 && u > 0 && u < 1; };
    for (const [cls, fl, m] of L) {
      if (!(cls <= 6 || cls === 9 || cls === 10) || (fl & 10)) continue;
      for (let i = 2; i < l.length; i += 2) for (let j = 2; j < m.length; j += 2) if (X(l[i - 2], l[i - 1], l[i], l[i + 1], m[j - 2], m[j - 1], m[j], m[j + 1])) return true;
    }
    return false;
  }
  // OV: готовые профили линий, пересекающих край тайла (блок 7, tools/bake/seams.py) — сквозные по городу
  function profiles(L, T, OV) {
    const out = new Array(L.length).fill(null), key = (x, z) => Math.round(x * 2) + "," + Math.round(z * 2);
    const par = new Map(), find = (i) => { while (par.get(i) !== i) { par.set(i, par.get(par.get(i))); i = par.get(i); } return i; };
    const ends = new Map(), kind = (fl) => (fl & 2 ? 2 : fl & 8 ? 8 : 0), flat = new Set();
    L.forEach(([cls, fl, l], i) => {
      const k = kind(fl);
      if (!k) { if (cls < 13 && cls !== 8) for (const j of [0, l.length - 2]) flat.add(cls + ":" + key(l[j], l[j + 1])); return; }
      if (cls >= 13 || (cls === 8 && k !== 2)) return; par.set(i, i);
      for (const j of [0, l.length - 2]) { const kk = (cls === 8 ? "p" : "") + k + ":" + key(l[j], l[j + 1]); if (!ends.has(kk)) ends.set(kk, []); ends.get(kk).push(i); }
    });
    for (const list of ends.values()) for (let a = 1; a < list.length; a++) { const ra = find(list[0]), rb = find(list[a]); if (ra !== rb) par.set(ra, rb); }
    const lenOf = (l) => { let s = 0; for (let i = 2; i < l.length; i += 2) s += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]); return s; };
    const onEdge = (x, z) => x < 0.6 || z < 0.6 || x > T - 0.6 || z > T - 0.6;
    // цепочка, уходящая за край тайла, длиннее, чем видно здесь: высоту берём как у длинного моста,
    // иначе соседние тайлы поднимут её по-разному и на стыке будет ступенька
    const comp = new Map(), edge = new Set();
    for (const i of par.keys()) {
      const r = find(i), l = L[i][2]; comp.set(r, (comp.get(r) || 0) + lenOf(l));
      if (onEdge(l[0], l[1]) || onEdge(l[l.length - 2], l[l.length - 1])) edge.add(r);
    }
    const freeEnds = new Map();
    for (const i of par.keys()) {
      const [cls, fl, l] = L[i], k = kind(fl), n = l.length / 2, cl = comp.get(find(i)), clH = edge.has(find(i)) ? Math.max(cl, 48) : cl;
      // свободный конец — не продолжается тем же мостом/тоннелем; на краю тайла — только если там же
      // начинается обычный (не мостовой) участок того же класса
      const free = (j) => (!onEdge(l[j], l[j + 1]) || flat.has(cls + ":" + key(l[j], l[j + 1]))) && (ends.get((cls === 8 ? "p" : "") + k + ":" + key(l[j], l[j + 1])) || []).length < 2;
      const f0 = free(0), f1 = free(l.length - 2);
      if (k === 2) { const r = find(i); if (!freeEnds.has(r)) freeEnds.set(r, []); if (f0) freeEnds.get(r).push(l[0], l[1]); if (f1) freeEnds.get(r).push(l[l.length - 2], l[l.length - 1]); }
      const cum = new Float32Array(n); for (let j = 1; j < n; j++) cum[j] = cum[j - 1] + Math.hypot(l[j * 2] - l[j * 2 - 2], l[j * 2 + 1] - l[j * 2 - 1]);
      const tot = cum[n - 1], H = new Float32Array(n);
      let Hm, R;
      if (cls === 8) { // пешеходный мост: над дорогой/путями — переход на опорах со ступенями, иначе — горбатый мостик
        H.over = crosses(L, l);
        if (H.over) { Hm = 5.4; R = Math.max(4, Math.min(9, cl / 2.4)); } else { Hm = Math.min(2.8, 1.0 + cl / 18); R = Math.max(3, Math.min(cl * 0.42, 14)); }
      } else if (k === 2) {
        Hm = clH < 30 ? 0.8 : Math.min(fl & 16 ? 13 : 6.8, 0.9 + clH / 8); R = Math.max(8, Math.min(fl & 16 ? 110 : 75, cl * 0.36));
        if (Hm > 0.8) Hm = Math.min(Hm, Math.max(0.8, R * 0.26)); // короткий мост — без «горба» круче ~26 %
      }
      else { Hm = -7; R = Math.max(10, Math.min(45, cl * 0.3)); }
      for (let j = 0; j < n; j++) { const d = Math.min(f0 ? cum[j] : 1e9, f1 ? tot - cum[j] : 1e9); H[j] = Hm * sm01(d / R); }
      out[i] = H;
    }
    // опорная прямая моста — между двумя самыми далёкими свободными концами всей цепочки
    for (const i of par.keys()) {
      const l = L[i][2]; if (kind(L[i][1]) !== 2 || !out[i]) continue;
      const fe = freeEnds.get(find(i)) || []; let best = [l[0], l[1], l[l.length - 2], l[l.length - 1]], bd = -1;
      for (let a = 0; a < fe.length; a += 2) for (let b = a + 2; b < fe.length; b += 2) { const d = Math.hypot(fe[a] - fe[b], fe[a + 1] - fe[b + 1]); if (d > bd) { bd = d; best = [fe[a], fe[a + 1], fe[b], fe[b + 1]]; } }
      out[i].base = best;
    }
    if (OV) for (const [i, h] of OV) if (out[i] && h.length === out[i].length) { h.base = out[i].base; h.over = out[i].over; out[i] = h; }
    return out;
  }
  // точки перекрёстков (общие вершины разных линий) — там не рисуем разметку
  function junctions(L) {
    const seen = new Map(), J = new Map(), key = (x, z) => Math.round(x) + "," + Math.round(z);
    L.forEach(([cls, fl, l], i) => {
      if (cls > 7 || fl & 8) return;
      for (let j = 0; j < l.length; j += 2) {
        const k = key(l[j], l[j + 1]), o = seen.get(k);
        if (!o) seen.set(k, { i, x: l[j], z: l[j + 1], r: RW[cls] / 2 + 1.2, multi: false });
        else if (o.i !== i) { o.multi = true; o.r = Math.max(o.r, RW[cls] / 2 + 1.2); }
      }
    });
    for (const o of seen.values()) if (o.multi) { const c = Math.floor(o.x / 16) + "," + Math.floor(o.z / 16); if (!J.has(c)) J.set(c, []); J.get(c).push(o); }
    return (x, z) => {
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = J.get((cx + a) + "," + (cz + b)); if (l) for (const o of l) if (Math.hypot(o.x - x, o.z - z) < o.r) return true; }
      return false;
    };
  }
  // нормали полилинии (для краёв ленты)
  function edgeNormals(l) {
    const n = l.length / 2, N = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      let nx = 0, nz = 0;
      if (i > 0) { const dx = l[i * 2] - l[i * 2 - 2], dz = l[i * 2 + 1] - l[i * 2 - 1], L2 = Math.hypot(dx, dz) || 1; nx += -dz / L2; nz += dx / L2; }
      if (i < n - 1) { const dx = l[i * 2 + 2] - l[i * 2], dz = l[i * 2 + 3] - l[i * 2 + 1], L2 = Math.hypot(dx, dz) || 1; nx += -dz / L2; nz += dx / L2; }
      const L3 = Math.hypot(nx, nz) || 1; N[i * 2] = nx / L3; N[i * 2 + 1] = nz / L3;
    }
    return N;
  }
  const DECK = [172, 168, 160], GIRDER = [128, 125, 120], PARA = [206, 202, 194], CAPC = [226, 222, 214], PILLAR = [152, 150, 144], WALL = [178, 174, 166], WALLB = [150, 146, 140];
  // брус-призма: центр (cx, cz), ось u — вдоль, a/b — полудлина/полуширина, от y0 до y1
  function prism(G, cx, cz, ux, uz, a, b, y0, y1, col, top = true) {
    const vx = -uz, vz = ux, P4 = [[a, -b], [a, b], [-a, b], [-a, -b]].map(([p, q]) => [cx + ux * p + vx * q, cz + uz * p + vz * q]);
    for (let k = 0; k < 4; k++) { const [px, pz] = P4[k], [qx, qz] = P4[(k + 1) % 4]; face(G, [[px, y0, pz], [qx, y0, qz], [qx, y1, qz], [px, y1, pz]], col, 255); }
    if (top) face(G, P4.map(([px, pz]) => [px, y1, pz]), col, 255);
  }
  // Мост, эстакада, путепровод. Низкие участки (съезды до ~3,6 м) — сплошные подпорные стенки до
  // земли (насыпь), высокие — толстая плита с балкой снизу на опорах-«молотках»; по краям —
  // бетонные парапеты со светлым верхом. metro — путепровод метро: узкая коробчатая балка на одиночных опорах.
  function bridgeDeck(G, l, H, w, metro) {
    const n = l.length / 2, N = edgeNormals(l), hw = w / 2, LOW = 3.6, step = metro ? 30 : 24;
    let acc = step / 2;
    for (let i = 0; i < n - 1; i++) {
      const h0 = H[i], h1 = H[i + 1]; if (Math.max(h0, h1) < 0.12) continue;
      const x0 = l[i * 2], z0 = l[i * 2 + 1], x1 = l[i * 2 + 2], z1 = l[i * 2 + 3];
      const E = (k, off, s) => [l[k * 2] + N[k * 2] * off * s, l[k * 2 + 1] + N[k * 2 + 1] * off * s];
      const low = Math.min(h0, h1) < LOW;
      for (const s of [1, -1]) {
        const [ax, az] = E(i, hw, s), [bx, bz] = E(i + 1, hw, s);
        if (low) { // подпорная стенка насыпи с цоколем
          face(G, [[ax, h0 + 0.2, az], [bx, h1 + 0.2, bz], [bx, 0.6, bz], [ax, 0.6, az]], WALL, 255);
          face(G, [[ax, 0.6, az], [bx, 0.6, bz], [bx, 0, bz], [ax, 0, az]], WALLB, 255);
        } else {
          face(G, [[ax, h0 + 0.2, az], [bx, h1 + 0.2, bz], [bx, h1 - 0.75, bz], [ax, h0 - 0.75, az]], DECK, 255);   // торец плиты
          const [cx, cz] = E(i, hw * 0.62, s), [dx, dz] = E(i + 1, hw * 0.62, s);                                     // балка под плитой
          face(G, [[cx, h0 - 0.75, cz], [dx, h1 - 0.75, dz], [dx, h1 - 1.9, dz], [cx, h0 - 1.9, cz]], GIRDER, 255);
          const [ex, ez] = E(i, hw, s), [fx, fz] = E(i + 1, hw, s);                                                   // нижняя кромка консоли
          face(G, [[ex, h0 - 0.75, ez], [fx, h1 - 0.75, fz], [dx, h1 - 0.75, dz], [cx, h0 - 0.75, cz]], k3c(DECK, 0.8), 255);
        }
        // парапет: наружная и внутренняя грани, светлый верх
        const [px, pz] = E(i, hw - 0.35, s), [qx, qz] = E(i + 1, hw - 0.35, s), ph = metro ? 1.6 : 1.05;
        face(G, [[ax, h0 + 0.2 + ph, az], [bx, h1 + 0.2 + ph, bz], [bx, h1 + 0.2, bz], [ax, h0 + 0.2, az]], PARA, 255);
        face(G, [[px, h0 + 0.2 + ph, pz], [qx, h1 + 0.2 + ph, qz], [qx, h1 + 0.2, qz], [px, h0 + 0.2, pz]], k3c(PARA, 0.92), 255);
        face(G, [[ax, h0 + 0.2 + ph, az], [bx, h1 + 0.2 + ph, bz], [qx, h1 + 0.2 + ph, qz], [px, h0 + 0.2 + ph, pz]], CAPC, 255);
      }
      // опоры
      const L2 = Math.hypot(x1 - x0, z1 - z0); if (!L2) continue;
      const ux = (x1 - x0) / L2, uz = (z1 - z0) / L2, vx = -uz, vz = ux;
      for (let t = acc; t < L2; t += step) {
        const h = h0 + (h1 - h0) * t / L2; if (h < LOW) continue;
        const cx = x0 + ux * t, cz = z0 + uz * t, top = h - 1.9;
        if (!metro && w > 13) for (const q of [-0.3, 0.3]) prism(G, cx + vx * w * q, cz + vz * w * q, ux, uz, 0.75, 0.75, -3.2, top - 1, PILLAR, false);
        else prism(G, cx, cz, ux, uz, metro ? 0.9 : 0.8, metro ? 1.1 : 0.9, -3.2, top - 1, PILLAR, false);
        prism(G, cx, cz, ux, uz, 0.9, hw * 0.78, top - 1, top, k3c(PILLAR, 1.05));                                   // ригель-«молоток»
      }
      acc = ((acc - L2) % step + step) % step;
    }
  }
  const k3c = (c, k) => [clamp(c[0] * k), clamp(c[1] * k), clamp(c[2] * k)];
  // Зебра поперёк ближайшей дороги: белые полосы вдоль движения через всю проезжую часть;
  // у перехода со светофором — стоп-линии перед ним (на двусторонней дороге — по своей половине).
  function crosswalks(G, C, L, PH) {
    const W = [236, 234, 226];
    const quad = (cx, cz, ux, uz, a0, a1, b0, b1, y) => {
      const vx = -uz, vz = ux, base = G.vc;
      for (const [a, b] of [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]) G.v(cx + ux * a + vx * b, y, cz + uz * a + vz * b, 0, 1, 0, W[0], W[1], W[2], 255);
      G.tri(base, base + 2, base + 1); G.tri(base, base + 3, base + 2); G.tri(base, base + 1, base + 2); G.tri(base, base + 2, base + 3);
    };
    for (let k = 0; k < C.length; k += 3) {
      const px = C[k], pz = C[k + 1], sig = C[k + 2] === 1;
      let best = null;
      L.forEach(([cls, fl, l], f) => {
        if (cls > 6 || (fl & 10)) return;
        for (let i = 2; i < l.length; i += 2) {
          const ax = l[i - 2], az = l[i - 1], dx = l[i] - ax, dz = l[i + 1] - az, q = dx * dx + dz * dz; if (q < 0.01) continue;
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / q)), d = Math.hypot(px - ax - dx * t, pz - az - dz * t);
          if (d < RW[cls] / 2 + 3 && (!best || d < best.d)) best = { d, cls, fl, f, i, t, ax, az, dx, dz, L: Math.sqrt(q) };
        }
      });
      if (!best) continue;
      const { cls, fl, f, i, t, ax, az, dx, dz } = best, ux = dx / best.L, uz = dz / best.L, cx = ax + dx * t, cz = az + dz * t;
      const H = PH[f], h = H ? H[i / 2 - 1] + (H[i / 2] - H[i / 2 - 1]) * t : 0;
      const y = 0.2 + (12 - Math.min(cls, 12)) * 0.006 + h + 0.005, hw = RW[cls] / 2 - 0.4, cw = cls <= 2 ? 6 : cls === 3 ? 5 : 4;
      for (let b = -hw + 0.3; b <= hw - 0.7; b += 1.4) quad(cx, cz, ux, uz, -cw / 2, cw / 2, b, b + 0.75, y);
      if (sig) { // стоп-линии
        const d = cw / 2 + 1.6;
        if (fl & 1) quad(cx, cz, ux, uz, -d - 0.4, -d, -hw, hw, y);
        else { quad(cx, cz, ux, uz, -d - 0.4, -d, 0, hw, y); quad(cx, cz, ux, uz, d, d + 0.4, -hw, 0, y); }
      }
    }
  }
  // ---------- вода ниже берега ----------
  // Каналы и реки Ташкента текут в бетонных руслах: зеркало воды на 2–3 м ниже набережной,
  // у прудов и озёр — около метра. Над водой в земле вырезается «окно» (маска wmask + трафарет
  // в материале земли), а по краю — наклонные бетонные откосы с тёмной мокрой полосой у воды.
  function ringsBox(rings) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const r of rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); } return [x0, z0, x1, z1]; }
  function waterDepth(rings) {
    const r = rings[0]; if (!r || r.length < 6) return 2.4;
    let A = 0, P = 0; const n = r.length / 2;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1]; P += Math.hypot(r[j * 2] - r[i * 2], r[j * 2 + 1] - r[i * 2 + 1]); }
    A = Math.abs(A) / 2;
    const round = 4 * Math.PI * A / (P * P || 1); // пруд — компактный и небольшой, русло — вытянутое
    return round > 0.25 && A < 60000 ? 1.1 : 2.6;
  }
  function inRings(rings, x, z) {
    let c = false;
    for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; }
    return c;
  }
  function nearLine(l, hw, x, z) {
    for (let i = 2; i < l.length; i += 2) {
      const ax = l[i - 2], az = l[i - 1], dx = l[i] - ax, dz = l[i + 1] - az, q = dx * dx + dz * dz, t = q ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / q)) : 0;
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < hw) return true;
    }
    return false;
  }
  function embankments(G, WP, WL, T) {
    const wet = (x, z) => {
      for (const w of WP) { const b = w.bb; if (x > b[0] && x < b[2] && z > b[1] && z < b[3] && inRings(w.rings, x, z)) return true; }
      for (const w of WL) if (nearLine(w.l, w.hw, x, z)) return true;
      return false;
    };
    const onEdge = (x, z) => x < 0.5 || z < 0.5 || x > T - 0.5 || z > T - 0.5;
    const CON = [166, 162, 152], WET = [104, 104, 98], TOP = [198, 194, 184];
    // край воды от a до b, n — внутрь воды; D — глубина
    const bank = (ax, az, bx, bz, nx, nz, D) => {
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.3) return;
      if (onEdge(ax, az) && onEdge(bx, bz)) return;                                  // шов тайла — не берег
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (wet(mx - nx * 1.2, mz - nz * 1.2) || !wet(mx + nx * 1.2, mz + nz * 1.2)) return; // снаружи тоже вода — это стык двух водоёмов
      const k = Math.max(1, Math.ceil(L / 8)), ins = Math.min(1.8, D * 0.6), yw = -D + 0.35;
      for (let i = 0; i < k; i++) {
        const t0 = i / k, t1 = (i + 1) / k, x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const fw = ins * (D - 0.35 - 0.05) / D;
        face(G, [[x0, 0.05, z0], [x1, 0.05, z1], [x1 + nx * fw, yw, z1 + nz * fw], [x0 + nx * fw, yw, z0 + nz * fw]], CON, 255);        // откос
        face(G, [[x0 + nx * fw, yw, z0 + nz * fw], [x1 + nx * fw, yw, z1 + nz * fw], [x1 + nx * ins, -D - 0.4, z1 + nz * ins], [x0 + nx * ins, -D - 0.4, z0 + nz * ins]], WET, 255); // мокрая полоса
        face(G, [[x0 - nx * 0.5, 0.1, z0 - nz * 0.5], [x1 - nx * 0.5, 0.1, z1 - nz * 0.5], [x1, 0.1, z1], [x0, 0.1, z0]], TOP, 255);        // бортик набережной
      }
    };
    for (const w of WP) for (const r of w.rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ax = r[j], az = r[j + 1], bx = r[i], bz = r[i + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.3) continue;
        let nx = -(bz - az) / L, nz = (bx - ax) / L;
        if (!inRings(w.rings, (ax + bx) / 2 + nx * 0.8, (az + bz) / 2 + nz * 0.8)) { nx = -nx; nz = -nz; }
        bank(ax, az, bx, bz, nx, nz, w.D);
      }
    }
    for (const w of WL) {
      const l = w.l, N = edgeNormals(l);
      for (const s of [1, -1]) for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2] + N[i - 2] * w.hw * s, az = l[i - 1] + N[i - 1] * w.hw * s, bx = l[i] + N[i] * w.hw * s, bz = l[i + 1] + N[i + 1] * w.hw * s;
        const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
        let nx = -dz / L, nz = dx / L; const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        if ((mx + nx - (l[i - 2] + l[i]) / 2) ** 2 + (mz + nz - (l[i - 1] + l[i + 1]) / 2) ** 2 > (mx - (l[i - 2] + l[i]) / 2) ** 2 + (mz - (l[i - 1] + l[i + 1]) / 2) ** 2) { nx = -nx; nz = -nz; }
        bank(ax, az, bx, bz, nx, nz, w.D);
      }
    }
  }
  // Пешеходный мост: плита с торцами, металлические перила на стойках; над дорогой — опоры-колонны
  // и ступени на сходах, над водой — горбатый мостик с береговыми устоями.
  function footBridge(G, Gr, l, H, w, over) {
    const n = l.length / 2, N = edgeNormals(l), hw = w / 2, y = 0.12;
    const SLAB = over ? [150, 154, 160] : [150, 138, 118], RAIL = over ? [62, 92, 132] : [74, 66, 58], STEP = [120, 116, 110];
    let acc = 0;
    for (let i = 0; i < n - 1; i++) {
      const h0 = H[i] + y, h1 = H[i + 1] + y; if (Math.max(H[i], H[i + 1]) < 0.15) continue;
      const E = (k, off) => [l[k * 2] + N[k * 2] * off, l[k * 2 + 1] + N[k * 2 + 1] * off];
      const th = over ? 0.6 : 0.75;
      for (const s of [1, -1]) {
        const [ax, az] = E(i, hw * s), [bx, bz] = E(i + 1, hw * s);
        // торец плиты — с двух сторон, чтобы был виден и снаружи, и из-под моста
        face(G, [[ax, h0, az], [bx, h1, bz], [bx, Math.max(0.02, h1 - th), bz], [ax, Math.max(0.02, h0 - th), az]], SLAB, 255);
        face(G, [[bx, h1, bz], [ax, h0, az], [ax, Math.max(0.02, h0 - th), az], [bx, Math.max(0.02, h1 - th), bz]], k3c(SLAB, 0.85), 255);
        // перила: поручень и средняя перекладина, стойки через ~1,8 м
        const [px, pz] = E(i, (hw - 0.08) * s), [qx, qz] = E(i + 1, (hw - 0.08) * s);
        for (const [y0, y1] of [[1.0, 1.12], [0.5, 0.58]]) {
          face(G, [[px, h0 + y1, pz], [qx, h1 + y1, qz], [qx, h1 + y0, qz], [px, h0 + y0, pz]], RAIL, 255);
          face(G, [[qx, h1 + y1, qz], [px, h0 + y1, pz], [px, h0 + y0, pz], [qx, h1 + y0, qz]], RAIL, 255);
        }
        const L2 = Math.hypot(qx - px, qz - pz), m = Math.max(1, Math.round(L2 / 2.4));
        for (let k = 0; k < m; k++) { const t = k / m, x = px + (qx - px) * t, z = pz + (qz - pz) * t, h = h0 + (h1 - h0) * t; prism(G, x, z, 1, 0, 0.05, 0.05, h, h + 1.12, RAIL, false); }
      }
      const x0 = l[i * 2], z0 = l[i * 2 + 1], x1 = l[i * 2 + 2], z1 = l[i * 2 + 3], L2 = Math.hypot(x1 - x0, z1 - z0); if (!L2) continue;
      const ux = (x1 - x0) / L2, uz = (z1 - z0) / L2;
      // ступени на крутых сходах: тёмные полосы поперёк настила
      if (over && Math.abs(h1 - h0) / L2 > 0.12) for (let t = 0.2; t < L2; t += 0.45) {
        const h = h0 + (h1 - h0) * t / L2 + 0.012, cx = x0 + ux * t, cz = z0 + uz * t, vx = -uz * hw * 0.95, vz = ux * hw * 0.95;
        face(Gr, [[cx - vx, h, cz - vz], [cx + vx, h, cz + vz], [cx + vx + ux * 0.14, h, cz + vz + uz * 0.14], [cx - vx + ux * 0.14, h, cz - vz + uz * 0.14]], STEP, 255);
      }
      // опоры мостика над водой — каменные быки через ~12 м
      if (!over) {
        for (let t = acc; t < L2; t += 12) {
          const h = h0 + (h1 - h0) * t / L2 - 0.7; if (h < 0.2) continue;
          prism(G, x0 + ux * t, z0 + uz * t, ux, uz, 0.45, hw + 0.15, -3.2, h, [128, 120, 106]);
        }
        acc = ((acc - L2) % 12 + 12) % 12;
      }
      // опоры перехода над дорогой: пара колонн и ригель
      if (over) {
        for (let t = acc; t < L2; t += 11) {
          const h = h0 + (h1 - h0) * t / L2 - 0.6; if (h < 1.6) continue;
          const cx = x0 + ux * t, cz = z0 + uz * t;
          for (const s of [-1, 1]) prism(G, cx - uz * hw * 0.7 * s, cz + ux * hw * 0.7 * s, ux, uz, 0.22, 0.22, -3.2, h, [92, 110, 140], false);
          prism(G, cx, cz, ux, uz, 0.3, hw * 0.95, h - 0.4, h, [110, 126, 150]);
        }
        acc = ((acc - L2) % 11 + 11) % 11;
      }
    }
    // береговые устои горбатого мостика
    if (!over) for (const k of [0, n - 1]) {
      const j = k ? k - 1 : 1, dx = l[k * 2] - l[j * 2], dz = l[k * 2 + 1] - l[j * 2 + 1], L2 = Math.hypot(dx, dz) || 1;
      prism(G, l[k * 2], l[k * 2 + 1], dx / L2, dz / L2, 0.7, hw + 0.4, 0, 0.5, [150, 140, 124]);
    }
  }
  // балластная призма под рельсами: откосы из щебня (верх рисует сама полоса пути)
  function railBed(G, l, H, w, hb) {
    const n = l.length / 2, N = edgeNormals(l), BAL = [118, 110, 102];
    for (let i = 0; i < n - 1; i++) {
      const h0 = H ? H[i] : 0, h1 = H ? H[i + 1] : 0; if (Math.max(h0, h1) > 0.3) continue;   // на мостах — без откосов
      for (const s of [1, -1]) {
        const T0 = [l[i * 2] + N[i * 2] * w / 2 * s, l[i * 2 + 1] + N[i * 2 + 1] * w / 2 * s], T1 = [l[i * 2 + 2] + N[i * 2 + 2] * w / 2 * s, l[i * 2 + 3] + N[i * 2 + 3] * w / 2 * s];
        const B0 = [l[i * 2] + N[i * 2] * (w / 2 + 0.9) * s, l[i * 2 + 1] + N[i * 2 + 1] * (w / 2 + 0.9) * s], B1 = [l[i * 2 + 2] + N[i * 2 + 2] * (w / 2 + 0.9) * s, l[i * 2 + 3] + N[i * 2 + 3] * (w / 2 + 0.9) * s];
        face(G, [[T0[0], hb + h0, T0[1]], [T1[0], hb + h1, T1[1]], [B1[0], 0.06 + h1, B1[1]], [B0[0], 0.06 + h0, B0[1]]], BAL, 255);
      }
    }
  }
  // части полилинии, где выполняется условие (с интерполированными точками разреза)
  function runs(l, H, ok) {
    const n = l.length / 2, res = []; let cur = null;
    const push = (x, z, h) => { cur.p.push(x, z); cur.h.push(h); };
    for (let i = 0; i < n; i++) {
      const o = ok(H[i]);
      if (i > 0 && o !== ok(H[i - 1])) { // пересечение порога внутри сегмента
        let lo = 0, hi = 1; for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (ok(H[i - 1] + (H[i] - H[i - 1]) * m) === ok(H[i - 1])) lo = m; else hi = m; }
        const t = (lo + hi) / 2, x = l[i * 2 - 2] + (l[i * 2] - l[i * 2 - 2]) * t, z = l[i * 2 - 1] + (l[i * 2 + 1] - l[i * 2 - 1]) * t, h = H[i - 1] + (H[i] - H[i - 1]) * t;
        if (cur) { push(x, z, h); res.push(cur); cur = null; } else { cur = { p: [], h: [], cut0: true }; push(x, z, h); }
      }
      if (o) { if (!cur) cur = { p: [], h: [] }; push(l[i * 2], l[i * 2 + 1], H[i]); }
    }
    if (cur) res.push(cur);
    return res.filter((r) => r.p.length >= 4).map((r) => ({ p: new Float32Array(r.p), h: new Float32Array(r.h), cut0: !!r.cut0 }));
  }
  // портал тоннеля поперёк дороги: опоры, ригель, тёмный «зев» и подпорные стенки
  function tunnelPortal(G, x, z, ux, uz, w) {
    const vx = -uz, vz = ux, hw = w / 2 + 0.6, D = [40, 40, 44], CW = [178, 174, 166];
    face(G, [[x - vx * hw, 0, z - vz * hw], [x + vx * hw, 0, z + vz * hw], [x + vx * hw, 4.6, z + vz * hw], [x - vx * hw, 4.6, z - vz * hw]], D, 255);
    for (const s of [-1, 1]) { const px = x + vx * hw * s, pz = z + vz * hw * s; face(G, [[px - ux * 0.6, 0, pz - uz * 0.6], [px + ux * 0.6, 0, pz + uz * 0.6], [px + ux * 0.6, 5.6, pz + uz * 0.6], [px - ux * 0.6, 5.6, pz - uz * 0.6]], CW, 255); }
    face(G, [[x - vx * (hw + 0.6) - ux * 0.7, 4.6, z - vz * (hw + 0.6) - uz * 0.7], [x + vx * (hw + 0.6) - ux * 0.7, 4.6, z + vz * (hw + 0.6) - uz * 0.7], [x + vx * (hw + 0.6) - ux * 0.7, 5.8, z + vz * (hw + 0.6) - uz * 0.7], [x - vx * (hw + 0.6) - ux * 0.7, 5.8, z - vz * (hw + 0.6) - uz * 0.7]], CW, 255);
  }
  // подпорные стенки въезда в тоннель: растут вместе с глубиной спуска (дорога как бы уходит вниз),
  // сверху — светлая кромка
  function rampWalls(G, l, w, hs) {
    const n = l.length / 2, N = edgeNormals(l), hw = w / 2 + 0.5, wh = (k) => Math.max(0.9, Math.min(5.4, 0.9 - (hs ? hs[k] : 0) * 0.85));
    for (let i = 0; i < n - 1; i++) for (const s of [1, -1]) {
      const ax = l[i * 2] + N[i * 2] * hw * s, az = l[i * 2 + 1] + N[i * 2 + 1] * hw * s, bx = l[i * 2 + 2] + N[i * 2 + 2] * hw * s, bz = l[i * 2 + 3] + N[i * 2 + 3] * hw * s;
      const cx = l[i * 2] + N[i * 2] * (hw + 0.45) * s, cz = l[i * 2 + 1] + N[i * 2 + 1] * (hw + 0.45) * s, dx = l[i * 2 + 2] + N[i * 2 + 2] * (hw + 0.45) * s, dz = l[i * 2 + 3] + N[i * 2 + 3] * (hw + 0.45) * s;
      const h0 = wh(i), h1 = wh(i + 1);
      face(G, [[ax, 0, az], [bx, 0, bz], [bx, h1, bz], [ax, h0, az]], [184, 180, 172], 255);
      face(G, [[cx, 0, cz], [dx, 0, dz], [dx, h1, dz], [cx, h0, cz]], [164, 160, 152], 255);
      face(G, [[ax, h0, az], [bx, h1, bz], [dx, h1, dz], [cx, h0, cz]], [222, 218, 210], 255);
    }
  }

  // ---------- железная дорога и метро ----------
  // «висячие» концы рельсовых линий: рядом нет другой рельсовой линии и это не край тайла
  function railEnds(L, T) {
    const R = [], bb = new Map();
    L.forEach(([cls, fl, l], i) => {
      if (cls !== 9 && cls !== 10) return; R.push(i);
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let k = 0; k < l.length; k += 2) { x0 = Math.min(x0, l[k]); x1 = Math.max(x1, l[k]); z0 = Math.min(z0, l[k + 1]); z1 = Math.max(z1, l[k + 1]); }
      bb.set(i, [x0 - 3, z0 - 3, x1 + 3, z1 + 3]);
    });
    const near = (i, x, z) => {
      for (const j of R) {
        if (j === i) continue; const b = bb.get(j); if (x < b[0] || z < b[1] || x > b[2] || z > b[3]) continue;
        const l = L[j][2];
        for (let k = 0; k + 3 < l.length; k += 2) {
          const ax = l[k], az = l[k + 1], dx = l[k + 2] - ax, dz = l[k + 3] - az, q = dx * dx + dz * dz;
          const t = q ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / q)) : 0;
          if (Math.hypot(x - ax - dx * t, z - az - dz * t) < 2.5) return true;
        }
      }
      return false;
    };
    const dead = new Map();
    for (const i of R) { const l = L[i][2]; dead.set(i, [0, l.length - 2].map((k) => !(l[k] < 2 || l[k + 1] < 2 || l[k] > T - 2 || l[k + 1] > T - 2) && !near(i, l[k], l[k + 1]))); }
    return dead;
  }
  // мост метро, обрывающийся без продолжения, — это выход линии на поверхность в крытой галерее
  // (так в Ташкенте метро пересекает каналы: у телебашни, у Анхора, у Салара)
  function galleries(L, dead) {
    const key = (x, z) => Math.round(x * 2) + "," + Math.round(z * 2), par = new Map(), at = new Map();
    const find = (i) => { while (par.get(i) !== i) { par.set(i, par.get(par.get(i))); i = par.get(i); } return i; };
    L.forEach(([cls, fl, l], i) => {
      if (cls !== 10 || !(fl & 2)) return; par.set(i, i);
      for (const j of [0, l.length - 2]) { const k = key(l[j], l[j + 1]); if (at.has(k)) par.set(find(i), find(at.get(k))); else at.set(k, i); }
    });
    const open = new Set(); for (const i of par.keys()) if (dead.get(i).some(Boolean)) open.add(find(i));
    return new Set([...par.keys()].filter((i) => open.has(find(i))));
  }
  const GAL_W = [198, 194, 186], GAL_RIB = [216, 212, 204], GAL_ROOF = [150, 150, 148], GAL_SKY = [188, 204, 212], GAL_WIN = [58, 68, 80], GRASS = [104, 128, 72];
  function gallery(G, l, d0, d1) {
    const n = l.length / 2, N = edgeNormals(l), hw = 3.3, H0 = 6.2;
    const P = (k, s, w) => [l[k * 2] + N[k * 2] * w * s, l[k * 2 + 1] + N[k * 2 + 1] * w * s];
    let acc = 3;
    for (let i = 0; i < n - 1; i++) {
      for (const s of [1, -1]) {
        const [ax, az] = P(i, s, hw), [bx, bz] = P(i + 1, s, hw), [cx, cz] = P(i, s, hw + 0.06), [ex, ez] = P(i + 1, s, hw + 0.06);
        face(G, [[ax, 0, az], [bx, 0, bz], [bx, H0, bz], [ax, H0, az]], GAL_W, 255);
        face(G, [[cx, 3.0, cz], [ex, 3.0, ez], [ex, 4.3, ez], [cx, 4.3, cz]], GAL_WIN, 255);           // ленточное окно
      }
      const [ax, az] = P(i, 1, hw + 0.4), [bx, bz] = P(i + 1, 1, hw + 0.4), [cx, cz] = P(i + 1, -1, hw + 0.4), [ex, ez] = P(i, -1, hw + 0.4);
      face(G, [[ax, H0, az], [bx, H0, bz], [cx, H0, cz], [ex, H0, ez]], GAL_ROOF, 255);
      const [fx, fz] = P(i, 1, 0.8), [gx, gz] = P(i + 1, 1, 0.8), [hx, hz] = P(i + 1, -1, 0.8), [jx, jz] = P(i, -1, 0.8);
      face(G, [[fx, H0 + 0.35, fz], [gx, H0 + 0.35, gz], [hx, H0 + 0.35, hz], [jx, H0 + 0.35, jz]], GAL_SKY, 255); // световой фонарь
      // рёбра-пилястры каждые 6 м
      const x0 = l[i * 2], z0 = l[i * 2 + 1], dx = l[i * 2 + 2] - x0, dz = l[i * 2 + 3] - z0, L2 = Math.hypot(dx, dz); if (!L2) continue;
      const ux = dx / L2, uz = dz / L2, vx = -uz, vz = ux;
      for (let t = acc; t < L2; t += 6) for (const s of [1, -1]) {
        const cx2 = x0 + ux * t + vx * (hw + 0.12) * s, cz2 = z0 + uz * t + vz * (hw + 0.12) * s;
        face(G, [[cx2 - ux * 0.3, 0, cz2 - uz * 0.3], [cx2 + ux * 0.3, 0, cz2 + uz * 0.3], [cx2 + ux * 0.3, H0 + 0.2, cz2 + uz * 0.3], [cx2 - ux * 0.3, H0 + 0.2, cz2 - uz * 0.3]], GAL_RIB, 255);
      }
      acc = ((acc - L2) % 6 + 6) % 6;
    }
    // там, где галерея уходит под землю, — портал и травяная насыпь над тоннелем
    for (const [d, a, b] of [[d0, 0, 2], [d1, l.length - 2, l.length - 4]]) {
      if (!d) continue;
      const x = l[a], z = l[a + 1], L2 = Math.hypot(x - l[b], z - l[b + 1]) || 1, ux = (x - l[b]) / L2, uz = (z - l[b + 1]) / L2;
      portalMound(G, x, z, ux, uz, hw + 1.4, H0 + 1.2, GAL_W);
    }
  }
  // торцевая стенка поперёк пути и насыпь за ней (u — наружу, туда, где путь уходит под землю)
  function portalMound(G, x, z, ux, uz, hw, h, col) {
    const vx = -uz, vz = ux, Lm = 18, w2 = hw + 2;
    face(G, [[x - vx * hw, 0, z - vz * hw], [x + vx * hw, 0, z + vz * hw], [x + vx * hw, h, z + vz * hw], [x - vx * hw, h, z - vz * hw]], col, 255);
    face(G, [[x - vx * (hw + 0.3) - ux * 0.4, h, z - vz * (hw + 0.3) - uz * 0.4], [x + vx * (hw + 0.3) - ux * 0.4, h, z + vz * (hw + 0.3) - uz * 0.4], [x + vx * (hw + 0.3) + ux * 0.6, h, z + vz * (hw + 0.3) + uz * 0.6], [x - vx * (hw + 0.3) + ux * 0.6, h, z - vz * (hw + 0.3) + uz * 0.6]], [214, 210, 202], 255);
    const tx = x + ux * 0.6, tz = z + uz * 0.6, ex = x + ux * Lm, ez = z + uz * Lm;
    face(G, [[tx - vx * hw, h - 0.1, tz - vz * hw], [tx + vx * hw, h - 0.1, tz + vz * hw], [ex + vx * w2, 0.02, ez + vz * w2], [ex - vx * w2, 0.02, ez - vz * w2]], GRASS, 255);
    for (const s of [1, -1]) face(G, [[tx + vx * hw * s, h - 0.1, tz + vz * hw * s], [ex + vx * w2 * s, 0.02, ez + vz * w2 * s], [tx + vx * (hw + 3) * s, 0.02, tz + vz * (hw + 3) * s]], [92, 114, 64], 255);
  }
  // тупиковый упор: бетонный блок и красно-белый брус поперёк пути
  // ---------- спортплощадки (футбол, теннис, баскетбол, волейбол) ----------
  // sp: 0 футбол, 1 теннис, 2 баскетбол, 3 волейбол, 4 мультиспорт, 5 прочее;
  // sf: 0 трава, 1 искусственный газон, 2 грунт («клей»), 3 хард/асфальт, 4 песок/земля, 255 — не указано
  const SPORT_COL = {
    turf: [70, 150, 74], grass: [96, 146, 70], clay: [186, 96, 62], hardB: [52, 100, 164], hardG: [70, 128, 86], asph: [96, 98, 104], sand: [196, 176, 132], rub: [176, 76, 64],
  };
  function courtColors(sp, sf) {
    let base, inner;
    if (sp === 1) { if (sf === 2) { base = SPORT_COL.clay; inner = SPORT_COL.clay; } else if (sf === 0 || sf === 1) { base = SPORT_COL.turf; inner = SPORT_COL.turf; } else { base = SPORT_COL.hardG; inner = SPORT_COL.hardB; } }
    else if (sp === 0) { base = sf === 0 ? SPORT_COL.grass : sf === 3 ? SPORT_COL.asph : sf === 4 ? SPORT_COL.sand : SPORT_COL.turf; inner = base; }
    else if (sp === 3 && sf === 4) { base = inner = SPORT_COL.sand; }
    else if (sp === 2 || sp === 3 || sp === 4) { base = sf === 1 || sf === 0 ? SPORT_COL.turf : SPORT_COL.hardG; inner = sf === 1 || sf === 0 ? SPORT_COL.turf : sp === 2 ? SPORT_COL.rub : SPORT_COL.hardB; }
    else { base = inner = sf === 3 ? SPORT_COL.asph : SPORT_COL.turf; }
    const key = "court" + base.join("_");
    if (!GCOL[key]) GCOL[key] = base;
    return { base, inner, key };
  }
  const LINE = [236, 236, 228], FENCE = [44, 70, 54], POST = [200, 202, 204];
  function court(Gg, Gb, fp, sp, C) {
    const o = obb(fp); if (!o || o.L < 6 || o.Wd < 4) { polyFill(Gg, [fp], 0.066, C.base, 0); return; }
    polyFill(Gg, [fp], 0.066, C.base, 0);
    const R = (a0, a1, b0, b1, y, col) => { // прямоугольник в осях площадки: a — вдоль, b — поперёк
      const P = (a, b) => [o.cx + o.ux * a + o.vx * b, y, o.cz + o.uz * a + o.vz * b];
      face(Gg, [P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)], col, 255);
    };
    const ring = (ca, cb, r, w, y, col, from = 0, to = Math.PI * 2, n = 18) => { for (let k = 0; k < n; k++) { const t0 = from + (to - from) * k / n, t1 = from + (to - from) * (k + 1) / n; const P = (t, rr) => [o.cx + o.ux * (ca + Math.cos(t) * rr) + o.vx * (cb + Math.sin(t) * rr), y, o.cz + o.uz * (ca + Math.cos(t) * rr) + o.vz * (cb + Math.sin(t) * rr)]; face(Gg, [P(t0, r - w / 2), P(t1, r - w / 2), P(t1, r + w / 2), P(t0, r + w / 2)], col, 255); } };
    const frame = (A, B, w, y, col) => { R(-A, A, -B, -B + w, y, col); R(-A, A, B - w, B, y, col); R(-A, -A + w, -B, B, y, col); R(A - w, A, -B, B, y, col); };
    const P3 = (a, b) => [o.cx + o.ux * a + o.vx * b, o.cz + o.uz * a + o.vz * b];
    const post = (a, b, h, col = POST, s = 0.09) => { const [x, z] = P3(a, b); for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { const nx = o.ux * dx + o.vx * dz, nz = o.uz * dx + o.vz * dz, tx = -nz, tz = nx; face(Gb, [[x + nx * s - tx * s, 0, z + nz * s - tz * s], [x + nx * s + tx * s, 0, z + nz * s + tz * s], [x + nx * s + tx * s, h, z + nz * s + tz * s], [x + nx * s - tx * s, h, z + nz * s - tz * s]], col, 255); } };
    const bar = (a0, b0, a1, b1, y0, y1, col) => { const [x0, z0] = P3(a0, b0), [x1, z1] = P3(a1, b1); face(Gb, [[x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]], col, 255); };
    const HL = o.L / 2, HW = o.Wd / 2, yl = 0.072;
    if (sp === 1) { // теннис: один или несколько кортов рядом (по ширине контура)
      const k = Math.max(1, Math.round(o.Wd / 17)), cw = o.Wd / k, s = Math.min(1, (o.L - 3) / 23.77, (cw - 2) / 10.97);
      const A = 11.885 * s, B = 5.485 * s, Bs = 4.115 * s, Sv = 6.4 * s;
      for (let i = 0; i < k; i++) {
        const cb = -HW + cw * (i + 0.5), Rb = (a0, a1, b0, b1, col) => R(a0, a1, cb + b0, cb + b1, yl, col);
        Rb(-A, A, -B, B, C.inner);
        const w = 0.1;
        Rb(-A, A, -B, -B + w, LINE); Rb(-A, A, B - w, B, LINE); Rb(-A, A, -Bs, -Bs + w, LINE); Rb(-A, A, Bs - w, Bs, LINE);
        Rb(-A, -A + w * 1.5, -B, B, LINE); Rb(A - w * 1.5, A, -B, B, LINE); Rb(-Sv, -Sv + w, -Bs, Bs, LINE); Rb(Sv - w, Sv, -Bs, Bs, LINE); Rb(-Sv, Sv, -w / 2, w / 2, LINE);
        // сетка
        post(0, cb - B - 0.6, 1.07, [60, 60, 64]); post(0, cb + B + 0.6, 1.07, [60, 60, 64]);
        bar(0, cb - B - 0.6, 0, cb + B + 0.6, 0.15, 0.95, [36, 38, 40]); bar(0, cb - B - 0.6, 0, cb + B + 0.6, 0.95, 1.07, LINE);
        if (i) R(-HL + 0.5, HL - 0.5, -HW + cw * i - 0.15, -HW + cw * i + 0.15, yl, LINE);
      }
    } else if (sp === 0) { // футбол
      const w = o.L > 60 ? 0.15 : 0.12, ia = HL - 1, ib = HW - 1;
      frame(ia, ib, w, yl, LINE); R(-w / 2, w / 2, -ib, ib, yl, LINE);
      ring(0, 0, Math.min(9.15, ib * 0.35), w, yl, LINE);
      const pd = Math.min(16.5, ia * 0.3), pw = Math.min(20.16, ib * 0.6), gw = Math.min(3.66, ib * 0.22), gh = o.L > 60 ? 2.44 : 2.0;
      for (const s of [-1, 1]) {
        R(s * ia - s * pd - w / 2, s * ia - s * pd + w / 2, -pw, pw, yl, LINE); R(Math.min(s * ia, s * (ia - pd)), Math.max(s * ia, s * (ia - pd)), -pw, -pw + w, yl, LINE); R(Math.min(s * ia, s * (ia - pd)), Math.max(s * ia, s * (ia - pd)), pw - w, pw, yl, LINE);
        // ворота
        post(s * ia, -gw, gh, [244, 244, 240]); post(s * ia, gw, gh, [244, 244, 240]); bar(s * ia, -gw, s * ia, gw, gh - 0.12, gh, [244, 244, 240]);
        bar(s * (ia + 1.2), -gw, s * (ia + 1.2), gw, 0, gh * 0.8, [190, 196, 196]);
      }
    } else if (sp === 2 || sp === 3 || sp === 4) { // баскетбол, волейбол, мультиспорт
      const sB = sp === 3 ? Math.min(1, (o.L - 2) / 18, (o.Wd - 2) / 9) : Math.min(1, (o.L - 2) / 28, (o.Wd - 2) / 15);
      const A = (sp === 3 ? 9 : 14) * sB, B = (sp === 3 ? 4.5 : 7.5) * sB, w = 0.1;
      R(-A, A, -B, B, yl, C.inner); frame(A, B, w, yl + 0.002, LINE); R(-w / 2, w / 2, -B, B, yl + 0.002, LINE);
      if (sp === 3) { post(0, -B - 0.8, 2.5, [70, 70, 74]); post(0, B + 0.8, 2.5, [70, 70, 74]); bar(0, -B - 0.8, 0, B + 0.8, 1.6, 2.43, [40, 42, 44]); }
      else {
        ring(0, 0, 1.8 * sB, w, yl + 0.002, LINE);
        for (const s of [-1, 1]) {
          ring(s * A, 0, 6.75 * sB, w, yl + 0.002, LINE, s > 0 ? Math.PI / 2 : -Math.PI / 2, s > 0 ? Math.PI * 1.5 : Math.PI / 2, 12);
          post(s * (A + 0.6), 0, 3.4, [70, 70, 74], 0.08);
          bar(s * (A - 0.4), -0.9, s * (A - 0.4), 0.9, 2.9, 3.95, [244, 244, 240]);
        }
      }
    } else frame(HL - 0.8, HW - 0.8, 0.12, yl, LINE);
    // ограждение: сетка-рабица на столбах (небольшие площадки и все корты)
    if (sp !== 0 || o.L * o.Wd < 3000) {
      const hF = sp === 1 ? 3.6 : 3.0, n = fp.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, x0 = fp[i * 2], z0 = fp[i * 2 + 1], x1 = fp[j * 2], z1 = fp[j * 2 + 1], Le = Math.hypot(x1 - x0, z1 - z0); if (Le < 0.5) continue;
        const m = Math.max(1, Math.round(Le / 3.2));
        for (let k = 0; k < m; k++) { const t = k / m, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; face(Gb, [[x - 0.06, 0, z], [x + 0.06, 0, z], [x + 0.06, hF, z], [x - 0.06, hF, z]], FENCE, 255); face(Gb, [[x, 0, z - 0.06], [x, 0, z + 0.06], [x, hF, z + 0.06], [x, hF, z - 0.06]], FENCE, 255); }
        face(Gb, [[x0, hF - 0.12, z0], [x1, hF - 0.12, z1], [x1, hF, z1], [x0, hF, z0]], FENCE, 255);
        face(Gb, [[x0, 1.15, z0], [x1, 1.15, z1], [x1, 1.25, z1], [x0, 1.25, z0]], FENCE, 255);
      }
    }
  }
  function bufferStop(G, x, z, ux, uz) {
    const vx = -uz, vz = ux;
    const blk = (a0, a1, b, y0, y1, col) => {
      const P4 = [[a0, -b], [a1, -b], [a1, b], [a0, b]].map(([a, c]) => [x + ux * a + vx * c, z + uz * a + vz * c]);
      for (let k = 0; k < 4; k++) { const [px, pz] = P4[k], [qx, qz] = P4[(k + 1) % 4]; face(G, [[px, y0, pz], [qx, y0, qz], [qx, y1, qz], [px, y1, pz]], col, 255); }
      face(G, P4.map(([px, pz]) => [px, y1, pz]), col, 255);
    };
    blk(0.2, 1.6, 1.3, 0, 0.8, [120, 116, 110]);
    blk(-0.1, 0.2, 1.5, 0.6, 1.2, [200, 52, 44]); blk(-0.12, 0.22, 0.45, 0.6, 1.22, [236, 236, 232]);
  }

  // ---------- здания ----------
  function obb(fp) {
    const n = fp.length / 2; let best = null;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, dx = fp[j * 2] - fp[i * 2], dz = fp[j * 2 + 1] - fp[i * 2 + 1], L = Math.hypot(dx, dz);
      if (L < 0.5) continue;
      const ux = dx / L, uz = dz / L;
      let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      for (let k = 0; k < n; k++) { const a = fp[k * 2] * ux + fp[k * 2 + 1] * uz, b = -fp[k * 2] * uz + fp[k * 2 + 1] * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
      const ar = (a1 - a0) * (b1 - b0);
      if (!best || ar < best.ar) best = { ar, ux, uz, a0, a1, b0, b1 };
    }
    if (!best) return null;
    let { ux, uz, a0, a1, b0, b1 } = best;
    if (b1 - b0 > a1 - a0) { const t = ux; ux = -uz; uz = t; const o0 = a0, o1 = a1; a0 = b0; a1 = b1; b0 = -o1; b1 = -o0; } // u — длинная ось
    const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
    return { cx: ca * ux - cb * uz, cz: ca * uz + cb * ux, ux, uz, vx: -uz, vz: ux, L: a1 - a0, Wd: b1 - b0 };
  }
  function face(G, pts3, col, a, wuv) { // плоский многоугольник с нормалью
    const [p0, p1, p2] = pts3;
    let ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const L = Math.hypot(nx, ny, nz) || 1; nx /= L; ny /= L; nz /= L;
    if (ny < -0.01) { nx = -nx; ny = -ny; nz = -nz; pts3 = pts3.slice().reverse(); }
    const base = G.vc;
    const sh = 0.85 + 0.15 * ny;
    for (const p of pts3) G.v(p[0], p[1], p[2], nx, ny, nz, clamp(col[0] * sh), clamp(col[1] * sh), clamp(col[2] * sh), a, wuv ? wuv[0] : -1, wuv ? wuv[1] : -1);
    for (let i = 1; i < pts3.length - 1; i++) G.tri(base, base + i, base + i + 1);
  }
  // Сблокированные здания (стоят вплотную, общие вершины контура) — один дом или квартал из корпусов:
  // в небольшой группе стены берут цвет самого большого здания (с лёгким разбросом яркости),
  // плоские крыши — общий цвет. Иначе квартал выглядит лоскутным одеялом со швами на стыках.
  // Большие цепочки домов (махалли) не трогаем — там пестрота настоящая.
  function harmonize(BL) {
    const par = BL.map((_, i) => i), find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const grid = new Map(), C = 0.7;
    BL.forEach((b, i) => {
      const fp = b.fp;
      for (let k = 0; k < fp.length; k += 2) {
        const gx = Math.round(fp[k] / C), gz = Math.round(fp[k + 1] / C);
        for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
          const l = grid.get((gx + a) + "," + (gz + c)); if (!l) continue;
          for (const [j, x, z] of l) if (j !== i && Math.abs(x - fp[k]) < 0.6 && Math.abs(z - fp[k + 1]) < 0.6) { const ra = find(i), rb = find(j); if (ra !== rb) par[ra] = rb; }
        }
        const key = gx + "," + gz; let l = grid.get(key); if (!l) grid.set(key, l = []); l.push([i, fp[k], fp[k + 1]]);
      }
    });
    const groups = new Map();
    BL.forEach((b, i) => { if (b.roof === 7 || b.roof === 4 || b.roof === 5) return; const r = find(i); let g = groups.get(r); if (!g) groups.set(r, g = []); g.push(i); });
    const area = (fp) => { let a = 0; const m = fp.length / 2; for (let i = 0; i < m; i++) { const j = (i + 1) % m; a += fp[i * 2] * fp[j * 2 + 1] - fp[j * 2] * fp[i * 2 + 1]; } return Math.abs(a) / 2; };
    const shade = (c, k) => (clamp(((c >> 16) & 255) * k) << 16) | (clamp(((c >> 8) & 255) * k) << 8) | clamp((c & 255) * k);
    for (const g of groups.values()) {
      if (g.length < 2 || g.length > 16) continue;
      let rep = g[0], best = -1; for (const i of g) { const a = area(BL[i].fp); if (a > best) { best = a; rep = i; } }
      const R = BL[rep];
      for (const i of g) {
        BL[i].sid = rep;
        if (i === rep) continue;
        const b = BL[i];
        b.wall = shade(R.wall, 0.97 + (hash(i, 7) % 7) / 100);
        if (b.roof === 0 && R.roof === 0) b.rc = R.rc;
      }
    }
  }
  function building(G, fp, h, mh, roof, rh, wall, rcol, kind, id, sid = id) {
    if (roof === 7) { bowl(G, fp, h, wall, id); return; }
    const n = fp.length / 2;
    let A = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += fp[i * 2] * fp[j * 2 + 1] - fp[j * 2] * fp[i * 2 + 1]; }
    const sgn = A > 0 ? 1 : -1;
    // на склоне стены уходят до нижней точки земли под домом (цоколь), иначе угол висит в воздухе
    const mb = mh > 0 || typeof G.off !== "number" ? mh : Math.min(0, footMin(fp) - G.off) - 0.3;
    let wr = (wall >> 16) & 255, wg = (wall >> 8) & 255, wb = wall & 255;
    const st = styleOf(fp, n, h, mh, Math.abs(A) / 2, kind, id, sid);
    if (st && st.wall) { const k = 0.95 + (st.own >>> 3) % 9 / 100; wr = clamp(st.wall[0] * k); wg = clamp(st.wall[1] * k); wb = clamp(st.wall[2] * k); }
    const rr = (rcol >> 16) & 255, rg = (rcol >> 8) & 255, rb = rcol & 255;
    const winA = kind === 4 || kind === 9 || kind === 7 || h < 2.9 ? 255 : (id % 250); // 255 — без окон
    const eaves = roof === 0 || roof === 4 || roof === 5 ? h : h;
    // стены
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = fp[i * 2], z0 = fp[i * 2 + 1], x1 = fp[j * 2], z1 = fp[j * 2 + 1];
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); if (L < 0.05) continue;
      const nx = sgn * dz / L, nz = -sgn * dx / L; // наружу
      const base = G.vc;
      const lo = 0.8, hi = 1.0; // лёгкое затемнение у земли
      G.v(x0, mb, z0, nx, 0, nz, clamp(wr * lo), clamp(wg * lo), clamp(wb * lo), winA, u * 4, (mb - mh) * 10);
      G.v(x1, mb, z1, nx, 0, nz, clamp(wr * lo), clamp(wg * lo), clamp(wb * lo), winA, (u + L) * 4, (mb - mh) * 10);
      G.v(x1, eaves, z1, nx, 0, nz, wr * hi, wg * hi, wb * hi, winA, (u + L) * 4, (eaves - mh) * 10);
      G.v(x0, eaves, z0, nx, 0, nz, wr * hi, wg * hi, wb * hi, winA, u * 4, (eaves - mh) * 10);
      // обход: внешняя сторона — лицевая
      if (sgn > 0) { G.tri(base, base + 3, base + 2); G.tri(base, base + 2, base + 1); }
      else { G.tri(base, base + 1, base + 2); G.tri(base, base + 2, base + 3); }
      u += L;
    }
    const RC2 = [rr, rg, rb], Aabs = Math.abs(A) / 2;
    if (DETAIL && st) facadeDetail(G, fp, n, h, mb, sgn, [wr, wg, wb], id, st);
    if (roof === 1 || roof === 2 || roof === 3) {
      const o = obb(fp);
      // скатная крыша — только над (почти) прямоугольным домом: над Г-образным или неровным контуром
      // крыша по описанному прямоугольнику нависала бы над двором и врезалась в соседей
      if (o && o.Wd > 1.5 && n <= 8 && Aabs / (o.L * o.Wd) > 0.86) {
        const ov = 0.12, L = o.L / 2 + ov, Wd = o.Wd / 2 + ov, y0 = h, y1 = h + rh;
        const P = (a, b, y) => [o.cx + o.ux * a + o.vx * b, y, o.cz + o.uz * a + o.vz * b];
        const c1 = P(-L, -Wd, y0), c2 = P(L, -Wd, y0), c3 = P(L, Wd, y0), c4 = P(-L, Wd, y0);
        if (roof === 1) { // двускатная
          const r1 = P(-L, 0, y1), r2 = P(L, 0, y1);
          face(G, [c1, c2, r2, r1], RC2, 255); face(G, [c3, c4, r1, r2], RC2, 255);
          face(G, [c4, c1, r1], [wr, wg, wb], 255); face(G, [c2, c3, r2], [wr, wg, wb], 255);
        } else {
          const k = roof === 3 || o.L - o.Wd < 1 ? 0 : (o.L - o.Wd) / 2;
          const r1 = P(-k, 0, y1), r2 = P(k, 0, y1);
          if (k > 0) { face(G, [c1, c2, r2, r1], RC2, 255); face(G, [c3, c4, r1, r2], RC2, 255); }
          else { face(G, [c1, c2, r1], RC2, 255); face(G, [c3, c4, r1], RC2, 255); }
          face(G, [c4, c1, r1], RC2, 255); face(G, [c2, c3, r2], RC2, 255);
        }
        return;
      }
      roof = 0; // неровный контур — плоская крыша с бортиком
    }
    // парапет по краю плоской крыши (светлый бортик)
    if (roof === 0 && (h > 7 || n > 4)) {
      const pr = clamp(rr * 1.18 + 14), pg = clamp(rg * 1.18 + 14), pb = clamp(rb * 1.18 + 14), ph = h > 7 ? 0.7 : 0.35;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, x0 = fp[i * 2], z0 = fp[i * 2 + 1], x1 = fp[j * 2], z1 = fp[j * 2 + 1];
        const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz); if (L < 0.05) continue;
        const nx = sgn * dz / L, nz = -sgn * dx / L, base = G.vc;
        G.v(x0, h, z0, nx, 0, nz, pr, pg, pb, 255, -1, -1); G.v(x1, h, z1, nx, 0, nz, pr, pg, pb, 255, -1, -1);
        G.v(x1, h + ph, z1, nx, 0, nz, pr, pg, pb, 255, -1, -1); G.v(x0, h + ph, z0, nx, 0, nz, pr, pg, pb, 255, -1, -1);
        if (sgn > 0) { G.tri(base, base + 3, base + 2); G.tri(base, base + 2, base + 1); } else { G.tri(base, base + 1, base + 2); G.tri(base, base + 2, base + 3); }
      }
    }
    // плоская крыша
    const idx = self.earcut(fp);
    const base = G.vc;
    for (let i = 0; i < n; i++) G.v(fp[i * 2], h, fp[i * 2 + 1], 0, 1, 0, rr, rg, rb, 255, -1, -1);
    for (let i = 0; i < idx.length; i += 3) G.tri(base + idx[i], base + idx[i + 2], base + idx[i + 1]);
    if (DETAIL && roof === 0) roofDetail(G, fp, n, h, Aabs, RC2, kind, id);
    if (roof === 4 || roof === 5) { // купол (мечети)
      const o = obb(fp);
      const cx = o ? o.cx : 0, cz = o ? o.cz : 0, R = Math.max(1.5, (o ? Math.min(o.L, o.Wd) : 6) * 0.34);
      dome(G, cx, h, cz, R, roof === 5 ? 1.35 : 1.0, RC2);
    } else if (kind === 4 && roof === 0 && h >= 3.5 && h < 26 && Aabs > 120) {
      works(G, fp, n, h, sgn, Aabs, [rr, rg, rb], id);
    } else if (roof === 0 && n >= 10 && Aabs > 250) {
      // круглое здание (цирк, павильоны) — пологий купол вместо плоской крыши
      let P = 0, cx = 0, cz = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; P += Math.hypot(fp[j * 2] - fp[i * 2], fp[j * 2 + 1] - fp[i * 2 + 1]); cx += fp[i * 2]; cz += fp[i * 2 + 1]; }
      if (4 * Math.PI * Aabs / (P * P) > 0.86) dome(G, cx / n, h, cz / n, Math.sqrt(Aabs / Math.PI) * 0.94, 0.32, [clamp(rr * 0.6 + 70), clamp(rg * 0.6 + 74), clamp(rb * 0.6 + 80)]);
    }
  }
  // ---------- типы ташкентской застройки (сверены с фотографиями) ----------
  // Обычные дома карты получают один из реальных местных типов. Внутри квартала (~420 м) типы
  // тяготеют к одной серии, как в настоящих массивах; сблокированные секции — всегда один тип (sid).
  //  loggia — панельный дом со стояками лоджий, часть балконов перекрашена жильцами;
  //  patch  — четырёх-пятиэтажка с разномастно застеклёнными балконами;
  //  mosaic — панельный дом с мозаичным торцом (работы братьев Жарских, 1970–80-е);
  //  panj   — фасад за белой солнцезащитной решёткой-панджарой со стрельчатыми проёмами;
  //  arch   — жёлтый дом с арочными лоджиями и синими лестничными полосами;
  //  cube   — «соты» улицы Бабура: эркеры в шахматном порядке, зелёные и кремовые;
  //  stalin — сталинский дом центра: охра, рустованный низ с арками, белые балконы и карниз;
  //  new    — новостройки 2015+: четыре варианта (тёмный аттик, терракота, классика, сине-серый);
  //  tower  — белая башня с гранёными эркерами во всю высоту;
  //  school, shop, toy (тойхона), house (хавли с крашеными воротами).
  // Всё строится только на ближнем плане (DETAIL); цвет стен — на всех планах.
  let DETAIL = true;
  const LOGGIA = [[238, 236, 228], [206, 214, 222], [236, 224, 206]]; // светлые лоджии: белые, голубоватые, песочные
  const PATCH = [[240, 238, 232], [226, 212, 182], [150, 186, 200], [168, 188, 150], [166, 118, 88], [206, 208, 208], [214, 176, 128], [118, 142, 164]];
  const GATES = [[44, 104, 172], [44, 104, 172], [58, 134, 118], [112, 72, 48], [150, 60, 48], [214, 214, 208], [72, 78, 86]];
  const MOSAIC = [ // фон, лента, узор, акцент
    [[62, 122, 134], [206, 196, 160], [226, 226, 214], [204, 134, 62]], [[222, 212, 192], [70, 128, 172], [206, 112, 56], [240, 204, 96]],
    [[52, 92, 142], [218, 188, 112], [178, 78, 56], [236, 230, 212]], [[204, 196, 180], [146, 92, 66], [92, 142, 152], [226, 170, 84]],
    [[86, 124, 92], [226, 208, 150], [178, 86, 58], [238, 234, 220]]];
  const STALIN = [[230, 196, 118], [234, 210, 156], [218, 180, 146], [224, 214, 186]];
  const NEWB = [[236, 236, 232], [212, 210, 204], [228, 214, 186], [158, 176, 198]];
  const SCHOOL = [[156, 194, 212], [238, 236, 228], [232, 214, 172], [150, 96, 76]];
  const SIGN = [[206, 58, 48], [38, 112, 184], [236, 184, 48], [46, 142, 92], [226, 118, 40], [122, 62, 134], [40, 46, 56]];
  function styleOf(fp, n, h, mh, Aabs, kind, id, sid) {
    if (mh > 0.5 || h < 2.9 || kind === 4 || kind === 7 || kind === 9 || kind === 5 || kind === 8) return null;
    const o = obb(fp); if (!o) return null;
    const own = hash(sid, 17), fill = Aabs / (o.L * o.Wd), S = (t, v = own >>> 9, wall = null) => ({ t, v, wall, o, own });
    if (kind === 6) { const v = own % 4; return h < 26 ? S("school", v, SCHOOL[v]) : S("new", own % 4, NEWB[own % 4]); }
    if (kind === 3) return h > 34 ? S("new", 3, NEWB[3]) : Aabs > 450 && h < 16 && own % 100 < 30 ? S("toy", own % 3, [[244, 240, 228], [234, 220, 190], [226, 224, 220]][own % 3]) : S("shop");
    if (kind !== 0 && kind !== 1 && kind !== 2) return S("plain");
    if (h < 8 || kind === 1) return Aabs < 700 && h < 8 ? S("house") : S("plain");
    const slab = fill > 0.7 && n <= 16 && o.Wd >= 8.5 && o.Wd <= 20 && o.L / o.Wd > 1.6 && h <= 52;
    const wx = OX + o.cx, wz = OZ + o.cz, cell = hash(Math.floor(wx / 420) + 500, Math.floor(wz / 420) + 500), centre = Math.hypot(wx, wz) < 3200;
    const r = (own % 100 < 55 ? cell >>> 7 : own >>> 7) % 100; // чуть больше половины домов — серия своего квартала
    if (slab) {
      if (h <= 17.6) {
        if (centre && h <= 14 && r < 38) return S("stalin", own % 4, STALIN[own % 4]);
        const t = r < 46 ? "patch" : r < 62 ? "loggia" : r < 73 ? "mosaic" : r < 82 ? "panj" : r < 90 ? "arch" : r < 95 ? "cube" : "new";
        return S(t, own >>> 9, t === "arch" ? [228, 198, 126] : t === "cube" ? [234, 226, 182] : t === "new" ? NEWB[(own >>> 9) % 4] : null);
      }
      const t = r < 24 ? "mosaic" : r < 40 ? "loggia" : r < 55 ? "panj" : r < 68 ? "arch" : r < 73 ? "cube" : "new";
      return S(t, own >>> 9, t === "arch" ? [228, 198, 126] : t === "cube" ? [234, 226, 182] : t === "new" ? NEWB[(own >>> 9) % 4] : null);
    }
    if (h >= 15 && h < 100 && Aabs > 160 && Aabs < 9000) {
      if (o.L < 48 && fill > 0.6 && h >= 25 && own % 100 < 26) return S("tower", 0, [226, 226, 218]);
      const v = (own >>> 9) % 4; return S("new", v, NEWB[v]);
    }
    if (h < 15 && Aabs > 180 && Aabs < 2500 && fill > 0.6) {
      if (centre && r < 40) return S("stalin", own % 4, STALIN[own % 4]);
      if (r > 72) return S("new", 2, NEWB[2]);
    }
    return S("plain");
  }
  function facadeDetail(G, fp, n, h, mb, sgn, W, id, st) {
    const o = st.o, t = st.t, own = st.own, v = st.v;
    const floors = Math.max(1, Math.round(h / 3.0)), fh = h / floors;
    const shade = (c, k) => [clamp(c[0] * k), clamp(c[1] * k), clamp(c[2] * k)];
    const belt = [clamp(W[0] * 1.08 + 8), clamp(W[1] * 1.08 + 8), clamp(W[2] * 1.08 + 8)];
    const wa = id % 250, GLASS = [96, 108, 120];
    let gate = -1; // ворота хавли — на одной из длинных стен
    if (t === "house") {
      if (own % 100 >= 62) { if (h < 4.5) return; } else { let b = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n, L = Math.hypot(fp[j * 2] - fp[i * 2], fp[j * 2 + 1] - fp[i * 2 + 1]); const w = L < 5.5 ? 0 : 1 + (hash(own, i) % 100); if (w > b) { b = w; gate = i; } } }
      if (h < 4.5 && gate < 0) return;
    }
    let long = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; long = Math.max(long, Math.hypot(fp[j * 2] - fp[i * 2], fp[j * 2 + 1] - fp[i * 2 + 1])); }
    let entryDone = false;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n; let x0 = fp[i * 2], z0 = fp[i * 2 + 1], x1 = fp[j * 2], z1 = fp[j * 2 + 1];
      const L = Math.hypot(x1 - x0, z1 - z0); if (L < 2.5) continue;
      if (sgn < 0) { [x0, x1] = [x1, x0]; [z0, z1] = [z1, z0]; }
      const ux = (x1 - x0) / L, uz = (z1 - z0) / L, nx = uz, nz = -ux; // нормаль наружу
      const P = (a, d, y) => [x0 + ux * a + nx * d, y, z0 + uz * a + nz * d];
      const fc = (pts, col) => face(G, pts.reverse(), col, 255); // обход вершин — лицом наружу
      const Q = (a, b, d, y0, y1, col) => fc([P(a, d, y0), P(b, d, y0), P(b, d, y1), P(a, d, y1)], col);
      // окно: все вершины ссылаются на одну ячейку оконной сетки шейдера — ночью загорается целиком
      const lit = (k, f) => [(((k + i * 37) % 900) * 3 + 1.4) * 4, (f * 3.1 + 1.8) * 10];
      const win = (a, b, d, y0, y1, k, f) => face(G, [P(a, d, y0), P(b, d, y0), P(b, d, y1), P(a, d, y1)].reverse(), GLASS, wa, lit(k, f));
      const arch = (a, b, d, y0, y1, k, f, point) => { const m = (a + b) / 2, s = (b - a) * (point ? 0.36 : 0.45), q = (b - a) * (point ? 0 : 0.24);
        face(G, (point ? [P(a, d, y0), P(b, d, y0), P(b, d, y1 - s), P(m, d, y1), P(a, d, y1 - s)] : [P(a, d, y0), P(b, d, y0), P(b, d, y1 - s), P(m + q, d, y1), P(m - q, d, y1), P(a, d, y1 - s)]).reverse(), GLASS, wa, lit(k, f)); };
      const box = (a, b, d, y0, y1, col) => { const dk = shade(col, 0.72); Q(a, b, d, y0, y1, col); fc([P(a, 0, y0), P(a, d, y0), P(a, d, y1), P(a, 0, y1)], dk); fc([P(b, d, y0), P(b, 0, y0), P(b, 0, y1), P(b, d, y1)], dk); face(G, [P(a, 0, y1), P(b, 0, y1), P(b, d, y1), P(a, d, y1)], col, 255); };
      // ворота частного дома: крашеные створки в светлой раме
      if (t === "house") {
        if (i === gate) { const c = L * (0.3 + (own >>> 5) % 40 / 100), g = GATES[(own >>> 11) % GATES.length], gy = Math.min(2.5, h - 0.4), hw = Math.min(1.5, L * 0.25); Q(c - hw - 0.3, c + hw + 0.3, 0.1, mb, gy + 0.3, belt); Q(c - hw, c + hw, 0.16, 0, gy, g); Q(c - 0.05, c + 0.05, 0.2, 0, gy, shade(g, 0.6)); }
        if (h < 4.5) continue;
      }
      // цоколь и карниз
      Q(0, L, 0.08, mb, Math.min(0.9, h * 0.15), t === "stalin" || (t === "school" && v !== 1) ? [142, 84, 72] : [W[0] * 0.62, W[1] * 0.6, W[2] * 0.58]);
      if (h >= 6 && t !== "stalin") Q(0, L, 0.12, h - 0.45, h, belt);
      const along = Math.abs(ux * o.ux + uz * o.uz) > 0.7, side = L > 16 && along;
      const door = (c) => { Q(c - 0.8, c + 0.8, 0.04, 0, 2.3, [92, 70, 54]); fc([P(c - 1.6, 1.6, 2.5), P(c + 1.6, 1.6, 2.5), P(c + 1.6, 1.6, 2.75), P(c - 1.6, 1.6, 2.75)], [130, 130, 126]); face(G, [P(c - 1.6, 0, 2.75), P(c + 1.6, 0, 2.75), P(c + 1.6, 1.6, 2.75), P(c - 1.6, 1.6, 2.75)], [150, 150, 146], 255); };
      if (t === "loggia" || t === "mosaic") {
        if (side) { // стояки лоджий, поэтажное остекление, часть парапетов — в цветах жильцов
          const step = 6.4, cols = Math.floor((L - 2) / step), c0 = (L - cols * step) / 2, LC = LOGGIA[own % 3], front = (hash(own, i) & 1) === 0;
          for (let c = 0; c < cols; c++) {
            const m = c0 + c * step + step / 2; if (front && c % 4 === 1) { door(m); continue; }
            box(m - 1.4, m + 1.4, 1.15, fh, h - 0.5, LC);
            for (let f = 1; f < floors; f++) { const y = fh * (f + 1) - 1.25, q = hash(own + c * 7, f + i * 13); if (y > h - 1.1) break; win(m - 1.2, m + 1.2, 1.17, y - 0.35, y + 0.95, c, f); if (q % 100 < 26) Q(m - 1.4, m + 1.4, 1.18, y - 1.5, y - 0.45, PATCH[(q >>> 8) % PATCH.length]); }
          }
        } else if (t === "mosaic" && !along && L > 7.5 && L < 24 && h > 9) { // мозаичный торец: полотно, лента узора, белые швы панелей
          const M = MOSAIC[v % MOSAIC.length], m = L / 2, w = Math.min(3.1, L * 0.27), kind2 = (v >>> 4) % 3, y0 = fh * 0.95, top = h - 0.55;
          Q(0.3, L - 0.3, 0.1, y0, top, M[0]); Q(m - w, m + w, 0.13, y0, top, M[1]);
          for (let f = 1; f < floors; f++) {
            const ya = Math.max(y0, fh * f), yb = Math.min(top, fh * (f + 1)), yc = (ya + yb) / 2, r = (yb - ya) * 0.46; if (yb - ya < 1.5) continue;
            const oct = (R, d, col, sx = 1) => { const p = []; for (let k = 0; k < 8; k++) { const an = (k + 0.5) / 8 * Math.PI * 2; p.push(P(m + Math.cos(an) * R * sx, d, yc + Math.sin(an) * R)); } fc(p, col); };
            const dia = (cx, R, d, col, sx = 1) => fc([P(cx, d, yc - R), P(cx + R * sx, d, yc), P(cx, d, yc + R), P(cx - R * sx, d, yc)], col);
            if (kind2 === 0) { dia(m, r, 0.16, M[2], w / r * 0.95); dia(m, r * 0.55, 0.19, M[3]); }
            else if (kind2 === 1) { if (f % 2) { oct(r, 0.16, M[2]); oct(r * 0.6, 0.19, M[0]); dia(m, r * 0.4, 0.22, M[3]); } else { dia(m - w * 0.5, r * 0.8, 0.16, M[3], 0.6); dia(m + w * 0.5, r * 0.8, 0.16, M[3], 0.6); dia(m, r * 0.5, 0.19, M[2]); } }
            else { fc([P(m - w * 0.95, 0.16, ya + 0.2), P(m + w * 0.95, 0.16, ya + 0.2), P(m, 0.16, yb - 0.1)], f % 2 ? M[2] : M[3]); dia(m, r * 0.42, 0.19, f % 2 ? M[3] : M[0]); }
            if (L > 11) { win(L * 0.1, L * 0.1 + 1.1, 0.14, yc - 0.6, yc + 0.6, 0, f); win(L * 0.9 - 1.1, L * 0.9, 0.14, yc - 0.6, yc + 0.6, 1, f); }
            else { dia((m - w) / 2, r * 0.55, 0.14, M[1], 0.6); dia(L - (m - w) / 2, r * 0.55, 0.14, M[1], 0.6); }
            Q(0.3, L - 0.3, 0.23, ya - 0.07, ya + 0.07, [238, 234, 224]);
          }
          for (const a of [m - w, m + w]) Q(a - 0.07, a + 0.07, 0.23, y0, top, [238, 234, 224]);
        }
      } else if (t === "patch") {
        if (side) { // балконы, застеклённые кто во что горазд
          const step = 5.8, cols = Math.floor((L - 2) / step), c0 = (L - cols * step) / 2, front = (hash(own, i) & 1) === 0;
          for (let c = 0; c < cols; c++) {
            const m = c0 + c * step + step / 2; if (front && c % 4 === 1) { door(m); continue; }
            for (let f = 1; f < floors; f++) {
              const q = hash(own + c * 11, f + i * 17), y = fh * f + 0.1, col = PATCH[(q >>> 8) % PATCH.length], d = 0.95 + (q >>> 13) % 3 * 0.18;
              if (q % 100 < 16) box(m - 1.4, m + 1.4, 0.95, y, y + 0.95, belt); // открытый балкон
              else { box(m - 1.4, m + 1.4, d, y, y + 2.4, col); win(m - 1.25, m + 1.25, d + 0.03, y + 1.0, y + 2.15, c, f); }
            }
          }
        }
      } else if (t === "panj") {
        if (side) { // решётка-панджара: белый экран со стрельчатыми проёмами
          const bay = (L / 3.3) * floors > 210 ? 4.4 : 3.3, cols = Math.max(1, Math.floor((L - 1.2) / bay)), c0 = (L - cols * bay) / 2, C = v % 3 === 0 ? [232, 222, 200] : [240, 240, 236];
          box(0.4, L - 0.4, 0.95, fh, h - 0.2, C);
          for (let c = 0; c < cols; c++) for (let f = 1; f < floors; f++) { const a = c0 + c * bay; arch(a + bay * 0.22, a + bay * 0.78, 0.98, fh * f + 0.4, fh * (f + 1) - 0.2, c, f, true); }
          for (let f = 2; f < floors; f += 1) Q(0.4, L - 0.4, 1.05, fh * f - 0.06, fh * f + 0.18, shade(C, 0.86));
        }
      } else if (t === "arch") {
        if (side) { // арочные лоджии через этаж со щелевыми решётками, синие лестничные полосы
          const bay = 3.7, cols = Math.max(1, Math.floor((L - 1) / bay)), c0 = (L - cols * bay) / 2;
          for (let c = 0; c < cols; c++) {
            const a = c0 + c * bay;
            if (c % 5 === 2) { Q(a + 0.2, a + bay - 0.2, 0.3, fh * 0.9, h - 0.5, [92, 128, 166]); for (let f = 1; f < floors; f++) win(a + 1.1, a + bay - 1.1, 0.33, fh * f + 0.9, fh * f + 2.1, c, f); door(a + bay / 2); continue; }
            Q(a + 0.12, a + bay - 0.12, 0.42, fh, h - 0.6, belt);
            for (let f = 1; f < floors; f++) { const y = fh * f;
              if ((c + f) % 2) arch(a + 0.5, a + bay - 0.5, 0.46, y + 1.0, y + fh - 0.25, c, f, false);
              else { win(a + 0.5, a + bay / 2 - 0.2, 0.46, y + 1.0, y + fh - 0.45, c, f); win(a + bay / 2 + 0.2, a + bay - 0.5, 0.46, y + 1.0, y + fh - 0.45, c, f); }
              Q(a + 0.4, a + bay - 0.4, 0.47, y + 0.35, y + 0.75, shade(W, 0.78)); }
          }
        }
      } else if (t === "cube") {
        if (side) { // эркеры в шахматном порядке
          const bay = (L / 3.4) * floors > 170 ? 4.4 : 3.4, cols = Math.max(1, Math.floor((L - 1) / bay)), c0 = (L - cols * bay) / 2;
          for (let c = 0; c < cols; c++) for (let f = 1; f < floors; f++) if ((c + f) % 2) { const a = c0 + c * bay, y = fh * f; box(a + 0.1, a + bay - 0.1, 1.25, y, y + fh - 0.15, ((c >> 1) + f) % 3 === 0 ? [122, 150, 98] : f % 2 ? [240, 232, 190] : [216, 210, 160]); win(a + 0.8, a + bay - 0.8, 1.28, y + 0.85, y + fh - 0.6, c, f); }
        }
      } else if (t === "stalin") {
        const WH = [244, 240, 228], gy = Math.min(3.8, h * 0.36);
        if (h > 7) { box(-0.1, L + 0.1, 0.55, h - 0.5, h + 0.15, WH); Q(0, L, 0.14, h - 1.0, h - 0.5, belt); }
        Q(0, L, 0.1, 0.9, gy, shade(W, 0.84)); Q(0, L, 0.22, gy, gy + 0.35, WH);
        if (L > 7) { const bay = 4.3, cols = Math.max(1, Math.floor((L - 1) / bay)), c0 = (L - cols * bay) / 2;
          for (let c = 0; c < cols; c++) { const m = c0 + (c + 0.5) * bay; arch(m - 1.0, m + 1.0, 0.14, 0.95, gy - 0.35, c, 0, false);
            if (c % 2 === 0) Q(m - bay / 2 - 0.22, m - bay / 2 + 0.22, 0.16, gy + 0.35, h - 1.0, WH);
            if (c % 3 === 1 && L > 14) for (let f = 1; f < floors; f++) if (fh * f > gy - 0.5 && fh * f < h - 2.6) box(m - 1.25, m + 1.25, 0.85, fh * f + 0.35, fh * f + 1.2, WH); } }
      } else if (t === "new") {
        const DK = [58, 60, 68], TC = [172, 104, 78], WH = [242, 240, 234], accent = v % 4 === 1 ? TC : v % 4 === 3 ? [70, 92, 126] : DK, k = v % 4;
        // стилобат с витринами
        Q(0, L, 0.14, mb, 4.0, k === 2 ? [186, 168, 138] : k === 3 ? [84, 92, 108] : [104, 100, 98]);
        if (L > 6) { const sc = Math.max(1, Math.floor((L - 1) / 4.6)), sw = (L - 1) / sc; for (let c = 0; c < sc; c++) win(0.5 + c * sw + 0.4, 0.5 + (c + 1) * sw - 0.4, 0.18, 0.5, 3.2, c, 0); }
        if (h > 12) { const ty = h - fh * (k === 1 ? 2 : 1); // аттик другого цвета, у классики — карниз
          if (k === 2) { box(-0.1, L + 0.1, 0.6, h - 0.55, h + 0.1, WH); Q(0, L, 0.2, 4.0, 4.4, WH); Q(0, L, 0.2, ty - 0.25, ty + 0.1, WH); }
          else { Q(0, L, 0.15, ty, h, accent); if (L > 5) { const sc = Math.max(1, Math.floor((L - 1) / 3.4)), sw = (L - 1) / sc; for (let c = 0; c < sc; c++) for (let q = 0; q < (k === 1 ? 2 : 1); q++) win(0.5 + c * sw + 0.7, 0.5 + (c + 1) * sw - 0.7, 0.18, ty + q * fh + 0.6, ty + (q + 1) * fh - 0.7, c, floors - 1 - q); } }
          if (L > 6.5) { const step = k === 2 ? 6.6 : 7.4, sc = Math.max(1, Math.floor((L - 1) / step)), c0 = (L - sc * step) / 2;
            for (let c = 0; c < sc; c++) { const m = c0 + (c + 0.5) * step;
              if (k === 3) box(m - 1.9, m + 1.9, 0.9, 4.3, ty, [196, 208, 222]); else if (k === 2) Q(m - 2.0, m + 2.0, 0.12, 4.4, ty - 0.25, belt); else box(m - 1.5, m + 1.5, 0.75, 4.3, ty, accent);
              for (let f = Math.ceil(4.3 / fh); f * fh < ty - 1.5; f++) { const y = f * fh, d = k === 3 ? 0.93 : k === 2 ? 0.16 : 0.78, hw = k === 3 ? 1.75 : 1.2; win(m - hw, m + hw, d, y + 0.55, Math.min(ty - 0.15, y + fh - 0.45), c, f);
                if (k === 2 && (c + f) % 2 === 0) Q(m - 1.5, m + 1.5, 0.5, y + 0.3, y + 1.15, [48, 46, 46]); if (k === 3) Q(m - 1.95, m + 1.95, 1.0, y - 0.05, y + 0.32, WH); } } } }
      } else if (t === "tower") {
        const step = 5.6, sc = Math.floor((L - 1) / step), c0 = (L - sc * step) / 2, C = [244, 244, 238], D = shade(C, 0.8); // гранёные эркеры
        for (let c = 0; c < sc; c++) { const m = c0 + (c + 0.5) * step, a = m - 2.0, b = m + 2.0, y0 = fh, y1 = h + 0.9 + (c % 2) * 1.5;
          Q(m - 1.0, m + 1.0, 1.5, y0, y1, C); fc([P(a, 0, y0), P(m - 1.0, 1.5, y0), P(m - 1.0, 1.5, y1), P(a, 0, y1)], D); fc([P(m + 1.0, 1.5, y0), P(b, 0, y0), P(b, 0, y1), P(m + 1.0, 1.5, y1)], D);
          face(G, [P(a, 0, y1), P(b, 0, y1), P(m + 1.0, 1.5, y1), P(m - 1.0, 1.5, y1)], C, 255);
          for (let f = 1; f < floors; f++) win(m - 0.8, m + 0.8, 1.53, fh * f + 0.9, fh * f + 2.2, c, f); }
      } else if (t === "school") {
        if (L > 10) { const step = 6.2, sc = Math.floor((L - 1) / step), c0 = (L - sc * step) / 2;
          for (let c = 0; c < sc; c++) for (let f = 0; f < floors; f++) { const a = c0 + c * step, y = fh * f + 0.3;
            if (v === 1) { if ((c + f) % 2) Q(a, a + 1.6, 0.1, y, y + fh - 0.3, [242, 196, 44]); } // современная школа: жёлтые панели вразбежку
            else if (f === 0) Q(a - 0.2, a + 0.25, 0.22, 0.9, h - 0.45, v === 3 ? [232, 226, 214] : [246, 244, 238]); }
          if (v === 0) for (let f = 1; f < floors; f++) Q(0, L, 0.14, fh * f - 0.2, fh * f + 0.1, [244, 244, 240]); }
        if (!entryDone && L > long - 0.6 && L > 12) { entryDone = true; const m = L / 2, WH = [246, 244, 238]; // входной портик
          face(G, [P(m - 5, 0, 3.7), P(m + 5, 0, 3.7), P(m + 5, 3, 3.7), P(m - 5, 3, 3.7)], WH, 255); Q(m - 5, m + 5, 3, 3.1, 3.7, v === 1 ? [242, 196, 44] : [44, 92, 160]);
          for (const a of [-4.7, -1.6, 1.6, 4.7]) Q(m + a - 0.2, m + a + 0.2, 2.9, 0, 3.1, WH); win(m - 1.5, m + 1.5, 0.12, 0.1, 2.6, 0, 0); }
      } else if (t === "shop" && L > 6) { // витрины, козырёк и цветная вывеска
        const y1 = Math.min(3.4, h * 0.45), sg = SIGN[(own >>> 6) % SIGN.length], sc = Math.max(1, Math.floor((L - 1) / 4.4)), sw = (L - 1) / sc;
        for (let c = 0; c < sc; c++) win(0.5 + c * sw + 0.25, 0.5 + (c + 1) * sw - 0.25, 0.1, 0.4, y1, c, 0);
        if (h > y1 + 1.3) box(0.3, L - 0.3, 0.7, y1 + 0.15, y1 + 1.05, own % 3 && L < 26 ? sg : belt);
        if (own % 3 && L >= 26) for (let c = 0; c < sc; c += 2) Q(0.5 + c * sw + 0.3, 0.5 + (c + 1) * sw - 0.3, 0.74, y1 + 0.2, y1 + 1.0, SIGN[hash(own, c) % SIGN.length]);
        if (own % 5 === 0 && h > 7) for (let a = 2; a < L - 2; a += 5.2) Q(a, a + 1.5, 0.12, y1 + 1.1, h - 0.5, [62, 66, 74]); // композитные вставки
      } else if (t === "toy" && L > 8) { // тойхона: высокие арочные окна, белые колонны, тяжёлый карниз
        const WH = [250, 247, 238], bay = 4.8, sc = Math.max(1, Math.floor((L - 1) / bay)), c0 = (L - sc * bay) / 2;
        box(-0.1, L + 0.1, 0.8, h - 1.0, h + 0.3, WH);
        for (let c = 0; c < sc; c++) { const m = c0 + (c + 0.5) * bay; arch(m - 1.35, m + 1.35, 0.14, 0.8, h - 1.9, c, 1, false); box(m - bay / 2 - 0.3, m - bay / 2 + 0.3, 0.6, 0, h - 1.0, WH); }
      }
    }
  }
  // надстройки плоских крыш: машинные отделения лифтов и выходы на кровлю, вентблоки, кондиционеры
  function roofDetail(G, fp, n, h, Aabs, RC, kind, id) {
    if (h < 6 || Aabs < 60 || kind === 4 || kind === 9 || kind === 7) return;
    const o = obb(fp); if (!o || o.Wd < 6) return;
    if (Aabs / (o.L * o.Wd) < 0.8) return;
    const box = [clamp(RC[0] * 1.15 + 18), clamp(RC[1] * 1.15 + 18), clamp(RC[2] * 1.15 + 18)], grey = [150, 152, 156];
    const R = (a, b) => [o.cx + o.ux * a + o.vx * b, o.cz + o.uz * a + o.vz * b];
    if (h >= 15) { // лифтовые надстройки — по одной на ~25 м длины
      const k = Math.max(1, Math.round(o.L / 25));
      for (let i = 0; i < k; i++) { const a = -o.L / 2 + o.L * (i + 0.5) / k, [x, z] = R(a, (hash(id, i) % 3 - 1) * o.Wd * 0.12); prism(G, x, z, o.ux, o.uz, 2.4, 1.8, h, h + 2.6, box); }
    }
    const m = Math.min(6, Math.floor(Aabs / 220) + 1); // вентблоки и кондиционеры
    for (let i = 0; i < m; i++) {
      const a = ((hash(id, i + 11) % 1000) / 1000 - 0.5) * (o.L - 3), b = ((hash(i + 5, id) % 1000) / 1000 - 0.5) * (o.Wd - 3), [x, z] = R(a, b);
      prism(G, x, z, o.ux, o.uz, 0.7, 0.5, h, h + 0.9, grey);
    }
  }
  // Цех / склад: ленточное остекление под карнизом, подъёмные ворота на длинных стенах,
  // на кровле — рёбра профнастила, ряды зенитных фонарей и вентблоки (над почти прямоугольным корпусом)
  function works(G, fp, n, h, sgn, Aabs, RC, id) {
    const GLs = [58, 68, 80], DOOR = [[112, 118, 126], [128, 92, 70], [86, 104, 128]][id % 3], FR = [70, 72, 76];
    let doors = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n; let x0 = fp[i * 2], z0 = fp[i * 2 + 1], x1 = fp[j * 2], z1 = fp[j * 2 + 1];
      const L = Math.hypot(x1 - x0, z1 - z0); if (L < 6) continue;
      if (sgn > 0) { [x0, x1] = [x1, x0]; [z0, z1] = [z1, z0]; }                       // обход так, чтобы нормаль смотрела наружу
      const ux = (x1 - x0) / L, uz = (z1 - z0) / L, ox = -uz * 0.06, oz = ux * 0.06;
      const P = (t, y) => [x0 + ux * t + ox, y, z0 + uz * t + oz];
      if (h >= 5) { const y0 = h - 2.1, y1 = h - 1.0; face(G, [P(1, y0), P(L - 1, y0), P(L - 1, y1), P(1, y1)], GLs, 255); }
      if (L > 14 && doors < 30) {
        const dh = Math.min(4.6, h - 2.4), dw = h > 7 ? 4.2 : 3.2, k = Math.min(5, Math.floor(L / 17));
        for (let d = 0; d < k && dh > 2.2; d++) {
          const t = L * (d + 0.5) / k + ((id >> d) % 3 - 1) * 1.5;
          face(G, [P(t - dw / 2 - 0.25, 0), P(t + dw / 2 + 0.25, 0), P(t + dw / 2 + 0.25, dh + 0.3), P(t - dw / 2 - 0.25, dh + 0.3)], FR, 255);
          const Q = (tt, y) => { const p = P(tt, y); return [p[0] - uz * 0.04, y, p[2] + ux * 0.04]; };
          face(G, [Q(t - dw / 2, 0), Q(t + dw / 2, 0), Q(t + dw / 2, dh), Q(t - dw / 2, dh)], DOOR, 255); doors++;
        }
      }
    }
    const o = obb(fp); if (!o || o.Wd < 8) return;
    const A = o.L / 2 - 0.6, B = o.Wd / 2 - 0.6, rib = [RC[0] * 0.86, RC[1] * 0.86, RC[2] * 0.86];
    const R = (a, b, y) => [o.cx + o.ux * a + o.vx * b, y, o.cz + o.uz * a + o.vz * b];
    if (Aabs / (o.L * o.Wd) < 0.85) { // Г-образный и неровный корпус: только вентблоки и фонари-«пятна» внутри контура
      const inPoly = (x, z) => { let c = false; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = fp[i * 2], zi = fp[i * 2 + 1], xj = fp[j * 2], zj = fp[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
      for (let k = 0; k < Math.min(24, Aabs / 500); k++) {
        const a = ((hash(id, k) % 1000) / 1000 - 0.5) * (A * 1.8), b = ((hash(k, id) % 1000) / 1000 - 0.5) * (B * 1.8), [vx, , vz] = R(a, b, 0);
        if (inPoly(vx, vz) && inPoly(vx + o.ux * 4, vz + o.uz * 4) && inPoly(vx - o.ux * 4, vz - o.uz * 4)) k % 3 ? prism(G, vx, vz, o.ux, o.uz, 3.5, 1, h, h + 0.4, [168, 192, 206]) : prism(G, vx, vz, o.ux, o.uz, 1.1, 0.9, h, h + 1.3, [150, 152, 156]);
      }
      return;
    }
    for (let b = -B + 1.2; b < B; b += 2.4) face(G, [R(-A, b - 0.35, h + 0.04), R(A, b - 0.35, h + 0.04), R(A, b + 0.35, h + 0.04), R(-A, b + 0.35, h + 0.04)], rib, 255);
    if (Aabs > 900) for (let b = -B + 5; b < B - 4; b += 10) prism(G, ...R(0, b, 0).filter((_, k) => k !== 1), o.ux, o.uz, A - 4, 0.9, h, h + 0.45, [168, 192, 206]);
    const nv = Math.min(6, 1 + Math.floor(Aabs / 700));
    for (let k = 0; k < nv; k++) { const a = ((hash(id, k) % 1000) / 1000 - 0.5) * (A * 1.6), b = ((hash(k, id) % 1000) / 1000 - 0.5) * (B * 1.6), [vx, , vz] = R(a, b, 0); prism(G, vx, vz, o.ux, o.uz, 1.1, 0.9, h, h + 1.3, [150, 152, 156]); }
  }
  function dome(G, cx, y, cz, R, hk, col) {
    const SEG = 12, RINGS = 5, base = G.vc;
    for (let r = 0; r <= RINGS; r++) {
      const t = r / RINGS * Math.PI / 2, rad = Math.cos(t) * R * (hk > 1 ? 1 + 0.25 * Math.sin(t * 2) : 1), yy = y + Math.sin(t) * R * hk;
      for (let s = 0; s < SEG; s++) {
        const a = s / SEG * Math.PI * 2, nx = Math.cos(a) * Math.cos(t), nz = Math.sin(a) * Math.cos(t), ny = Math.sin(t);
        G.v(cx + Math.cos(a) * rad, yy, cz + Math.sin(a) * rad, nx, ny, nz, col[0], col[1], col[2], 255, -1, -1);
      }
    }
    for (let r = 0; r < RINGS; r++) for (let s = 0; s < SEG; s++) {
      const a = base + r * SEG + s, b = base + r * SEG + (s + 1) % SEG, c = a + SEG, d = b + SEG;
      G.tri(a, c, b); G.tri(b, c, d);
    }
  }


  // ---------- стадион-чаша (building=stadium из OSM) ----------
  // Трибуны ступенями спускаются от внешнего контура к полю; при высоте ≥ 15 м — козырёк.
  const SEATS = [[46, 92, 170], [188, 54, 48], [50, 128, 72], [226, 182, 50], [72, 142, 202]];
  function bowl(G, fp, h, wall, id) {
    const n = fp.length / 2, o = obb(fp); if (!o) return;
    const cx = o.cx, cz = o.cz, half = Math.min(o.L, o.Wd) / 2;
    const band = Math.min(34, Math.max(8, half * 0.42)), s = Math.max(0.3, 1 - band / half);
    const K = Math.max(3, Math.min(10, Math.round(h / 2.4)));
    const R = (sc, i, y) => [cx + (fp[i * 2] - cx) * sc, y, cz + (fp[i * 2 + 1] - cz) * sc];
    const ring = (scA, yA, scB, yB, col) => { for (let i = 0; i < n; i++) { const j = (i + 1) % n; face(G, [R(scA, i, yA), R(scA, j, yA), R(scB, j, yB), R(scB, i, yB)], col, 255); } };
    const wr = (wall >> 16) & 255, wg = (wall >> 8) & 255, wb = wall & 255;
    const seat = SEATS[id % SEATS.length], seat2 = SEATS[(id + 3) % SEATS.length];
    const canopy = h >= 15;
    ring(1, 0, 1, h, [wr * 0.82, wg * 0.82, wb * 0.82]);                 // внешний фасад
    if (canopy) ring(1, h, 1, h + 3, [74, 76, 84]);                       // проёмы верхнего фойе
    for (let t = 0; t < K; t++) {                                          // ступени трибун
      const sa = 1 - (1 - s) * t / K, sb = 1 - (1 - s) * (t + 1) / K, ya = h - (h - 1.2) * t / K, yb = h - (h - 1.2) * (t + 1) / K;
      const c = t === Math.floor(K / 2) || t === 0 ? seat2 : seat, k = t % 2 ? 0.9 : 1;
      ring(sa, ya, sb, ya, [c[0] * k, c[1] * k, c[2] * k]);
      ring(sb, ya, sb, yb, [c[0] * 0.62, c[1] * 0.62, c[2] * 0.62]);
    }
    ring(s, 1.2, s, 0, [186, 182, 172]);                                   // бортик у поля
    // поле
    const ip = new Float32Array(n * 2); for (let i = 0; i < n; i++) { ip[i * 2] = cx + (fp[i * 2] - cx) * s; ip[i * 2 + 1] = cz + (fp[i * 2 + 1] - cz) * s; }
    const idx = self.earcut(ip), base = G.vc;
    for (let i = 0; i < n; i++) G.v(ip[i * 2], 0.3, ip[i * 2 + 1], 0, 1, 0, 88, 146, 66, 255, -1, -1);
    for (let i = 0; i < idx.length; i += 3) G.tri(base + idx[i], base + idx[i + 2], base + idx[i + 1]);
    if (canopy) { const sc = 1 - (1 - s) * 0.55; ring(1.01, h + 3, sc, h + 2.2, [226, 226, 222]); ring(sc, h + 2.2, sc, h + 1.4, [150, 150, 152]); }
    // фасад: пояс проёмов и пилястры
    for (let i = 0; i < n; i += 2) { const j = (i + 1) % n; face(G, [R(1.004, i, h * 0.55), R(1.004, j, h * 0.55), R(1.004, j, h * 0.75), R(1.004, i, h * 0.75)], [wr * 0.45, wg * 0.47, wb * 0.52], 255); }
    // футбольное поле с полосами и разметкой, если помещается
    const fl = o.L * s, fw = o.Wd * s;
    if (fl > 100 && fw > 64) {
      const q = (a0, a1, b0, b1, y, c) => face(G, [[cx + o.ux * a0 + o.vx * b0, y, cz + o.uz * a0 + o.vz * b0], [cx + o.ux * a1 + o.vx * b0, y, cz + o.uz * a1 + o.vz * b0], [cx + o.ux * a1 + o.vx * b1, y, cz + o.uz * a1 + o.vz * b1], [cx + o.ux * a0 + o.vx * b1, y, cz + o.uz * a0 + o.vz * b1]], c, 255);
      for (let i = 0; i < 10; i++) q(-52.5 + i * 10.5, -42 + i * 10.5, -34, 34, 0.34, i % 2 ? [76, 136, 58] : [92, 152, 68]);
      const W = [232, 234, 228], t = 0.25;
      q(-52.5, 52.5, -34, -34 + t, 0.36, W); q(-52.5, 52.5, 34 - t, 34, 0.36, W); q(-52.5, -52.5 + t, -34, 34, 0.36, W); q(52.5 - t, 52.5, -34, 34, 0.36, W); q(-t / 2, t / 2, -34, 34, 0.36, W);
      for (const sg of [-1, 1]) { const x0 = sg * 52.5, x1 = sg * 36; q(Math.min(x0, x1), Math.max(x0, x1), -20.2, -20.2 + t, 0.36, W); q(Math.min(x0, x1), Math.max(x0, x1), 20.2 - t, 20.2, 0.36, W); q(x1 - t / 2, x1 + t / 2, -20.2, 20.2, 0.36, W); }
    }
  }

  // ---------- дальний план: тайл как одна текстура («фейковая» прорисовка) ----------
  // RGB — цвет земли, дорог, крон и крыш; A — сила тени (тени нарисованы заранее).
  const SHADOW = [0.41, -0.62]; // смещение тени на 1 м высоты (солнце с юго-юго-запада)
  const css = (c, k = 1) => "rgb(" + clamp(c[0] * k) + "," + clamp(c[1] * k) + "," + clamp(c[2] * k) + ")";
  function raster(R, T, areas, lines, trees, blds, treePal) {
    // willReadFrequently — растеризация на CPU: быстрее для разового рисования с чтением пикселей
    const cv = new OffscreenCanvas(R, R), x = cv.getContext("2d", { willReadFrequently: true }), sv2 = new OffscreenCanvas(R, R), sx = sv2.getContext("2d", { willReadFrequently: true });
    const k = R / T;
    x.fillStyle = css(GCOL.base); x.fillRect(0, 0, R, R);
    sx.fillStyle = "#fff"; sx.fillRect(0, 0, R, R);
    const path = (c, r) => { c.moveTo(r[0] * k, r[1] * k); for (let i = 2; i < r.length; i += 2) c.lineTo(r[i] * k, r[i + 1] * k); c.closePath(); };
    for (const [cls, rings, vary] of areas) {
      x.beginPath(); for (const r of rings) path(x, r);
      x.fillStyle = css(GCOL[cls] || GCOL.base, cls === 8 ? 1 : 1 + vary); x.fill("evenodd");
    }
    // линии: одна обводка на класс (тысячи линий — десятки вызовов вместо тысяч)
    x.lineJoin = "bevel"; x.lineCap = "square";
    const strokeCls = (pred, wOf, colOf) => {
      const by = new Map();
      for (const [cls, , l] of lines) if (pred(cls)) { let a = by.get(cls); if (!a) by.set(cls, a = []); a.push(l); }
      for (const [cls, ls] of by) {
        x.beginPath();
        for (const l of ls) { x.moveTo(l[0] * k, l[1] * k); for (let i = 2; i < l.length; i += 2) x.lineTo(l[i] * k, l[i + 1] * k); }
        x.lineWidth = Math.max(0.7, wOf(cls) * k); x.strokeStyle = colOf(cls); x.stroke();
      }
    };
    strokeCls((c) => c >= 13, (c) => RW[c], (c) => css(RC[c]));
    strokeCls((c) => c <= 5, (c) => RW[c] + (c <= 4 ? 5 : 2.6), () => css(SIDEWALK));
    strokeCls((c) => c < 13, (c) => RW[c], (c) => css(RC[c], c === 9 || c === 10 ? 0.8 : 1));
    // карта высот (в канале R второго холста, 0,4 м на единицу) — из неё потом считаются тени
    const hq = (h) => Math.max(1, Math.min(255, Math.round(h * 2.5)));
    const hGroups = new Map();
    const hPush = (v, item) => { let a = hGroups.get(v); if (!a) hGroups.set(v, a = []); a.push(item); };
    // кроны деревьев (квадратики 1–3 px неотличимы от кругов, но рисуются в разы быстрее)
    if (trees) {
      const n = trees.length / 3, groups = treePal.map(() => []);
      for (let i = 0; i < n; i++) {
        const r = trees[i * 3 + 2], f = r % 1, poplar = r >= 2, hgt = poplar ? 13 + f * 8 : 6 + f * 7.5;
        const d = Math.max(1, (poplar ? 3.2 : hgt * 0.62) * k), px = trees[i * 3] * k - d / 2, pz = trees[i * 3 + 1] * k - d / 2;
        groups[Math.floor(f * 997) % treePal.length].push(px, pz, d);
        hPush(hq(hgt * 0.85), [px, pz, d]);
      }
      groups.forEach((g, gi) => {
        if (!g.length) return;
        x.beginPath(); for (let i = 0; i < g.length; i += 3) x.rect(g[i], g[i + 1], g[i + 2], g[i + 2]);
        x.fillStyle = treePal[gi]; x.fill();
      });
    }
    // крыши низких домов (высокие стоят 3D-мешем поверх): заливка группами по цвету + тонкая обводка
    const byCol = new Map();
    x.beginPath();
    for (const b of blds) {
      hPush(hq(b[1]), b[0]);
      if (b[3]) continue;
      let a = byCol.get(b[2]); if (!a) byCol.set(b[2], a = []); a.push(b[0]);
      path(x, b[0]);
    }
    x.lineWidth = 0.9; x.strokeStyle = "rgba(40,34,28,0.5)"; x.stroke();
    for (const [c, fps] of byCol) {
      x.beginPath(); for (const fp of fps) path(x, fp);
      x.fillStyle = "rgb(" + ((c >> 16) & 255) + "," + ((c >> 8) & 255) + "," + (c & 255) + ")"; x.fill();
    }
    sx.fillStyle = "#000"; sx.fillRect(0, 0, R, R);
    for (const v of [...hGroups.keys()].sort((p, q) => p - q)) { // от низких к высоким — в пикселе остаётся максимум
      sx.beginPath();
      for (const it of hGroups.get(v)) { if (it.length === 3) sx.rect(it[0], it[1], it[2], it[2]); else path(sx, it); }
      sx.fillStyle = "rgb(" + v + ",0,0)"; sx.fill();
    }
    const img = x.getImageData(0, 0, R, R), hm = sx.getImageData(0, 0, R, R).data, d = img.data;
    // тень: идём от пикселя к солнцу; если что-то выше луча — пиксель в тени
    const H = new Uint8Array(R * R); for (let i = 0; i < H.length; i++) H[i] = hm[i * 4];
    const L = Math.hypot(SHADOW[0], SHADOW[1]), ux = -SHADOW[0] / L, uz = -SHADOW[1] / L;
    const rise = (T / R) / L * 2.5; // на сколько единиц высоты поднимается луч за 1 тексель
    const maxS = Math.min(48, Math.ceil(255 / rise));
    for (let zz = 0; zz < R; zz++) for (let xx = 0; xx < R; xx++) {
      const i = zz * R + xx, h0 = H[i]; let sh = 0;
      for (let st = 1; st <= maxS; st++) {
        const qx = (xx + ux * st + 0.5) | 0, qz = (zz + uz * st + 0.5) | 0;
        if (qx < 0 || qz < 0 || qx >= R || qz >= R) break;
        if (H[qz * R + qx] - h0 > st * rise) { sh = 255; break; }
      }
      d[i * 4 + 3] = sh;
    }
    return d;
  }

  // ---------- разбор тайла ----------
  function build(buf, msg) {
    const tb0 = performance.now();
    B = buf; P = 0;
    const ground = new Geo(false, true), roads = new Geo(false, true), water = new Geo(false, true), bld = new Geo(true), wmask = new Geo(false, true);
    const WP = [], WL = []; // водоёмы и русла тайла — для набережных
    const T = msg.tileM, far = msg.lod === 2;
    DETAIL = !far;
    TILEM = T;
    OX = msg.ox || 0; OZ = msg.oz || 0;
    // линия для трафика: точки не реже 20 м, высота — абсолютная (рельеф или опорная прямая моста)
    const lineOut = (cls, fl, l, H) => {
      const bf = (fl & 2) && H && H.base ? baseFn(H.base) : null, P2 = [l[0], l[1]], H2 = [H ? H[0] : 0];
      for (let i = 2; i < l.length; i += 2) {
        const k = Math.max(1, Math.ceil(Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]) / 20)), h0 = H ? H[i / 2 - 1] : 0, h1 = H ? H[i / 2] : 0;
        for (let j = 1; j <= k; j++) { P2.push(l[i - 2] + (l[i] - l[i - 2]) * j / k, l[i - 1] + (l[i + 1] - l[i - 1]) * j / k); H2.push(h0 + (h1 - h0) * j / k); }
      }
      const p = new Float32Array(P2), h = new Float32Array(H2.length);
      for (let j = 0; j < H2.length; j++) h[j] = H2[j] + (bf ? bf(p[j * 2], 1, p[j * 2 + 1]) : hT(p[j * 2], p[j * 2 + 1]));
      return { cls, fl, p, h };
    };
    const rA = far ? [] : null, rL = far ? [] : null, rB = far ? [] : null; // данные для текстуры дальнего плана
    let treesRaw = null;
    // базовая плита тайла
    { const c = GCOL.base, b = ground.vc; ground.v(0, 0, 0, 0, 1, 0, c[0], c[1], c[2], 255); ground.v(T, 0, 0, 0, 1, 0, c[0], c[1], c[2], 255); ground.v(T, 0, T, 0, 1, 0, c[0], c[1], c[2], 255); ground.v(0, 0, T, 0, 1, 0, c[0], c[1], c[2], 255); ground.tri(b, b + 2, b + 1); ground.tri(b, b + 3, b + 2); }
    const out = { lines: [], trees: null, signals: null, places: [], lamps: null, bcount: 0 }, courts = [];
    const lamps = [];
    // фонари вдоль улиц
    function lampsAlong(l, cls, fl, H) {
      const off = RW[cls] / 2 + 1.2; let acc = 14;
      for (let i = 0; i + 3 < l.length; i += 2) {
        const dx = l[i + 2] - l[i], dz = l[i + 3] - l[i + 1], Ls = Math.hypot(dx, dz); if (!Ls) continue;
        const ux = dx / Ls, uz = dz / Ls;
        const bf = (fl & 2) && H && H.base ? baseFn(H.base) : null, gh = (x, z) => (bf ? bf(x, 1, z) : hT(x, z));
        for (let t = acc; t < Ls; t += 34) {
          const j = i >> 1, br = H ? H[j] + (H[j + 1] - H[j]) * t / Ls : 0, ax = l[i] + ux * t - uz * off, az = l[i + 1] + uz * t + ux * off, bx = l[i] + ux * t + uz * off, bz = l[i + 1] + uz * t - ux * off;
          lamps.push(ax, 6.5 + br + gh(ax, az), az); if (!(fl & 1)) lamps.push(bx, 6.5 + br + gh(bx, bz), bz);
        }
        acc = ((acc - Ls) % 34 + 34) % 34;
      }
    }
    let tag, OV = null, RL = null, RPH = null; // линии дорог тайла — для ориентации переходов
    while ((tag = u8()) !== 0 && P < B.length) {
      if (tag === 7) { // сквозные высоты мостов и тоннелей у краёв тайла
        OV = new Map();
        for (let n = vr(); n > 0; n--) { const i = vr(), m = vr(), h = new Float32Array(m); for (let j = 0; j < m; j++) h[j] = sv() / 10; OV.set(i, h); }
      } else if (tag === 1) {
        const n = vr();
        for (let f = 0; f < n; f++) {
          const cls = u8(), nr = vr(), rings = [];
          for (let r = 0; r < nr; r++) rings.push(pts());
          const vary = ((hash(f, cls) % 100) / 100 - 0.5) * 0.07;
          if (far) { rA.push([cls, rings, vary]); continue; }
          if (cls === 8) {
            const D = waterDepth(rings);
            polyFill(water, rings, GY[8] - D, GCOL[8], 0); polyFill(wmask, rings, 0.07, GCOL[8], 0);
            WP.push({ rings, D, bb: ringsBox(rings) });
          }
          else polyFill(ground, rings, GY[cls] || 0.02, GCOL[cls] || GCOL.base, vary);
        }
      } else if (tag === 2) {
        const n = vr();
        const L = [];
        for (let f = 0; f < n; f++) { const cls = u8(), fl = u8(), l = pts(); L.push([cls, fl, (fl & 10) && !(OV && OV.has(f)) ? densify(l, 5) : l]); }
        const RD = railEnds(L, T), GL = galleries(L, RD);
        // наземный кусок метро, оборванный с обеих сторон, — подземный участок без отметки тоннеля в OSM
        const hiddenMetro = (f) => L[f][0] === 10 && !(L[f][1] & 2) && RD.get(f)[0] && RD.get(f)[1];
        if (far) {
          const PH = profiles(L, T, OV);
          L.forEach(([cls, fl, l], f) => {
            if (GL.has(f)) { // крытая галерея метро — крыша в текстуре
              const N = edgeNormals(l), m = l.length / 2, fp = new Float32Array(m * 4);
              for (let i = 0; i < m; i++) { fp[i * 2] = l[i * 2] + N[i * 2] * 3.7; fp[i * 2 + 1] = l[i * 2 + 1] + N[i * 2 + 1] * 3.7; const j = (m * 2 - 1 - i) * 2; fp[j] = l[i * 2] - N[i * 2] * 3.7; fp[j + 1] = l[i * 2 + 1] - N[i * 2 + 1] * 3.7; }
              rB.push([fp, 6.2, (GAL_ROOF[0] << 16) | (GAL_ROOF[1] << 8) | GAL_ROOF[2], false]);
              return;
            }
            if (hiddenMetro(f)) return;
            if (!(fl & 8)) rL.push([cls, fl, l]);
            if (cls <= 5) out.lines.push(lineOut(cls, fl, l, PH[f]));
            if (cls <= 4 && !(fl & 8)) lampsAlong(l, cls, fl, PH[f]);
          });
          continue;
        }
        // порядок: тротуары → вода → асфальт → разметка.
        // У каждого класса своя высота: крупная дорога всегда сверху, без мерцания на стыках.
        const PH = profiles(L, T, OV), skipJ = junctions(L);
        const ay = (cls) => (cls === 8 ? 0.12 : cls === 9 || cls === 10 ? 0.42 : 0.2 + (12 - Math.min(cls, 12)) * 0.006); // рельсы — на балластной призме
        const sideW = (cls) => RW[cls] + (cls <= 4 ? 5 : 2.6);
        for (let f = 0; f < L.length; f++) {
          const [cls, fl, l] = L[f], H = PH[f];
          if (cls >= 13) {
            const D = cls === 15 ? 1.3 : 2.6;
            strip(water, l, RW[cls], 0.065 - D, RC[cls], false); strip(wmask, l, RW[cls], 0.07, RC[cls], false);
            WL.push({ l, hw: RW[cls] / 2, D });
            continue;
          }
          if (fl & 8) continue; // тротуары у тоннелей не рисуем
          roads.off = (fl & 2) && H && H.base ? baseFn(H.base) : null;
          if (cls <= 5) strip(roads, l, sideW(cls), 0.13 + (5 - cls) * 0.002, SIDEWALK, true, H);
          roads.off = null;
        }
        for (let f = 0; f < L.length; f++) {
          const [cls, fl, l] = L[f];
          roads.off = bld.off = null;
          if (cls >= 13) continue;
          if (GL.has(f)) { const d = RD.get(f); gallery(bld, l, d[0], d[1]); continue; }
          if (hiddenMetro(f)) continue;
          let H = PH[f];
          if ((fl & 2) && H && H.base) roads.off = bld.off = baseFn(H.base);
          if (fl & 8) { // тоннель: видны только въезды, между порталами дорога уходит под землю
            const RR = runs(l, H, (h) => h > -2.4);
            for (const r of RR) {
              strip(roads, r.p, RW[cls], 0.17, RC[cls], false);
              rampWalls(bld, r.p, RW[cls], r.h);
              const m = r.p.length;
              // портал — на том конце, где начинается подземная часть
              const atStart = r.cut0, i0 = atStart ? 0 : m - 2, i1 = atStart ? 2 : m - 4;
              const dx = r.p[i0] - r.p[i1], dz = r.p[i0 + 1] - r.p[i1 + 1], L2 = Math.hypot(dx, dz) || 1;
              if (r.cut0 || r.h[r.h.length - 1] < -2) tunnelPortal(bld, r.p[i0], r.p[i0 + 1], dx / L2, dz / L2, RW[cls]);
            }
            // чем глубже спуск, тем темнее асфальт у портала
            for (const d of runs(l, H, (h) => h > -2.4 && h < -1.0)) strip(roads, d.p, RW[cls] - 0.3, 0.176, [RC[cls][0] * 0.62, RC[cls][1] * 0.62, RC[cls][2] * 0.66], false);
            if (cls <= 5) out.lines.push(lineOut(cls, fl, l, H));
            continue;
          }
          const y = ay(cls);
          strip(roads, l, RW[cls], y, RC[cls], cls <= 6, H);
          if (H && (fl & 2)) { if (cls === 8) footBridge(bld, roads, l, H, RW[8] + 0.6, H.over); else bridgeDeck(bld, l, H, cls <= 5 ? sideW(cls) : RW[cls] + 1.4, cls === 10); }
          if (cls === 9 || cls === 10) railBed(bld, l, H, RW[cls], y);
          if (cls === 9 || cls === 10) { // рельсы и шпалы
            dashes(roads, l, 0, RW[cls] * 0.9, y + 0.01, [96, 80, 66], 0.35, 0.55, H);
            dashes(roads, l, 0.72, 0.14, y + 0.02, [60, 58, 58], 1000, 0, H); dashes(roads, l, -0.72, 0.14, y + 0.02, [60, 58, 58], 1000, 0, H);
            // тупики (станционные пути, депо) — упоры
            const d = RD.get(f), m = l.length;
            for (const [dd, a, b] of [[d[0], 0, 2], [d[1], m - 2, m - 4]]) {
              if (!dd || (H && Math.abs(H[a / 2]) > 0.3)) continue;
              const L2 = Math.hypot(l[a] - l[b], l[a + 1] - l[b + 1]) || 1;
              bufferStop(bld, l[a], l[a + 1], (l[a] - l[b]) / L2, (l[a + 1] - l[b + 1]) / L2);
            }
          }
          if (cls <= 5 && !(fl & 8)) { // бордюр, тёмный прикромочный лоток, сплошные краевые линии
            const hw = RW[cls] / 2, kerb = [206, 202, 194], gut = [RC[cls][0] * 0.82, RC[cls][1] * 0.82, RC[cls][2] * 0.84];
            for (const s of [1, -1]) {
              // куски по 4–6 м, чтобы линии обрывались у перекрёстков, а не пересекали их
              dashes(roads, l, s * (hw + 0.12), 0.26, y + 0.002, kerb, 6, 0, H, skipJ);
              if (cls <= 4) dashes(roads, l, s * (hw - 0.28), 0.36, y + 0.001, gut, 6, 0, H, skipJ);
              if (cls <= 3) dashes(roads, l, s * (hw - 0.75), 0.15, y + 0.003, [226, 222, 208], 4, 0, H, skipJ);
            }
          }
          if (cls <= 4) { // разметка (не заходит на перекрёстки)
            const mk = [232, 228, 214], my = y + 0.003;
            if (cls <= 2 && !(fl & 1)) { dashes(roads, l, 0.18, 0.16, my, mk, 5, 0, H, skipJ); dashes(roads, l, -0.18, 0.16, my, mk, 5, 0, H, skipJ); }
            else if (!(fl & 1)) dashes(roads, l, 0, 0.16, my, mk, 3, 4, H, skipJ);
            if (cls <= 2) { const q = RW[cls] / 4; dashes(roads, l, q, 0.14, my, mk, 3, 6, H, skipJ); dashes(roads, l, -q, 0.14, my, mk, 3, 6, H, skipJ); }
          }
          if (cls <= 5) out.lines.push(lineOut(cls, fl, l, H));
          if (cls <= 4) lampsAlong(l, cls, fl, H);
        }
        RL = L; RPH = PH;
      } else if (tag === 3) {
        const n = vr(); out.bcount = n;
        const BL = [];
        for (let f = 0; f < n; f++) { const h = vr() / 10, mh = vr() / 10, roof = u8(), rh = vr() / 10, wall = u24(), rc = u24(), kind = u8(), fp = pts(); BL.push({ h, mh, roof, rh, wall, rc, kind, fp }); }
        if (msg.skipBld) continue;
        harmonize(BL);
        // дворы-сады махаллей: вокруг частного дома — трава, кое-где вскопанные грядки (а не голая земля)
        for (let f = 0; f < n; f++) {
          const { h, kind, fp } = BL[f];
          if (!(kind === 1 || kind === 0) || h > 7.6) continue;
          const o = obb(fp); if (!o || o.L * o.Wd > 420) continue;
          const hh = hash(f, 7), A = o.L / 2 + 5.5 + (hh % 3), Bd = o.Wd / 2 + 5 + ((hh >> 3) % 3); // участок хавли: дорога и соседи рисуются поверх
          const R = (a, c) => [o.cx + o.ux * a + o.vx * c, o.cz + o.uz * a + o.vz * c];
          const ring = new Float32Array([...R(-A, -Bd), ...R(A, -Bd), ...R(A, Bd), ...R(-A, Bd)]);
          const g = GARDEN[hh % GARDEN.length];
          // на дальнем плане (3–4 м на пиксель) узкая кайма не видна — двор шире, как весь участок хавли
          if (far) rA.push([20, [new Float32Array([...R(-A - 4, -Bd - 4), ...R(A + 4, -Bd - 4), ...R(A + 4, Bd + 4), ...R(-A - 4, Bd + 4)])], ((hh % 7) - 3) * 0.02]);
          else polyFill(ground, [ring], GY[20], g, 0);
          if (!far && hh % 6 === 0) { // грядки
            const s2 = (hh >> 5) % 2 ? 1 : -1, bed = new Float32Array([...R(-A + 1, s2 * (o.Wd / 2 + 0.6)), ...R(-A + 1 + Math.min(6, A), s2 * (o.Wd / 2 + 0.6)), ...R(-A + 1 + Math.min(6, A), s2 * (Bd - 0.6)), ...R(-A + 1, s2 * (Bd - 0.6))]);
            polyFill(ground, [bed], GY[20] + 0.004, [128, 106, 78], 0);
          }
        }
        for (let f = 0; f < n; f++) {
          const { h, mh, roof, rh, wall, rc, kind, fp, sid = f } = BL[f];
          const id = hash(f, fp.length) % 1000;
          if (far) {
            // дальний план: 3D остаются только заметные по высоте здания, остальные — в текстуре
            const tall = h >= msg.tallH || roof === 7 || roof === 4 || roof === 5;
            rB.push([fp, h + (roof && roof < 4 ? rh * 0.5 : 0), rc, tall]);
            if (tall) { bld.off = centerH(fp); building(bld, fp, h, mh, roof, rh, wall, rc, kind, id, sid); bld.off = null; }
            continue;
          }
          bld.off = centerH(fp); building(bld, fp, h, mh, roof, rh, wall, rc, kind, id, sid); bld.off = null;
        }
      } else if (tag === 4) {
        const n = vr(), tr = new Float32Array(n * 3); let x = 0, y = 0;
        for (let i = 0; i < n; i++) { x += sv(); y += sv(); tr[i * 3] = x / 10; tr[i * 3 + 1] = y / 10; tr[i * 3 + 2] = u8() / 85; }
        if (far) treesRaw = tr; else {
          out.trees = tr;
          // газон под кронами: зелёное пятно под каждым деревом (во дворах, вдоль арыков и улиц)
          for (let i = 0; i < n; i++) {
            const tx = tr[i * 3], tz = tr[i * 3 + 1], r = tr[i * 3 + 2], f = r % 1, rr = r >= 2 ? 1.6 : 2.2 + f * 1.8, b = ground.vc, g = GARDEN[(i * 7) % GARDEN.length];
            ground.v(tx, 0.052, tz, 0, 1, 0, g[0] - 6, g[1] - 4, g[2] - 6, 255);
            for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + f * 3, q = rr * (0.85 + ((i + k) % 3) * 0.1); ground.v(tx + Math.cos(a) * q, 0.052, tz + Math.sin(a) * q, 0, 1, 0, g[0], g[1], g[2], 255); }
            for (let k = 0; k < 6; k++) ground.tri(b, b + 1 + (k + 1) % 6, b + 1 + k);
          }
        }
      } else if (tag === 5) {
        out.signals = pts();
      } else if (tag === 6) {
        const n = vr();
        for (let i = 0; i < n; i++) { const c = u8(), x = sv() / 10, z = sv() / 10, nm = str(), lt = str(); out.places.push({ c, x, z, n: nm, lt }); }
      } else if (tag === 9) { // пешеходные переходы из OSM: точка и тип (0 — зебра, 1 — со светофором)
        const n = vr(), C = []; let x = 0, z = 0;
        for (let i = 0; i < n; i++) { x += sv(); z += sv(); C.push(x / 10, z / 10, u8()); }
        if (!far && RL) crosswalks(roads, C, RL, RPH);
      } else if (tag === 8) { // спортплощадки: вид спорта, покрытие, контур
        const n = vr();
        for (let i = 0; i < n; i++) {
          const sp = u8(), sf = u8(), fp = pts(), C = courtColors(sp, sf);
          courts.push(fp);
          if (far) { rA.push([C.key, [fp], 0]); continue; }
          court(ground, bld, fp, sp, C);
        }
      } else break;
    }
    // деревья не растут на спортплощадках
    if (courts.length) {
      const bb = courts.map((fp) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < fp.length; i += 2) { x0 = Math.min(x0, fp[i]); x1 = Math.max(x1, fp[i]); z0 = Math.min(z0, fp[i + 1]); z1 = Math.max(z1, fp[i + 1]); } return [x0 - 1, z0 - 1, x1 + 1, z1 + 1]; });
      // крона до ~4,5 м: дерево у самого края тоже нависало бы над кортом
      const nearEdge = (fp, x, z, r) => { for (let i = 0, j = fp.length - 2; i < fp.length; j = i, i += 2) { const ax = fp[j], az = fp[j + 1], dx = fp[i] - ax, dz = fp[i + 1] - az, q = dx * dx + dz * dz, t = q ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / q)) : 0; if (Math.hypot(x - ax - dx * t, z - az - dz * t) < r) return true; } return false; };
      const inside = (fp, x, z) => { let c = false; for (let i = 0, j = fp.length - 2; i < fp.length; j = i, i += 2) { const xi = fp[i], zi = fp[i + 1], xj = fp[j], zj = fp[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
      const keep = (tr) => {
        if (!tr) return tr; const o = [];
        for (let i = 0; i < tr.length; i += 3) { const x = tr[i], z = tr[i + 1]; let hit = false; for (let k = 0; k < courts.length && !hit; k++) { const b = bb[k]; if (x > b[0] - 4.5 && x < b[2] + 4.5 && z > b[1] - 4.5 && z < b[3] + 4.5 && (inside(courts[k], x, z) || nearEdge(courts[k], x, z, 4.5))) hit = true; } if (!hit) o.push(tr[i], tr[i + 1], tr[i + 2]); }
        return new Float32Array(o);
      };
      out.trees = keep(out.trees); treesRaw = keep(treesRaw);
    }
    if (!far && (WP.length || WL.length)) embankments(bld, WP, WL, T);
    if (out.trees && out.trees.length) { const te = treeExtra(out.trees); out.treeY = te.Y; out.treeIso = te.iso; }
    out.ground = ground.pack(); out.roads = roads.pack(); out.water = water.pack(); out.bld = bld.pack(); out.wmask = wmask.pack();
    out.lamps = new Float32Array(lamps);
    const tr0 = performance.now();
    if (far) out.tex = raster(msg.res, T, rA, rL, treesRaw, rB, msg.treePal);
    out.prof = [Math.round(tr0 - tb0), Math.round(performance.now() - tr0), rB ? rB.length : 0, treesRaw ? treesRaw.length / 3 : 0];
    return out;
  }

  let canRaster = false;
  try { canRaster = typeof OffscreenCanvas !== "undefined" && !!new OffscreenCanvas(2, 2).getContext("2d"); } catch (e) {}
  self.onmessage = async (ev) => {
    const m = ev.data;
    if (m.terrain) { TER = m.terrain; return; }
    if (m.lod === 2 && !canRaster) { self.postMessage({ id: m.id, noRaster: true }); return; }
    try {
      const bin = atob(m.b64), raw = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
      const ab = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
      const r = build(new Uint8Array(ab), m);
      r.id = m.id;
      const tr = [];
      for (const k of ["ground", "roads", "water", "bld", "wmask"]) for (const a of ["p", "n", "c", "e", "i"]) if (r[k][a]) tr.push(r[k][a].buffer);
      for (const k of ["ground", "roads", "water", "bld", "wmask"]) if (r[k].ch) tr.push(r[k].ch.buffer);
      for (const k of ["trees", "treeY", "treeIso", "signals", "lamps", "tex"]) if (r[k]) tr.push(r[k].buffer);
      self.postMessage(r, tr);
    } catch (e) { self.postMessage({ id: m.id, error: String(e && e.stack || e) }); }
  };
};
