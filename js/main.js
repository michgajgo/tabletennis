import { contact } from './contact.js';
import * as THREE from '../vendor/three.module.min.js';
import { buildCourt, buildCharacter, buildTable } from './world.js';
import { createEffects } from './effects.js';
import { createMotion } from './motion.js';
import { startCamera, startPose } from './pose.js';
import { sound, unlockAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const rand = (a, b) => a + Math.random() * (b - a);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const PLAYER_Z = 11.5;
const OPP_Z = -12.5;
const FLOOR = 0.9;
const GRAVITY = 34;
const WIN_SCORE = 7;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
renderer.setPixelRatio(pixelRatio);
renderer.shadowMap.enabled = true;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 200);
buildCourt(scene);

const player = buildCharacter(0xe8404e);
player.root.position.set(0, 0, PLAYER_Z);
scene.add(player.root);
const opponent = buildCharacter(0x2f7f93);
opponent.root.position.set(0, 0, OPP_Z);
opponent.root.rotation.y = Math.PI;
scene.add(opponent.root);

const table = buildTable();
table.group.visible = false;
scene.add(table.group);
const ghosts = [0.3, 0.18, 0.09].map((opacity) => {
  const ghost = buildTable().group;
  ghost.traverse((o) => {
    if (o.isMesh) {
      o.material = o.material.clone();
      o.material.transparent = true;
      o.material.opacity = opacity;
      o.material.depthWrite = false;
      o.castShadow = false;
    }
  });
  ghost.visible = false;
  scene.add(ghost);
  return ghost;
});
const trail = [];

const effects = createEffects(scene, $('flash'));

const game = {
  phase: 'menu', // menu, serve, incoming, outgoing, point, over
  score: [0, 0],
  timer: 0,
  t: 0, // 현재 비행 시간
  flight: null,
  smash: false,
  rally: 0,
  spin: 0,
};
const me = { x: 0, targetX: 0, y: 0, vy: 0, swing: 0, swingHand: 'right' };
const opp = { x: 0, swing: 0, knock: 0 };
const fx = { hitStop: 0, slow: 0, slowRate: 1, shake: 0, punch: 0, closeUp: 0 };
let tracked = null; // 최근 카메라 인식 결과
let trackedAt = 0;
let cameraOn = false;

// ── 비행 경로: 포물선 구간을 이어 붙인다 ──
function makeFlight(segments) {
  return { segments, total: segments.reduce((s, x) => s + x.time, 0), bounced: 0 };
}
function flightAt(flight, t, out) {
  let rest = t;
  for (let i = 0; i < flight.segments.length; i++) {
    const s = flight.segments[i];
    if (rest <= s.time || i === flight.segments.length - 1) {
      const u = rest / s.time;
      out.lerpVectors(s.from, s.to, u);
      out.y += 4 * s.arc * u * (1 - u);
      out.y = Math.max(FLOOR, out.y);
      return i;
    }
    rest -= s.time;
  }
  return 0;
}

function serve() {
  const from = V(opp.x, 3, OPP_Z + 1.4);
  opp.swing = 1;
  sendToPlayer(from);
  game.rally = 0;
  table.group.visible = true;
}

function sendToPlayer(from, hit = null) {
  let x = rand(-3.6, 3.6) * .75 + me.x * .25;
  if (hit) {
    const normal = V(0,0,-1).transformDirection(opponent.bat.matrixWorld);
    const center = opponent.bat.children[2].getWorldPosition(V());
    x = from.x*.4 + normal.x*14 + (hit.x-center.x)*3 - me.x*.36;
  }
  x = clamp(x,-4.2,4.2);
  const strike = V(x, 2.5, PLAYER_Z - 1.2);
  const bounce = V(lerp(from.x, x, 0.6), FLOOR, 3.6);
  const speed = Math.max(0.78, 1 - game.rally * 0.035);
  game.flight = makeFlight([
    { from: from.clone(), to: bounce, time: 1.0 * speed, arc: 3.4 },
    { from: bounce, to: strike, time: 0.72 * speed, arc: 1.3 },
  ]);
  game.t = 0;
  game.phase = 'incoming';
  game.smash = false;
  game.spin = 0;
  sound.hit();
}

