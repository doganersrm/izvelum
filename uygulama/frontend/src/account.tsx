// Hesap menüsü (DS) ve ayar pencereleri: profil, güvenlik/2FA, kullanıcılar, cihaz grupları, alarm kuralları, bildirimler.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AccountSummary, AlertKind, AlertParams, AlertRule, DeviceGroup, Me, Notice, Role, Severity } from '../../shared/contracts.ts';
import * as api from './api.ts';
import { Help, Icon, v } from './ui.tsx';
import { passwordHint, Strength } from './auth.tsx';
import { clock, longDate, type Dev } from './model.ts';
import type { Ctx } from './screens/common.tsx';

type SetTitle = (t: string) => void;
const ROLE: Record<Role, string> = { admin: 'Yönetici', analyst: 'Analist' };
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toLocaleUpperCase('tr')).join('') || '?';

export function Avatar({ me, size }: { me: Pick<Me, 'avatar' | 'displayName'>; size: number }) {
  return me.avatar ? <img className="avatar-img" src={me.avatar} alt="" width={size} height={size} />
    : <span className="avatar-ini" style={{ width: size, height: size, fontSize: size * 0.36 }}>{initials(me.displayName)}</span>;
}

function useAsync() {
  const [msg, setMsg] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setMsg(''); setOk('');
    try { const r = await fn(); if (r) setOk(r); } catch (error) { setMsg((error as Error).message); } finally { setBusy(false); }
  };
  const status = <><p className="form-ok" role="status">{ok}</p><p className="form-err" role="alert">{msg}</p></>;
  return { run, busy, status, setMsg };
}
function Item({ icon, text, extra, onClick, tone }: { icon: string; text: string; extra?: ReactNode; onClick: () => void; tone?: 'danger' }) {
  return <button type="button" className={'item menu-item' + (tone ? ' ' + tone : '')} onClick={onClick}>
    <span className="menu-ico"><Icon name={icon} size={18} color="currentColor" /></span><span className="menu-text">{text}</span><span>{extra}</span>
  </button>;
}
export function Back({ onClick, label = 'Geri' }: { onClick: () => void; label?: string }) {
  return <button type="button" className="back-link" onClick={onClick}><Icon name="ArrowLeft" size={16} color="currentColor" />{label}</button>;
}

// --- Menü ---
export function AccountMenu({ ctx }: { ctx: Ctx }) {
  const me = ctx.me, isAdmin = me.role === 'admin';
  return <>
    <div className="acct-head"><Avatar me={me} size={58} /><div><strong>{me.displayName}</strong><span>{`@${me.username} · ${ROLE[me.role]}`}</span></div></div>
    <Item icon="User" text="Profil" extra="Ad, e-posta, fotoğraf" onClick={() => ctx.modal('profile')} />
    <Item icon="ShieldCheck" text="Güvenlik" extra={me.mfaEnabled ? '2FA açık' : '2FA kapalı'} onClick={() => ctx.modal('security')} />
    <Item icon="Bell" text="Bildirimler" extra={ctx.notices.unread ? `${ctx.notices.unread} yeni` : 'Yeni yok'} onClick={() => ctx.modal('notifications')} />
    <Item icon="SlidersHorizontal" text="Alarm kuralları" extra={isAdmin ? 'Düzenle' : 'Görüntüle'} onClick={() => ctx.modal('rules')} />
    <Item icon="Database" text="Kaynaklar" extra="Bağlantı planı" onClick={() => ctx.modal('sources')} />
    {isAdmin && <>
      <p className="menu-sep">Yönetim</p>
      <Item icon="Users" text="Kullanıcılar" extra="Hesaplar ve atamalar" onClick={() => ctx.modal('users')} />
      <Item icon="LayoutGrid" text="Cihaz grupları" extra={`${ctx.model.devices.length} cihaz`} onClick={() => ctx.modal('groups')} />
      <Item icon="Network" text="Ağ ve sertifika" extra={location.host} onClick={() => ctx.modal('network')} />
      <Item icon="Server" text="Ajanlar ve depolama" extra="Kurulum, veri" onClick={() => ctx.modal('agents')} />
    </>}
    <p className="menu-sep" />
    <Item icon="Info" text="İzvelum hakkında" onClick={() => ctx.modal('info')} />
    <Item icon="LogOut" text="Çıkış yap" tone="danger" onClick={ctx.logout} />
  </>;
}

