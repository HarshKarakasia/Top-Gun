export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function vec3Clone(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3LengthSq(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

export function vec3Length(v: Vec3): number {
  return Math.sqrt(vec3LengthSq(v));
}

export function vec3Normalize(v: Vec3): Vec3 {
  const len = vec3Length(v);
  if (len < 1e-8) return { x: 0, y: 0, z: 0 };
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (len < 1e-8) return quatIdentity();
  const inv = 1 / len;
  return { x: q.x * inv, y: q.y * inv, z: q.z * inv, w: q.w * inv };
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatConjugate(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const n = vec3Normalize(axis);
  return {
    x: n.x * s,
    y: n.y * s,
    z: n.z * s,
    w: Math.cos(half),
  };
}

/**
 * Create orientation from aviation heading (0° = North/-Z, 90° = East/+X),
 * pitch (+ = nose up), and roll (+ = right wing down).
 * Applies yaw (Y) -> pitch (X) -> roll (-Z) in intrinsic order.
 */
export function quatFromHeadingPitchRoll(
  headingDeg: number,
  pitchDeg: number,
  rollDeg: number,
): Quat {
  const qYaw = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, -headingDeg * DEG_TO_RAD);
  const qPitch = quatFromAxisAngle({ x: 1, y: 0, z: 0 }, pitchDeg * DEG_TO_RAD);
  const qRoll = quatFromAxisAngle({ x: 0, y: 0, z: 1 }, -rollDeg * DEG_TO_RAD);
  return quatNormalize(quatMultiply(quatMultiply(qYaw, qPitch), qRoll));
}

export function quatRotateVec3(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

export function quatInverseRotateVec3(q: Quat, v: Vec3): Vec3 {
  return quatRotateVec3(quatConjugate(q), v);
}

/**
 * Integrate orientation using local angular velocity (rad/s):
 * omega.x = pitch rate (+ = nose up)
 * omega.y = yaw rate (+ = nose left)
 * omega.z = roll rate (+ = roll left / right wing up)
 */
export function integrateOrientation(q: Quat, localOmega: Vec3, dt: number): Quat {
  const speed = vec3Length(localOmega);
  if (speed < 1e-8 || dt === 0) return q;
  const dq = quatFromAxisAngle(localOmega, speed * dt);
  return quatNormalize(quatMultiply(q, dq));
}

export function expApproach(current: number, target: number, rate: number, dt: number): number {
  const alpha = 1 - Math.exp(-rate * dt);
  return current + (target - current) * alpha;
}

export function normalizeHeadingDeg(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}
