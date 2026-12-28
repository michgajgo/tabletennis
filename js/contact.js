import * as T from '../vendor/three.module.min.js';

// Test the actual indexed string bed and rim triangles in the spinning table's space.
const relative = new T.Matrix4(), inverse = new T.Matrix4();
const tri = new T.Triangle(), center = new T.Vector3();
const localBoxes = new WeakMap();
function boxes(spin) {
  if (!localBoxes.has(spin)) {
    localBoxes.set(spin, spin.children.map(part => {
      part.geometry.computeBoundingBox();
      part.updateMatrix();
      return part.geometry.boundingBox.clone().applyMatrix4(part.matrix);
    }));
  }
  return localBoxes.get(spin);
}

// Clip to the intersected board, leg or net so the spark starts on both surfaces.
function contactPoint(box) {
  let polygon = [tri.a, tri.b, tri.c];
  for (const axis of ['x','y','z']) for (const sign of [1,-1]) {
    const limit = (sign === 1 ? box.min : box.max)[axis];
    const next = [];
    let a = polygon.at(-1);
    for (const b of polygon) {
      const inside = (b[axis]-limit)*sign >= 0;
      if (inside !== ((a[axis]-limit)*sign >= 0)) {
        next.push(a.clone().lerp(b,(limit-a[axis])/(b[axis]-a[axis])));
      }
      if (inside) next.push(b);
      a = b;
    }
    polygon = next;
  }
  return polygon[0];
}

export function contact(bat, spin) {
  spin.updateWorldMatrix(true,false);
  bat.updateWorldMatrix(true,true);
  center.setFromMatrixPosition(bat.children[2].matrixWorld);
  if (center.distanceToSquared(spin.parent.position) > 9) return null;
  inverse.copy(spin.matrixWorld).invert();
  for (const mesh of [bat.children[2],bat.children[1]]) {
    relative.multiplyMatrices(inverse,mesh.matrixWorld);
    const {index,attributes:{position}} = mesh.geometry;
    center.setFromMatrixPosition(relative);
    for (const box of boxes(spin)) {
      if (box.distanceToPoint(center) > .6) continue;
      for (let i=0; i<index.count; i+=3) {
        tri.a.fromBufferAttribute(position,index.getX(i)).applyMatrix4(relative);
        tri.b.fromBufferAttribute(position,index.getX(i+1)).applyMatrix4(relative);
        tri.c.fromBufferAttribute(position,index.getX(i+2)).applyMatrix4(relative);
        if (!box.intersectsTriangle(tri)) continue;
        const p = contactPoint(box);
        if (p) return p.clone().applyMatrix4(spin.matrixWorld);
      }
    }
  }
  return null;
}