// --- Profil ---
async function toAvatar(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('PNG, JPEG veya WEBP dosyası seç.');
  if (file.size > 8 * 1024 * 1024) throw new Error('Dosya 8 MB’tan küçük olmalı.');
  const bmp = await createImageBitmap(file), side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 160;
  canvas.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 160, 160);
  const webp = canvas.toDataURL('image/webp', 0.86);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.86);
}
export function Profile({ ctx }: { ctx: Ctx }) {
  const me = ctx.me, [name, setName] = useState(me.displayName), [email, setEmail] = useState(me.email ?? ''), [avatar, setAvatar] = useState(me.avatar);
  const { run, busy, status, setMsg } = useAsync();
  return <>
    <Back onClick={() => ctx.modal('account')} />
    <div className="avatar-edit">
      <Avatar me={{ avatar, displayName: name || me.displayName }} size={88} />
      <div className="row-actions">
        <label className="pill-btn"><Icon name="Camera" size={16} color="currentColor" />Fotoğraf seç
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) toAvatar(file).then(setAvatar).catch((er: Error) => setMsg(er.message)); e.target.value = ''; }} /></label>
        {avatar && <button type="button" className="pill-btn ghost" onClick={() => setAvatar(null)}>Kaldır</button>}
      </div>
    </div>
    <label htmlFor="p-name">Görünen ad</label><input id="p-name" maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
    <label htmlFor="p-mail">E-posta (isteğe bağlı)</label><input id="p-mail" type="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} />
    <p className="small">{`Kullanıcı adı: @${me.username} · Rol: ${ROLE[me.role]}`}</p>
    <button type="button" className="commit" disabled={busy} onClick={() => run(async () => { ctx.setMe(await api.updateMe({ displayName: name.trim(), email: email.trim() || null, avatar })); return 'Profil kaydedildi.'; })}>{busy ? 'Kaydediliyor…' : 'Profili kaydet'}</button>
    {status}
  </>;
}

// --- Güvenlik ve 2FA ---
export function Security({ ctx }: { ctx: Ctx }) {
  const me = ctx.me;
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [qr, setQr] = useState<{ secret: string; qr: string } | null>(null), [code, setCode] = useState(''), [off, setOff] = useState('');
  const a = useAsync(), b = useAsync();
  return <>
    <Back onClick={() => ctx.modal('account')} />
    <h3 className="sub">İki adımlı doğrulama<Help text="Hesabını şifreye ek olarak telefonundaki kodla korur. Her hesap için isteğe bağlıdır." /></h3>
    {me.mfaEnabled ? <>
      <p className="badge-ok"><Icon name="ShieldCheck" size={18} color="currentColor" />Açık. Girişte kimlik doğrulama uygulamasındaki kod istenir.</p>
      <label htmlFor="mfa-off">Kapatmak için şifren</label><input id="mfa-off" type="password" autoComplete="current-password" value={off} onChange={(e) => setOff(e.target.value)} />
      <button type="button" className="commit ghost" disabled={b.busy || !off} onClick={() => b.run(async () => { ctx.setMe(await api.mfaDisable(off)); setOff(''); return 'İki adımlı doğrulama kapatıldı.'; })}>2FA’yı kapat</button>
    </> : qr ? <>
      <ol className="steps">
        <li>Telefonunda Google Authenticator, Microsoft Authenticator ya da benzeri bir uygulamayı aç.</li>
        <li>Aşağıdaki QR kodu tara. Tarayamazsan anahtarı elle gir.</li>
        <li>Uygulamanın gösterdiği 6 haneli kodu yaz.</li>
      </ol>
      <div className="qr"><img src={qr.qr} alt="İki adımlı doğrulama için QR kodu" width={184} height={184} /><code>{qr.secret.match(/.{1,4}/g)!.join(' ')}</code></div>
      <label htmlFor="mfa-code">Doğrulama kodu</label>
      <input id="mfa-code" className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))} />
      <button type="button" className="commit" disabled={b.busy || code.replace(/\s/g, '').length !== 6} onClick={() => b.run(async () => { ctx.setMe(await api.mfaEnable(code)); setQr(null); setCode(''); return 'İki adımlı doğrulama açıldı.'; })}>Doğrula ve aç</button>
    </> : <>
      <button type="button" className="commit" disabled={b.busy} onClick={() => b.run(async () => { setQr(await api.mfaSetup()); })}>QR kodu oluştur</button>
    </>}
    {b.status}
    <h3 className="sub">Şifre değiştir</h3>
    <label htmlFor="pw-cur">Mevcut şifre</label><input id="pw-cur" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
    <label htmlFor="pw-new">Yeni şifre</label><input id="pw-new" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
    <Strength value={pw.next} />
    <label htmlFor="pw-again">Yeni şifre tekrar</label><input id="pw-again" type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} />
    <button type="button" className="commit" disabled={a.busy} onClick={() => a.run(async () => {
      const hint = passwordHint(pw.next); if (hint) throw new Error('Şifre: ' + hint);
      if (pw.next !== pw.again) throw new Error('Şifreler aynı değil.');
      ctx.setMe(await api.changePassword(pw.current, pw.next)); setPw({ current: '', next: '', again: '' });
      return 'Şifre değişti. Diğer oturumların kapatıldı.';
    })}>Şifreyi değiştir</button>
    {a.status}
  </>;
}

