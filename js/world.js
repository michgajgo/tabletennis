// 코트, 캐릭터, 날아다니는 탁구대
import * as THREE from '../vendor/three.module.min.js';

const lambert = (color, extra) => new THREE.MeshLambertMaterial({ color, ...extra });
const box = new THREE.BoxGeometry(1, 1, 1);
const sphere = new THREE.SphereGeometry(1, 16, 12);
const DOWN = new THREE.Vector3(0, -1, 0);

function part(geo, material, sx, sy, sz, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  return m;
}

export function buildCourt(scene) {
  scene.background = new THREE.Color(0xcbcbee);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x4d7f70, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(-10, 26, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 24, bottom: -24, near: 4, far: 70 });
  sun.shadow.bias = -0.0008;
  scene.add(sun);

  const flat = (w, l, material, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    scene.add(m);
  };
  const ground = new THREE.Mesh(new THREE.CircleGeometry(70, 64), lambert(0x4f8b74));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  flat(13.6, 34, lambert(0x1466ee), 0, 0.02, 0);

  const white = lambert(0xffffff);
  const W = 0.14;
  for (const x of [-5.8, -4.5, 4.5, 5.8]) flat(W, 30.4, white, x, 0.04, 0);
  for (const z of [-15.2, 15.2]) flat(11.74, W, white, 0, 0.045, z);
  for (const z of [-7.6, 7.6]) flat(9, W, white, 0, 0.045, z);
  flat(W, 15.2, white, 0, 0.05, 0);

  const netMat = lambert(0x12233f, { transparent: true, opacity: 0.82 });
  scene.add(part(box, netMat, 13, 1.25, 0.07, 0, 0.68, 0));
  scene.add(part(box, white, 13.1, 0.17, 0.12, 0, 1.36, 0));
  const post = lambert(0x161b24);
  for (const x of [-6.55, 6.55]) scene.add(part(box, post, 0.22, 1.65, 0.22, x, 0.82, 0));

  const wall = part(box, lambert(0x3a5c52), 34, 10, 0.8, 0, 5, -26);
  wall.castShadow = false;
  scene.add(wall);
}

function racket() {
  const g = new THREE.Group();
  g.add(part(box, lambert(0x23262d), 0.11, 0.66, 0.11, 0, -0.3, 0));
  const ring = part(new THREE.TorusGeometry(0.45, 0.07, 8, 24), lambert(0xf0aaa6), 0.9, 1.1, 1, 0, -1.1, 0);
  g.add(ring);
  const face = part(
    new THREE.CircleGeometry(0.43, 24),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
    0.9, 1.1, 1, 0, -1.1, 0, false,
  );
  g.add(face);
  return g;
}

