let cachedDefaultBase: string | null = null;

/**
 * Resolves the base URL for `textures/` and `sounds/`.
 * When loaded as `<script type="module" src="https://.../minifarm.js">`,
 * `import.meta.url` points to `minifarm.js`, so assets resolve automatically
 * relative to the hosted library URL even when embedded on another domain.
 */
export function resolveAssetBase(explicitBase?: string): string {
  if (explicitBase && explicitBase.trim().length > 0) {
    const trimmed = explicitBase.trim();
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
  }
  if (!cachedDefaultBase) {
    if (import.meta.env.DEV) {
      cachedDefaultBase = import.meta.env.BASE_URL;
    } else {
      try {
        let baseUrl = new URL(/* @vite-ignore */ './', import.meta.url);
        if (baseUrl.pathname.endsWith('/assets/')) {
          baseUrl = new URL('../', baseUrl);
        }
        cachedDefaultBase = baseUrl.href;
      } catch {
        cachedDefaultBase = import.meta.env.BASE_URL;
      }
    }
  }
  return cachedDefaultBase;
}

export function assetUrl(base: string, relativePath: string): string {
  return `${base}${relativePath.replace(/^\/+/, '')}`;
}