// Racket velocity is sampled after arm, torso and wrist transforms, not from key strength.
const batCenter = V(), lastCenter = V(), velocity = V(0,0,0), face = V();
let sampledHand = null;
function sampleBat(dt) {
  player.bat.children[2].getWorldPosition(batCenter);
  if (sampledHand !== player.holding) velocity.set(0,0,0);
  else velocity.lerp(tmpA.subVectors(batCenter,lastCenter).divideScalar(dt), damp(45,dt));
  lastCenter.copy(batCenter);
  sampledHand = player.holding;
}

function returnShot(hit) {
  const pos = table.group.position;
  const from = pos.clone();
  face.set(0,0,-1).transformDirection(player.bat.matrixWorld);
  const incoming = game.flight.segments.at(-1);
  const incomingX = (incoming.to.x-incoming.from.x)/incoming.time;
  const offset = hit.x-batCenter.x;
  const drive = clamp(-velocity.z,0,17);
  const smash = me.y > .35 || (velocity.length() > 12 && me.power > .7);
  // Resolve horizontal deflection from face angle, tangential stroke and off-center contact.
  const speed = (smash ? 31 : 18) + drive*.48;
  const vx = incomingX*.32 + speed*face.x + clamp(velocity.x,-16,16)*.14 + offset*1.45;
  const gravity = smash ? 49 : 30;
  const travel = (from.z + (smash ? 9 : 6.7))/speed;
  const vy = (FLOOR-from.y)/travel + gravity*travel/2 + face.y*2.4 + clamp(velocity.y,-14,14)*.105;
  const time = (vy+Math.sqrt(vy*vy+2*gravity*Math.max(0,from.y-FLOOR)))/gravity;
  const bounce = V(from.x+vx*time,FLOOR,from.z-speed*time);
  const up = (gravity*time-vy)*(smash ? .44 : .55);
  const hang = 2*up/gravity;
  const end = V(bounce.x+vx*hang*.81,FLOOR,bounce.z-speed*hang*.81);
  game.flight = makeFlight([
    {from,to:bounce,time,arc:gravity*time*time/8},
    {from:bounce,to:end,time:hang,arc:gravity*hang*hang/8,dive:true},
  ]);
  game.t = 0;
  game.phase = 'outgoing';
  game.smash = smash;
  game.spin = velocity.y*.34 + offset*5;
  game.rally++;
  opp.reaction = .21;
  opp.committed = false;
  opp.aim = from.x + vx*(from.z+10.8)/speed;
  effects.hit(hit, camera, smash);
  fx.hitStop = smash ? .095 : .045;
  fx.shake = smash ? .68 : .22;
  fx.punch = smash ? 1 : .4;
  if (smash) {
    fx.slow = .32;
    fx.slowRate = .48;
    fx.closeUp = .72;
    effects.flash('#ffe3f8', .56, 7);
    sound.smash();
  } else {
    effects.flash('#ffffff', .23, 10);
    sound.hit();
  }
}

function swing(data) {
  if (!['serve','incoming','outgoing'].includes(game.phase)) return;
  me.swing = 1;
  me.power = data.power;
  me.swingHand = data.hand;
  player.hold(data.hand);
  sound.swing();
}

function jump(power = 0.5) {
  if (game.phase === 'menu' || me.y > 0.01) return;
  me.vy = 13 + power * 3.5;
  me.y = 0.02;
  sound.jump();
  chip('점프!', 'jump');
}

function point(winner) {
  const i = winner === 'me' ? 0 : 1;
  game.score[i]++;
  $('score').textContent = `${game.score[0]} : ${game.score[1]}`;
  game.phase = 'point';
  game.timer = 2.1;
  const pos = table.group.position;
  if (winner === 'me') {
    effects.shatter(pos, -1);
    effects.flash('#fff1d5', .81, 6);
    table.group.visible = false;
    const ground = V(pos.x,.08,pos.z);
    effects.blast(ground);
    opp.knock = 1;
    opp.launchX = opp.x;
    opp.side = Math.sign(opp.x-pos.x) || 1;
    game.timer = 2.65;
    fx.hitStop = 0.11;
    fx.shake = 1.3;
    fx.slow = .64;
    fx.slowRate = 0.35;
    sound.crash();
    sound.point();
  } else {
    effects.shatter(pos, 0.3);
    table.group.visible = false;
    fx.shake = 0.45;
    effects.flash('#ff5a5a', 0.3, 3);
    sound.crash();
    sound.lose();
  }
}

