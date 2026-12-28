import * as THREE from "three";

/**
 * Single source of truth converting between equirectangular UV / tile coordinates
 * and Three.js SphereGeometry 3D coordinates.
 *
 * Matches Three.js SphereGeometry default parameterization:
 *   phi   = u * 2*PI  (u=0 -> -180° lon, u=0.5 -> 0° lon, u=1 -> +180° lon)
 *   theta = (1 - v) * PI  (v=1 -> +90° North Pole, v=0 -> -90° South Pole)
 *   x = -cos(phi) * sin(theta)
 *   y =  cos(theta)
 *   z =  sin(phi) * sin(theta)
 */
export function uvToLatLon(u: number, v: number): { lat: number; lon: number } {
  const lon = u * 360 - 180;
  const lat = v * 180 - 90;
  return { lat, lon };
}

export function latLonToUv(lat: number, lon: number): { u: number; v: number } {
  const u = ((((lon + 180) % 360) + 360) % 360) / 360;
  const v = Math.max(0, Math.min(1, (lat + 90) / 180));
  return { u, v };
}

export function uvToSpherePoint(
  u: number,
  v: number,
  radius: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const phi = u * Math.PI * 2;
  const theta = (1 - v) * Math.PI;
  const sinTheta = Math.sin(theta);
  return out.set(
    -Math.cos(phi) * sinTheta * radius,
    Math.cos(theta) * radius,
    Math.sin(phi) * sinTheta * radius,
  );
}

export function latLonToSpherePoint(
  lat: number,
  lon: number,
  radius: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const { u, v } = latLonToUv(lat, lon);
  return uvToSpherePoint(u, v, radius, out);
}

export function uvToTile(
  u: number,
  v: number,
  width: number,
  height: number,
): { x: number; y: number; tileRef: number } {
  const wrappedU = ((u % 1) + 1) % 1;
  const clampedV = Math.max(0, Math.min(1 - 1e-7, v));
  const x = Math.min(width - 1, Math.floor(wrappedU * width));
  // v=1 is North Pole (row 0), v=0 is South Pole (row height - 1)
  const y = Math.min(height - 1, Math.floor((1 - clampedV) * height));
  return { x, y, tileRef: y * width + x };
}

export function tileToUv(
  x: number,
  y: number,
  width: number,
  height: number,
): { u: number; v: number } {
  const u = (x + 0.5) / width;
  const v = 1 - (y + 0.5) / height;
  return { u, v };
}
