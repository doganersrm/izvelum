import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { bumpFontEpoch } from './engine/motion.ts';
import './styles.css';

// Canvas metinleri yazı tipi hazır olmadan çizilirse yedek yazı tipine düşer. Önce beş yüzü yükle.
const FACES = ['400 16px "DM Sans"', '700 16px "DM Sans"', '400 16px "DM Mono"', '400 16px "Fraunces"', 'italic 400 16px "Fraunces"'];
async function fontsReady(): Promise<void> {
  if (!document.fonts?.load) return;
  const all = Promise.all(FACES.map((f) => document.fonts.load(f)));
  await Promise.race([all, new Promise((done) => setTimeout(done, 2500))]);
  // Geç yüklenirse grafikler yeniden çizilir.
  all.then(() => bumpFontEpoch()).catch(() => undefined);
  document.fonts.addEventListener?.('loadingdone', () => bumpFontEpoch());
}
void fontsReady().finally(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
});
