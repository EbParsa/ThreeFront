import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EARTH_RADIUS, EarthGlobe } from "./EarthGlobe";

function createStarfield(): THREE.Points {
  const count = 2400;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const u = Math.random();
    const v = Math.random();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    const r = 42 + Math.random() * 28;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const tint = 0.72 + Math.random() * 0.28;
    const warm = Math.random() > 0.85;
    colors[i * 3] = warm ? tint : tint * 0.88;
    colors[i * 3 + 1] = warm ? tint * 0.92 : tint * 0.94;
    colors[i * 3 + 2] = warm ? tint * 0.78 : tint;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
    depthWrite: false,
  });
  return new THREE.Points(geo, mat);
}

/**
 * Owns WebGL2 renderer, camera, OrbitControls, starfield, THREE.Timer loop,
 * and EarthGlobe lifecycle.
 */
export class EarthScene {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;
  public readonly globe: EarthGlobe;

  private readonly stars: THREE.Points;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly timer = new THREE.Timer();
  private sunAngle = 0.75;
  private frameCallback: ((dt: number) => void) | null = null;
  private disposed = false;

  private readonly onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  constructor(
    canvas: HTMLCanvasElement,
    showClouds: boolean,
    showDayNight: boolean,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04070f);

    this.camera = new THREE.PerspectiveCamera(
      42,
      window.innerWidth / window.innerHeight,
      0.08,
      140,
    );
    // Start facing Europe / Africa / Middle East
    this.camera.position.set(2.4, 2.0, 3.6);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = EARTH_RADIUS * 1.07;
    this.controls.maxDistance = EARTH_RADIUS * 5.2;
    this.controls.rotateSpeed = 0.58;
    this.controls.zoomSpeed = 0.85;

    this.stars = createStarfield();
    this.scene.add(this.stars);

    // Subtle PBR lighting for close-up procedural 3D structures & ships
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.15);
    this.scene.add(this.hemiLight);
    this.sunLight = new THREE.DirectionalLight(0xfff7ed, 2.1);
    this.sunLight.position.set(Math.cos(this.sunAngle) * 8, 2.0, Math.sin(this.sunAngle) * 8);
    this.scene.add(this.sunLight);

    this.globe = new EarthGlobe(showClouds, showDayNight);
    this.scene.add(this.globe.group);

    this.timer.connect(document);
    window.addEventListener("resize", this.onResize);
  }

  public onFrame(cb: (dt: number) => void): void {
    this.frameCallback = cb;
  }

  public resetCamera(): void {
    this.camera.position.set(2.4, 2.0, 3.6);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  public focusLatLon(lat: number, lon: number, dist = EARTH_RADIUS * 2.5): void {
    const phi = ((lon + 180) / 360) * Math.PI * 2;
    const theta = ((90 - lat) / 180) * Math.PI;
    this.camera.position.set(
      -Math.cos(phi) * Math.sin(theta) * dist,
      Math.cos(theta) * dist,
      Math.sin(phi) * Math.sin(theta) * dist,
    );
    this.controls.update();
  }

  public start(): void {
    this.renderer.setAnimationLoop(() => {
      if (this.disposed) return;
      this.timer.update();
      const dt = Math.min(this.timer.getDelta(), 0.1);
      // Gentle real-time terminator drift
      this.sunAngle += dt * 0.015;
      this.sunLight.position.set(Math.cos(this.sunAngle) * 8, 2.0, Math.sin(this.sunAngle) * 8);
      this.globe.update(dt, this.sunAngle);
      this.controls.update();
      this.frameCallback?.(dt);
      this.renderer.render(this.scene, this.camera);
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener("resize", this.onResize);
    this.timer.dispose();
    this.controls.dispose();
    this.globe.dispose();
    this.stars.geometry.dispose();
    (this.stars.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
