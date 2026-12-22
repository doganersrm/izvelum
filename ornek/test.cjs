/* Çalıştırma: node ornek/test.cjs */
const test=require('node:test'), assert=require('node:assert/strict')
const {build,analyse,median,MB}=require('./motor.cjs')
const {events,devices}=build()
const ix=57
const copy=()=>structuredClone(devices[0].rows)
const found=rows=>analyse(rows).events.find(e=>e.k===ix)
test('24 cihaz, 2 öğrenen, 4 olay',()=>{
 assert.equal(devices.length,24)
 assert.equal(devices.filter(d=>d.learning).length,2)
 assert.deepEqual(events.map(e=>e.score),[80,45,40,25])
})
test('Medyan sıra ve çift örnek sayısından etkilenmez',()=>{
 assert.equal(median([3,2,1]),2);assert.equal(median([8,2,5,1]),3.5)
 assert.equal(median([]),null)
})
test('14 gün karşılaştırması, üç ayrı gerekçe',()=>{
 const e=found(copy())
 assert.equal(e.device,'DEPO-07')
 assert.equal(e.ref,40*MB)
 assert.equal(e.observed,480*MB);assert.equal(e.observed/e.ref,12)
 assert.deepEqual(e.facts,[['volume',40],['destination',25],['service',15]])
})
test('Bugünkü kayıt kendi normaline katılmaz',()=>{
 const a=copy();a[14][ix].flows[0].bytes_out=300*MB
 assert.equal(found(a).ref,40*MB)
})
test('On tam örnek sınırı, eksik satır ve sıfır ayrı',()=>{
 const a=copy()
 for(let d=0;d<4;d++)a[d][ix]=null
 assert.ok(found(a))
 a[4][ix].complete=false
 assert.equal(found(a),undefined);assert.equal(analyse(a).counts[ix],9)
})
test('Bugünkü eksik ölçüm puanlanmaz',()=>{
 const a=copy();a[14][ix].complete=false;assert.equal(found(a),undefined)
})
test('Sıfır medyanda bölme ve hacim puanı yok',()=>{
 const a=copy();for(let d=0;d<14;d++)a[d][ix].flows=[]
 assert.equal(found(a).ref,0)
 assert.deepEqual(found(a).facts,[['destination',25],['time',20],['service',15]])
})
test('Aynı sinyal iki akışta da görülse bile puan tek kez eklenir',()=>{
 const a=copy();const f=a[14][ix].flows[0];f.bytes_out=240*MB
 a[14][ix].flows.push({...f,dst:'203.0.113.43'})
 assert.equal(found(a).observed,480*MB);assert.equal(found(a).score,80)
})
test('Eşikte dahil, eşiğin altında hacim puanı yok',()=>{
 const a=copy();a[14][ix].flows[0].bytes_out=200*MB;assert.equal(found(a).score,80)
 a[14][ix].flows[0].bytes_out-=1;assert.equal(found(a).score,40)
})
test('Beklenen hedef ve serviste olağan hacme olay yok',()=>{
 const a=copy();a[14][ix].flows=[{dst:'192.0.2.181',proto:'tcp',port:443,bytes_out:40*MB}]
 assert.equal(found(a),undefined)
})
