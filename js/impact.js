import response from './response.js';

const clip = (x, hi) => Math.max(0,Math.min(x,hi));
const mix = (a,b,t) => a+(b-a)*t;

// The contact patch on the strings and the lever arm on the table both matter.
export function impactResponse(offset, edge) {
  const x=10*clip(offset,1), i=Math.min(9,Math.floor(x));
  const sample=values=>mix(values[i],values[i+1],x-i);
  const kick=sample(response.kick);
  return {
    impulse: kick,
    pace: (1-.09*clip(edge,1)**2)*mix(1,kick/response.kick[0],.32),
    twist: sample(response.twist),
  };
}

// Bilinear interpolation: ratio of normal to horizontal impact speed vs.
// ratio of rolling to horizontal speed. Negative roll denotes backspin.
export function surfaceResponse(horizontal,vertical,roll) {
  const slope=clip(10*vertical/Math.max(.01,horizontal)-2,6);
  const spin=clip((roll+.75)*4,8);
  const row=Math.min(5,Math.floor(slope)), col=Math.min(7,Math.floor(spin));
  const i=row*9+col;
  const sample=values=>mix(
    mix(values[i],values[i+1],spin-col),
    mix(values[i+9],values[i+10],spin-col),slope-row);
  return {friction:sample(response.transfer), restitution:sample(response.bounce)};
}
