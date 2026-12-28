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
        if (p) {
          const hit = p.clone().applyMatrix4(spin.matrixWorld);
          // Dimensionless distance from the table's centre, in its rotating frame.
          hit.tableOffset = Math.min(1, Math.hypot(p.x/1.75,p.z/1.05)*.8);
          return hit;
        }
      }
    }
  }
  return null;
}

// Project each part onto the world vertical: even the end of a rotating leg can
// touch the floor before the centre of the board. No per-frame corner arrays.
export function floorClearance(spin) {
  spin.updateMatrix();
  const m = spin.matrix.elements;
  let low = 0;
  for (const {min,max} of boxes(spin)) {
    low = Math.min(low, m[1]*(m[1]<0?max.x:min.x) + m[5]*(m[5]<0?max.y:min.y)
      + m[9]*(m[9]<0?max.z:min.z));
  }
  return .025-low;
}

const netEdge = new T.Vector3();
export function clipsNet(spin,court) {
  const {x,y,z} = spin.parent.position;
  if (Math.abs(z)>2.3 || y>3.7) return false;
  spin.updateWorldMatrix(true,false);
  inverse.copy(spin.matrixWorld).invert();
  const left = Math.max(-court.post,x-2.3), right = Math.min(court.post,x+2.3);
  if (right<=left) return false;
  tri.a.set(left,0,0).applyMatrix4(inverse);
  tri.b.set(right,0,0).applyMatrix4(inverse);
  tri.c.set(right,court.height(right),0).applyMatrix4(inverse);
  for (const box of boxes(spin)) if (box.intersectsTriangle(tri)) return true;
  netEdge.set(left,court.height(left),0).applyMatrix4(inverse);
  tri.b.copy(netEdge);
  for (const box of boxes(spin)) if (box.intersectsTriangle(tri)) return true;
  return false;
}