function finish() {
  game.phase = 'over';
  game.timer = 0;
  const won = game.score[0] > game.score[1];
  $('result-title').textContent = won ? '이겼어요!' : '아쉽게 졌어요';
  $('result-score').textContent = `${game.score[0]} : ${game.score[1]}`;
  $('result').classList.toggle('lost', !won);
  $('result').hidden = false;
  if (won) sound.win();
  else sound.lose();
}

function restart() {
  game.score = [0, 0];
  $('score').textContent = '0 : 0';
  $('result').hidden = true;
  game.phase = 'serve';
  game.timer = 1.2;
}

// ── 게임 진행 ──
const prevPos = V(0, 0, 0);
function step(dt, realDt) {
  if (game.phase === 'serve') {
    game.timer -= dt;
    if (game.timer <= 0) serve();
  } else if (game.phase === 'incoming' || game.phase === 'outgoing') {
    // 내 차례 직전에는 살짝 느리게 해서 카메라 지연을 덜어 준다
    const near = game.phase === 'incoming' && Math.abs(game.flight.total - game.t) < 0.4;
    game.t += dt * (near ? 0.68 : 1);
    prevPos.copy(table.group.position);
    const seg = flightAt(game.flight, game.t, table.group.position);
    if (seg > game.flight.bounced) {
      game.flight.bounced = seg;
      sound.bounce();
    }
    const s = table.spin.rotation;
    const spin = game.smash ? 17 : 3.4;
    s.x += dt * spin * (game.phase === 'incoming' ? 0.7 : -1);
    s.z += dt * (spin * .28 + game.spin);
    s.y += dt * 1.3;

    const pos = table.group.position;
    const segment = game.flight.segments[seg];
    if (segment.dive) {
      // Pitch into the last impact, once the board has passed the receiver.
      const left = game.flight.total-game.t;
      if (left < .18 && pos.z < OPP_Z) {
        s.x += dt*8;
        pos.y = FLOOR+(pos.y-FLOOR)*(1+Math.max(0,1-left/.18)*.75);
      }
    }
    if (game.phase === 'outgoing') {
      if (prevPos.z > 0 && pos.z <= 0 && pos.y < 1.45) {
        point('opp'); // net
      } else if (seg === 1 && (game.flight.segments[0].to.z >= 0 ||
          game.flight.segments[0].to.z < -15.2 || Math.abs(game.flight.segments[0].to.x)>5.8)) {
        point('opp'); // first bounce out
      } else if (game.t >= game.flight.total) {
        pos.copy(game.flight.segments[1].to);
        point('me'); // missed: second ground impact
      }
    } else if (game.t > game.flight.total + .36) point('opp');
  } else if (game.phase === 'point') {
    game.timer -= realDt;
    if (game.timer <= 0) {
      if (Math.max(...game.score) >= WIN_SCORE) finish();
      else {
        game.phase = 'serve';
        game.timer = 0.5;
      }
    }
  } else if (game.phase === 'over') {
    game.timer -= realDt;
    if (game.timer <= 0 && game.score[0] > game.score[1]) {
      game.timer = 0.12;
      effects.confetti(player.root.position);
      if (me.y <= 0 && Math.random() < 0.2) jump(0.3);
    }
  }

  // 내 캐릭터
  if (keys.ArrowLeft || keys.KeyA) me.targetX -= 11 * realDt;
  if (keys.ArrowRight || keys.KeyD) me.targetX += 11 * realDt;
  me.targetX = clamp(me.targetX, -5.2, 5.2);
  const oldX = me.x;
  me.x += (me.targetX - me.x) * damp(13, realDt);
  if (me.y > 0) {
    me.vy -= GRAVITY * dt;
    me.y += me.vy * dt;
    if (me.y <= 0) {
      me.y = 0;
      me.vy = 0;
    }
  }
  me.swing = Math.max(0, me.swing - realDt / 0.38);
  const speedX = (me.x - oldX) / Math.max(realDt, 0.001);
  player.root.position.set(me.x, me.y, PLAYER_Z);
  player.body.rotation.z = lerp(player.body.rotation.z, clamp(-speedX * 0.03, -0.3, 0.3), damp(12, realDt));
  animateLegs(player, speedX, me.y);
  animateArms(realDt);

  sampleBat(realDt);
  const pos = table.group.position;
  if (game.phase === 'incoming' && me.swing > 0 && pos.z > 0) {
    const hit = contact(player.bat, table.spin);
    if (hit) returnShot(hit);
  }

  // The opponent must run to the projected crossing and physically intersect the table.
  const chasing = game.phase === 'outgoing';
  const oldOpp = opp.x;
  let goal = Math.sin(performance.now()*.0011)*1.2;
  if (chasing) {
    opp.reaction -= dt;
    goal = opp.reaction > 0 ? opp.x : clamp(opp.aim+1.55,-5.6,5.6);
    if (!opp.committed && opp.reaction <= 0 && pos.z < -6.4) {
      opp.swing = 1;
      opp.committed = true;
    }
  }
  opp.x += clamp(goal-opp.x,-4.7*dt,4.7*dt);
  opp.swing = Math.max(0,opp.swing-dt/.48);
  if (game.phase !== 'point') opp.knock = 0;
  const k = opp.knock;
  const air = k ? clamp((2.65-game.timer-.1)/1.95,0,1) : 0;
  opponent.root.position.set(k ? opp.launchX+opp.side*air*6 : opp.x,
    32*air*(1-air), OPP_Z-air*10);
  opponent.body.rotation.set(-air*Math.PI*4,air*Math.PI*2,air*2*Math.PI);
  animateLegs(opponent,(opp.x-oldOpp)/Math.max(dt,.001),0);
  for (const name of ['left','right']) {
    const a = opponent.arms[name];
    if (k) opponent.pose(name,tmpA.set(a.side,.8,.2),null,damp(14,dt));
    else if (name==='right' && opp.swing>0) {
      const reach = clamp((opp.x-pos.x-.86)*.75,-.9,.9);
      const high = clamp((pos.y-2.2)*.68,-.95,.95);
      opponent.pose(name,tmpA.set(reach,high,-.9),tmpB.set(reach,high,-1),damp(32,dt));
    } else opponent.pose(name,a.rest,a.restFore,damp(10,dt));
  }
  if (chasing && opp.committed && opp.swing>0) {
    const hit = contact(opponent.bat,table.spin);
    if (hit) {
      effects.hit(hit,camera,false);
      sendToPlayer(pos,hit);
    }
  }
}

