import * as THREE from "three";
import { loadCloudTexture } from "./CloudLoader";
import { tileToUv, uvToSpherePoint } from "./geoMath";
import type { TerritoryTexture } from "./TerritoryTexture";

export const EARTH_RADIUS = 1.65;
const UP_VEC = new THREE.Vector3(0, 1, 0);

const EARTH_VERT = /* glsl */ `
out vec2 vUv;
out vec3 vWorldPos;
out vec3 vWorldNormal;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const EARTH_FRAG = /* glsl */ `
precision highp float;
precision highp usampler2D;

uniform sampler2D uDayMap;
uniform sampler2D uNightMap;
uniform sampler2D uSpecularMap;
uniform sampler2D uNormalMap;
uniform usampler2D uTileState;
uniform sampler2D uPalette;
uniform ivec2 uMapSize;
uniform int uHasTerritory;
uniform int uSelfSmallID;
uniform int uHoverSmallID;
uniform vec3 uSunDir;
uniform float uDayNightEnabled;
uniform float uTime;

in vec2 vUv;
in vec3 vWorldPos;
in vec3 vWorldNormal;

out vec4 fragColor;

uint ownerAtCoord(ivec2 c) {
  int wx = c.x % uMapSize.x;
  if (wx < 0) wx += uMapSize.x;
  int cy = clamp(c.y, 0, uMapSize.y - 1);
  return texelFetch(uTileState, ivec2(wx, cy), 0).r & 0x0FFFu;
}