// --- Cihaz seçici ---
function DevicePicker({ devices, value, onChange }: { devices: Dev[]; value: number[]; onChange: (ids: number[]) => void }) {
  const [q, setQ] = useState(''), chosen = new Set(value);
  const kinds = [...new Set(devices.map((d) => d.kind))], zones = [...new Set(devices.map((d) => d.zone))];
  const norm = (s: string) => s.toLocaleLowerCase('tr');
  const list = devices.filter((d) => norm(`${d.name} ${d.ip} ${d.kind} ${d.zone}`).includes(norm(q.trim())));
  const toggleSet = (ids: number[]) => { const all = ids.every((id) => chosen.has(id)); onChange(all ? value.filter((id) => !ids.includes(id)) : [...new Set([...value, ...ids])]); };
  return <div className="picker">
    <div className="picker-top"><input type="search" placeholder="Cihaz, IP, tür veya grup ara" aria-label="Cihaz ara" value={q} onChange={(e) => setQ(e.target.value)} /><span>{`${value.length} / ${devices.length}`}</span></div>
    <div className="chips" aria-label="Hızlı seçim">
      {[...kinds.map((k) => ['Tür', k] as const), ...zones.map((z) => ['Grup', z] as const)].map(([t, name]) => {
        const ids = devices.filter((d) => (t === 'Tür' ? d.kind : d.zone) === name).map((d) => d.id), on = ids.every((id) => chosen.has(id));
        return <button key={t + name} type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={on} title={`${t}: ${name}`} onClick={() => toggleSet(ids)}>{name}<em>{ids.length}</em></button>;
      })}
      {q && <button type="button" className="chip" onClick={() => toggleSet(list.map((d) => d.id))}>Aramadakiler</button>}
    </div>
    <div className="picker-list">
      {list.map((d) => <label key={d.id} className={'pick' + (chosen.has(d.id) ? ' on' : '')}>
        <input type="checkbox" checked={chosen.has(d.id)} onChange={() => toggleSet([d.id])} />
        <span><b>{d.name}</b><small>{`${d.kind} · ${d.zone}`}</small></span>
      </label>)}
      {!list.length && <p className="small">Eşleşen cihaz yok.</p>}
    </div>
  </div>;
}

