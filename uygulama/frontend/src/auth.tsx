// Giriş kapısı: ilk kurulum (yönetici şifresi), oturum açma, iki adımlı doğrulama ve zorunlu şifre değişikliği.
import { useState, type FormEvent, type ReactNode } from 'react';
import type { Me } from '../../shared/contracts.ts';
import * as api from './api.ts';
import { Mark, Icon, v } from './ui.tsx';
import { NetworkPanel } from './network.tsx';

export type Gate = 'setup' | 'login' | 'mfa' | 'password' | 'network';

/** Şifre kuralı (sunucuyla aynı): 10+ karakter, harf ve rakam. */
export function passwordHint(p: string): string | null {
  if (p.length < 10) return 'En az 10 karakter.';
  if (!/\p{L}/u.test(p) || !/\d/.test(p)) return 'En az bir harf ve bir rakam.';
  return null;
}
export function strength(p: string): number {
  let s = 0;
  if (p.length >= 10) s++; if (p.length >= 14) s++;
  if (/[a-zçğıöşü]/.test(p) && /[A-ZÇĞİÖŞÜ]/.test(p)) s++;
  if (/\d/.test(p)) s++; if (/[^\p{L}\d]/u.test(p)) s++;
  return Math.min(4, s);
}
export function Strength({ value }: { value: string }) {
  const s = value ? strength(value) : 0, label = ['Çok zayıf', 'Zayıf', 'Orta', 'İyi', 'Güçlü'][s]!;
  return <div className="strength" aria-live="polite"><span>{[0, 1, 2, 3].map((i) => <i key={i} className={i < s ? 'on s' + s : ''} />)}</span><em>{value ? label : ''}</em></div>;
}

export function Shell({ title, lead, children, onTheme, dark, wide, step }: { title: ReactNode; lead: string; children: ReactNode; onTheme: () => void; dark: boolean; wide?: boolean; step?: number }) {
  return <main className="auth">
    <button type="button" className="auth-theme" onClick={onTheme} aria-label={dark ? 'Açık temaya geç' : 'Koyu temaya geç'}>
      <Icon name={dark ? 'Sun' : 'Moon'} size={18} color={dark ? '#f6dda0' : v('ink')} />
    </button>
    <div className="auth-glow" aria-hidden="true" />
    <section className={'auth-card' + (wide ? ' wide' : '')}>
      <div className="auth-brand"><Mark size={38} /><span>izvelum</span>{step && <ol className="auth-steps" aria-label={`Kurulum adımı ${step} / 3`}>{[1, 2, 3].map((n) => <li key={n} className={n < step ? 'done' : n === step ? 'on' : ''} />)}</ol>}</div>
      <h1>{title}</h1>
      <p className="auth-lead">{lead}</p>
      {children}
    </section>
    <p className="auth-foot">Yerel çalışır · Harici telemetri yok · Pilot sürüm</p>
  </main>;
}

