import {Vector3,MathUtils} from '../vendor/three.module.min.js';
const {clamp} = MathUtils;
import {impactResponse,surfaceResponse} from './impact.js?v=6';
export const FLOOR = .9;

// Exact constant-acceleration segments. The lateral acceleration models sidespin.
function segment(from, v, gravity, curve, time) {
  const to = new Vector3(from.x + time*(v.x+.5*curve*time), FLOOR, from.z+v.z*time);
  return {from,to,v,gravity,curve,time};
}

export function at(flight,t,position,velocity) {
  const first = flight.segments[0];
  const index = t >= first.time ? 1 : 0;
  const s = flight.segments[index];
  const u = clamp(index ? t-first.time : t,0,s.time);
  position.copy(s.from).addScaledVector(s.v,u);
  position.x += .5*s.curve*u*u;
  position.y -= .5*s.gravity*u*u;
  velocity.copy(s.v);
  velocity.x += s.curve*u;
  velocity.y -= s.gravity*u;
  return index;
}

// dir = +1 towards the near baseline, -1 towards the far baseline.
export function flight(from,dir,speed,vx,loft,spin,smash,depth,arc=smash?2.75:3.65,roll=0) {
  const travel = Math.max(.18,(depth-dir*from.z)/speed);
  // Set the midpoint rise independently of pace, so a softer shot on the
  // longer court doesn't bounce above both players' reach.
  const gravity = 8*arc/(travel*travel);
  const vy = (FLOOR-from.y)/travel + gravity*travel*.5 + loft;
  const impactSpeed = Math.sqrt(vy*vy+2*gravity*Math.max(0,from.y-FLOOR));
  const time = Math.max(.01,(vy+impactSpeed)/gravity);
  const first = segment(from.clone(),new Vector3(vx,vy,dir*speed),gravity,spin,time);
  const surface = surfaceResponse(speed,impactSpeed,roll);
  const rebound = new Vector3((vx+time*spin)*surface.friction,
    impactSpeed*surface.restitution*(smash?.8:1),dir*speed*surface.friction);
  const second = segment(first.to,rebound,gravity,spin*.5,2*rebound.y/gravity);
  return {segments:[first,second],total:time+second.time,bounced:0,dir,surface};
}

// Normal restitution in the moving racket's frame, with attenuated tangential
// impulse. Keep the longitudinal speed playable for the oversized spinning table.
export function technique(stroke,airborne,speed) {
  if (airborne || (stroke.overhead && stroke.up<-.32 && stroke.power>.52)) return '스매시';
  if (stroke.up>.77 && stroke.power<.65) return '로브';
  if (stroke.up>.38) return '톱스핀';
  if (stroke.up<-.38) return '슬라이스';
  if ((speed>8 || stroke.drive>.55) && stroke.power>.7) return stroke.aim==null?'스매시':'스트라이크';
  return stroke.backhand?'백핸드':'포핸드';
}

export function strike(from,incident,bat,batSpeed,hit,dir,smash,control={}) {
  const normal = new Vector3(0,0,-1).transformDirection(bat.matrixWorld);
  const center = bat.children[2].getWorldPosition(new Vector3());
  const offset = hit.assisted ? new Vector3() : hit.clone().sub(center);
  const swing = batSpeed.clone().clampLength(0,19);
  const relative = incident.clone().sub(swing);
  const approach = Math.max(0,-relative.dot(normal));
  // Off-centre contact loses pace to table rotation and racket-string give.
  const response = impactResponse(hit.tableOffset??0,offset.length()/.36);
  const reflected = incident.clone().addScaledVector(normal,response.impulse*approach);
  const drive = clamp(swing.z*dir,0,16);
  const {kind,aim,assist=.77} = control;
  const top = kind==='톱스핀', slice = kind==='슬라이스', lob = kind==='로브';
  const strength = clamp(((control.armSpeed??5)-2.8)/9,0,1);
  const speed = response.pace*(dir>0 ? (control.pace??16)+drive*.11 :
    (smash?30:lob?13:slice?15:top?18:kind==='스트라이크'?21:16) +
    strength*(lob?5:smash?14:11) + drive*.17 + swing.length()*.07);
  const vx = .33*reflected.x + .17*swing.x + offset.x*2;
  const loft = clamp(.06*reflected.y+.09*swing.y+normal.y*1.3+offset.y,-2.1,2.1);
  const spin = clamp((swing.x*.12+offset.x*3)*dir,-2.6,2.6);
  const depth = control.depth ?? (smash?10.4:lob?11.7:slice?7.1:top?9.6:kind==='스트라이크'?10.6:7.5);
  const arc = lob?5.2:slice?3.35:top?3.8:smash?2.75:3.6;
  const path = flight(from,dir,speed,vx,loft*(aim==null?.73:.48),spin,smash,depth,arc,
    top?.5:slice?-.6:0);
  path.twist = response.twist*Math.sign(offset.x*dir);
  const [first,second] = path.segments;
  // Blend the unassisted impact with a landing target, preserving continuous
  // velocity at the bounce except for surface friction and spin transfer.
  if (Number.isFinite(aim)) {
    first.v.x += (aim-first.to.x)*assist/first.time;
    first.to.x = from.x+first.time*(first.v.x+.5*spin*first.time);
    const {friction} = path.surface;
    second.v.x = (first.v.x+spin*first.time)*friction;
    second.v.z = first.v.z*friction;
    second.v.y *= slice?.76:top?1.15:1;
    second.time = 2*second.v.y/second.gravity;
    second.to.copy(second.from).addScaledVector(second.v,second.time);
    second.to.y = FLOOR;
    second.to.x += .5*second.curve*second.time**2;
    path.total = first.time+second.time;
  }
  return path;
}

export function intercept(path,z) {
  const [first,second] = path.segments;
  const s = (z-first.to.z)*path.dir>0 ? second : first;
  const t = clamp((z-s.from.z)/s.v.z,0,s.time);
  return {x:s.from.x+t*(s.v.x+.5*s.curve*t),time:t+(s===second?first.time:0)};
}
