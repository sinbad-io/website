"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const SRC = "/arms.webp";
/** The image's size, in source pixels. Everything below is measured in them. */
const W = 156;
const H = 192;
/** World units per source pixel. */
const SCALE = 0.78;
/** Empty margin around the image, so leaves cut off at its border round off too. */
const PAD = 6;
/** Upsampling of the fields over the source. */
const UP = 3;
const FW = (W + 2 * PAD) * UP;
const FH = (H + 2 * PAD) * UP;
/** Mesh spacing, in source pixels. */
const STEP = 0.5;
/** How far the silhouette is smoothed, and the largest hole it may close. */
const OUTLINE_BLUR = 1.5;
const HOLE_AREA = 60;
/** The rim: a rounded edge RIM pixels wide, rising to THICK world units each side. */
const RIM = 4;
const THICK = 6;

type Fields = {
  /** Signed distance to the outline, positive inside. */
  sdf: Float32Array;
  /** Height of the relief on the front, before it fades out at the rim. */
  relief: Float32Array;
};

/** A gaussian blur of a FW×FH field, as three box blurs; outside the field counts as zero. */
function gauss(src: Float32Array, sigma: number) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const n = 2 * r + 1;
  let a = Float32Array.from(src);
  let b = new Float32Array(FW * FH);
  // A running box sum along one row or column, `len` long, stepping by `step`.
  const line = (o: number, step: number, len: number) => {
    let s = 0;
    for (let i = 0; i < Math.min(r, len); i++) s += a[o + i * step]!;
    for (let i = 0; i < len; i++) {
      if (i + r < len) s += a[o + (i + r) * step]!;
      if (i > r) s -= a[o + (i - r - 1) * step]!;
      b[o + i * step] = s / n;
    }
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < FH; y++) line(y * FW, 1, FW);
    [a, b] = [b, a];
    for (let x = 0; x < FW; x++) line(x, FW, FH);
    [a, b] = [b, a];
  }
  return a;
}

/** Squared distance from every pixel to the nearest one where `from` is set (Felzenszwalb). */
function distance(from: Uint8Array) {
  const big = 1e12;
  const d = new Float64Array(FW * FH);
  for (let i = 0; i < FW * FH; i++) d[i] = from[i] ? 0 : big;
  const n = Math.max(FW, FH);
  const f = new Float64Array(n);
  const z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const pass = (len: number, idx: (i: number) => number) => {
    for (let i = 0; i < len; i++) f[i] = d[idx(i)]!;
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s: number;
      for (;;) {
        const p = v[k]!;
        s = (f[q]! + q * q - (f[p]! + p * p)) / (2 * q - 2 * p);
        if (s > z[k]!) break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      const p = v[k]!;
      d[idx(q)] = (q - p) * (q - p) + f[p]!;
    }
  };
  for (let x = 0; x < FW; x++) pass(FH, (i) => i * FW + x);
  for (let y = 0; y < FH; y++) pass(FW, (i) => y * FW + i);
  return d;
}

/** Closes the background pockets enclosed by the arms that are smaller than `area` source pixels². */
function fillHoles(inside: Uint8Array, area: number) {
  const seen = new Uint8Array(FW * FH);
  const stack = new Int32Array(FW * FH);
  const limit = area * UP * UP;
  // Flood one region of background from `start`, returning how many pixels it holds;
  // they are left at the bottom of the stack.
  const flood = (start: number) => {
    let top = 0;
    let read = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (read < top) {
      const i = stack[read++]!;
      const x = i % FW;
      if (x > 0 && !inside[i - 1] && !seen[i - 1])
        ((seen[i - 1] = 1), (stack[top++] = i - 1));
      if (x < FW - 1 && !inside[i + 1] && !seen[i + 1])
        ((seen[i + 1] = 1), (stack[top++] = i + 1));
      if (i >= FW && !inside[i - FW] && !seen[i - FW])
        ((seen[i - FW] = 1), (stack[top++] = i - FW));
      if (i < FW * (FH - 1) && !inside[i + FW] && !seen[i + FW])
        ((seen[i + FW] = 1), (stack[top++] = i + FW));
    }
    return top;
  };
  // The padding keeps the corner outside the arms, so it floods the open background.
  flood(0);
  for (let start = 0; start < FW * FH; start++) {
    if (inside[start] || seen[start]) continue;
    const size = flood(start);
    if (size < limit) for (let k = 0; k < size; k++) inside[stack[k]!] = 1;
  }
}

