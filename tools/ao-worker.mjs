// Ambient-occlusion worker: casts cosine-weighted rays from each vertex against an occluder mesh.
import { parentPort } from 'node:worker_threads';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

parentPort.on('message', ({ id, pos, nor, opos, oidx, rays, maxD }) => {
  const G = new THREE.BufferGeometry();
  G.setAttribute('position', new THREE.BufferAttribute(opos, 3)); G.setIndex(new THREE.BufferAttribute(oidx, 1));
  const bvh = new MeshBVH(G, { indirect: true }), ray = new THREE.Ray(), dirs = [], ao = new Float32Array(pos.length / 3);
  for (let i = 0; i < rays; i++) { const y = 1 - (i + .5) / rays, r = Math.sqrt(1 - y * y), a = i * 2.39996; dirs.push(r * Math.cos(a), r * Math.sin(a), y); }
  const n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < ao.length; i++) {
    n.fromArray(nor, i * 3); p.fromArray(pos, i * 3).addScaledVector(n, 0.0025);
    t.set(0, 1, 0); if (Math.abs(n.y) >= 0.9) t.set(1, 0, 0); t.crossVectors(n, t).normalize(); b.crossVectors(n, t);
    let occ = 0, tot = 0;
    for (let k = 0; k < dirs.length; k += 3) {
      const z = dirs[k + 2]; tot += z; ray.origin.copy(p);
      ray.direction.set(0, 0, 0).addScaledVector(t, dirs[k]).addScaledVector(b, dirs[k + 1]).addScaledVector(n, z);
      const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, maxD); if (h) occ += z * (1 - (h.distance / maxD) ** 0.8);
    }
    ao[i] = 1 - 0.92 * occ / tot;
  }
  parentPort.postMessage({ id, ao }, [ao.buffer]);
});