export function buildCharacter(shirtColor) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const shirt = lambert(shirtColor);
  const fur = lambert(0x9a4a2c);
  const dark = lambert(0x3a1c14);
  const tan = lambert(0xdca67a);
  const pants = lambert(0x1c2233);
  const cone = new THREE.ConeGeometry(1, 1, 5);

  const legs = [-0.34, 0.34].map((x) => {
    const leg = new THREE.Group();
    leg.position.set(x, 1.0, 0);
    leg.add(part(box, pants, 0.46, 1.0, 0.54, 0, -0.5, 0));
    body.add(leg);
    return leg;
  });
  // 아래가 살짝 좁은 각진 몸통
  const torsoGeo = new THREE.CylinderGeometry(1, 0.82, 1, 4, 1);
  torsoGeo.rotateY(Math.PI / 4);
  torsoGeo.computeVertexNormals();
  const torso = part(torsoGeo, shirt, 1.05, 1.4, 0.68, 0, 1.68, 0);
  body.add(torso);

  const head = new THREE.Group();
  head.position.set(0, 3.08, 0);
  head.add(part(sphere, fur, 0.82, 0.78, 0.76));
  for (const s of [-1, 1]) {
    const ear = part(cone, fur, 0.25, 0.85, 0.2, s * 0.52, 0.82, 0);
    ear.rotation.z = -s * 0.36;
    head.add(ear);
    head.add(part(sphere, dark, 0.09, 0.1, 0.06, s * 0.3, 0.1, -0.72, false));
  }
  head.add(part(sphere, dark, 0.4, 0.44, 0.2, 0, -0.04, 0.66, false));
  head.add(part(sphere, tan, 0.33, 0.25, 0.3, 0, -0.22, -0.68));
  head.add(part(sphere, dark, 0.11, 0.08, 0.08, 0, -0.14, -0.96, false));
  body.add(head);

  const arm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.86, 2.2, 0);
    shoulder.add(part(box, shirt, 0.38, 0.74, 0.38, 0, -0.33, 0));
    const elbow = new THREE.Group();
    elbow.position.y = -0.68;
    elbow.add(part(box, shirt, 0.32, 0.64, 0.32, 0, -0.3, 0));
    elbow.add(part(sphere, fur, 0.21, 0.21, 0.21, 0, -0.68, 0));
    const hand = new THREE.Group();
    hand.position.y = -0.68;
    elbow.add(hand);
    shoulder.add(elbow);
    body.add(shoulder);
    const rest = new THREE.Vector3(side * 0.75, -0.66, -0.1).normalize();
    const restFore = new THREE.Vector3(side * 0.6, -0.2, -0.75).normalize();
    return { side, shoulder, elbow, hand, rest, restFore, upper: rest.clone(), fore: restFore.clone() };
  };
  const arms = { left: arm(-1), right: arm(1) };
  const bat = racket();
  arms.right.hand.add(bat);

  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const wrist = new THREE.Euler(0,0,0,'YXZ');
  const vA = new THREE.Vector3();
  return {
    root,
    body,
    legs,
    arms,
    bat,
    holding: 'right',
    hold(name) {
      if (this.holding === name) return;
      this.holding = name;
      arms[name].hand.add(bat);
    },
    // upper/fore는 몸 기준 방향 벡터
    pose(name, upper, fore, k) {
      const a = arms[name];
      a.upper.lerp(vA.copy(upper).normalize(), k).normalize();
      a.fore.lerp(vA.copy(fore || upper).normalize(), k).normalize();
      qa.setFromUnitVectors(DOWN, a.upper);
      a.shoulder.quaternion.copy(qa);
      qb.setFromUnitVectors(DOWN, a.fore);
      a.elbow.quaternion.copy(qa.invert().multiply(qb));
      if (this.holding === name) {
        // Keep strings presented to the court as the forearm turns through the stroke.
        wrist.set(a.fore.y*.24,-a.fore.x*.26,Math.atan2(a.fore.x + a.side*.12,-a.fore.y+.17),'YXZ');
        bat.quaternion.setFromEuler(wrist).premultiply(qb.invert());
      }
    },
  };
}

export const TABLE_COLORS = { top: 0x1c4fb8, line: 0xf4f6ff, leg: 0x151922, net: 0x1b3a30 };

export function buildTable() {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  g.add(spin);
  const top = lambert(TABLE_COLORS.top);
  const line = lambert(TABLE_COLORS.line);
  const leg = lambert(TABLE_COLORS.leg);
  spin.add(part(box, top, 3.5, 0.18, 2.1, 0, 0.35, 0));
  for (const z of [-1, 1]) spin.add(part(box, line, 3.5, 0.03, 0.1, 0, 0.45, z, false));
  for (const x of [-1.7, 1.7]) spin.add(part(box, line, 0.1, 0.03, 2.1, x, 0.45, 0, false));
  spin.add(part(box, line, 3.4, 0.03, 0.05, 0, 0.45, 0, false));
  spin.add(part(box, lambert(TABLE_COLORS.net), 0.06, 0.34, 2.3, 0, 0.6, 0));
  spin.add(part(box, line, 0.09, 0.06, 2.3, 0, 0.79, 0, false));
  for (const x of [-1.4, 1.4]) {
    for (const z of [-0.75, 0.75]) spin.add(part(box, leg, 0.16, 1.15, 0.16, x, -0.3, z));
    spin.add(part(box, leg, 0.1, 0.1, 1.5, x, -0.55, 0));
  }
  return { group: g, spin };
}
