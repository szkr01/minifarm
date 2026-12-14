import { createMiniFarm, type MiniFarmInstance } from './engine';
import {
  TIME_PRESETS,
  parseTimeInput,
  type MiniFarmOptions,
  type TimeInput,
  type TimePreset,
} from './types';

export {
  createMiniFarm,
  parseTimeInput,
  TIME_PRESETS,
  type MiniFarmInstance,
  type MiniFarmOptions,
  type TimeInput,
  type TimePreset,
};

const DEFAULT_STYLE_ID = 'minifarm-default-styles';

function ensureDefaultStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(DEFAULT_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DEFAULT_STYLE_ID;
  style.textContent = [
    'mini-farm {',
    '  display: block;',
    '  width: 320px;',
    '  max-width: 100%;',
    '  aspect-ratio: 1 / 1;',
    '  position: relative;',
    '  overflow: hidden;',
    '  user-select: none;',
    '  -webkit-user-select: none;',
    '}',
    'mini-farm > canvas {',
    '  display: block;',
    '  width: 100%;',
    '  height: 100%;',
    '  touch-action: none;',
    '}',
  ].join('\n');
  (document.head ?? document.documentElement).appendChild(style);
}

function normalizeCssLength(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d+(\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed;
}

/**
 * Drop-in `<mini-farm>` Web Component:
 *   <script type="module" src="https://szkr01.github.io/minifarm/minifarm.js"></script>
 *   <mini-farm size="360" time="day"></mini-farm>
 */
export class MiniFarmElement extends HTMLElement {
  public static readonly observedAttributes = ['time', 'sound', 'size', 'rounded'] as const;

  private instance: MiniFarmInstance | null = null;
  private disposed = false;

  public get farm(): MiniFarmInstance | null {
    return this.instance;
  }

  public setTime(time: TimeInput): void {
    this.instance?.setTime(time);
  }

  public setSound(enabled: boolean): void {
    this.instance?.setSound(enabled);
  }

  public resetCamera(): void {
    this.instance?.resetCamera();
  }

  private applyLayoutAttributes(): void {
    const size = normalizeCssLength(this.getAttribute('size'));
    if (size) {
      this.style.width = size;
      this.style.height = size;
    }
    const rounded = normalizeCssLength(this.getAttribute('rounded'));
    if (rounded) {
      this.style.borderRadius = rounded;
    }
  }

  public connectedCallback(): void {
    ensureDefaultStyles();
    this.applyLayoutAttributes();
    this.disposed = false;

    const timeAttr = this.getAttribute('time');
    const cycleAttr = this.getAttribute('cycle');
    const soundAttr = this.getAttribute('sound');
    const assetBaseAttr = this.getAttribute('asset-base');

    const cycleNum = cycleAttr !== null && cycleAttr.trim() !== '' ? Number(cycleAttr) : undefined;
    const opts: MiniFarmOptions = {
      initialTime: timeAttr !== null ? parseTimeInput(timeAttr, 0.22) : undefined,
      cycleDuration: cycleNum !== undefined && Number.isFinite(cycleNum) ? cycleNum : undefined,
      sound: soundAttr !== null ? soundAttr.trim().toLowerCase() !== 'false' : undefined,
      assetBase: assetBaseAttr ?? undefined,
    };

    void createMiniFarm(this, opts).then((inst) => {
      if (this.disposed || !this.isConnected) {
        inst.destroy();
        return;
      }
      this.instance = inst;
      this.dispatchEvent(new CustomEvent('ready', { detail: { farm: inst } }));
    });
  }

  public attributeChangedCallback(name: string, _oldVal: string | null, newVal: string | null): void {
    if (name === 'size' || name === 'rounded') {
      this.applyLayoutAttributes();
      return;
    }
    if (!this.instance) return;
    if (name === 'time' && newVal !== null) {
      this.instance.setTime(parseTimeInput(newVal, 0.22));
    } else if (name === 'sound') {
      this.instance.setSound(newVal === null || newVal.trim().toLowerCase() !== 'false');
    }
  }

  public disconnectedCallback(): void {
    this.disposed = true;
    this.instance?.destroy();
    this.instance = null;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('mini-farm')) {
  customElements.define('mini-farm', MiniFarmElement);
}

declare global {
  interface Window {
    MiniFarm?: {
      mount: typeof createMiniFarm;
      instance?: MiniFarmInstance;
    };
  }
}

if (typeof window !== 'undefined') {
  window.MiniFarm = {
    mount: createMiniFarm,
  };
}

// Auto-mount standalone square demo when `#minifarm-root` is present in index.html
if (typeof document !== 'undefined') {
  const root = document.getElementById('minifarm-root');
  if (root) {
    const params = new URLSearchParams(window.location.search);
    const initialTimeParam = params.get('time');
    const cycleParam = params.get('cycle');
    const soundParam = params.get('sound');

    const cycleParsed = cycleParam !== null && cycleParam.trim() !== '' ? Number(cycleParam) : undefined;
    const opts: MiniFarmOptions = {
      initialTime: initialTimeParam !== null ? parseTimeInput(initialTimeParam, 0.22) : 0.22,
      cycleDuration: cycleParsed !== undefined && Number.isFinite(cycleParsed) ? cycleParsed : 165,
      sound: soundParam !== null ? soundParam.trim().toLowerCase() !== 'false' : true,
    };

    void createMiniFarm(root, opts).then((inst) => {
      if (window.MiniFarm) {
        window.MiniFarm.instance = inst;
      }
    });
  }
}