const tmpA = V(0, 0, 0);
const tmpB = V(0, 0, 0);
let walk = 0;
function animateLegs(who, speedX, y) {
  walk = performance.now()*.016;
  const [l, r] = who.legs;
  if (y > 0.05) {
    const tuck = Math.min(1, y * 0.5);
    l.rotation.x = 0.8 * tuck;
    r.rotation.x = -0.4 * tuck;
  } else {
    const w = Math.sin(walk) * Math.min(0.7, Math.abs(speedX) * 0.12);
    l.rotation.x = w;
    r.rotation.x = -w;
  }
}

function animateArms(dt) {
  const live = tracked && performance.now() - trackedAt < 400;
  for (const name of ['left', 'right']) {
    const a = player.arms[name];
    const seen = live && tracked.arms[name];
    if (seen) {
      tmpA.fromArray(seen.upper);
      const fore = seen.fore ? tmpB.fromArray(seen.fore) : null;
      player.pose(name, tmpA, fore, damp(26, dt));
    } else if (me.swing > 0 && me.swingHand === name) {
      // 터치·키보드 스윙 동작
      const p = 1 - me.swing;
      const angle = lerp(1.5, -1.7, p);
      tmpA.set(a.side * Math.sin(Math.max(0.2, angle + 0.6)), 0.25 - p * 0.5, -Math.sin(p * Math.PI));
      tmpB.set(a.side * Math.sin(angle), 0.5 - p, -0.9);
      player.pose(name, tmpA, tmpB, damp(34, dt));
    } else {
      player.pose(name, a.rest, a.restFore, damp(10, dt));
    }
  }
}