// --- Kullanıcılar ---
function tempPassword(): string {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', d = '23456789', r = crypto.getRandomValues(new Uint32Array(14));
  const pick = (s: string, n: number) => s[n % s.length]!;
  return [0, 1, 2, 3].map((i) => pick(a, r[i]!)).join('') + '-' + [4, 5, 6, 7].map((i) => pick(d, r[i]!)).join('') + '-' + [8, 9, 10, 11].map((i) => pick(a, r[i]!)).join('');
}
export function Users({ ctx, setTitle }: { ctx: Ctx; setTitle: SetTitle }) {
  const [list, setList] = useState<AccountSummary[] | null>(null), [grps, setGrps] = useState<DeviceGroup[]>([]);
  const [edit, setEdit] = useState<AccountSummary | 'new' | null>(null), [err, setErr] = useState('');
  const load = () => Promise.all([api.accounts(), api.groups()]).then(([a, g]) => { setList(a); setGrps(g); }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  useEffect(() => setTitle(edit === null ? 'Kullanıcılar' : edit === 'new' ? 'Kullanıcı ekle' : 'Kullanıcıyı düzenle'), [edit, setTitle]);
  if (edit) return <UserForm ctx={ctx} user={edit === 'new' ? null : edit} groups={grps} done={async () => { setEdit(null); await load(); }} />;
  return <>
    <Back onClick={() => ctx.modal('account')} />
    {err && <p className="form-err">{err}</p>}
    {!list && !err && <p className="small">Yükleniyor…</p>}
    {list?.map((u) => <button key={u.id} type="button" className="item user-row" onClick={() => setEdit(u)}>
      <Avatar me={u} size={36} />
      <span className="menu-text"><b>{u.displayName}</b><small>{`@${u.username} · ${ROLE[u.role]}`}</small></span>
      <span className="tags">
        {u.role === 'admin' ? <em>Tüm cihazlar</em> : <em>{`${u.groups.length} grup · ${u.devices.length} cihaz`}</em>}
        {u.mfaEnabled && <em className="ok">2FA</em>}{u.locked && <em className="warn">Kilitli</em>}{!u.active && <em className="warn">Pasif</em>}{u.mustChangePassword && <em>Şifre bekliyor</em>}
      </span>
    </button>)}
    <button type="button" className="commit" onClick={() => setEdit('new')}>+ Kullanıcı ekle</button>
  </>;
}
function UserForm({ ctx, user, groups, done }: { ctx: Ctx; user: AccountSummary | null; groups: DeviceGroup[]; done: () => Promise<void> }) {
  const [f, setF] = useState({ username: user?.username ?? '', displayName: user?.displayName ?? '', email: user?.email ?? '', role: (user?.role ?? 'analyst') as Role, active: user?.active ?? true, password: user ? '' : tempPassword() });
  const [g, setG] = useState<number[]>(user?.groups ?? []), [devs, setDevs] = useState<number[]>(user?.devices ?? []), [confirm, setConfirm] = useState(false);
  const { run, busy, status } = useAsync(), self = user?.id === ctx.me.id;
  const visible = useMemo(() => new Set([...devs, ...groups.filter((x) => g.includes(x.id)).flatMap((x) => x.devices)]).size, [devs, g, groups]);
  const save = () => run(async () => {
    if (f.password && passwordHint(f.password)) throw new Error('Geçici şifre: ' + passwordHint(f.password));
    const body: api.AccountInput = { displayName: f.displayName.trim(), email: f.email.trim() || null, role: f.role, groups: g, devices: devs };
    if (f.password) body.password = f.password;
    if (user) { if (!self) body.active = f.active; await api.updateAccount(user.id, body); }
    else await api.createAccount({ ...body, username: f.username.trim(), password: f.password });
    await done();
  });
  return <>
    <Back onClick={() => void done()} label="Kullanıcılar" />
    <div className="grid2">
      <div><label htmlFor="u-name">Görünen ad</label><input id="u-name" maxLength={64} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></div>
      <div><label htmlFor="u-user">Kullanıcı adı</label><input id="u-user" maxLength={32} value={f.username} disabled={!!user} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
      <div><label htmlFor="u-mail">E-posta</label><input id="u-mail" type="email" maxLength={120} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
      <div><label htmlFor="u-role">Rol</label><select id="u-role" value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value as Role })}><option value="analyst">Analist</option><option value="admin">Yönetici</option></select></div>
    </div>
    <label htmlFor="u-pass">{user ? 'Yeni geçici şifre (boş bırakılırsa değişmez)' : 'Geçici şifre'}<Help text="Kullanıcı ilk girişte bu şifreyi değiştirmek zorundadır. Şifreyi kendisine güvenli bir yoldan ilet." /></label>
    <div className="inline"><input id="u-pass" value={f.password} maxLength={128} autoComplete="off" spellCheck={false} onChange={(e) => setF({ ...f, password: e.target.value })} />
      <button type="button" className="pill-btn" onClick={() => setF({ ...f, password: tempPassword() })}>Üret</button></div>
    {f.role === 'admin' ? <p className="badge-ok"><Icon name="ShieldCheck" size={18} color="currentColor" />Yönetici tüm cihazları görür; atama gerekmez.</p> : <>
      <h3 className="sub">Gruplar</h3>
      {groups.length ? <div className="chips">{groups.map((x) => { const on = g.includes(x.id); return <button key={x.id} type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setG(on ? g.filter((i) => i !== x.id) : [...g, x.id])}>{x.name}<em>{x.devices.length}</em></button>; })}</div>
        : <p className="small">Henüz grup yok. Hesap menüsündeki Cihaz grupları bölümünden oluştur.</p>}
      <h3 className="sub">Tek tek atanan cihazlar</h3>
      <DevicePicker devices={ctx.model.devices} value={devs} onChange={setDevs} />
      <p className="small">{`Bu kullanıcı toplam ${visible} cihaz görecek.`}</p>
    </>}
    {user && !self && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Hesap etkin</label>}
    <button type="button" className="commit" disabled={busy} onClick={save}>{busy ? 'Kaydediliyor…' : user ? 'Değişiklikleri kaydet' : 'Kullanıcıyı oluştur'}</button>
    {user && <div className="row-actions">
      {user.mfaEnabled && <button type="button" className="pill-btn ghost" onClick={() => run(async () => { await api.updateAccount(user.id, { resetMfa: true }); await done(); })}>2FA’yı sıfırla</button>}
      {user.locked && <button type="button" className="pill-btn ghost" onClick={() => run(async () => { await api.updateAccount(user.id, { unlock: true }); await done(); })}>Kilidi aç</button>}
      {!self && <button type="button" className="pill-btn danger" onClick={() => (confirm ? run(async () => { await api.deleteAccount(user.id); await done(); }) : setConfirm(true))}>{confirm ? 'Silmeyi onayla' : 'Kullanıcıyı sil'}</button>}
    </div>}
    {status}
  </>;
}