/** How much a source point lies on the shield itself rather than the mantling, 0 to 1. */
function shieldness(x: number, y: number) {
  const ramp = (t: number) => Math.min(1, Math.max(0, t / 4));
  const sides = Math.min(ramp(x - 31), ramp(129 - x), ramp(y - 38));
  const ex = (x - 80) / 50;
  const ey = Math.max(0, y - 118) / 37;
  const bottom = ramp((1 - Math.hypot(ex, ey)) * 40);
  return Math.min(sides, bottom);
}

/** The outline and relief of the arms, read from the image at UP× its size. */
function sample(img: HTMLImageElement): Fields {
  const c = document.createElement("canvas");
  c.width = FW;
  c.height = FH;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, PAD * UP, PAD * UP, W * UP, H * UP);
  const px = ctx.getImageData(0, 0, FW, FH).data;
  const alpha = new Float32Array(FW * FH);
  const light = new Float32Array(FW * FH);
  for (let i = 0; i < FW * FH; i++) {
    const a = px[i * 4 + 3]! / 255;
    alpha[i] = a;
    light[i] =
      (a *
        (0.299 * px[i * 4]! +
          0.587 * px[i * 4 + 1]! +
          0.114 * px[i * 4 + 2]!)) /
      255;
  }

  // The outline: a blurred alpha cut at one half, its small pockets closed.
  const smooth = gauss(alpha, OUTLINE_BLUR * UP);
  const inside = new Uint8Array(FW * FH);
  for (let i = 0; i < FW * FH; i++) inside[i] = smooth[i]! > 0.5 ? 1 : 0;
  fillHoles(inside, HOLE_AREA);
  const outside = new Uint8Array(FW * FH);
  for (let i = 0; i < FW * FH; i++) outside[i] = 1 - inside[i]!;
  const toOut = distance(outside);
  const toIn = distance(inside);
  const raw = new Float32Array(FW * FH);
  for (let i = 0; i < FW * FH; i++)
    raw[i] = inside[i]
      ? (Math.sqrt(toOut[i]!) - 0.5) / UP
      : -(Math.sqrt(toIn[i]!) - 0.5) / UP;
  const sdf = gauss(raw, 0.8 * UP);

  // The relief: brightness, kept crisp on the shield. The mantling is mostly cast from
  // its own outline, a rounded body swelling away from the rim, with only a little of
  // its much-softened brightness on top.
  const weight = gauss(alpha, 0.6 * UP);
  const crisp = gauss(light, 0.6 * UP);
  const wide = gauss(alpha, 2.4 * UP);
  const soft = gauss(light, 2.4 * UP);
  const body = gauss(raw, 2 * UP);
  const relief = new Float32Array(FW * FH);
  for (let i = 0; i < FW * FH; i++) {
    const x = (i % FW) / UP - PAD;
    const y = Math.floor(i / FW) / UP - PAD;
    const s = shieldness(x, y);
    const a = crisp[i]! / Math.max(weight[i]!, 1e-3);
    const b = soft[i]! / Math.max(wide[i]!, 1e-3);
    const t = Math.min(1, Math.max(0, body[i]!) / 10);
    const swell = t * (2 - t);
    relief[i] = s * a * 3.2 + (1 - s) * (b * 1.2 + swell * 4);
  }
  return { sdf, relief };
}

