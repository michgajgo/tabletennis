// 타격 불꽃, 링, 탁구대 파편, 화면 번쩍임. 모두 미리 만들어 두고 재사용한다.
import * as THREE from '../vendor/three.module.min.js';
import { TABLE_COLORS } from './world.js';

const box = new THREE.BoxGeometry(1, 1, 1);
const rand = (a, b) => a + Math.random() * (b - a);

export function createEffects(scene, flashEl) {
  const materials = new Map();
  const material = (color, basic) => {
    const key = `${color}${basic}`;
    if (!materials.has(key)) {
      materials.set(key, basic ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshLambertMaterial({ color }));
    }
    return materials.get(key);
  };

  function pool(count) {
    const items = Array.from({ length: count }, () => {
      const mesh = new THREE.Mesh(box, material(0xffffff, true));
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), size: new THREE.Vector3(), life: 0, max: 1 };
    });
    let next = 0;
    return { items, take: () => items[next++ % items.length] };
  }
  const sparks = pool(70);
  const debris = pool(92);
  const shock = new THREE.Mesh(new THREE.RingGeometry(.82,1,48),
    new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,depthWrite:false,side:THREE.DoubleSide}));
  shock.rotation.x = -Math.PI/2;
  shock.visible = false;
  scene.add(shock);
  let shockLife = 0;

  function emit(p, pos, color, size, vel, life, basic) {
    p.mesh.material = material(color, basic);
    p.mesh.position.copy(pos);
    p.mesh.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    p.size.set(...size);
    p.mesh.scale.copy(p.size);
    p.vel.set(...vel);
    p.spin.set(rand(-9, 9), rand(-9, 9), rand(-9, 9));
    p.life = p.max = life;
    p.mesh.visible = true;
  }

  const rings = [0xffffff, 0xffdfed].map((color) => {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.94, 1, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
    );
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, life: 0, max: 1, grow: 1 };
  });
  function ring(r, pos, camera, life, grow) {
    r.mesh.position.copy(pos);
    r.mesh.lookAt(camera.position);
    r.life = r.max = life;
    r.grow = grow;
    r.mesh.visible = true;
  }

  let flashLevel = 0;
  let flashSpeed = 4;

  // A smashed-in pit: black hole, cracked rim, long fissures and heaved slabs.
  const pit = new THREE.Group();
  pit.visible = false;
  scene.add(pit);
  let pitAge = 0;
  const flat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2 });
  function jagged(radius, color, y) {
    const shape = new THREE.Shape();
    for (let i = 0; i < 26; i++) {
      const a = i / 26 * Math.PI * 2, r = radius * (i % 2 ? rand(.74, .92) : rand(.96, 1.18));
      shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), flat(color));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    pit.add(mesh);
  }
  function clearPit() {
    for (const child of pit.children) {
      if (child.geometry !== box) child.geometry.dispose();
      if (child.userData.own !== false) child.material.dispose();
    }
    pit.clear();
    pit.visible = false;
  }
  function crater(pos) {
    clearPit();
    jagged(3.5, 0x1d3f5c, .03);
    jagged(2.75, 0x12202c, .04);
    jagged(1.9, 0x05080b, .05);
    for (let i = 0; i < 11; i++) {
      let a = i / 11 * Math.PI * 2 + rand(-.2, .2), x = Math.cos(a) * 2.6, z = Math.sin(a) * 2.6;
      let width = rand(.2, .34);
      for (let k = 0; k < 4; k++) {
        a += rand(-.55, .55);
        const length = rand(.6, 1.35), nx = x + Math.cos(a) * length, nz = z + Math.sin(a) * length;
        const sx = -Math.sin(a) * width, sz = Math.cos(a) * width;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(
          [x + sx, .06, z + sz, x - sx, .06, z - sz, nx, .06, nz], 3));
        pit.add(new THREE.Mesh(geo, flat(0x070b10)));
        x = nx; z = nz; width *= .68;
      }
    }
    for (let i = 0; i < 22; i++) {
      const a = i / 22 * Math.PI * 2 + rand(-.1, .1), r = rand(2.5, 3.3);
      const slab = new THREE.Mesh(box, material([0x286fab, 0x1f5688, 0x39566a][i % 3], false));
      slab.userData.own = false;
      slab.scale.set(rand(.5, 1.1), rand(.2, .34), rand(.35, .8));
      slab.position.set(Math.cos(a) * r, rand(.12, .34), Math.sin(a) * r);
      slab.rotation.set(rand(-.2, .2), -a, rand(.25, .75));
      slab.castShadow = true;
      pit.add(slab);
    }
    pit.position.set(pos.x, 0, pos.z);
    pit.scale.setScalar(.2);
    pit.visible = true;
    pitAge = 0;
    for (let i = 0; i < 30; i++) {
      const a = rand(0, Math.PI * 2), s = rand(2, 9), d = rand(.25, .75);
      emit(debris.take(), pos, [0x286fab, 0x39566a, 0x12202c][i % 3], [d, d * .6, d],
        [Math.cos(a) * s, rand(9, 21), Math.sin(a) * s], rand(1.3, 2.3), false);
    }
  }

  return {
    crater,
    clearPit,
    flash(color, level, speed = 4) {
      flashEl.style.background = color;
      flashLevel = level;
      flashSpeed = speed;
    },
    hit(pos, camera, smash) {
      const n = smash ? 34 : 14;
      for (let i = 0; i < n; i++) {
        const a = rand(0, Math.PI * 2);
        const s = rand(5, smash ? 17 : 10);
        const color = smash && i % 3 === 0 ? 0xffc43d : 0xffffff;
        const d = rand(0.08, smash ? 0.26 : 0.17);
        emit(sparks.take(), pos, color, [d, d, d], [Math.cos(a) * s, Math.sin(a) * s * 0.8 + 2, rand(-6, 6)], rand(0.25, 0.55), true);
      }
      ring(rings[0], pos, camera, .17, smash ? 3.3 : 1.8);
      if (smash) ring(rings[1], pos, camera, .24, 4.8);
    },
    blast(pos) {
      shock.position.copy(pos);
      shock.visible = true;
      shockLife = .52;
      for (let i=0;i<36;i++) {
        const angle = i*2.4;
        const speed = rand(5,18);
        const d = rand(.32,1.16);
        emit(debris.take(), pos, [0x1857cf,0xf4f8ff,0xffffff,0x193060][i%4],
          [d,d*.51,d], [Math.cos(angle)*speed,rand(5,17),Math.sin(angle)*speed],rand(.65,1.35),true);
      }
    },
    // 탁구대가 조각조각 부서진다
    shatter(pos, forwardZ) {
      const piece = (color, size, spread = 1) => {
        const from = pos.clone();
        from.x += rand(-1.4, 1.4);
        from.y += rand(-0.5, 0.7);
        from.z += rand(-0.8, 0.8);
        emit(debris.take(), from, color, size, [rand(-11, 11) * spread, rand(3, 15) * spread, forwardZ * rand(1, 8) + rand(-7, 7)], rand(1.5, 2.4));
      };
      for (let i = 0; i < 16; i++) piece(TABLE_COLORS.top, [rand(0.45, 0.95), 0.16, rand(0.35, 0.75)]);
      for (let i = 0; i < 14; i++) piece(TABLE_COLORS.line, [rand(0.3, 0.8), 0.12, rand(0.12, 0.4)]);
      for (let i = 0; i < 8; i++) piece(TABLE_COLORS.leg, [0.16, rand(0.6, 1.15), 0.16]);
      for (let i = 0; i < 10; i++) piece(TABLE_COLORS.net, [rand(0.25, 0.6), rand(0.2, 0.5), 0.07], 1.2);
    },
    confetti(pos) {
      const colors = [0xffffff, 0xffc43d, 0xff6aa9, 0x49d3ff, 0x8cf07a];
      for (let i = 0; i < 6; i++) {
        const from = pos.clone();
        from.x += rand(-6, 6);
        from.y += rand(5, 8);
        emit(debris.take(), from, colors[(Math.random() * colors.length) | 0], [0.22, 0.04, 0.34], [rand(-2, 2), rand(0, 3), rand(-2, 2)], 2.2);
      }
    },
    // dt는 게임 속도(슬로모션 반영), realDt는 실제 시간
    update(dt, realDt, camera) {
      if (pit.visible && pitAge < .16) {
        pitAge += dt;
        pit.scale.setScalar(.2 + .8 * Math.min(1, pitAge / .16));
      }
      if (shockLife>0) {
        shockLife = Math.max(0,shockLife-dt);
        shock.scale.setScalar(1+(.52-shockLife)*20);
        shock.material.opacity = shockLife/.52;
        shock.visible = shockLife>0;
      }
      for (const list of [sparks.items, debris.items]) {
        const heavy = list === debris.items;
        for (const p of list) {
          if (p.life <= 0) continue;
          p.life -= dt;
          if (p.life <= 0) {
            p.mesh.visible = false;
            continue;
          }
          p.vel.y -= (heavy ? 24 : 12) * dt;
          p.mesh.position.addScaledVector(p.vel, dt);
          if (p.mesh.position.y < 0.15) {
            p.mesh.position.y = 0.15;
            p.vel.y = Math.abs(p.vel.y) * 0.35;
            p.vel.x *= 0.8;
            p.vel.z *= 0.8;
            p.spin.multiplyScalar(0.7);
          }
          p.mesh.rotation.x += p.spin.x * dt;
          p.mesh.rotation.y += p.spin.y * dt;
          p.mesh.rotation.z += p.spin.z * dt;
          p.mesh.scale.copy(p.size).multiplyScalar(Math.min(1, (p.life / p.max) * 2.5));
        }
      }
      for (const r of rings) {
        if (r.life <= 0) continue;
        r.life -= dt;
        const k = 1 - Math.max(0, r.life) / r.max;
        r.mesh.scale.setScalar(0.4 + k * r.grow);
        r.mesh.material.opacity = 1 - k;
        r.mesh.quaternion.copy(camera.quaternion);
        if (r.life <= 0) r.mesh.visible = false;
      }
      if (flashLevel > 0) {
        flashLevel = Math.max(0, flashLevel - realDt * flashSpeed * Math.max(0.15, flashLevel));
        if (flashLevel < 0.01) flashLevel = 0;
        flashEl.style.opacity = flashLevel.toFixed(3);
      }
    },
  };
}
