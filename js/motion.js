// 카메라 관절 좌표 → 몸 위치, 점프, 양팔 자세, 스윙. 화면과 무관한 순수 계산.
const NOSE = 0, L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16;
const USED = Array.from({length:33},(_,i)=>i);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// One Euro 필터: 가만히 있으면 떨림을 줄이고, 빨리 움직이면 지연 없이 따라간다
function oneEuro(minCutoff, beta) {
  let x = null, dx = 0;
  const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
  return (v, dt) => {
    if (x === null) return (x = v);
    dx += alpha(1, dt) * ((v - x) / dt - dx);
    x += alpha(minCutoff + beta * Math.abs(dx), dt) * (v - x);
    return x;
  };
}

export function createMotion() {
  let lastYaw, filters, lastT, scale, base, centerSum, centerN, center, jumpArmed, offSince, liftHist, hands;

  function reset() {
    filters = new Map();
    lastT = null;
    lastYaw = null;
    scale = null;
    base = null;
    centerSum = 0;
    centerN = 0;
    center = 0.5;
    jumpArmed = true;
    offSince = null;
    liftHist = [];
    hands = { left: { hist: [], armed: true, firedAt: 0 }, right: { hist: [], armed: true, firedAt: 0 } };
  }
  reset();

  function smooth(key, v, dt, minCutoff, beta) {
    let f = filters.get(key);
    if (!f) filters.set(key, (f = oneEuro(minCutoff, beta)));
    return f(v, dt);
  }

  function update(lm, world, tMs, aspect, latency = 0) {
    const t = tMs / 1000;
    const dt = lastT === null ? 1 / 30 : clamp(t - lastT, 1 / 120, 0.2);
    // 인식이 오래 끊기면 이전 움직임과 이어 계산하지 않는다
    if (lastT !== null && t-lastT>1.2) reset();
    const out = { visible: false, bodyX: 0, lift: 0, jump: null, swings: [], arms: { left: null, right: null }, points: null, hint: '' };
    if (!lm) {
      out.hint = '몸이 안 보여요';
      return out;
    }

    const P = {};
    const W = {};
    for (const i of USED) {
      const p = lm[i];
      if (!p) continue;
      if (!Number.isFinite(p.x+p.y)) continue;
      const vis = p.x<-.04 || p.x>1.04 || p.y<-.04 || p.y>1.04 ? 0 : p.visibility ?? 1;
      P[i] = {
        x: smooth(`x${i}`, p.x, dt, 1.7, 12),
        y: smooth(`y${i}`, p.y, dt, 1.7, 12),
        v: vis,
      };
      const w = world?.[i];
      if (w && Number.isFinite(w.x+w.y+w.z)) {
        W[i] = {
          x: smooth(`wx${i}`, w.x, dt, 1.4, 6),
          y: smooth(`wy${i}`, w.y, dt, 1.4, 6),
          z: smooth(`wz${i}`, w.z, dt, 1.4, 6),
        };
      }
    }
    out.points = P;
    const seen = i => P[i]?.v>=.36;
    if (!seen(L_SH) && !seen(R_SH)) {
      out.hint = '한쪽 어깨와 팔을 보여 주세요';
      return out;
    }
    const partial = !seen(L_SH) || !seen(R_SH);
    // Estimate a missing shoulder for torso centering only, never for a strike.
    const mate = (p,sign) => ({x:p.x+sign*(scale??.34)/aspect,y:p.y,v:0});
    const ls = seen(L_SH)?P[L_SH]:mate(P[R_SH],1);
    const rs = seen(R_SH)?P[R_SH]:mate(P[L_SH],-1);
    out.visible = true;
    lastT = t;

    // 거울처럼 뒤집고, 가로세로 비율을 맞춘 좌표
    const X = (p) => (1 - p.x) * aspect;
    const midX = 1 - (ls.x + rs.x) / 2;
    const midY = (ls.y + rs.y) / 2;
    const hips = P[23]?.v>.55 && P[24]?.v>.55;
    const pelvisX = hips ? 1-(P[23].x+P[24].x)/2 : midX;
    const bodyX = .68*midX+.32*pelvisX;
    const shoulderDepth = !partial && W[L_SH] && W[R_SH] ? W[L_SH].z-W[R_SH].z : 0;
    const yaw = Math.atan2(shoulderDepth,Math.max(.12,(W[L_SH]?.x??.2)-(W[R_SH]?.x??-.2)));
    out.yaw = clamp(yaw,-1.05,1.05);
    out.roll = clamp(Math.atan2(ls.y-rs.y,Math.max(.085,X(rs)-X(ls))),-.48,.48);
    out.lean = hips && W[23] && W[24] && W[11] && W[12] ?
      clamp(Math.atan2(W[11].z+W[12].z-W[23].z-W[24].z,1.05),-.6,.38) : 0;
    const width = Math.max(0.08, Math.hypot(X(ls) - X(rs), ls.y - rs.y))/Math.max(.69,Math.cos(yaw));
    const pairYaw = (l,r) => W[l] && W[r] && P[l].v>.55 && P[r].v>.55 ?
      Math.atan2(W[l].z-W[r].z,Math.max(.045,W[l].x-W[r].x)) : out.yaw;
    out.hipTurn = hips ? clamp(pairYaw(23,24),-.75,.75) : 0;
    out.headTurn = clamp(pairYaw(7,8)-out.yaw,-.9,.9);
    out.headTilt = P[2]?.v>.5 && P[5]?.v>.5 ? clamp(Math.atan2(P[2].y-P[5].y,Math.max(.025,X(P[5])-X(P[2])))-out.roll,-.46,.46) : 0;
    const side = (a,b)=>Math.hypot(X(P[a])-X(P[b]),P[a].y-P[b].y);
    const torso = hips && !partial ? (side(11,23)+side(12,24))*.5 : null;
    if (torso) out.roll = clamp(.8*out.roll+.4*(side(12,24)-side(11,23))/Math.max(.12,torso),-.5,.5);
    scale = scale === null ? width : scale + (width - scale) * Math.min(1, dt * (width > scale ? 4 : 0.8));
    const noseSeen = P[NOSE] && P[NOSE].v > 0.5;
    const noseY = noseSeen ? P[NOSE].y : midY - scale * 0.55;

    if (centerN < 20) {
      centerSum += bodyX;
      centerN++;
      center = clamp(centerSum / centerN, 0.35, 0.65);
    }
    out.bodyX = clamp((bodyX - center) / 0.22, -1, 1);

    // 점프: 어깨와 머리가 함께 빠르게 올라갈 때만 (팔만 들면 머리는 안 올라간다)
    const hipY = hips ? (P[23].y+P[24].y)/2 : null;
    const footY = P[27]?.v>.6 && P[28]?.v>.6 ? Math.max(P[27].y,P[28].y) : null;
    if (!base) base = { sh: midY, nose: noseY, scale, hipY, footY };
    // A fixed session reference preserves a step forward even after standing still.
    base.width ??= width;
    base.torso ??= torso;
    base.depth ??= 0;
    const ratio = torso && base.torso ? .74*torso/base.torso+.26*width/base.width : width/base.width;
    const change = Math.log(clamp(ratio,.55,1.8));
    if (!partial && jumpArmed && Math.abs(out.lean)<.46 && (hips || Math.abs(yaw)<.55)) {
      const target = Math.sign(change)*clamp((Math.abs(change)-.035)*4.6,0,1);
      base.depth += (target-base.depth)*(1-Math.exp(-dt*9));
    }
    out.depth = base.depth;
    base.hipY ??= hipY;
    base.footY ??= footY;
    const lift = (base.sh - midY) / scale;
    const noseLift = (base.nose - noseY) / scale;
    liftHist.push({ t, lift });
    while (liftHist.length > 2 && t - liftHist[0].t > 0.14) liftHist.shift();
    const span = t - liftHist[0].t;
    const vel = span > 0 ? (lift - liftHist[0].lift) / span : 0;
    out.lift = lift;
    const sameDistance = Math.abs(scale / base.scale - 1) < 0.2 && Math.abs(width/base.scale-1)<.23;
    const lowerLift = (hipY===null || base.hipY-hipY>.09*scale) &&
      (footY===null || base.footY-footY>.045*scale);
    if (jumpArmed && lowerLift && sameDistance && lift > 0.2 && noseLift > 0.15 && vel > 0.9) {
      jumpArmed = false;
      out.jump = { power: clamp((lift - 0.2) * 1.5 + vel * 0.12, 0, 1) };
    } else if (!jumpArmed && lift < 0.09) {
      jumpArmed = true;
    }
    // 일어서거나 자리를 옮기면 기준 높이를 새로 잡는다
    const off = Math.abs(lift) > 0.18 || !sameDistance;
    offSince = off ? offSince ?? t : null;
    let rate = 0;
    if (offSince !== null && t - offSince > 1.2) rate = 5;
    else if (Math.abs(vel) < 0.5) rate = lift < 0 ? 2.5 : lift < 0.12 ? 1.2 : 0.1;
    const k = Math.min(1, dt * rate);
    base.sh += (midY - base.sh) * k;
    base.nose += (noseY - base.nose) * k;
    base.scale += (scale - base.scale) * k;
    if (hipY!==null) base.hipY += (hipY-base.hipY)*k;
    if (footY!==null) base.footY += (footY-base.footY)*k;

    const turnRate = lastYaw===null ? 0 : (out.yaw-lastYaw)/dt;
    lastYaw = out.yaw;
    for (const [name, s, e, w] of [['left', L_SH, L_EL, L_WR], ['right', R_SH, R_EL, R_WR]]) {
      const hand = hands[name];
      const sh = P[s], el = P[e], wr = P[w];
      const elSeen = seen(s) && seen(e);
      const wrSeen = seen(s) && seen(w);
      if (elSeen || wrSeen) out.armVisible=true;

      if (elSeen && W[s] && W[e]) {
        // 게임 좌표: x 거울, y 위쪽, z 음수가 앞(상대 쪽)
        const dir = (a,b) => [a.x-b.x,a.y-b.y,(b.z-a.z)*.88];
        // Take the on-screen angle from the picture, so the character's arm lines
        // up with what the player sees; only the depth comes from the 3D estimate.
        const seenDir = (i,j) => {
          const d = dir(W[i],W[j]), x = X(P[j])-X(P[i]), y = P[i].y-P[j].y;
          const flat = Math.hypot(x,y), size = Math.hypot(d[0],d[1]);
          return flat<.02 ? d : [x/flat*size,y/flat*size,d[2]];
        };
        const upper = seenDir(s,e);
        const fore = wrSeen && W[w] ? seenDir(e,w) : null;
        const tips = [w+2,w+4,w+6].filter(i=>P[i]?.v>.48 && W[i]);
        let grip = null;
        if (fore && tips.length>=2) {
          grip = [0,0,0];
          for (const i of tips) dir(W[w],W[i]).forEach((v,j)=>grip[j]+=v/tips.length);
          if (Math.hypot(...grip)<.025) grip = null;
        }
        // Extrapolate only the most recent movement, bounded to 32ms and 4cm.
        const predict = (v,prev) => !v || !prev ? v : v.map((x,j)=>{
          const delta = x-prev[j];
          return x+clamp(delta*clamp(latency/1000,0,.032)/dt, -.04,.04)*clamp(Math.abs(delta)/.025,0,1);
        });
        out.arms[name] = {upper:predict(upper,hand.upper),fore:predict(fore,hand.fore),grip};
        hand.upper = upper;
        hand.fore = fore;
        out.arms[name].raised = wrSeen && wr.y<sh.y;
        hand.seenAt = t;
        hand.pose = out.arms[name];
      } else if (elSeen || wrSeen) {
        // The elbow may leave the frame during a wide single-handed swing.
        const dir = (a,b)=>[X(b)-X(a),a.y-b.y,-.33*scale];
        const upper=dir(sh,elSeen?el:wr);
        out.arms[name]={upper,fore:elSeen && wrSeen?dir(el,wr):upper,raised:wrSeen && wr.y<sh.y};
        hand.upper=hand.fore=null;
      } else if (t-hand.seenAt<.105) out.arms[name] = hand.pose;
      else hand.upper = hand.fore = null;

      // 손목이 화면 밖이면 팔꿈치 움직임으로 대신 본다
      const tip = wrSeen ? wr : elSeen ? el : null;
      if (!tip) {
        hand.hist = [];
        hand.peak = 0;
        continue;
      }
      const tipIndex = wrSeen ? w : e;
      const gain = wrSeen ? 1 : 1.5;
      const z = W[tipIndex] && W[s] ? ((W[tipIndex].z - W[s].z) / 0.38) * 0.45 : 0;
      const now = { t, x: ((X(tip) - X(sh)) / scale) * gain, y: ((tip.y - sh.y) / scale) * gain, z: z * gain, wrist: wrSeen };
      if (hand.hist.length && (hand.hist.at(-1).wrist !== wrSeen || t-hand.hist.at(-1).t>.24)) {
        hand.hist = [];
        hand.peak = 0;
      }
      hand.hist.push(now);
      while (hand.hist.length > 2 && t - hand.hist[1].t >= 0.11) hand.hist.shift();
      if (hand.hist.length < 2) continue;
      const from = hand.hist[0];
      const dist = Math.hypot(now.x - from.x, now.y - from.y, now.z - from.z);
      const speed = dist / Math.max(1 / 60, t - from.t);
      // Shoulder widths per second. Keep the peak briefly, since the racket often
      // contacts the tabletop just after the wrist starts slowing down.
      // A racket whips faster than the windowed average: add how fast the wrist is
      // still accelerating, how fast the shoulders turn and how long the lever is.
      const prev = hand.hist.at(-2);
      const instant = Math.hypot(now.x-prev.x,now.y-prev.y,now.z-prev.z)/Math.max(1/60,now.t-prev.t);
      hand.accel = (hand.accel||0)*.5 + .5*(instant-(prev.instant??instant))/dt;
      now.instant = instant;
      const reach = Math.hypot(X(tip)-X(sh),tip.y-sh.y)/scale;
      hand.reach = Math.max(reach,(hand.reach||0)*Math.exp(-dt*.3));
      const moving = clamp((speed-1.5)/2,0,1);
      const whip = moving*(clamp(hand.accel*.03,0,2) + clamp(Math.abs(turnRate)*.45,0,1.5));
      const lever = .9+.15*clamp(reach/Math.max(.1,hand.reach),0,1);
      const power = Math.min(14,speed*lever+whip);
      hand.peak = Math.max(power,(hand.peak||0)*Math.exp(-dt*6));
      if (out.arms[name]) out.arms[name].speed=hand.peak;
      const planar = Math.hypot(now.x-from.x,now.y-from.y);
      const jumping = !jumpArmed || Math.abs(vel)>1;
      const forward = from.z-now.z;
      if (hand.armed && speed > 2.3 && dist > .27 && (!jumping || planar>.37 || forward>.35)) {
        hand.armed = false;
        hand.firedAt = t;
        const dx=(now.x-from.x)/dist, up=(from.y-now.y)/dist, drive=(from.z-now.z)/dist;
        const grip = out.arms[name]?.grip;
        const wrist = grip ? grip[0]/Math.hypot(...grip) : 0;
        const aim=clamp(.58*dx+.14*wrist-.4*out.yaw-.13*out.hipTurn-.08*out.headTurn,-1,1);
        out.swings.push({hand:name,speed:hand.peak,power:clamp((hand.peak-2.8)/5,0,1),aim,up,drive,
          overhead:Math.min(from.y,now.y)<-.2,backhand:now.x*(name==='left'?-1:1)<-.25});
      } else if (!hand.armed && (speed < 1.5 || t - hand.firedAt > 0.35)) {
        hand.armed = true;
      }
    }
    if (out.swings.length===2 && out.swings.every(s=>s.up>.85 && s.drive<.2)) out.swings=[];
    return out;
  }

  return { update, recalibrate: reset };
}