// --- Cihaz grupları ---
export function Groups({ ctx, setTitle }: { ctx: Ctx; setTitle: SetTitle }) {
  const [list, setList] = useState<DeviceGroup[] | null>(null), [edit, setEdit] = useState<DeviceGroup | 'new' | null>(null), [err, setErr] = useState('');
  useEffect(() => { api.groups().then(setList).catch((e: Error) => setErr(e.message)); }, []);
  useEffect(() => setTitle(edit === null ? 'Cihaz grupları' : edit === 'new' ? 'Grup oluştur' : 'Grubu düzenle'), [edit, setTitle]);
  if (edit) return <GroupForm ctx={ctx} group={edit === 'new' ? null : edit} done={(next) => { if (next) setList(next); setEdit(null); }} />;
  const byId = new Map(ctx.model.devices.map((d) => [d.id, d.name]));
  return <>
    <Back onClick={() => ctx.modal('account')} />
    {err && <p className="form-err">{err}</p>}
    {list?.map((x) => <button key={x.id} type="button" className="item user-row" onClick={() => setEdit(x)}>
      <span className="menu-ico"><Icon name="LayoutGrid" size={18} color="currentColor" /></span>
      <span className="menu-text"><b>{x.name}</b><small>{x.description || x.devices.slice(0, 4).map((id) => byId.get(id)).join(', ') + (x.devices.length > 4 ? '…' : '')}</small></span>
      <span className="tags"><em>{`${x.devices.length} cihaz`}</em></span>
    </button>)}
    {list && !list.length && <p className="small">Henüz grup yok.</p>}
    <button type="button" className="commit" onClick={() => setEdit('new')}>+ Grup oluştur</button>
  </>;
}
function GroupForm({ ctx, group, done }: { ctx: Ctx; group: DeviceGroup | null; done: (next?: DeviceGroup[]) => void }) {
  const [name, setName] = useState(group?.name ?? ''), [desc, setDesc] = useState(group?.description ?? ''), [devs, setDevs] = useState<number[]>(group?.devices ?? []);
  const [confirm, setConfirm] = useState(false), { run, busy, status } = useAsync();
  return <>
    <Back onClick={() => done()} label="Gruplar" />
    <label htmlFor="g-name">Grup adı</label><input id="g-name" maxLength={48} placeholder="Örn. Sunucular" value={name} onChange={(e) => setName(e.target.value)} />
    <label htmlFor="g-desc">Açıklama</label><input id="g-desc" maxLength={200} placeholder="Örn. Altyapı ve veri sunucuları" value={desc} onChange={(e) => setDesc(e.target.value)} />
    <h3 className="sub">Cihazlar</h3>
    <DevicePicker devices={ctx.model.devices} value={devs} onChange={setDevs} />
    <button type="button" className="commit" disabled={busy} onClick={() => run(async () => { done(await api.saveGroup(group?.id ?? null, { name: name.trim(), description: desc.trim(), devices: devs })); })}>{busy ? 'Kaydediliyor…' : 'Grubu kaydet'}</button>
    {group && <div className="row-actions"><button type="button" className="pill-btn danger" onClick={() => (confirm ? run(async () => { done(await api.deleteGroup(group.id)); }) : setConfirm(true))}>{confirm ? 'Silmeyi onayla' : 'Grubu sil'}</button></div>}
    {status}
  </>;
}

