import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { analyse, MB, median } from '../analysis/src/engine.ts';
import { groupForAnalysis, importJsonl } from '../analysis/src/importer.ts';

const input = resolve(import.meta.dirname, '../../ornek/araliklar.jsonl.gz');
const imported = await importJsonl(input);
const grouped = groupForAnalysis(imported.records);
const results = [...grouped.entries()].map(([device, rows]) => ({ device, result: analyse(rows) }));
const events = results.flatMap(({device,result}) => result.events.map(event => ({...event,device}))).sort((a,b)=>b.score-a.score);

test('JSONL içe aktarma 32.448 geçerli ve benzersiz aralık üretir',()=>{assert.equal(imported.records.length,32_448);assert.equal(imported.duplicates,0);assert.deepEqual(imported.issues,[])});
test('24 cihaz, 2 öğrenen ve dört olay üretilir',()=>{assert.equal(grouped.size,24);assert.equal(results.filter(x=>x.result.learning).length,2);assert.deepEqual(events.map(e=>e.score),[80,45,40,25])});
test('DEPO-07 matematiksel davranışı eski motorla aynıdır',()=>{const e=events[0]!;assert.equal(e.device,'DEPO-07');assert.equal(e.ref,40*MB);assert.equal(e.observed,480*MB);assert.deepEqual(e.facts,[['volume',40],['destination',25],['service',15]])});
test('medyan tek, çift ve boş diziyi doğru işler',()=>{assert.equal(median([3,2,1]),2);assert.equal(median([8,2,5,1]),3.5);assert.equal(median([]),null)});
test('eksik gün sıfır trafik sayılmaz',()=>{const rows=structuredClone(grouped.get('DEPO-07')!);for(let d=0;d<5;d++)rows[d]![57]=null;const r=analyse(rows);assert.equal(r.counts[57],9);assert.equal(r.events.some(e=>e.k===57),false)});
test('aynı aralıkta iki akış sinyali iki kez puanlamaz',()=>{const rows=structuredClone(grouped.get('DEPO-07')!);const slot=rows[14]![57]!;slot.flows=[{...slot.flows[0]!,bytes_out:240*MB},{...slot.flows[0]!,dst:'203.0.113.43',bytes_out:240*MB}];assert.equal(analyse(rows).events.find(e=>e.k===57)?.score,80)});