/** Bilinear read of a field at source point x, y. */
function at(f: Float32Array, x: number, y: number) {
  const fx = Math.min(FW - 1.001, Math.max(0, (x + PAD) * UP - 0.5));
  const fy = Math.min(FH - 1.001, Math.max(0, (y + PAD) * UP - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const i = y0 * FW + x0;
  return (
    (f[i]! * (1 - tx) + f[i + 1]! * tx) * (1 - ty) +
    (f[i + FW]! * (1 - tx) + f[i + FW + 1]! * tx) * ty
  );
}

const smoothstep = (a: number, b: number, t: number) => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/**
 * The arms as a closed chrome body: a grid clipped exactly to the outline, a rounded
 * rim where front and back meet, and the relief on the front fading out before the rim.
 */
function cast(fields: Fields) {
  const { sdf, relief } = fields;
  const nx = Math.round((W + 2 * PAD) / STEP) + 1;
  const ny = Math.round((H + 2 * PAD) / STEP) + 1;
  const node = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const d = at(sdf, i * STEP - PAD, j * STEP - PAD);
      node[j * nx + i] = Math.abs(d) < 1e-4 ? -1e-4 : d;
    }

  // Marching triangles: every grid triangle is kept, cut where it crosses the outline.
  const xs: number[] = [];
  const ys: number[] = [];
  const ds: number[] = [];
  const nodeVert = new Int32Array(nx * ny).fill(-1);
  const edgeVert = new Map<number, number>();
  const tris: number[] = [];
  const vert = (k: number) => {
    if (nodeVert[k]! < 0) {
      nodeVert[k] = xs.length;
      xs.push((k % nx) * STEP - PAD);
      ys.push(Math.floor(k / nx) * STEP - PAD);
      ds.push(node[k]!);
    }
    return nodeVert[k]!;
  };
  const cut = (a: number, b: number) => {
    const key = Math.min(a, b) * nx * ny + Math.max(a, b);
    let v = edgeVert.get(key);
    if (v === undefined) {
      const t = node[a]! / (node[a]! - node[b]!);
      v = xs.length;
      xs.push(((a % nx) + ((b % nx) - (a % nx)) * t) * STEP - PAD);
      ys.push(
        (Math.floor(a / nx) + (Math.floor(b / nx) - Math.floor(a / nx)) * t) *
          STEP -
          PAD,
      );
      ds.push(0);
      edgeVert.set(key, v);
    }
    return v;
  };
  const clip = (a: number, b: number, c: number) => {
    const ia = node[a]! > 0;
    const ib = node[b]! > 0;
    const ic = node[c]! > 0;
    const n = +ia + +ib + +ic;
    if (n === 0) return;
    if (n === 3) return tris.push(vert(a), vert(b), vert(c));
    // Rotate so that the odd one out comes first, keeping the winding.
    const odd = n === 1 ? ia : !ia;
    const [p, q, r] = odd
      ? [a, b, c]
      : (n === 1 ? ib : !ib)
        ? [b, c, a]
        : [c, a, b];
    if (n === 1) tris.push(vert(p), cut(p, q), cut(p, r));
    else {
      const pq = cut(q, p);
      const pr = cut(r, p);
      tris.push(vert(q), vert(r), pr, vert(q), pr, pq);
    }
  };
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const k = j * nx + i;
      if ((i + j) % 2) {
        clip(k, k + 1, k + nx + 1);
        clip(k, k + nx + 1, k + nx);
      } else {
        clip(k, k + 1, k + nx);
        clip(k + 1, k + nx + 1, k + nx);
      }
    }

  // Heights and normals, worked out from the fields rather than from the triangles,
  // so that the two faces share one smooth rim.
  const count = xs.length;
  const front = new Float32Array(count * 3);
  const back = new Float32Array(count * 3);
  const frontN = new Float32Array(count * 3);
  const backN = new Float32Array(count * 3);
  const h = 0.6;
  const fade = (x: number, y: number) =>
    smoothstep(RIM * 0.5, RIM * 2, at(sdf, x, y)) * at(relief, x, y);
  for (let v = 0; v < count; v++) {
    const x = xs[v]!;
    const y = ys[v]!;
    const d = Math.max(0, ds[v]!);
    const gx = (at(sdf, x + h, y) - at(sdf, x - h, y)) / (2 * h);
    const gy = (at(sdf, x, y + h) - at(sdf, x, y - h)) / (2 * h);
    const s = Math.min(1, d / RIM);
    const arc = Math.sqrt(s * (2 - s));
    const rim = THICK * arc;
    const slope =
      s < 1
        ? Math.min(1e3, (THICK * (1 - s)) / (RIM * Math.max(arc, 1e-3)))
        : 0;
    const lift = fade(x, y);
    const rx = (fade(x + h, y) - fade(x - h, y)) / (2 * h);
    const ry = (fade(x, y + h) - fade(x, y - h)) / (2 * h);
    const X = (x - W / 2) * SCALE;
    const Y = (H / 2 - y) * SCALE;
    front.set([X, Y, rim + lift], v * 3);
    back.set([X, Y, -rim], v * 3);
    // dz/dX and dz/dY in world units; y runs down in the image and up in the world.
    const fx = (slope * gx + rx) / SCALE;
    const fy = -(slope * gy + ry) / SCALE;
    const bx = (slope * gx) / SCALE;
    const by = -(slope * gy) / SCALE;
    const fl = Math.hypot(fx, fy, 1);
    const bl = Math.hypot(bx, by, 1);
    frontN.set([-fx / fl, -fy / fl, 1 / fl], v * 3);
    backN.set([-bx / bl, -by / bl, -1 / bl], v * 3);
  }

  // Wind every triangle to face +z on the front and -z on the back.
  const up: number[] = [];
  const down: number[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t]!;
    const b = tris[t + 1]!;
    const c = tris[t + 2]!;
    const area =
      (xs[b]! - xs[a]!) * (ys[c]! - ys[a]!) -
      (xs[c]! - xs[a]!) * (ys[b]! - ys[a]!);
    if (Math.abs(area) < 1e-9) continue;
    // Image y runs down and world y up, so a negative area in the image faces +z.
    if (area < 0) (up.push(a, b, c), down.push(a, c, b));
    else (up.push(a, c, b), down.push(a, b, c));
  }

  const build = (p: Float32Array, n: Float32Array, index: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(n, 3));
    g.setIndex(index);
    return g;
  };
  return [build(front, frontN, up), build(back, backN, down)];
}

