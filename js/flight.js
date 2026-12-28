import {Vector3,MathUtils} from '../vendor/three.module.min.js';
const {clamp} = MathUtils;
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
export function flight(from,dir,speed,vx,loft,spin,smash,depth) {
  // Compress the same lob into a shorter flight for the arcade smash.
  const gravity = smash ? 41*(speed/29)**2 : 26;
  const travel = Math.max(.18,(depth-dir*from.z)/speed);
  const vy = (FLOOR-from.y)/travel + gravity*travel*.5 + loft;
  const impactSpeed = Math.sqrt(vy*vy+2*gravity*Math.max(0,from.y-FLOOR));
  const time = Math.max(.01,(vy+impactSpeed)/gravity);
  const first = segment(from.clone(),new Vector3(vx,vy,dir*speed),gravity,spin,time);
  const rebound = new Vector3((vx+time*spin)*.82,impactSpeed*(smash?.44:.56),dir*speed*.82);
  const second = segment(first.to,rebound,gravity,spin*.5,2*rebound.y/gravity);
  return {segments:[first,second],total:time+second.time,bounced:0,dir};
}

// Normal restitution in the moving racket's frame, with attenuated tangential
// impulse. Keep the longitudinal speed playable for the oversized spinning table.
export function strike(from,incident,bat,batSpeed,hit,dir,smash) {
  const normal = new Vector3(0,0,-1).transformDirection(bat.matrixWorld);
  const center = bat.children[2].getWorldPosition(new Vector3());
  const offset = hit.clone().sub(center);
  const swing = batSpeed.clone().clampLength(0,19);
  const relative = incident.clone().sub(swing);
  const approach = Math.max(0,-relative.dot(normal));
  const reflected = incident.clone().addScaledVector(normal,1.78*approach);
  const drive = clamp(swing.z*dir,0,16);
  const speed = (smash ? 38 : dir>0 ? 14.5 : 17.5) + drive*.37;
  const vx = .33*reflected.x + .17*swing.x + offset.x*2;
  const loft = clamp(.06*reflected.y+.09*swing.y+normal.y*1.3+offset.y,-2.1,2.1);
  const spin = clamp((swing.x*.12+offset.x*3)*dir,-2.6,2.6);
  return flight(from,dir,speed,vx,loft,spin,smash,smash?8.6:6.2);
}

export function intercept(path,z) {
  const [first,second] = path.segments;
  const s = (z-first.to.z)*path.dir>0 ? second : first;
  const t = clamp((z-s.from.z)/s.v.z,0,s.time);
  return {x:s.from.x+t*(s.v.x+.5*s.curve*t),time:t+(s===second?first.time:0)};
}
