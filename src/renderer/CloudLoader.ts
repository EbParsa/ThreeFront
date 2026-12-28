import * as THREE from "three";

export const LIVE_CLOUD_URL =
  "https://clouds.matteason.co.uk/images/2048x1024/clouds-alpha.png";
export const STATIC_CLOUD_URL = "./assets/earth/2k_earth_clouds.jpg";

export interface LoadedCloudMap {
  texture: THREE.Texture;
  isLiveAlpha: boolean;
  source: "live" | "static";
}

function loadTextureWithTimeout(
  url: string,
  timeoutMs: number,
): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timeout loading ${url}`));
      }
    }, timeoutMs);

    loader.load(
      url,
      (tex) => {
        if (settled) {
          tex.dispose();
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = 4;
        resolve(tex);
      },
      undefined,
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(`Failed loading ${url}`));
      },
    );
  });
}

/**
 * Attempts to load near real-time satellite clouds (EUMETSAT via matteason/live-cloud-maps),
 * falling back seamlessly to the self-hosted Solar System Scope cloud texture on error/timeout.
 */
export async function loadCloudTexture(
  preferLive = true,
): Promise<LoadedCloudMap> {
  if (preferLive) {
    try {
      const tex = await loadTextureWithTimeout(LIVE_CLOUD_URL, 7000);
      return { texture: tex, isLiveAlpha: true, source: "live" };
    } catch {
      // Fall back quietly to bundled static cloud texture
    }
  }
  const tex = await loadTextureWithTimeout(STATIC_CLOUD_URL, 10000);
  return { texture: tex, isLiveAlpha: false, source: "static" };
}