function scene(canvas: HTMLCanvasElement, img: HTMLImageElement) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setClearColor(0x000000, 0);

  const world = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  world.environment = pmrem.fromScene(room, 0.02).texture;
  room.dispose();

  const camera = new THREE.PerspectiveCamera(28, 1, 1, 2000);
  camera.position.z = 400;

  const parts = cast(sample(img));

  const time = { value: 0 };
  const metal = new THREE.MeshPhysicalMaterial({
    color: 0xd9d7cf,
    metalness: 1,
    roughness: 0.08,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.25,
  });
  metal.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float w = sin(position.x * 0.06 + uTime * 0.9) * sin(position.y * 0.05 - uTime * 0.7)
                + 0.6 * sin(position.z * 0.09 + position.x * 0.03 + uTime * 1.3);
        transformed += normal * w * 0.5;`,
      );
  };
  const mesh = new THREE.Group();
  parts.forEach((g) => mesh.add(new THREE.Mesh(g, metal)));
  mesh.rotation.x = -0.12;
  world.add(mesh);

  return {
    size(width: number, height: number) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    draw(t: number) {
      time.value = t;
      mesh.rotation.y = Math.sin(t * 0.23) * 0.6;
      mesh.rotation.z = Math.sin(t * 0.13) * 0.08;
      renderer.render(world, camera);
    },
    dispose() {
      parts.forEach((g) => g.dispose());
      metal.dispose();
      world.environment?.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}

/** The family arms cast in chrome, turning slowly; a flat medal where WebGL is missing. */
export function Shield() {
  const host = useRef<HTMLDivElement>(null);
  const [flat, setFlat] = useState(false);

  useEffect(() => {
    const el = host.current;
    const canvas = el?.querySelector("canvas");
    if (!el || !canvas) return;
    let world: ReturnType<typeof scene> | undefined;
    let frame = 0;
    let gone = false;
    let seen = true;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fit = () => {
      if (!world) return;
      const { width, height } = el.getBoundingClientRect();
      world.size(width, height);
      world.draw(performance.now() / 1000);
    };
    const resize = new ResizeObserver(fit);
    const seeing = new IntersectionObserver(([entry]) => {
      seen = entry!.isIntersecting;
    });
    const img = new Image();
    img.onload = () => {
      if (gone) return;
      try {
        world = scene(canvas, img);
      } catch {
        setFlat(true);
        return;
      }
      fit();
      resize.observe(el);
      seeing.observe(el);
      const loop = (ms: number) => {
        if (seen && !still.matches) world?.draw(ms / 1000);
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
    };
    img.onerror = () => setFlat(true);
    img.src = SRC;
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      seeing.disconnect();
      world?.dispose();
    };
  }, []);

  return (
    <div ref={host} className="liquid" aria-hidden="true">
      {flat ? (
        <div className="medal">
          <img src={SRC} alt="" width={W} height={H} draggable={false} />
          <span className="medal-sheen" />
        </div>
      ) : (
        <canvas />
      )}
    </div>
  );
}
