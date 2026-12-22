/* İzvelum | çevrimdışı ve sentetik referans. Veriler 18 Aralık 2026 TRT'ye sabit.
   Ağ, dosya okuma ve paket bağımlılığı yok. Node ile çalıştırma en altta. */
const MB=1000000
const equipment=[
 ['DEPO-07','Depo','İş istasyonu'], ['MUH-03','Ofis','Dizüstü'], ['URETIM-02','Üretim','İş istasyonu'], ['OFIS-12','Ofis','Dizüstü'],
 ['DEPO-01','Depo','İş istasyonu'], ['DEPO-02','Depo','İş istasyonu'], ['ETIKET-01','Depo','Yazıcı'], ['EL-04','Depo','El terminali'],
 ['EL-05','Depo','El terminali'], ['URETIM-03','Üretim','İş istasyonu'], ['URETIM-04','Üretim','İş istasyonu'], ['KALITE-01','Üretim','Dizüstü'],
 ['KALITE-02','Üretim','Dizüstü'], ['KALITE-03','Üretim','İş istasyonu'], ['OFIS-01','Ofis','Dizüstü'], ['OFIS-02','Ofis','Dizüstü'],
 ['OFIS-03','Ofis','İş istasyonu'], ['OFIS-04','Ofis','Dizüstü'], ['MUH-02','Ofis','İş istasyonu'], ['ARSIV-01','Altyapı','Sunucu'],
 ['ERP-01','Altyapı','Sunucu'], ['WMS-01','Altyapı','Sunucu'], ['EL-06','Depo','El terminali'], ['OFIS-11','Ofis','Dizüstü']
].map(([name,zone,kind],i)=>({name,zone,kind,ip:'192.0.2.'+(i+11),start:i>=22?11:0}))
const examples=[
 {k:57,mb:480,target:'203.0.113.42',port:8443},
 {k:90,mb:8,target:'198.51.100.76',port:443},
 {k:43,mb:126,target:'192.0.2.181',port:443},
 {k:64,mb:6,target:'203.0.113.18',port:443}
]
function clock(k){return String(Math.floor(k/4)).padStart(2,'0')+':'+String(k%4*15).padStart(2,'0')}
function day(d){return '2026-12-'+String(d+4).padStart(2,'0')}
function median(series){const x=series.slice().sort((a,b)=>a-b),n=x.length;return n?(x[(n-1)>>1]+x[n>>1])/2:null}
function sample(i,d,k){
 const ex=examples[i], h=k/4, always=equipment[i].zone==='Altyapı'
 const f=(x,w)=>Math.exp(-(((h-x)/w)**2))
 const vol=3+27*f(9.1+Math.sin(d*2+i)*.85,1.4)+22*f(11+Math.cos(d)*.7,1.35)+36*f(14.6+Math.sin(d+i)*.84,1.5)+24*f(17.3+Math.sin(d)*.6,1)
 let mb=!always&&(h<7||h>=20)?0:Math.max(1,Math.round(vol*(.75+.21*Math.cos(i+d*.93)+.14*Math.sin(h*2.4+d))*[1,.4,.55,.24,.7][i%5]))
 if(i===0&&k===57) mb=40+[0,-3,4,0,2,-2,5][d%7]
 if(i===2&&k===43) mb=18
 const q=(k+d+i)%10
 let target= q<5?'192.0.2.181':q<8?'192.0.2.182':'192.0.2.183', port=q<8?443:445
 if(d===14&&ex&&ex.k===k) ({mb,target,port}=ex)
 const device=equipment[i].name
 return {id:device+'-'+d+'-'+k,device,start:day(d)+'T'+clock(k)+':00+03:00',complete:true,
  flows:mb?[{dst:target,proto:'tcp',port,bytes_out:mb*MB}]:[]}
}
function total(slot){return slot.flows.reduce((n,f)=>n+f.bytes_out,0)}
function svc(f){return f.proto+'/'+f.port}
// Bir cihazın 14 geçmiş günü + güncel günü. Eksik gözlem null. Öğrenmeye güncel gün katılmaz.
function analyse(rows){
 const base=rows.slice(0,14),today=rows[14]
 const good=r=>r&&r.complete===true
 const hist=base.flat().filter(good).flatMap(r=>r.flows)
 const targets=new Set(hist.map(f=>f.dst)), ports=new Set(hist.map(svc))
 const events=[], levels=[], counts=[], send=[]
 for(let k=0;k<96;k++){
  const past=base.map(x=>x[k]).filter(good).map(total), now=today[k]
  const ref=median(past), observed=good(now)?total(now):null
  levels.push(ref);counts.push(past.length);send.push(observed)
  if(past.length<10||observed===null||!now.flows.length) continue
  const facts=[]
  if(ref>0&&observed>=100*MB&&observed>=ref*5) facts.push(['volume',40])
  if(now.flows.some(f=>!targets.has(f.dst)))facts.push(['destination',25])
  if(past.filter(x=>x>0).length<=1&&observed>0)facts.push(['time',20])
  if(now.flows.some(f=>!ports.has(svc(f))))facts.push(['service',15])
  const score=facts.reduce((v,f)=>v+f[1],0)
  if(score>=15)events.push({device:now.device,slot:now.id,k,start:now.start,ref,observed,score,facts,flows:now.flows,priority:score>=70?'Yüksek':score>=40?'Orta':'Düşük'})
 }
 return {levels,send,counts,events,learning:counts.some(n=>n<10)}
}
function build(){
 const devices=equipment.map((meta,i)=>{
   const rows=Array.from({length:15},(_,d)=>Array.from({length:96},(_,k)=>d<meta.start?null:sample(i,d,k)))
   const result=analyse(rows);result.events.forEach((e,j)=>{e.i=i;e.code='IZ-'+(1042-i-24*j)})
   return {...meta,...result,rows,i}
 })
 const events=devices.flatMap(d=>d.events).sort((a,b)=>b.score-a.score||a.device.localeCompare(b.device))
 return {devices,events}
}
if(typeof module!=='undefined'&&module.exports){
 module.exports={build,analyse,total,median,clock,MB}
 if(require.main===module){
  const data=build(),out=x=>process.stdout.write(JSON.stringify(x)+'\n')
  if(process.argv[2]==='--jsonl')data.devices.forEach(d=>d.rows.flat().filter(Boolean).forEach(out))
  else if(process.argv[2]==='--olaylar')data.events.forEach(out)
  else {console.log('İzvelum  /  Sentetik örnek  /  18 Aralık 2026');console.table(data.events.map(e=>({Cihaz:e.device,TRT:clock(e.k),Olagan_MB:e.ref/MB,Gonderilen_MB:e.observed/MB,Puan:e.score,Oncelik:e.priority})))}
 }
}