// --- Alarm kuralları ---
const KIND: Record<AlertKind, [string, string]> = {
  passive_hours: ['Pasif saatte trafik', 'Belirlediğin saatlerde (ör. mesai dışı) eşiği aşan gönderim.'],
  high_volume: ['Yüksek boyut', 'Tek bir 15 dakikalık aralıkta eşiği aşan gönderim.'],
  high_usage: ['Yüksek kullanım', 'Gönderimin cihazın kendi 14 günlük olağanının belirli katına çıkması.'],
  daily_total: ['Günlük toplam', 'Gün boyu toplam gönderimin eşiği aşması.'],
  new_destination: ['Yeni hedef', 'Önceki 14 günde görülmeyen bir hedefe bağlantı.'],
  anomaly_score: ['Olay puanı', 'Analiz motorunun verdiği puanın eşiği geçmesi.'],
  new_program: ['Yeni program', 'Bilgisayarda daha önce ağa hiç çıkmamış bir programın bağlantı kurması.'],
  agent_silent: ['Sessizleşen ajan', 'Ajanın belirlenen süreden uzun veri göndermemesi (kapatılmış, kaldırılmış ya da ağdan kopmuş olabilir).']
};
const SEV: Severity[] = ['Düşük', 'Orta', 'Yüksek'];
export function ruleSummary(r: { kind: AlertKind; params: AlertParams }): string {
  const p = r.params;
  return ({ passive_hours: `${p.from}–${p.to} · ≥ ${p.minMB} MB / 15 dk`, high_volume: `≥ ${p.thresholdMB} MB / 15 dk`, high_usage: `olağanın ${p.ratio}× · ≥ ${p.minMB} MB`,
    daily_total: `günde ≥ ${p.thresholdMB} MB`, new_destination: 'ilk kez görülen hedef', anomaly_score: `puan ≥ ${p.minScore}`, new_program: 'ilk kez görülen program',
    agent_silent: `${p.minutes} dk veri yok` } as Record<AlertKind, string>)[r.kind];
}
export function Rules({ ctx, setTitle }: { ctx: Ctx; setTitle: SetTitle }) {
  const [list, setList] = useState<AlertRule[] | null>(null), [grps, setGrps] = useState<DeviceGroup[]>([]), [edit, setEdit] = useState<AlertRule | 'new' | null>(null);
  const { run, status } = useAsync(), admin = ctx.me.role === 'admin';
  useEffect(() => { void run(async () => { const [r, g] = await Promise.all([api.rules(), api.groups()]); setList(r); setGrps(g); }); }, []);
  useEffect(() => setTitle(edit === null ? 'Alarm kuralları' : edit === 'new' ? 'Kural ekle' : 'Kuralı düzenle'), [edit, setTitle]);
  const after = (next?: AlertRule[]) => { if (next) setList(next); setEdit(null); void ctx.refreshNotices(); };
  if (edit) return <RuleForm rule={edit === 'new' ? null : edit} groups={grps} done={after} />;
  const gname = (id: number | null) => (id === null ? 'Tüm cihazlar' : grps.find((g) => g.id === id)?.name ?? 'Silinmiş grup');
  return <>
    <Back onClick={() => ctx.modal('account')} />
    {list?.map((r) => <div key={r.id} className={'item rule-row' + (r.enabled ? '' : ' off')}>
      <span className={'sev sev-' + r.severity} aria-label={'Önem: ' + r.severity} />
      <button type="button" className="menu-text linkish" disabled={!admin} onClick={() => setEdit(r)}><b>{r.name}</b><small>{[r.name === KIND[r.kind][0] ? '' : KIND[r.kind][0], ruleSummary(r), gname(r.groupId)].filter(Boolean).join(' · ')}</small></button>
      {admin ? <label className="switch" title={r.enabled ? 'Kapat' : 'Aç'}><input type="checkbox" checked={r.enabled} aria-label={`${r.name} etkin`} onChange={() => run(async () => after(await api.saveRule(r.id, { enabled: !r.enabled })))} /><i /></label>
        : <em className="small">{r.enabled ? 'Etkin' : 'Kapalı'}</em>}
    </div>)}
    {admin ? <button type="button" className="commit" onClick={() => setEdit('new')}>+ Kural ekle</button> : <p className="small">Kuralları yalnızca yöneticiler değiştirebilir.</p>}
    {status}
  </>;
}
function RuleForm({ rule, groups, done }: { rule: AlertRule | null; groups: DeviceGroup[]; done: (next?: AlertRule[]) => void }) {
  const [kind, setKind] = useState<AlertKind>(rule?.kind ?? 'passive_hours');
  const [name, setName] = useState(rule?.name ?? ''), [sev, setSev] = useState<Severity>(rule?.severity ?? 'Orta'), [gid, setGid] = useState<number | null>(rule?.groupId ?? null);
  const [p, setP] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(rule?.params ?? {}).map(([k, x]) => [k, String(x)])));
  const [confirm, setConfirm] = useState(false), { run, busy, status } = useAsync();
  const defaults: Record<AlertKind, Record<string, string>> = { passive_hours: { from: '22:00', to: '07:00', minMB: '5' }, high_volume: { thresholdMB: '200' }, high_usage: { ratio: '5', minMB: '20' }, daily_total: { thresholdMB: '2000' }, new_destination: {}, anomaly_score: { minScore: '70' }, new_program: {}, agent_silent: { minutes: '60' } };
  const val = (k: string) => p[k] ?? defaults[kind][k] ?? '';
  const num = (k: string, label: string, step = '1', min = '0') => <div key={k}><label htmlFor={'r-' + k}>{label}</label><input id={'r-' + k} type="number" step={step} min={min} value={val(k)} onChange={(e) => setP({ ...p, [k]: e.target.value })} /></div>;
  const times = Array.from({ length: 96 }, (_, k) => clock(k));
  const time = (k: string, label: string) => <div key={k}><label htmlFor={'r-' + k}>{label}</label><select id={'r-' + k} value={val(k)} onChange={(e) => setP({ ...p, [k]: e.target.value })}>{times.map((t) => <option key={t}>{t}</option>)}</select></div>;
  const fields: Record<AlertKind, ReactNode[]> = {
    passive_hours: [time('from', 'Başlangıç'), time('to', 'Bitiş'), num('minMB', 'En az MB / 15 dk', '0.5', '0.1')],
    high_volume: [num('thresholdMB', 'Eşik (MB / 15 dk)')], high_usage: [num('ratio', 'Olağanın kaç katı', '0.5', '1.5'), num('minMB', 'En az MB', '1', '0.1')],
    daily_total: [num('thresholdMB', 'Günlük eşik (MB)', '50')], new_destination: [], anomaly_score: [num('minScore', 'En düşük puan', '5', '1')],
    new_program: [], agent_silent: [num('minutes', 'Kaç dakika veri gelmezse', '15', '15')]
  };
  const params = () => Object.fromEntries(Object.keys(defaults[kind]).map((k) => [k, k === 'from' || k === 'to' ? val(k) : Number(val(k))]));
  return <>
    <Back onClick={() => done()} label="Kurallar" />
    <label htmlFor="r-kind">Kural türü<Help text={KIND[kind][1]} /></label>
    <select id="r-kind" value={kind} onChange={(e) => { setKind(e.target.value as AlertKind); setP({}); }}>{(Object.keys(KIND) as AlertKind[]).map((k) => <option key={k} value={k}>{KIND[k][0]}</option>)}</select>
    <label htmlFor="r-name">Kural adı</label><input id="r-name" maxLength={64} placeholder={KIND[kind][0]} value={name} onChange={(e) => setName(e.target.value)} />
    {fields[kind].length > 0 && <div className="grid3">{fields[kind]}</div>}
    <div className="grid2">
      <div><label htmlFor="r-scope">Kapsam</label><select id="r-scope" value={gid ?? ''} onChange={(e) => setGid(e.target.value ? Number(e.target.value) : null)}><option value="">Tüm cihazlar</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
      <div><label htmlFor="r-sev">Önem</label><select id="r-sev" value={sev} onChange={(e) => setSev(e.target.value as Severity)}>{SEV.map((s) => <option key={s}>{s}</option>)}</select></div>
    </div>
    <button type="button" className="commit" disabled={busy} onClick={() => run(async () => done(await api.saveRule(rule?.id ?? null, { name: (name.trim() || KIND[kind][0]), kind, params: params(), groupId: gid, severity: sev, ...(rule ? {} : { enabled: true }) })))}>{busy ? 'Kaydediliyor…' : 'Kuralı kaydet'}</button>
    {rule && <div className="row-actions"><button type="button" className="pill-btn danger" onClick={() => (confirm ? run(async () => done(await api.deleteRule(rule.id))) : setConfirm(true))}>{confirm ? 'Silmeyi onayla' : 'Kuralı sil'}</button></div>}
    {status}
  </>;
}