export function AuthGate({ gate, me, done, onTheme, dark }: { gate: Gate; me: Me | null; done: (me: Me | null, next?: Gate) => void; onTheme: () => void; dark: boolean }) {
  const [f, setF] = useState({ token: '', name: '', user: '', pass: '', pass2: '', current: '', code: '' });
  const [tokenOk, setTokenOk] = useState(false);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try { await fn(); } catch (error) { setMsg((error as Error).message); } finally { setBusy(false); }
  };
  const field = (id: keyof typeof f, label: string, type = 'text', extra: Record<string, unknown> = {}) =>
    <label className="auth-field"><span>{label}</span><input id={'auth-' + id} type={type} value={f[id]} onChange={set(id)} required {...extra} /></label>;
  const shell = { onTheme, dark };

  if (gate === 'network') return <Shell {...shell} wide step={3} title={<>Ağ ve <i>sertifika</i></>} lead="İzvelum'un hangi adreste ve portta hizmet vereceğini seç, kök sertifikayı indir. Bunları daha sonra hesap menüsündeki Ağ ve sertifika bölümünden de değiştirebilirsin.">
    <NetworkPanel setup onSkip={() => done(me)} />
  </Shell>;

  if (gate === 'setup' && !tokenOk) return <Shell {...shell} step={1} title={<>İlk <i>kurulum</i></>} lead="Sunucu ilk açıldığında tek kullanımlık bir kurulum şifresi üretti. Bu şifreyi sunucu konsolunda ya da data/kurulum-sifresi.txt dosyasında bulursun.">
    <form onSubmit={(e) => run(e, async () => { await api.setupCheck(f.token.trim()); setTokenOk(true); })}>
      {field('token', 'Kurulum şifresi', 'text', { autoComplete: 'off', spellCheck: false, autoFocus: true, maxLength: 64, className: 'mono' })}
      <p className="auth-note">Şifre ilk yönetici hesabı oluşturulunca geçersiz olur ve dosyası silinir. Sunucuyu kurulum bitmeden yeniden başlatırsan yeni bir şifre üretilir.</p>
      <p className="auth-msg" role="alert">{msg}</p>
      <button type="submit" className="auth-go" disabled={busy || !f.token.trim()}>{busy ? 'Kontrol ediliyor…' : 'Devam et'}<Icon name="ArrowRight" size={18} color="currentColor" /></button>
    </form>
  </Shell>;

  if (gate === 'setup') return <Shell {...shell} step={2} title={<>Yönetici <i>hesabı</i></>} lead="Kurulum şifresi doğrulandı. Şimdi İzvelum'u yönetecek hesabı ve kalıcı şifresini belirle. Bu hesap kullanıcı ekler, cihazları gruplar ve alarm kurallarını belirler.">
    <form onSubmit={(e) => run(e, async () => {
      const hint = passwordHint(f.pass); if (hint) throw new Error('Şifre: ' + hint);
      if (f.pass !== f.pass2) throw new Error('Şifreler aynı değil.');
      done((await api.setup({ setupToken: f.token.trim(), username: f.user.trim(), displayName: f.name.trim(), password: f.pass })).account, 'network');
    })}>
      {field('name', 'Ad soyad', 'text', { autoComplete: 'name', maxLength: 64, autoFocus: true })}
      {field('user', 'Kullanıcı adı', 'text', { autoComplete: 'username', minLength: 3, maxLength: 32, pattern: '[A-Za-z0-9._\\-]{3,32}', title: 'Harf, rakam, nokta, tire ve alt çizgi' })}
      {field('pass', 'Yeni yönetici şifresi', 'password', { autoComplete: 'new-password', minLength: 10, maxLength: 128 })}
      <Strength value={f.pass} />
      {field('pass2', 'Şifre tekrar', 'password', { autoComplete: 'new-password', maxLength: 128 })}
      <p className="auth-note">En az 10 karakter, bir harf ve bir rakam. Şifre yalnızca özetlenmiş (scrypt) olarak saklanır.</p>
      <p className="auth-msg" role="alert">{msg}</p>
      <button type="submit" className="auth-go" disabled={busy}>{busy ? 'Hazırlanıyor…' : 'Hesabı oluştur'}<Icon name="ArrowRight" size={18} color="currentColor" /></button>
      <button type="button" className="auth-link" onClick={() => { setTokenOk(false); setMsg(''); }}>Kurulum şifresine dön</button>
    </form>
  </Shell>;

  if (gate === 'mfa') return <Shell {...shell} title={<>Doğrulama <i>kodu</i></>} lead="Kimlik doğrulama uygulamandaki (Google Authenticator vb.) 6 haneli kodu gir.">
    <form onSubmit={(e) => run(e, async () => done((await api.verifyMfa(f.code)).account))}>
      <label className="auth-field"><span>Kod</span>
        <input className="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} value={f.code} autoFocus required
          onChange={(e) => setF({ ...f, code: e.target.value.replace(/[^\d ]/g, '') })} /></label>
      <p className="auth-msg" role="alert">{msg}</p>
      <button type="submit" className="auth-go" disabled={busy}>{busy ? 'Doğrulanıyor…' : 'Doğrula'}<Icon name="ShieldCheck" size={18} color="currentColor" /></button>
      <button type="button" className="auth-link" onClick={() => { void api.logout().catch(() => undefined); done(null, 'login'); }}>Başka hesapla giriş yap</button>
    </form>
  </Shell>;

  if (gate === 'password') return <Shell {...shell} title={<>Yeni <i>şifre</i></>} lead={`${me?.displayName ?? 'Hesabın'} için yönetici geçici bir şifre belirledi. Devam etmeden önce kendi şifreni oluştur.`}>
    <form onSubmit={(e) => run(e, async () => {
      const hint = passwordHint(f.pass); if (hint) throw new Error('Şifre: ' + hint);
      if (f.pass !== f.pass2) throw new Error('Şifreler aynı değil.');
      done(await api.changePassword(f.current, f.pass));
    })}>
      {field('current', 'Geçici şifre', 'password', { autoComplete: 'current-password', autoFocus: true })}
      {field('pass', 'Yeni şifre', 'password', { autoComplete: 'new-password', minLength: 10, maxLength: 128 })}
      <Strength value={f.pass} />
      {field('pass2', 'Yeni şifre tekrar', 'password', { autoComplete: 'new-password' })}
      <p className="auth-msg" role="alert">{msg}</p>
      <button type="submit" className="auth-go" disabled={busy}>{busy ? 'Kaydediliyor…' : 'Şifreyi kaydet'}<Icon name="KeyRound" size={18} color="currentColor" /></button>
      <button type="button" className="auth-link" onClick={() => { void api.logout().catch(() => undefined); done(null, 'login'); }}>Çıkış yap</button>
    </form>
  </Shell>;

  return <Shell {...shell} title={<>Oturum <i>aç</i></>} lead="Ağın ritmini izlemek için hesabınla giriş yap.">
    <form onSubmit={(e) => run(e, async () => {
      const r = await api.login(f.user.trim(), f.pass);
      if (r.mfaRequired) done(null, 'mfa'); else done(r.account ?? null);
    })}>
      {field('user', 'Kullanıcı adı', 'text', { autoComplete: 'username', autoFocus: true, maxLength: 64 })}
      {field('pass', 'Şifre', 'password', { autoComplete: 'current-password', maxLength: 128 })}
      <p className="auth-msg" role="alert">{msg}</p>
      <button type="submit" className="auth-go" disabled={busy}>{busy ? 'Giriş yapılıyor…' : 'Giriş yap'}<Icon name="ArrowRight" size={18} color="currentColor" /></button>
      <p className="auth-note">Şifreni unuttuysan yöneticin geçici bir şifre tanımlayabilir.</p>
    </form>
  </Shell>;
}
