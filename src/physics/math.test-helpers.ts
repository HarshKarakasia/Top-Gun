import { DEG_TO_RAD, quatFromHeadingPitchRoll, quatRotateVec3, vec3Length, type Quat } from './math';

export { DEG_TO_RAD, quatFromHeadingPitchRoll, quatRotateVec3, vec3Length };

export function quatLengthCheck(q: Quat): number {
  return Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
}