// --- Bildirimler ---
export function Notices({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const [only, setOnly] = useState(false), items = ctx.notices.items.filter((n) => !only || !n.read);
  const open = (n: Notice) => { void api.readNotices({ ids: [n.id] }).then(ctx.refreshNotices); close(); ctx.go({ view: 'profile', id: n.deviceId }, { slot: n.slot, day: 14 }); };
  return <>
    <div className="notice-bar">
      <div className="seg" role="tablist" aria-label="Bildirim filtresi">
        <button type="button" role="tab" aria-selected={!only} className={only ? '' : 'on'} onClick={() => setOnly(false)}>Tümü</button>
        <button type="button" role="tab" aria-selected={only} className={only ? 'on' : ''} onClick={() => setOnly(true)}>{`Okunmamış · ${ctx.notices.unread}`}</button>
      </div>
      {ctx.notices.unread > 0 && <button type="button" className="pill-btn ghost" onClick={() => void api.readNotices({ all: true }).then(ctx.refreshNotices)}>Tümünü okundu say</button>}
    </div>
    <div className="notices">
      {items.map((n) => <button key={n.id} type="button" className={'notice' + (n.read ? '' : ' unread')} onClick={() => open(n)}>
        <span className={'sev sev-' + n.severity} aria-label={'Önem: ' + n.severity} />
        <span className="notice-main"><b>{n.title}</b><small>{n.body}</small></span>
        <span className="notice-time">{`${longDate(n.day).replace(/ \d{4}$/, '')} · ${clock(n.slot)}`}</span>
      </button>)}
      {!items.length && <p className="small">{only ? 'Okunmamış bildirim yok.' : 'Bildirim yok. Alarm kurallarını hesap menüsünden düzenleyebilirsin.'}</p>}
    </div>
    <button type="button" className="item" onClick={() => ctx.modal('rules')}>Alarm kuralları<span><Icon name="ArrowRight" size={16} color={v('sub')} /></span></button>
  </>;
}