// ── 화면 ──
const camPos = V(0, 10, 25);
const camLook = V(0, 1.5, -2);
const wantPos = V(0, 0, 0);
const wantLook = V(0, 0, 0);
let baseFov = 42;
function updateCamera(dt) {
  wantPos.set(me.x * 0.72, 11 + me.y * 0.35, 27);
  wantLook.set(me.x * 0.46, 1.2 + me.y * 0.25, -1);
  if (opp.knock) {
    wantLook.set(opp.launchX*.6,2.2,-4);
    wantPos.set(me.x*.55,9.5,26);
    fx.closeUp = 0;
  } else if (fx.closeUp > 0.01) {
    // 강타 순간: 캐릭터 뒤로 바짝 붙는다
    wantPos.lerp(tmpA.set(me.x * 0.8 + 2.4, 6.4 + me.y * 0.6, 20.2), fx.closeUp);
    wantLook.lerp(tmpB.set(me.x * 0.5, 2.4 + me.y * 0.4, 0), fx.closeUp);
    if (game.phase !== 'outgoing') fx.closeUp *= Math.exp(-2.2 * dt);
  }
  camPos.lerp(wantPos, damp(7, dt));
  camLook.lerp(wantLook, damp(8, dt));
  camera.position.copy(camPos);
  if (fx.shake > 0.01) {
    camera.position.x += rand(-0.5, 0.5) * fx.shake;
    camera.position.y += rand(-0.5, 0.5) * fx.shake;
    fx.shake *= Math.exp(-7 * dt);
  }
  camera.lookAt(camLook);
  camera.rotation.z += me.x * 0.006;
  fx.punch *= Math.exp(-8 * dt);
  camera.fov = baseFov - fx.punch * 4;
  camera.updateProjectionMatrix();
}

function updateGhosts() {
  const fast = game.smash && game.phase === 'outgoing';
  if (fast) {
    trail.unshift({ p: table.group.position.clone(), r: table.spin.rotation.clone() });
    trail.length = Math.min(trail.length, 10);
  } else trail.length = 0;
  ghosts.forEach((ghost, i) => {
    const past = trail[(i + 1) * 3];
    ghost.visible = !!past;
    if (past) {
      ghost.position.copy(past.p);
      ghost.children[0].rotation.copy(past.r);
    }
  });
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  // 세로 화면에서도 코트 양옆이 잘리지 않게
  baseFov = Math.max(40, THREE.MathUtils.radToDeg(2 * Math.atan(0.36 / camera.aspect)));
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let slowFrames = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = (now - last) / 1000;
  last = now;
  const realDt = clamp(elapsed, 0.0001, 0.05);
  let dt = realDt;
  if (fx.hitStop > 0) {
    fx.hitStop -= realDt;
    dt = realDt * 0.04;
  } else if (fx.slow > 0) {
    fx.slow -= realDt;
    dt = realDt * fx.slowRate;
  }
  // Small steps prevent fast rackets and rotating tabletops tunnelling on slow displays.
  const count = Math.ceil(realDt*180);
  if (fx.hitStop<=0) {
    for (let i=0;i<count;i++) {
      step(dt/count,realDt/count);
      if (fx.hitStop>0) break;
    }
  }
  updateCamera(realDt);
  updateGhosts();
  effects.update(dt, realDt, camera);
  renderer.render(scene, camera);

  // 기기가 버거워하면 해상도와 그림자를 낮춰 부드러움을 지킨다
  if (elapsed > 0.024 && elapsed < 0.2) slowFrames++;
  else slowFrames = Math.max(0, slowFrames - 2);
  if (slowFrames > 90) {
    slowFrames = 0;
    if (pixelRatio > 1) {
      pixelRatio = 1;
      renderer.setPixelRatio(1);
      resize();
    } else if (renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = false;
      scene.traverse((o) => o.material && (o.material.needsUpdate = true));
    }
  }
}

// ── 카메라 인식 ──
const motion = createMotion();
const video = $('video');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
let chipUntil = 0;

