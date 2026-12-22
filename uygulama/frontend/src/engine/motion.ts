// Tek ve paylaşılan requestAnimationFrame döngüsü. Abone sayısı sıfıra inince durur; StrictMode'un
// çift bağlama/çözme döngüsü ikinci bir döngü yaratamaz çünkü döngü kimliği modül düzeyinde tutulur.
type Tick = (now: number, sec: number) => void;

const subscribers = new Set<Tick>();
let frameId = 0, last = 0, sec = 0, motionOn = true, fontEpoch = 0;
let frames = 0, fpsWindowStart = 0, fps = 0, loopsStarted = 0, workMs = 0;

function loop(now: number): void {
  frameId = 0;
  // Sekme arka plandaysa ya da uzun bir duraklama olduysa zaman sıçramasın.
  const span = last ? Math.min(now - last, 120) : 0;
  last = now;
  // Saat sarılmaz: sarılırsa bütün ışıklar aynı anda başa atlar. Çift duyarlıklı sayı aylarca kaymadan sayar.
  if (motionOn) sec += span / 1000;
  frames++;
  if (now - fpsWindowStart >= 1000) { fps = (frames * 1000) / (now - fpsWindowStart); frames = 0; fpsWindowStart = now; }
  const t0 = performance.now();
  for (const tick of subscribers) {
    try { tick(now, sec); } catch (error) { console.error('Grafik çizilemedi.', error); }
  }
  workMs = workMs * 0.9 + (performance.now() - t0) * 0.1;
  if (subscribers.size) frameId = requestAnimationFrame(loop);
  else last = 0;
}

export function subscribe(tick: Tick): () => void {
  subscribers.add(tick);
  if (!frameId) { loopsStarted++; fpsWindowStart = performance.now(); frames = 0; frameId = requestAnimationFrame(loop); }
  return () => {
    subscribers.delete(tick);
    if (!subscribers.size && frameId) { cancelAnimationFrame(frameId); frameId = 0; last = 0; }
  };
}
export function setMotion(on: boolean): void { motionOn = on; }
export const motionEnabled = (): boolean => motionOn;
export const currentFontEpoch = (): number => fontEpoch;
export function bumpFontEpoch(): void { fontEpoch++; }

// Görsel doğrulama için salt okunur tanılama bilgisi.
declare global { interface Window { __izvelumMotion?: () => { fps: number; subscribers: number; running: boolean; loopsStarted: number; workMs: number; sec: number; motionOn: boolean } } }
if (typeof window !== 'undefined') {
  window.__izvelumMotion = () => ({ fps: Math.round(fps * 10) / 10, subscribers: subscribers.size, running: frameId !== 0, loopsStarted, workMs: Math.round(workMs * 100) / 100, sec, motionOn });
}
