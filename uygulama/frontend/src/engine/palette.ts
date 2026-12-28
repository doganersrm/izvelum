// Koyu ve açık tema paletleri. Ekran ve grafikler aynı değerleri kullanır.
export const palettes = {
 dark:{
  bg:'#091f20',ink:'#f3f7ed',text:'#dbe9df',sub:'#aec6bd',sub2:'#98b3ab',rule:'#264543',outline:'#345754',
  pale:'#173836',soft:'#112f30',muted:'#819f96',paper:'#102f30',dark:'#0b2525',orange:'#ff7044',copper:'#ff9875',sea:'#92dfbe',mint:'#a7ead0',lemon:'#d3f0a3',fog:'#c0d5cc',
  chart:['#0b2425','#0c2829','#103632'],chartLine:'#284c48',chartText:'#f6f8ee',axis:'#b9cec6',grid:'#bde7d325',ticks:'#d9eddf61',label:'#ffd0ae',
  profileGrid:'#a2d8c94d',minute:'#afcbb989',hour:'#e0eccfab',clock:'#dce6d7',face:'#0c2827',faceLine:'#698f80aa',bar:'#97debfaf',offbar:'#84aea2a5',selected:'#e8ffc4',dotLine:'#f3e9c6',
  curveA:'#46a595',curveB:'#d6f6ad',aura:'#3a9378',warm:'#ff8053',laser:'#96f9c6',highlight:'#edffdf',
  waveA:'#55b9af',waveB:'#d0ffb5',waveC:'#dbdd87',waveD:'#ff582b',waveEdge:'#ffd986',edgeA:'#55938725',edgeB:'#75afa892',edgeC:'#6ca998a8',edgeD:'#96d5b21a',
  shadow:'#09232222',depth:'#09232244',front:'#0d2b2ae5',trace:'#bdfbc7',beam:'#ff9b58',point:'#fff5c4',eventBar:'#ffb89899',caption:'#ffdfcb',captionText:'#572e1c',
  path:['#90ffcd','#c9f7ad','#ffe8a1','#ff6633'],start:'#a6ffcc',end:'#ff7948',trailA:'#a8ffd8',trailB:'#ff9065',flash:'#fff5dc',
  high:'#ff9875',mid:'#f8c373',low:'#95dcbf',okay:'#62b699',spark:'#6bc5a8',inkChart:'#7fdab2',rest:'#284944',disabled:'#5a7672',
  heat:['#183533','#1c4140','#235550','#9cebc0'],heatLine:'#577b73',accentFill:'#412f28',accentLine:'#6b4233',button:'#b4eacf',buttonInk:'#102d29',buttonSoft:'#193c38'
 },
 light:{
  bg:'#f6f6f0',ink:'#142c2b',text:'#203936',sub:'#546560',sub2:'#5f706c',rule:'#d6dcd4',outline:'#c6d1c8',
  pale:'#e5ebe2',soft:'#edf0e9',muted:'#7e918b',paper:'#ffffff',dark:'#0b2525',orange:'#ff6038',copper:'#b83819',sea:'#1a7464',mint:'#1e6958',lemon:'#16715e',fog:'#435f58',
  chart:['#f1f6ee','#e8f3eb','#dcefe7'],chartLine:'#c5dbd0',chartText:'#112f2b',axis:'#455e56',grid:'#3a76652a',ticks:'#2c5e526e',label:'#963c1c',
  profileGrid:'#32695451',minute:'#3f746685',hour:'#315648b8',clock:'#34554c',face:'#f6faf2',faceLine:'#9ac2b2',bar:'#18775fbb',offbar:'#5188797f',selected:'#115445',dotLine:'#fffef1',
  curveA:'#96cda6',curveB:'#076557',aura:'#69c7a2',warm:'#d94d21',laser:'#097963',highlight:'#ffffff',
  waveA:'#439d91',waveB:'#156d50',waveC:'#c08121',waveD:'#d53b14',waveEdge:'#c18127',edgeA:'#5a95852f',edgeB:'#51897694',edgeC:'#32735d80',edgeD:'#599f7726',
  shadow:'#d5ebdf14',depth:'#dfefe54a',front:'#e4f2eae5',trace:'#178c6e',beam:'#ef6031',point:'#ffffff',eventBar:'#ad4d2ba1',caption:'#ffdeca',captionText:'#572e1c',
  path:['#168274','#509249','#c08b28','#e14a24'],start:'#087764',end:'#d94920',trailA:'#137e61',trailB:'#e6582b',flash:'#fffef2',
  high:'#b5381b',mid:'#8f5306',low:'#18645a',okay:'#317964',spark:'#48816d',inkChart:'#277564',rest:'#d7dfd5',disabled:'#a7b0a9',
  heat:['#ebeee8','#e3e8df','#c5e7d3','#125948'],heatLine:'#c7d5ce',accentFill:'#fce5d9',accentLine:'#efc6b3',button:'#142c2b',buttonInk:'#f6f6f0',buttonSoft:'#e0ece4'
 }
}
export type ThemeName = keyof typeof palettes;
export type Palette = typeof palettes.dark;

/** Paletin düz renklerini DOM için CSS değişkenlerine dönüştürür: --p-ink, --p-sea ... */
export function paletteVars(theme: ThemeName): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(palettes[theme])) if (typeof value === 'string') out[`--p-${key}`] = value;
  return out;
}
