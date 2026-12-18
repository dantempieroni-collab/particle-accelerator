/**
 * Modelos low-poly de objetos cotidianos, construidos con primitivas de three.js
 * (sin archivos externos). Cada pieza lleva su color en un atributo de vértice y
 * todo se fusiona en una sola geometría por modelo, centrada y normalizada a un
 * tamaño máximo de 1 unidad. El renderer los dibuja con InstancedMesh.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ModelKey } from '../presets/objects';

type RGB = [number, number, number];
const c = (hex: number): RGB => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

/** Prepara una pieza: sin índices, con color plano y transformada. */
function part(geo: THREE.BufferGeometry, color: RGB | ((p: THREE.Vector3, n: THREE.Vector3) => RGB), m?: THREE.Matrix4) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  if (m) g.applyMatrix4(m);
  g.computeVertexNormals();
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const col = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  // color por triángulo (aspecto facetado)
  for (let i = 0; i < pos.count; i += 3) {
    let rgb: RGB;
    if (typeof color === 'function') {
      p.set(0, 0, 0);
      n.set(0, 0, 0);
      for (let k = 0; k < 3; k++) {
        p.x += pos.getX(i + k) / 3; p.y += pos.getY(i + k) / 3; p.z += pos.getZ(i + k) / 3;
        n.x += nor.getX(i + k); n.y += nor.getY(i + k); n.z += nor.getZ(i + k);
      }
      rgb = color(p, n.normalize());
    } else rgb = color;
    for (let k = 0; k < 3; k++) col.set(rgb, (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const sphere = (r: number, ws = 10, hs = 7) => new THREE.SphereGeometry(r, ws, hs);
const cyl = (rt: number, rb: number, h: number, seg = 8) => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r: number, h: number, seg = 8) => new THREE.ConeGeometry(r, h, seg);

/** Ruido determinista por posición (mismo valor para vértices compartidos). */
const hash3 = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

const BUILDERS: Record<ModelKey, () => THREE.BufferGeometry[]> = {
  apple: () => [
    part(sphere(0.5, 12, 9), c(0xc8261e), M(0, 0, 0, 0, 0, 0, 1, 0.9, 1)),
    part(cyl(0.035, 0.045, 0.28, 5), c(0x5a3a1c), M(0.02, 0.52, 0, 0, 0, -0.2)),
    part(sphere(0.16, 6, 4), c(0x3f9a3a), M(0.16, 0.55, 0, 0, 0, -0.7, 1.4, 0.35, 0.7)),
  ],
  building: () => {
    const parts = [part(box(0.42, 1.3, 0.42), c(0x6f7f95)), part(cyl(0.012, 0.012, 0.25, 4), c(0xcccccc), M(0, 0.77, 0))];
    // ventanas encendidas en las cuatro fachadas
    for (let f = 0; f < 4; f++) {
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 3; col++) {
          const lit = hash3(f, row, col) > 0.35;
          const wx = (col - 1) * 0.12;
          const wy = -0.5 + row * 0.16;
          const m = M(0, 0, 0, 0, (f * Math.PI) / 2, 0).multiply(M(wx, wy, 0.212));
          parts.push(part(box(0.07, 0.09, 0.01), lit ? c(0xffd98a) : c(0x26303d), m));
        }
      }
    }
    return parts;
  },
  car: () => [
    part(box(1.0, 0.26, 0.48), c(0x2fa3b8), M(0, -0.02, 0)),
    part(box(0.52, 0.22, 0.44), c(0x9ad8e4), M(-0.05, 0.22, 0)),
    ...[-0.32, 0.32].flatMap((x) =>
      [-0.25, 0.25].map((z) => part(cyl(0.13, 0.13, 0.1, 10), c(0x161616), M(x, -0.15, z, Math.PI / 2))),
    ),
    part(box(0.04, 0.06, 0.1), c(0xfff2b0), M(0.5, 0.0, 0.16)),
    part(box(0.04, 0.06, 0.1), c(0xfff2b0), M(0.5, 0.0, -0.16)),
  ],
  banana: () => {
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.5, 0.25, 0), new THREE.Vector3(0, -0.35, 0), new THREE.Vector3(0.5, 0.25, 0),
    );
    return [
      part(new THREE.TubeGeometry(curve, 14, 0.1, 6, false), c(0xf3cf3a)),
      part(sphere(0.07, 5, 4), c(0x4a3520), M(-0.5, 0.25, 0)),
      part(cyl(0.03, 0.05, 0.12, 5), c(0x6b5a2a), M(0.53, 0.32, 0, 0, 0, -0.6)),
    ];
  },
  duck: () => [
    part(sphere(0.4, 12, 8), c(0xffd21f), M(0, -0.1, 0, 0, 0, 0, 1.2, 0.8, 1)),
    part(sphere(0.22, 10, 7), c(0xffd21f), M(0.3, 0.27, 0)),
    part(cone(0.08, 0.2, 6), c(0xff7a1a), M(0.55, 0.24, 0, 0, 0, -Math.PI / 2, 1, 1, 0.6)),
    part(sphere(0.035, 5, 4), c(0x111111), M(0.42, 0.34, 0.12)),
    part(sphere(0.035, 5, 4), c(0x111111), M(0.42, 0.34, -0.12)),
  ],
  piano: () => [
    part(box(1.0, 0.34, 0.6), c(0x141210), M(0, 0.05, 0)),
    part(box(0.94, 0.05, 0.16), c(0xf2efe6), M(0, 0.12, 0.33)),
    ...Array.from({ length: 7 }, (_, k) => part(box(0.05, 0.05, 0.09), c(0x050505), M(-0.4 + k * 0.13, 0.16, 0.3))),
    part(box(0.98, 0.02, 0.56), c(0x221e1a), M(0, 0.42, -0.12, -0.6, 0, 0)),
    ...[[-0.42, 0.22], [0.42, 0.22], [0, -0.22]].map(([x, z]) => part(cyl(0.03, 0.03, 0.3, 5), c(0x141210), M(x, -0.27, z))),
  ],
  cow: () => [
    part(box(0.9, 0.42, 0.42), (p) => (hash3(Math.round(p.x * 5), Math.round(p.y * 5), Math.round(p.z * 5)) > 0.6 ? c(0x1c1c1c) : c(0xf2eee4))),
    part(box(0.3, 0.28, 0.3), c(0xf2eee4), M(0.56, 0.12, 0)),
    part(box(0.12, 0.12, 0.26), c(0xe7a3a0), M(0.73, 0.04, 0)),
    part(cone(0.03, 0.12, 5), c(0xe8dcc0), M(0.56, 0.32, 0.1)),
    part(cone(0.03, 0.12, 5), c(0xe8dcc0), M(0.56, 0.32, -0.1)),
    ...[[-0.33, 0.14], [-0.33, -0.14], [0.33, 0.14], [0.33, -0.14]].map(([x, z]) => part(box(0.1, 0.32, 0.1), c(0xf2eee4), M(x, -0.35, z))),
    part(cyl(0.015, 0.015, 0.35, 4), c(0x1c1c1c), M(-0.5, -0.05, 0, 0, 0, 0.6)),
  ],
  satellite: () => [
    part(box(0.32, 0.32, 0.32), c(0xe8b84a)),
    part(box(0.62, 0.02, 0.3), (p) => (Math.abs(p.x * 10) % 1 < 0.15 ? c(0x8a9ab0) : c(0x1e3e8c)), M(0.5, 0, 0)),
    part(box(0.62, 0.02, 0.3), (p) => (Math.abs(p.x * 10) % 1 < 0.15 ? c(0x8a9ab0) : c(0x1e3e8c)), M(-0.5, 0, 0)),
    part(cone(0.16, 0.12, 10), c(0xdedede), M(0, 0.24, 0, Math.PI)),
    part(cyl(0.01, 0.01, 0.2, 4), c(0xdedede), M(0, 0.35, 0)),
  ],
  asteroid: () => {
    const g = new THREE.IcosahedronGeometry(0.5, 1);
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = 0.75 + 0.45 * hash3(Math.round(x * 50), Math.round(y * 50), Math.round(z * 50));
      pos.setXYZ(i, x * k, y * k * 0.85, z * k);
    }
    return [part(g, (p) => (hash3(p.x * 9, p.y * 9, p.z * 9) > 0.7 ? c(0x6b5a4a) : c(0x8c7a68)))];
  },
  watermelon: () => [
    part(sphere(0.5, 14, 9), (p) => {
      const a = Math.atan2(p.z, p.y);
      return Math.sin(a * 7) > 0.2 ? c(0x1e6a2c) : c(0x4fa35a);
    }, M(0, 0, 0, 0, 0, 0, 1.25, 1, 1)),
  ],
  ball: () => {
    const base = new THREE.IcosahedronGeometry(1, 0).getAttribute('position');
    const dirs: THREE.Vector3[] = [];
    for (let i = 0; i < base.count; i++) {
      const v = new THREE.Vector3(base.getX(i), base.getY(i), base.getZ(i)).normalize();
      if (!dirs.some((d) => d.distanceTo(v) < 1e-3)) dirs.push(v);
    }
    return [
      part(new THREE.IcosahedronGeometry(0.5, 2), (p) => {
        const v = p.clone().normalize();
        return dirs.some((d) => d.dot(v) > 0.93) ? c(0x141414) : c(0xf4f4f0);
      }),
    ];
  },
  rocket: () => [
    part(cyl(0.15, 0.15, 0.72, 12), c(0xf0f0f2)),
    part(cone(0.15, 0.3, 12), c(0xd3302a), M(0, 0.51, 0)),
    part(cyl(0.05, 0.05, 0.02, 8), c(0x4fa6ff), M(0, 0.15, 0.15, Math.PI / 2)),
    ...[0, 1, 2].map((k) => part(box(0.02, 0.22, 0.18), c(0xd3302a), M(0, 0, 0, 0, (k * 2 * Math.PI) / 3, 0).multiply(M(0, -0.28, 0.2)))),
    part(cyl(0.1, 0.13, 0.1, 10), c(0x3a3a3a), M(0, -0.41, 0)),
  ],
  pizza: () => [
    part(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 8, 1, false, -Math.PI / 6, Math.PI / 3), c(0xf2c24e)),
    part(new THREE.CylinderGeometry(0.62, 0.62, 0.1, 8, 1, true, -Math.PI / 6, Math.PI / 3), c(0xc98a3a)),
    ...[[0.18, 0.04], [0.36, -0.06], [0.4, 0.1]].map(([r, a]) =>
      part(cyl(0.05, 0.05, 0.02, 8), c(0xb3261e), M(Math.sin(a) * r, 0.04, Math.cos(a) * r)),
    ),
  ],
  phone: () => [
    part(box(0.3, 0.6, 0.04), c(0x1a1a1e)),
    part(box(0.26, 0.5, 0.005), (p) => (p.y > 0.18 ? c(0x8fd0ff) : c(0x3a7fe0)), M(0, 0.01, 0.022)),
    part(cyl(0.02, 0.02, 0.01, 8), c(0x333333), M(0.08, 0.24, -0.025, Math.PI / 2)),
  ],
  tree: () => [
    part(cyl(0.06, 0.09, 0.3, 6), c(0x6b4423), M(0, -0.38, 0)),
    part(cone(0.36, 0.45, 8), c(0x2f7a3a), M(0, -0.06, 0)),
    part(cone(0.28, 0.38, 8), c(0x3a8c44), M(0, 0.18, 0)),
    part(cone(0.18, 0.3, 8), c(0x47a050), M(0, 0.38, 0)),
  ],
};

/** Geometría fusionada, centrada y escalada a tamaño máximo 1. */
export function buildModel(key: ModelKey): THREE.BufferGeometry {
  const merged = mergeGeometries(BUILDERS[key]())!;
  merged.computeBoundingBox();
  const bb = merged.boundingBox!;
  const center = bb.getCenter(new THREE.Vector3());
  const size = bb.getSize(new THREE.Vector3());
  const k = 1 / Math.max(size.x, size.y, size.z);
  merged.translate(-center.x, -center.y, -center.z);
  merged.scale(k, k, k);
  merged.computeBoundingSphere();
  return merged;
}
