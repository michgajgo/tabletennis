// 카메라 관절 좌표 → 몸 위치, 점프, 양팔 자세, 스윙. 화면과 무관한 순수 계산.
const NOSE = 0, L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16;
const USED = [NOSE, L_SH, R_SH, L_EL, R_EL, L_WR, R_WR];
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
  let filters, lastT, scale, base, centerSum, centerN, center, jumpArmed, offSince, liftHist, hands;

  function reset() {
    filters = new Map();
    lastT = null;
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

  function update(lm, world, tMs, aspect) {
    const t = tMs / 1000;
    const dt = lastT === null ? 1 / 30 : clamp(t - lastT, 1 / 120, 0.2);
    // 인식이 오래 끊기면 이전 움직임과 이어 계산하지 않는다
    if (lastT !== null && t - lastT > 0.5) {
      filters.clear();
      liftHist = [];
      hands.left.hist = [];
      hands.right.hist = [];
    }
    lastT = t;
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
      const vis = p.visibility ?? 1;
      P[i] = {
        x: smooth(`x${i}`, p.x, dt, 1.7, 12),
        y: smooth(`y${i}`, p.y, dt, 1.7, 12),
        v: vis,
      };
      const w = world?.[i];
      if (w) {
        W[i] = {
          x: smooth(`wx${i}`, w.x, dt, 1.4, 6),
          y: smooth(`wy${i}`, w.y, dt, 1.4, 6),
          z: smooth(`wz${i}`, w.z, dt, 0.8, 3),
        };
      }
    }
    out.points = P;
    const ls = P[L_SH], rs = P[R_SH];
    if (!ls || !rs || ls.v < 0.5 || rs.v < 0.5) {
      out.hint = '어깨가 보이게 조금 뒤로 가 주세요';
      return out;
    }
    out.visible = true;

    // 거울처럼 뒤집고, 가로세로 비율을 맞춘 좌표
    const X = (p) => (1 - p.x) * aspect;
    const midX = 1 - (ls.x + rs.x) / 2;
    const midY = (ls.y + rs.y) / 2;
    const width = Math.max(0.08, Math.hypot(X(ls) - X(rs), ls.y - rs.y));
    scale = scale === null ? width : scale + (width - scale) * Math.min(1, dt * (width > scale ? 4 : 0.8));
    const noseSeen = P[NOSE] && P[NOSE].v > 0.5;
    const noseY = noseSeen ? P[NOSE].y : midY - scale * 0.55;

    if (centerN < 20) {
      centerSum += midX;
      centerN++;
      center = clamp(centerSum / centerN, 0.35, 0.65);
    }
    out.bodyX = clamp((midX - center) / 0.22, -1, 1);

    // 점프: 어깨와 머리가 함께 빠르게 올라갈 때만 (팔만 들면 머리는 안 올라간다)
    if (!base) base = { sh: midY, nose: noseY, scale };
    const lift = (base.sh - midY) / scale;
    const noseLift = (base.nose - noseY) / scale;
    liftHist.push({ t, lift });
    while (liftHist.length > 2 && t - liftHist[0].t > 0.14) liftHist.shift();
    const span = t - liftHist[0].t;
    const vel = span > 0 ? (lift - liftHist[0].lift) / span : 0;
    out.lift = lift;
    const sameDistance = Math.abs(scale / base.scale - 1) < 0.2;
    if (jumpArmed && sameDistance && lift > 0.2 && noseLift > 0.15 && vel > 0.9) {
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

    for (const [name, s, e, w] of [['left', L_SH, L_EL, L_WR], ['right', R_SH, R_EL, R_WR]]) {
      const hand = hands[name];
      const sh = P[s], el = P[e], wr = P[w];
      const elSeen = el && el.v > 0.5;
      const wrSeen = wr && wr.v > 0.5;

      if (elSeen && W[s] && W[e]) {
        // 게임 좌표: x 거울, y 위쪽, z 음수가 앞(상대 쪽)
        const dir = (a, b) => [a.x - b.x, a.y - b.y, (b.z - a.z) * 0.7];
        out.arms[name] = {
          upper: dir(W[s], W[e]),
          fore: wrSeen && W[w] ? dir(W[e], W[w]) : null,
        };
      }

      // 손목이 화면 밖이면 팔꿈치 움직임으로 대신 본다
      const tip = wrSeen ? wr : elSeen ? el : null;
      if (!tip) {
        hand.hist = [];
        continue;
      }
      const tipIndex = wrSeen ? w : e;
      const gain = wrSeen ? 1 : 1.5;
      const z = W[tipIndex] && W[s] ? ((W[tipIndex].z - W[s].z) / 0.38) * 0.45 : 0;
      const now = { t, x: ((X(tip) - X(sh)) / scale) * gain, y: ((tip.y - sh.y) / scale) * gain, z: z * gain, wrist: wrSeen };
      if (hand.hist.length && hand.hist[hand.hist.length - 1].wrist !== wrSeen) hand.hist = [];
      hand.hist.push(now);
      while (hand.hist.length > 2 && t - hand.hist[1].t >= 0.11) hand.hist.shift();
      if (hand.hist.length < 2) continue;
      const from = hand.hist[0];
      const dist = Math.hypot(now.x - from.x, now.y - from.y, now.z - from.z);
      const speed = dist / Math.max(1 / 60, t - from.t);
      if (hand.armed && speed > 2.8 && dist > 0.33) {
        hand.armed = false;
        hand.firedAt = t;
        out.swings.push({ hand: name, power: clamp((speed - 2.8) / 5, 0, 1), overhead: now.y < -0.2 });
      } else if (!hand.armed && (speed < 1.5 || t - hand.firedAt > 0.45)) {
        hand.armed = true;
      }
    }
    return out;
  }

  return { update, recalibrate: reset };
}
