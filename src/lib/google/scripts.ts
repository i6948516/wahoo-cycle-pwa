declare global {
  interface Window {
    google?: any;
    gapi?: any;
  }
}

function waitFor(predicate: () => boolean, timeoutMs: number, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error(message));
      setTimeout(tick, 50);
    };
    tick();
  });
}

function loadScript(src: string, loaderId: string): Promise<void> {
  const existing = document.querySelector<HTMLScriptElement>(`script[data-loader="${loaderId}"]`);
  if (existing) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.loader = loaderId;
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () => reject(new Error(`Не удалось загрузить ${src}`)));
    document.head.appendChild(script);
  });
}

export function isGisReady(): boolean {
  return Boolean(window.google?.accounts?.oauth2);
}

let gisPromise: Promise<void> | null = null;
let gapiPromise: Promise<void> | null = null;
let pickerPromise: Promise<void> | null = null;

export function loadGis(): Promise<void> {
  if (isGisReady()) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = loadScript('https://accounts.google.com/gsi/client', 'google-gis').then(() =>
      waitFor(isGisReady, 8000, 'Google Identity Services не инициализировался.'),
    );
  }
  return gisPromise;
}

export function preloadGis(): void {
  void loadGis().catch(() => {
    // Ошибка загрузки проявится при попытке войти.
  });
}

function loadGapi(): Promise<void> {
  if (window.gapi) return Promise.resolve();
  if (!gapiPromise) {
    gapiPromise = loadScript('https://apis.google.com/js/api.js', 'google-api').then(() =>
      waitFor(() => Boolean(window.gapi), 8000, 'Google API loader не загрузился.'),
    );
  }
  return gapiPromise;
}

export async function loadPickerApi(): Promise<void> {
  if (window.google?.picker) return;
  if (pickerPromise) return pickerPromise;

  pickerPromise = (async () => {
    await loadGapi();
    await new Promise<void>((resolve, reject) => {
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Google Picker не загрузился.')),
      });
    });
    await waitFor(() => Boolean(window.google?.picker), 8000, 'Google Picker не инициализировался.');
  })();

  return pickerPromise;
}