vec3 srgbToLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Subtle normal perturbation in screen-space tangent frame for terrain relief
  vec3 nSample = texture(uNormalMap, vUv).xyz * 2.0 - 1.0;
  vec3 dpdx = dFdx(vWorldPos);
  vec3 dpdy = dFdy(vWorldPos);
  vec2 duvdx = dFdx(vUv);
  vec2 duvdy = dFdy(vUv);
  vec3 T = dpdx * duvdy.y - dpdy * duvdx.y;
  float tLen = length(T);
  if (tLen > 1e-6) {
    T /= tLen;
    vec3 B = normalize(cross(N, T));
    N = normalize(N + (T * nSample.x + B * nSample.y) * 0.24);
  }

  vec3 dayCol = texture(uDayMap, vUv).rgb;
  vec3 nightCol = texture(uNightMap, vUv).rgb;
  float specMask = texture(uSpecularMap, vUv).r; // ~1 ocean, ~0 land

  float ndl = dot(N, L);
  // Day lighting with balanced exposure so sunlit deserts stay crisp & dark side stays legible
  float diffuseDay = max(ndl, 0.0);
  float lightFactor = mix(1.0, smoothstep(-0.18, 0.28, ndl), uDayNightEnabled);
  float litLevel = mix(0.24, 0.86, lightFactor) + diffuseDay * mix(0.14, 0.28, uDayNightEnabled);

  // Subtle ocean specular highlight
  vec3 H = normalize(L + V);
  float specPow = mix(18.0, 56.0, specMask);
  float spec = pow(max(dot(N, H), 0.0), specPow) * specMask * mix(0.24, 0.45, lightFactor);
  vec3 sunTint = vec3(1.0, 0.96, 0.9);
  vec3 color = dayCol * litLevel + sunTint * spec * 0.42;

  // Warm city lights on the night hemisphere
  float nightMask = (1.0 - smoothstep(-0.22, 0.14, ndl)) * uDayNightEnabled;
  color += nightCol * nightMask * vec3(1.15, 0.92, 0.65) * 1.45;

  // Slight twilight warm horizon scatter near the solar terminator
  float twilight = exp(-abs(ndl) * 9.0) * uDayNightEnabled;
  color = mix(color, color + vec3(0.12, 0.055, 0.02), twilight * 0.5);

  // Subtle blue Fresnel rim scatter
  float fresnel = pow(1.0 - max(dot(normalize(vWorldNormal), V), 0.0), 3.2);
  color += vec3(0.16, 0.42, 0.88) * fresnel * mix(0.32, 0.55, lightFactor);

  // Zero-copy R16UI Territory Overlay (fill + crisp wrapped border detection)
  if (uHasTerritory == 1) {
    float uWrapped = fract(vUv.x);
    float vClamped = clamp(vUv.y, 0.0, 0.999999);
    ivec2 coord = ivec2(
      int(uWrapped * float(uMapSize.x)),
      int((1.0 - vClamped) * float(uMapSize.y))
    );
    uint raw = texelFetch(uTileState, coord, 0).r;
    uint owner = raw & 0x0FFFu;
    bool isFallout = (raw & 0x2000u) != 0u;
    bool isDefenseBonus = (raw & 0x4000u) != 0u;

    if (owner > 0u) {
      vec3 rawPal = texelFetch(uPalette, ivec2(int(owner), 0), 0).rgb;
      vec3 pCol = srgbToLinear(rawPal);
      bool isBorder =
        ownerAtCoord(coord + ivec2(1, 0)) != owner ||
        ownerAtCoord(coord + ivec2(-1, 0)) != owner ||
        ownerAtCoord(coord + ivec2(0, 1)) != owner ||
        ownerAtCoord(coord + ivec2(0, -1)) != owner;

      bool isInnerFringe = !isBorder && (
        ownerAtCoord(coord + ivec2(2, 0)) != owner ||
        ownerAtCoord(coord + ivec2(-2, 0)) != owner ||
        ownerAtCoord(coord + ivec2(0, 2)) != owner ||
        ownerAtCoord(coord + ivec2(0, -2)) != owner
      );

      bool isSelf = int(owner) == uSelfSmallID;
      bool isHover = int(owner) == uHoverSmallID && uHoverSmallID > 0;

      // Preserve underlying mountains/relief via luminance blend
      float relief = dot(dayCol, vec3(0.299, 0.587, 0.114));
      vec3 shadedFill = pCol * mix(0.68, 1.28, clamp(relief * 1.4, 0.0, 1.0));

      float fillAlpha = isHover ? 0.54 : (isSelf ? 0.44 : 0.36);
      // Keep borders legible even on the dark side of the planet
      float borderAlpha = isBorder ? (isSelf ? 0.98 : 0.92) : (isInnerFringe ? 0.62 : fillAlpha);
      vec3 borderCol = isBorder ? mix(pCol, vec3(1.0), isSelf ? 0.42 : 0.28) : shadedFill;

      // Boost ownership clarity slightly at night
      float nightBoost = mix(1.0, 1.18, nightMask);
      color = mix(color, borderCol * nightBoost, clamp(borderAlpha, 0.0, 1.0));

      // Subtle fortified cross-hatch / steel-blue tint for Defense Post bonus (bit 14)
      if (isDefenseBonus && !isBorder) {
        float hatch = step(0.84, fract((float(coord.x) + float(coord.y)) * 0.25));
        color = mix(color, mix(pCol, vec3(0.82, 0.92, 1.0), 0.55), hatch * 0.34);
      }
    }

    // Irradiated nuclear fallout tint directly from bit 13 of R16UI tileState
    if (isFallout) {
      float pulse = 0.85 + 0.15 * sin(uTime * 2.2 + vUv.x * 40.0 + vUv.y * 25.0);
      vec3 falloutCol = mix(vec3(0.18, 0.22, 0.08), vec3(0.58, 0.68, 0.12), pulse);
      color = mix(color, falloutCol, 0.56);
    }
  }

  fragColor = vec4(color, 1.0);
}
`;

const CLOUD_VERT = /* glsl */ `
out vec2 vUv;
out vec3 vWorldNormal;

