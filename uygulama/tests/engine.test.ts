import test from 'node:test';
import assert from 'node:assert/strict';
import { trafficLevel, signalAt, smooth, lerpSeries, MB } from '../frontend/src/engine/core.ts';
test('trafik seviyesi gönderim hacmine bağlıdır ve 0-1 aralığındadır',()=>{assert.equal(trafficLevel(null),0);assert.equal(trafficLevel(0),0);assert.ok(trafficLevel(480*MB)>trafficLevel(40*MB));assert.ok(trafficLevel(10_000*MB)<=1)});
test('sinyal sessiz aralıkta sıfırdır; hareket sahte trafik üretmez',()=>{const levels=Array(96).fill(0);levels[57]=.8;assert.equal(signalAt(levels,10/96),0);assert.ok(signalAt(levels,57.5/96)>0)});
test('yumuşatma değerleri korur',()=>{const row=Array(96).fill(5);assert.ok(Math.abs(smooth(row,.5,1.6)-5)<1e-9)});
test('seri geçişi null değerleri hedefe atlatır',()=>{assert.deepEqual(lerpSeries([0,null,10],[10,4,null],.5),[5,4,null])});
import { pickRing, pickHeat, pickSpark } from '../frontend/src/engine/misc.ts';
import { pickDial } from '../frontend/src/engine/dial.ts';
import { peakSlot } from '../frontend/src/model.ts';
test('halka tıklaması doğru cihazı ve grubu bulur',()=>{
  const ring={cx:0,cy:0,r:100,grow:1,parts:[{n:2,col:'okay' as const,ids:[11,12]},{n:2,col:'orange' as const,ids:[21,22]}]};
  assert.deepEqual(pickRing(ring,10,-95),{id:11,part:0});
  assert.deepEqual(pickRing(ring,-10,95),{id:21,part:1});
  assert.equal(pickRing(ring,0,0),null);
});
test('ısı haritası tıklaması gün ve saati verir',()=>{
  const rows=Array.from({length:15},()=>Array(96).fill(0));
  const heat={x:0,y:0,w:68+24*10,rows,dayLabels:[],k:0,eventK:null,grow:1};
  assert.deepEqual(pickHeat(heat,68+3*10+2,2*19.7+5),{i:2,j:3});
  assert.deepEqual(pickHeat(heat,68+23*10+2,14*19.7+13+5),{i:14,j:23});
  assert.equal(pickHeat(heat,10,5),null);
});
test('kadran ve mini grafik tıklaması 15 dakikalık aralığı verir',()=>{
  const dial={cx:0,cy:0,r:100} as Parameters<typeof pickDial>[0];
  assert.deepEqual(pickDial(dial,0,-80),{k:0});
  assert.deepEqual(pickDial(dial,0,80),{k:48});
  assert.equal(pickDial(dial,0,-10),null);
  assert.deepEqual(pickSpark({x:0,y:0,w:95,h:20,send:[],eventK:null,grow:1},57,10),{k:57});
});
test('en yoğun aralık seçili saatin içinden seçilir',()=>{
  const row:Array<number|null>=Array(96).fill(1);row[57]=9;row[10]=50;row[58]=null;
  assert.equal(peakSlot(row),10);assert.equal(peakSlot(row,14),57);
});
