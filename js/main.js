import { contact, clipsNet, floorClearance } from './contact.js?v=6';
import { flight, strike, at, intercept, FLOOR, technique } from './flight.js?v=8';
import * as THREE from '../vendor/three.module.min.js';
import { buildCourt, buildCharacter, buildTable, court } from './world.js?v=5';
import { createEffects } from './effects.js?v=8';
import { createMotion } from './motion.js?v=8';
import { startCamera, startPose } from './pose.js?v=4';
import { sound, unlockAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const rand = (a, b) => a + Math.random() * (b - a);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const PLAYER_Z = 13.5;
const OPP_Z = -14.6;
const GRAVITY = 34;
const WIN_SCORE = 7;
// The camera reports a swing a moment after it starts, so keep it live briefly.
const SWING_WINDOW = .55;
// Shoulder widths per second: only an all-out swing can put the table out.
const OUT_SPEED = 12.5;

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

const keys = {};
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
const me = { x: 0, targetX: 0, z: PLAYER_Z, targetZ: PLAYER_Z, y: 0, vy: 0, swing: 0, swingHand: 'right' };
const opp = { x: 0, z:OPP_Z, vx: 0, swing: 0 };
const fx = { hitStop: 0, slow: 0, slowRate: 1, shake: 0, punch: 0, closeUp: 0 };
let tracked = null; // 최근 카메라 인식 결과
let trackedAt = 0;
let manual=false, ready=false, seenSince=0, samples=0, stopPose, connecting=false;
let session=0, lostFrames=0;

const incident = V(), oppSpeed = V(), oppLast = V(), oppCenter = V();
function serve() {
  game.rally = 0;
  game.incomingOut = false;
  effects.clearPit();
  opp.swing = 1;
  const from = V(opp.x,2.6,opp.z+1.4);
  const aim = clamp(.55*me.x+rand(-1.45,1.45)+(player.holding==='left'?-.65:.65),-4,4);
  game.flight = flight(from,1,16,(aim-from.x)/1.7,0,0,false,6.5);
  table.group.position.copy(from);
  table.group.visible = true;
  sendToPlayer();
}

function sendToPlayer(hit) {
  if (hit) {
    const stretched = Math.abs(opp.aim-opp.x+1.02)>1.35;
    const side = Math.abs(me.x)>.65 ? -Math.sign(me.x) : game.rally%2?1:-1;
    const pressure = THREE.MathUtils.smoothstep(game.rally,1,6);
    const pocket = clamp(me.x+(player.holding==='left'?-1:1)*.95,-4,4);
    const target = lerp(pocket,side*(stretched?1.85:4.25),pressure);
    const depth = lerp(clamp(me.z-6.2,6.2,10.8),me.z<12?10.5:7,pressure);
    // Aim at the receiver's racket height after the bounce rather than the
    // landing spot: the tabletop still travels sideways during the rebound.
    const pos=table.group.position;
    const fraction=clamp((depth-pos.z)/(me.z-1-pos.z),.45,1);
    const aim=lerp(pos.x,target,fraction);
    const control = {aim,depth,assist:stretched?.79:.91,pace:16+pressure*4.2};
    // Pulled wide late in a rally, the opponent sometimes hits out.
    const miss = stretched && game.rally>=2 && Math.random()<.22;
    if (miss && game.rally%2) Object.assign(control,{aim:side*(court.singles+4),assist:1});
    else if (miss) control.depth = court.baseline+3.6;
    game.incomingOut = miss;
    game.flight = strike(table.group.position,incident,opponent.bat,oppSpeed,hit,1,false,control);
  }
  game.t = 0;
  game.swungAt = null;
  game.phase = 'incoming';
  game.smash = false;
  game.spin = game.flight.segments[0].curve*1.4 + (game.flight.twist??0)*3;
  sound.hit();
}

// Racket velocity is sampled after arm, torso and wrist transforms, not from key strength.
const batCenter = V(), lastCenter = V(), velocity = V(0,0,0);
let sampledHand = null;
function sampleBat(dt) {
  player.bat.children[2].getWorldPosition(batCenter);
  if (sampledHand !== player.holding) velocity.set(0,0,0);
  else velocity.lerp(tmpA.subVectors(batCenter,lastCenter).divideScalar(dt), damp(45,dt));
  lastCenter.copy(batCenter);
  sampledHand = player.holding;
}

function returnShot(hit) {
  me.live = 0;
  const pos = table.group.position;
  const armSpeed = me.armPeak??(2.8+me.power*9);
  const stroke = {...me.stroke,power:Math.max(me.power,clamp((armSpeed-2.8)/5,0,1))};
  const kind = technique(stroke,me.y>.35,velocity.length());
  const smash = kind==='스매시';
  const input = me.stroke.aim;
  const aim = input==null ? undefined : court.singles*.94*Math.tanh(input*2.05);
  // Full force on a sharp angle, or swung steeply upwards, sails out.
  const wild = armSpeed>=OUT_SPEED;
  const wide = wild && Math.abs(input??0)>.72, long = wild && !wide && me.stroke.up>.55;
  const control = {kind,aim,armSpeed};
  if (wide) Object.assign(control,{aim:Math.sign(input)*(court.singles+4),assist:1});
  if (long) control.depth = court.baseline+3.6;
  game.flight = strike(pos,incident,player.bat,velocity,hit,-1,smash,control);
  opp.letGo = wide || long;
  const landing = game.flight.segments[0].to.x;
  chip(opp.letGo ? `${kind} · 너무 셌어요` : `${kind} · ${Math.abs(landing)<1?'중앙':landing<0?'왼쪽':'오른쪽'}`,'swing');
  game.t = 0;
  game.phase = 'outgoing';
  game.smash = smash;
  game.spin = velocity.y*.34 + game.flight.segments[0].curve + game.flight.twist*3;
  game.roll = kind==='톱스핀'?6:kind==='슬라이스'?-7:0;
  game.rally++;
  opp.reaction = .235-Math.min(.06,game.rally*.012);
  opp.committed = false;
  const rebound=game.flight.segments[1];
  opp.targetZ=clamp(lerp(rebound.from.z,rebound.to.z,.62)-1.1,OPP_Z-1.6,OPP_Z+3.6);
  const crossing = intercept(game.flight,opp.targetZ+1.1);
  opp.aim = crossing.x;
  opp.arrival = crossing.time;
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
  me.live = SWING_WINDOW;
  if (game.phase==='incoming') game.swungAt = game.t;
  me.power = data.power;
  me.armPeak = data.speed;
  me.stroke = data;
  me.swingHand = data.hand;
  player.hold(data.hand);
  sound.swing();
}

function jump(power = 0.5) {
  if (game.phase === 'menu' || me.y > 0.01) return;
  me.vy = 8 + power * 3.5;
  me.y = 0.02;
  sound.jump();
  chip('점프!', 'jump');
}

// Tennis tie-break: seven points, two clear.
const decided = () => Math.max(...game.score)>=WIN_SCORE && Math.abs(game.score[0]-game.score[1])>=2;

let callTimer;
function call(text) {
  $('call').textContent = text;
  $('call').hidden = false;
  clearTimeout(callTimer);
  callTimer = setTimeout(()=>{ $('call').hidden=true; },2000);
}

function missReason() {
  if (game.swungAt==null) return '스윙이 안 잡혔어요';
  const arrive = intercept(game.flight,me.z-1).time;
  if (game.swungAt < arrive-SWING_WINDOW) return '너무 일찍 휘둘렀어요';
  if (game.swungAt > arrive+.15) return '늦게 휘둘렀어요';
  return '라켓이 닿지 않는 거리예요';
}

// Touching a line is in: the call is out only when the whole table lands outside it.
const footprint = new THREE.Box3(), extent = V();
function landsOut(landing) {
  table.group.updateWorldMatrix(false,true);
  footprint.setFromObject(table.spin).getSize(extent);
  return Math.abs(landing.x)-extent.x/2>court.singles || Math.abs(landing.z)-extent.z/2>court.baseline;
}

function point(winner,reason) {
  call(`${winner==='me'?'내 점수':'상대 점수'} · ${reason}`);
  me.live = 0;
  const i = winner === 'me' ? 0 : 1;
  game.score[i]++;
  $('score').textContent = `${game.score[0]} : ${game.score[1]}`;
  game.phase = 'point';
  game.timer = decided() ? 3 : 2.7;
  const pos = table.group.position;
  const far=winner==='me';
  const actor=far?opponent:player;
  const start=actor.root.position.clone();
  const dir=far?-1:1;
  game.knock={actor,start,dir,side:Math.sign(start.x-pos.x)||1,duration:game.timer};
  table.group.visible=false;
  // The table buries itself on the loser's side, between the net and the loser.
  const hole = V(clamp(pos.x,-court.singles+1,court.singles-1),.08,dir*clamp(dir*pos.z,4,13));
  effects.crater(hole);
  effects.shatter(V(hole.x,1.2,hole.z),dir);
  effects.flash('#ff775c',.72,7);
  effects.blast(hole);
  game.knock.side = Math.sign(start.x-hole.x)||game.knock.side;
  Object.assign(fx,{hitStop:.075,shake:.92,slow:.44,slowRate:.52,closeUp:0});
  sound.crash();
  if (far) sound.point(); else sound.lose();
}

function animateKnock(dt) {
  const {actor,start,dir,side,duration}=game.knock;
  const air=clamp((duration-game.timer-.06)/2.1,0,1);
  // Blasted off fast, then hanging: the far player clears the fence, the near one
  // stays in front of the camera.
  const out=1-(1-air)**2, far=dir<0;
  actor.root.position.set(start.x+side*out*(far?7:6),
    (1-air)*start.y+4*(far?9.5:5)*air*(1-air*.72),start.z+dir*out*(far?9:5));
  actor.root.scale.setScalar(.64*(far?1+.8*out:1));
  actor.body.rotation.set(out*Math.PI*7,side*out*Math.PI*4,side*out*Math.PI*3);
  animateLegs(actor,0,2);
  for (const name of ['left','right']) {
    const a=actor.arms[name];
    actor.pose(name,tmpA.set(a.side,.65,.25),tmpB.set(a.side,1,-.3),damp(24,dt));
  }
}

function resetKnock() {
  if (!game.knock) return;
  game.knock.actor.body.rotation.set(0,0,0);
  game.knock.actor.root.scale.setScalar(.64);
  game.knock=null;
  velocity.set(0,0,0);
  sampledHand=null;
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
  resetKnock();
  effects.clearPit();
  game.score = [0, 0];
  $('score').textContent = '0 : 0';
  $('result').hidden = true;
  game.phase = manual?'serve':'menu';
  if (!manual) waitForPose('한쪽 어깨와 팔을 보여 주세요');
  game.timer = 1.2;
}

// ── 게임 진행 ──
function step(dt, realDt) {
  if (game.phase === 'serve') {
    game.timer -= dt;
    if (game.timer <= 0) serve();
  } else if (game.phase === 'incoming' || game.phase === 'outgoing') {
    const pos = table.group.position;
    const path = game.flight;
    const outgoing = path.dir < 0;
    const faultWinner = outgoing ? 'opp' : 'me';
    game.t += dt;
    const seg = at(path,game.t,pos,incident);
    const s = table.spin.rotation;
    const spin = game.smash ? 17 : 3.4;
    s.x += dt * (spin+(outgoing?game.roll:0)) * path.dir;
    s.z += dt * (spin * .28 + game.spin);
    s.y += dt * 1.3;
    if (seg && path.total-game.t<.19) s.x += dt*path.dir*9;
    const clearance = floorClearance(table.spin);
    const nearFloor = 1-THREE.MathUtils.smoothstep(pos.y,FLOOR,FLOOR+1.9);
    pos.y = Math.max(clearance,pos.y+(clearance-FLOOR)*nearFloor);
    // A table that brushes the tape and carries on over stays in play.
    if (clipsNet(table.spin,court) && pos.y<court.height(clamp(pos.x,-court.post,court.post))) point(faultWinner,'네트');
    else if (seg > path.bounced) {
      path.bounced = seg;
      const landing = path.segments[0].to;
      if (landing.z*path.dir<=0) point(faultWinner,'네트를 못 넘었어요');
      else if (landsOut(landing)) point(faultWinner,'아웃');
      else sound.bounce();
    } else if (game.t >= path.total) point(outgoing?'me':'opp',outgoing?'두 번 튀었어요':missReason());
  } else if (game.phase === 'point') {
    game.timer -= realDt;
    if (game.timer <= 0) {
      if (decided()) finish();
      else {
        resetKnock();
        game.phase = 'serve';
        game.timer = 1;
        if (!ready && !manual) $('waiting').hidden=false;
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
  me.targetX = clamp(me.targetX,-court.singles,court.singles);
  const oldX = me.x;
  // Run to the incoming table by itself, leaving the arm to the player.
  const steering = keys.ArrowLeft||keys.KeyA||keys.ArrowRight||keys.KeyD||touch?.moved;
  if (game.phase==='incoming' && !steering && !game.incomingOut) {
    const dest = intercept(game.flight,me.z-1).x + (player.holding==='left'?1.05:-1.05);
    me.targetX = clamp(dest,-court.singles,court.singles);
  }
  if (keys.KeyI) me.targetZ -= 6*realDt;
  if (keys.KeyK) me.targetZ += 6*realDt;
  me.targetZ = clamp(me.targetZ,8.5,court.baseline+1);
  const oldZ = me.z;
  me.z += clamp((me.targetZ-me.z)*damp(12,realDt),-9*realDt,9*realDt);
  me.x += clamp((me.targetX - me.x) * damp(13, realDt),-11*realDt,11*realDt);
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
  player.root.position.set(me.x, me.y, me.z);
  player.body.rotation.z = lerp(player.body.rotation.z, tracked ? 0 : clamp(-speedX * 0.03, -0.3, 0.3), damp(12, realDt));
  animateLegs(player, Math.hypot(speedX,(me.z-oldZ)/Math.max(realDt,.001)), me.y);
  animateArms(realDt);

  sampleBat(realDt);
  const pos = table.group.position;
  me.live = Math.max(0,(me.live||0)-realDt);
  if (game.phase === 'incoming' && me.live > 0 && pos.z > 0) {
    let hit = contact(player.bat, table.spin);
    const ahead = pos.z-me.z;
    if (!hit && !game.incomingOut && ahead>-3.6 && ahead<2.4 && Math.abs(pos.x-me.x)<3.4 && pos.y<5.8) {
      hit = pos.clone();
      hit.assisted = true;
    }
    if (hit) returnShot(hit);
  }

  // The opponent must run to the projected crossing and physically intersect the table.
  const chasing = game.phase === 'outgoing';
  const oldOpp = opp.x;
  let goal = clamp(me.x*.34,-1.65,1.65);
  if (chasing) {
    opp.reaction -= dt;
    goal = opp.reaction > 0 ? opp.x : clamp(opp.aim+1.02,-court.singles,court.singles);
    if (!opp.committed && !opp.letGo && opp.reaction <= 0 && opp.arrival-game.t < .17) {
      opp.swing = 1;
      opp.committed = true;
      opp.reach = clamp((opp.x-opp.aim-.55)*1.1,-.9,.9);
    }
  }
  // Stop and reverse with finite acceleration instead of snapping to the intercept.
  const wanted = clamp((goal-opp.x)*8,-5.9,5.9);
  opp.vx += clamp(wanted-opp.vx,-19*dt,19*dt);
  opp.x += opp.vx*dt;
  if (!chasing || opp.reaction<=0) opp.z+=clamp((chasing?opp.targetZ:OPP_Z)-opp.z,-4.2*dt,4.2*dt);
  opp.swing = Math.max(0,opp.swing-dt/.32);
  opponent.root.position.set(opp.x,0,opp.z);
  animateLegs(opponent,(opp.x-oldOpp)/Math.max(dt,.001),0);
  for (const name of ['left','right']) {
    const a = opponent.arms[name];
    if (name==='right' && opp.swing>0) {
      const reach = chasing && opp.committed ? opp.reach + (opp.swing-.5)*.55 : .48;
      const high = clamp((pos.y-1.41)*1.05,-.95,.95);
      opponent.pose(name,tmpA.set(reach,high,-.9),tmpB.set(reach,high,-1),damp(32,dt));
    } else opponent.pose(name,a.rest,a.restFore,damp(10,dt));
  }
  if (game.knock && (game.phase==='point'||game.phase==='over')) animateKnock(realDt);
  opponent.bat.children[2].getWorldPosition(oppCenter);
  oppSpeed.lerp(tmpA.subVectors(oppCenter,oppLast).divideScalar(Math.max(.001,dt)),damp(45,dt));
  oppLast.copy(oppCenter);
  if (chasing && opp.committed && opp.swing>0 && pos.z>opp.z) {
    const hit = contact(opponent.bat,table.spin);
    if (hit) {
      effects.hit(hit,camera,false);
      sendToPlayer(hit);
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

const toChest = new THREE.Quaternion(), palm = V();
function animateArms(dt) {
  const live = tracked && performance.now() - trackedAt < 280;
  const r = player.chest.rotation;
  const follow = damp(24,dt);
  player.body.rotation.y = lerp(player.body.rotation.y,live?tracked.hipTurn:0,follow);
  player.head.rotation.set(0,lerp(player.head.rotation.y,live?tracked.headTurn:0,follow),lerp(player.head.rotation.z,live?tracked.headTilt:0,follow));
  r.set(lerp(r.x,live?tracked.lean:0,follow),lerp(r.y,live?tracked.yaw-tracked.hipTurn:0,follow),
    lerp(r.z,live?tracked.roll:0,follow),'YXZ');
  toChest.multiplyQuaternions(player.body.quaternion,player.chest.quaternion).invert();
  for (const name of ['left', 'right']) {
    const a = player.arms[name];
    const seen = live && tracked.arms[name];
    if (seen) {
      tmpA.fromArray(seen.upper).applyQuaternion(toChest);
      const fore = seen.fore ? tmpB.fromArray(seen.fore).applyQuaternion(toChest) : null;
      const grip = seen.grip ? palm.fromArray(seen.grip).applyQuaternion(toChest) : null;
      player.pose(name,tmpA,fore,damp(53,dt),grip);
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
  wantPos.set(me.x * 0.72, 12.3 + me.y * 0.35, 30.9+(me.z-PLAYER_Z)*.9);
  wantLook.set(me.x * 0.46, 1.2 + me.y * 0.25, -1);
  if (game.knock) {
    const {actor,dir,start}=game.knock;
    const p=actor.root.position;
    if (dir<0) {
      wantLook.set(p.x*.6,1+p.y*.5,-10);
      wantPos.set(start.x*.4,13,25);
    } else {
      wantLook.set(p.x,1.4+p.y*.76,p.z-2);
      wantPos.set(start.x-4,8,p.z+15);
    }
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
  if (!manual && ready && (now-trackedAt>650 || lostFrames>=12 || document.hidden)) waitForPose('인식이 끊겨 잠시 멈췄어요');
  const paused = !manual && !ready && !['menu','point','over'].includes(game.phase);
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
  if (fx.hitStop<=0 && !paused) {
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

const BONES = [[7,2],[2,0],[0,5],[5,8],[9,10],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32],
  [11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
  [15,17],[15,19],[15,21],[16,18],[16,20],[16,22]];
function drawSkeleton(points) {
  octx.clearRect(0, 0, overlay.width, overlay.height);
  if (!points) return;
  const at = (i) => (points[i] && points[i].v >= .36 ? [(1 - points[i].x) * overlay.width, points[i].y * overlay.height] : null);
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
  for (const i of Object.keys(points)) {
    const p = at(i);
    if (!p) continue;
    octx.beginPath();
    octx.arc(p[0],p[1],overlay.width/(i>16?115:65),0,Math.PI*2);
    octx.fill();
  }
}

function waitForPose(text) {
  ready=false;
  samples=0;
  tracked=null;
  me.swing=0;
  me.live=0;
  $('waiting').hidden=['over','point'].includes(game.phase);
  $('waiting').dataset.ready='false';
  $('guide').textContent=text;
}

function onPose(lm, world, t) {
  if (manual || document.hidden) return;
  const aspect = video.videoWidth / video.videoHeight || 4 / 3;
  if ((overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) && video.videoWidth) {
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
    $('camera').style.aspectRatio = `${aspect}`;
  }
  const result = motion.update(lm,world,t,aspect,performance.now()-t);
  drawSkeleton(result.points);
  const quiet = performance.now() > chipUntil;
  if (!result.visible || !result.armVisible) {
    lostFrames++;
    if (!ready) {
      samples=0;
      $('waiting').dataset.ready='false';
      $('guide').textContent='한쪽 어깨와 팔을 보여 주세요';
    }
    if (quiet) chip(result.hint || '팔을 보여 주세요');
    return;
  }
  tracked = result;
  lostFrames=0;
  // The arm keeps speeding up after the swing is first seen.
  if (me.live>0 && me.armPeak!=null) me.armPeak = Math.max(me.armPeak,result.arms[me.swingHand]?.speed??0);
  if (!samples || performance.now()-trackedAt>650) { seenSince=performance.now(); samples=0; }
  trackedAt = performance.now();
  samples++;
  me.targetX = result.bodyX * court.singles;
  me.targetZ = PLAYER_Z-result.depth*4.9;
  if (!me.swing && !result.swings.length) {
    const {left,right} = result.arms;
    if (!!left !== !!right) player.hold(left?'left':'right');
    else if (!!left?.raised !== !!right?.raised) player.hold(left?.raised?'left':'right');
  }
  if (!ready) {
    $('waiting').dataset.ready='true';
    $('guide').textContent='동작 확인 중';
    if (samples<3 || trackedAt-seenSince<320) return;
    ready=true;
    $('waiting').hidden=true;
    if (game.phase==='menu') game.phase='serve';
    if (game.phase==='serve') game.timer=1.2;
  }
  if (game.phase==='point' || game.phase==='over') return;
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

function disconnect() {
  session++;
  stopPose?.();
  stopPose=null;
  video.srcObject?.getTracks().forEach(track=>track.stop());
  video.srcObject=null;
  connecting=false;
  drawSkeleton(null);
}

function cameraError(reason) {
  disconnect();
  const text = reason==='NotAllowedError'?'브라우저에서 카메라를 허용해 주세요':
    reason==='NotFoundError'?'연결된 카메라가 없어요':
    reason==='NotReadableError'?'다른 앱에서 카메라를 사용 중이에요':
    reason==='model'?'동작 인식을 불러오지 못했어요':
    reason==='unsupported'?'카메라를 지원하는 브라우저에서 열어 주세요':'카메라 연결이 끊겼어요';
  waitForPose(text);
  chip('눌러서 다시 연결');
  $('camera').setAttribute('aria-label','카메라 다시 연결');
  $('manual').hidden=false;
}

async function enableCamera() {
  if (connecting) return;
  manual=false;
  motion.recalibrate();
  if (stopPose && ready) {
    waitForPose('기준 자세를 다시 맞추고 있어요');
    return;
  }
  disconnect();
  const id=session;
  connecting=true;
  $('manual').hidden=true;
  $('camera').hidden = false;
  $('camera').setAttribute('aria-label','카메라 화면. 누르면 기준 자세를 다시 맞춰요');
  waitForPose('카메라 연결 중');
  chip('카메라 켜는 중');
  try {
    await startCamera(video);
  } catch (e) {
    if (id===session) cameraError(e.message==='unsupported'?e.message:e.name);
    return;
  }
  if (id!==session) return;
  connecting=false;
  video.srcObject.getVideoTracks()[0].onended=()=>{ if(id===session) cameraError('video'); };
  function status(text) {
    if (id!==session) return;
    waitForPose(text);
    chip(text);
  }
  status('동작 인식 준비 중');
  stopPose=startPose(video,onPose,status,reason=>{if(id===session) cameraError(reason);});
}

restart();
enableCamera();
window.addEventListener("pointerdown", unlockAudio, {once:true});
window.addEventListener("keydown", unlockAudio, {once:true});
$('again').addEventListener('click', restart);
$('camera').addEventListener('click', enableCamera);
$('manual').addEventListener('click',()=>{
  disconnect();
  manual=true;
  $('waiting').hidden=true;
  $('camera').hidden=true;
  if (game.phase==='menu') game.phase='serve';
});
document.addEventListener('visibilitychange',()=>{
  if (manual || !stopPose) return;
  if (document.hidden) waitForPose('잠시 멈췄어요');
  else video.play().catch(()=>cameraError('video'));
});

// ── 터치 · 마우스 · 키보드 ──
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