void main() {
  vUv = uv;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uCloudMap;
uniform int uIsLiveAlpha;
uniform vec3 uSunDir;
uniform float uDayNightEnabled;
uniform float uOpacity;

in vec2 vUv;
in vec3 vWorldNormal;
out vec4 fragColor;

void main() {
  vec4 sampleCol = texture(uCloudMap, vUv);
  float alpha = uIsLiveAlpha == 1
    ? sampleCol.a
    : dot(sampleCol.rgb, vec3(0.299, 0.587, 0.114));
  alpha = smoothstep(0.16, 0.85, alpha) * uOpacity;
  if (alpha < 0.01) discard;

  float ndl = dot(normalize(vWorldNormal), normalize(uSunDir));
  float lightFactor = mix(1.0, smoothstep(-0.22, 0.32, ndl), uDayNightEnabled);
  vec3 col = mix(vec3(0.14, 0.18, 0.26), vec3(0.95, 0.97, 1.0), lightFactor);
  fragColor = vec4(col, alpha);
}
`;

const ATMOS_VERT = /* glsl */ `
out vec3 vNormal;
out vec3 vWorldPos;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ATMOS_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform float uDayNightEnabled;

in vec3 vNormal;
in vec3 vWorldPos;
out vec4 fragColor;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  // BackSide halo: smooth soft falloff with no hard outer edge
  float edge = clamp(0.62 - dot(N, -V), 0.0, 1.0);
  float intensity = pow(edge, 4.2) * 1.15;
  float sunAlign = mix(1.0, smoothstep(-0.4, 0.5, dot(-N, normalize(uSunDir))), uDayNightEnabled * 0.65);
  vec3 glow = mix(vec3(0.08, 0.24, 0.58), vec3(0.28, 0.62, 1.0), sunAlign);
  fragColor = vec4(glow, clamp(intensity, 0.0, 0.85));
}
`;

export class EarthGlobe {
  public readonly group = new THREE.Group();
  public readonly surfaceMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  public readonly cloudMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  public readonly atmosMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly previewRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly tmpPreviewPos = new THREE.Vector3();

  public cloudSource: "live" | "static" | "loading" = "loading";
  private texturesToDispose: THREE.Texture[] = [];
  private sunDir = new THREE.Vector3(1.0, 0.25, 0.8).normalize();
  private dummyStateTex: THREE.DataTexture;
  private dummyPaletteTex: THREE.DataTexture;

  constructor(showClouds = true, showDayNight = true) {
    const loader = new THREE.TextureLoader();

    const loadTex = (url: string, isSRGB: boolean): THREE.Texture => {
      const t = loader.load(url);
      t.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = 4;
      this.texturesToDispose.push(t);
      return t;
    };

    const dayMap = loadTex("./assets/earth/2k_earth_daymap.jpg", true);
    const nightMap = loadTex("./assets/earth/2k_earth_nightmap.jpg", true);
    const specMap = loadTex("./assets/earth/earth_specular_2k.jpg", false);
    const normalMap = loadTex("./assets/earth/earth_normal_2k.jpg", false);

    // 1x1 dummy R16UI texture until map_ready arrives
    this.dummyStateTex = new THREE.DataTexture(
      new Uint16Array(1),
      1,
      1,
      THREE.RedIntegerFormat,
      THREE.UnsignedShortType,
    );
    this.dummyStateTex.internalFormat = "R16UI";
    this.dummyStateTex.minFilter = THREE.NearestFilter;
    this.dummyStateTex.magFilter = THREE.NearestFilter;
    this.dummyStateTex.needsUpdate = true;

    this.dummyPaletteTex = new THREE.DataTexture(
      new Uint8Array(4),
      1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.dummyPaletteTex.needsUpdate = true;

    const surfaceGeo = new THREE.SphereGeometry(EARTH_RADIUS, 128, 96);
    const surfaceMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: EARTH_VERT,
      fragmentShader: EARTH_FRAG,
      uniforms: {
        uDayMap: { value: dayMap },
        uNightMap: { value: nightMap },
        uSpecularMap: { value: specMap },
        uNormalMap: { value: normalMap },
        uTileState: { value: this.dummyStateTex },
        uPalette: { value: this.dummyPaletteTex },
        uMapSize: { value: new THREE.Vector2(1, 1) },
        uHasTerritory: { value: 0 },
        uSelfSmallID: { value: 0 },
        uHoverSmallID: { value: 0 },
        uSunDir: { value: this.sunDir.clone() },
        uDayNightEnabled: { value: showDayNight ? 1.0 : 0.0 },
        uTime: { value: 0.0 },
      },
    });
    this.surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
    this.surfaceMesh.name = "EarthSurface";
    this.group.add(this.surfaceMesh);

    // Cloud shell
    const cloudGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.009, 96, 72);
    const cloudMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uCloudMap: { value: this.dummyPaletteTex },
        uIsLiveAlpha: { value: 0 },
        uSunDir: { value: this.sunDir.clone() },
        uDayNightEnabled: { value: showDayNight ? 1.0 : 0.0 },
        uOpacity: { value: 0.42 },
      },
    });
    this.cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    this.cloudMesh.visible = showClouds;
    this.cloudMesh.name = "EarthClouds";
    this.group.add(this.cloudMesh);

    // Atmosphere halo
    const atmosGeo = new THREE.SphereGeometry(EARTH_RADIUS * 1.065, 64, 48);
    const atmosMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: ATMOS_VERT,
      fragmentShader: ATMOS_FRAG,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: this.sunDir.clone() },
        uDayNightEnabled: { value: showDayNight ? 1.0 : 0.0 },
      },
    });
    this.atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    this.atmosMesh.name = "EarthAtmosphere";
    this.group.add(this.atmosMesh);

    // Nuke blast-radius / SAM coverage preview ring
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 48);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf87171,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.previewRing = new THREE.Mesh(ringGeo, ringMat);
    this.previewRing.visible = false;
    this.previewRing.name = "PreviewRing";
    this.group.add(this.previewRing);
  }

  public setPreviewRing(
    tileRef: number | null,
    radiusTiles: number,
    colorHex: number,
    mapWidth: number,
    mapHeight: number,
  ): void {
    if (tileRef === null || radiusTiles <= 0 || mapWidth <= 0) {
      this.previewRing.visible = false;
      return;
    }
    const x = tileRef % mapWidth;
    const y = (tileRef / mapWidth) | 0;
    const { u, v } = tileToUv(x, y, mapWidth, mapHeight);
    uvToSpherePoint(u, v, 1, this.tmpPreviewPos).normalize();
    // Convert equirectangular tile radius to approximate 3D chord radius on globe
    const worldRadius = Math.max(0.025, (radiusTiles / mapWidth) * Math.PI * 2 * EARTH_RADIUS);
    this.previewRing.position.copy(this.tmpPreviewPos).multiplyScalar(EARTH_RADIUS * 1.007);
    this.previewRing.quaternion.setFromUnitVectors(UP_VEC, this.tmpPreviewPos);
    this.previewRing.scale.setScalar(worldRadius);
    this.previewRing.material.color.setHex(colorHex);
    this.previewRing.visible = true;
  }

  public async initClouds(preferLive: boolean): Promise<"live" | "static"> {
    try {
      const loaded = await loadCloudTexture(preferLive);
      this.texturesToDispose.push(loaded.texture);
      this.cloudMesh.material.uniforms.uCloudMap.value = loaded.texture;
      this.cloudMesh.material.uniforms.uIsLiveAlpha.value = loaded.isLiveAlpha ? 1 : 0;
      this.cloudSource = loaded.source;
      return loaded.source;
    } catch {
      this.cloudSource = "static";
      return "static";
    }
  }

  public bindTerritoryTexture(tex: TerritoryTexture): void {
    const u = this.surfaceMesh.material.uniforms;
    u.uTileState.value = tex.stateTexture;
    u.uPalette.value = tex.paletteTexture;
    u.uMapSize.value.set(tex.width, tex.height);
    u.uHasTerritory.value = 1;
  }

  public setSelfSmallID(smallID: number): void {
    this.surfaceMesh.material.uniforms.uSelfSmallID.value = smallID;
  }

  public setHoverSmallID(smallID: number): void {
    this.surfaceMesh.material.uniforms.uHoverSmallID.value = smallID;
  }

  public setShowClouds(show: boolean): void {
    this.cloudMesh.visible = show;
  }

  public setShowDayNight(show: boolean): void {
    const v = show ? 1.0 : 0.0;
    this.surfaceMesh.material.uniforms.uDayNightEnabled.value = v;
    this.cloudMesh.material.uniforms.uDayNightEnabled.value = v;
    this.atmosMesh.material.uniforms.uDayNightEnabled.value = v;
  }

  public update(deltaSec: number, sunAngleRad: number): void {
    this.cloudMesh.rotation.y += deltaSec * 0.008;
    this.sunDir.set(Math.cos(sunAngleRad), 0.24, Math.sin(sunAngleRad)).normalize();
    this.surfaceMesh.material.uniforms.uSunDir.value.copy(this.sunDir);
    this.surfaceMesh.material.uniforms.uTime.value += deltaSec;
    this.cloudMesh.material.uniforms.uSunDir.value.copy(this.sunDir);
    this.atmosMesh.material.uniforms.uSunDir.value.copy(this.sunDir);
  }

  public dispose(): void {
    this.surfaceMesh.geometry.dispose();
    this.surfaceMesh.material.dispose();
    this.cloudMesh.geometry.dispose();
    this.cloudMesh.material.dispose();
    this.atmosMesh.geometry.dispose();
    this.atmosMesh.material.dispose();
    this.previewRing.geometry.dispose();
    this.previewRing.material.dispose();
    this.dummyStateTex.dispose();
    this.dummyPaletteTex.dispose();
    for (const t of this.texturesToDispose) t.dispose();
    this.texturesToDispose = [];
  }
}