function chip(text, kind = '') {
  $('status').textContent = text;
  $('camera').dataset.kind = kind;
  chipUntil = performance.now() + (kind ? 500 : 0);
}

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
function drawSkeleton(points) {
  octx.clearRect(0, 0, overlay.width, overlay.height);
  if (!points) return;
  const at = (i) => (points[i] && points[i].v > 0.5 ? [(1 - points[i].x) * overlay.width, points[i].y * overlay.height] : null);
  octx.lineWidth = overlay.width / 90;
  octx.lineCap = 'round';
  octx.strokeStyle = '#ffffff';
  octx.fillStyle = '#4dff88';
  for (const [a, b] of BONES) {
    const p = at(a);
    const q = at(b);
    if (!p || !q) continue;
    octx.beginPath();
    octx.moveTo(...p);
    octx.lineTo(...q);
    octx.stroke();
  }
  for (const i of [0, 11, 12, 13, 14, 15, 16]) {
    const p = at(i);
    if (!p) continue;
    octx.beginPath();
    octx.arc(p[0], p[1], overlay.width / 65, 0, Math.PI * 2);
    octx.fill();
  }
}

function onPose(lm, world, t) {
  const aspect = video.videoWidth / video.videoHeight || 4 / 3;
  if (overlay.width !== video.videoWidth && video.videoWidth) {
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
    $('camera').style.aspectRatio = `${aspect}`;
  }
  const result = motion.update(lm, world, t, aspect);
  drawSkeleton(result.points);
  const quiet = performance.now() > chipUntil;
  if (!result.visible) {
    tracked = null;
    if (quiet) chip(result.hint);
    return;
  }
  tracked = result;
  trackedAt = performance.now();
  me.targetX = result.bodyX * 5.2;
  if (result.jump) { jump(result.jump.power); if (!result.swings.length) return; }
  if (result.swings.length) {
    const best = result.swings.reduce((a, b) => (b.power > a.power ? b : a));
    swing(best);
    chip(result.swings.length > 1 ? '양손 스윙!' : best.hand === 'left' ? '왼팔 스윙!' : '오른팔 스윙!', 'swing');
  } else if (quiet) {
    const n = (result.arms.left ? 1 : 0) + (result.arms.right ? 1 : 0);
    chip(n === 2 ? '몸·양팔 인식 중' : n === 1 ? '몸·한 팔 인식 중' : '팔이 보이게 해 주세요');
  }
}

async function enableCamera() {
  if (cameraOn) return motion.recalibrate();
  cameraOn = true;
  $('camera').hidden = false;
  chip('카메라 켜는 중');
  try {
    await startCamera(video);
  } catch {
    cameraOn = false;
    chip('카메라 권한을 허용하고 눌러 주세요');
    return;
  }
  chip('동작 인식 준비 중');
  try {
    await startPose(video, onPose);
    if (!tracked) chip('어깨와 팔이 보이게 서 주세요');
  } catch {
    cameraOn = false;
    chip('인식을 못 불러왔어요. 눌러서 다시');
  }
}

restart();
enableCamera();
window.addEventListener("pointerdown", unlockAudio, {once:true});
window.addEventListener("keydown", unlockAudio, {once:true});
$('again').addEventListener('click', restart);
$('camera').addEventListener('click', enableCamera);

// ── 터치 · 마우스 · 키보드 ──
const keys = {};
let touch = null;
const stage = $('stage');
stage.addEventListener('pointerdown', (e) => {
  unlockAudio();
  touch = { x: e.clientX, y: e.clientY, from: me.targetX, moved: false, jumped: false };
});
stage.addEventListener('pointermove', (e) => {
  if (!touch) return;
  const dx = e.clientX - touch.x;
  const dy = e.clientY - touch.y;
  if (Math.hypot(dx, dy) > 14) touch.moved = true;
  if (dy < -60 && Math.abs(dy) > Math.abs(dx) && !touch.jumped) {
    touch.jumped = true;
    jump(0.6);
  } else if (!touch.jumped) {
    me.targetX = touch.from + (dx / window.innerWidth) * 16;
  }
});
window.addEventListener('pointerup', () => {
  if (touch && !touch.moved) swing({ hand: player.holding, power: 0.4 });
  touch = null;
});
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.repeat || game.phase === 'menu') return;
  if (e.code === 'Space') {
    e.preventDefault();
    swing({ hand: player.holding, power: 0.4 });
  } else if (e.code === 'ArrowUp' || e.code === 'KeyW') jump(0.6);
  else if (e.code === 'KeyQ') swing({ hand: 'left', power: 0.9 });
  else if (e.code === 'KeyE') swing({ hand: 'right', power: 0.9 });
});
window.addEventListener('keyup', (e) => (keys[e.code] = false));

requestAnimationFrame(frame);
