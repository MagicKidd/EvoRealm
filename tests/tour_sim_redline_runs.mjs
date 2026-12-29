// Read the same public records as Studio. Never update a replay.
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {examineRun} from '../src/evorealm/studio/web/redlines.js'
const root='logs/evorealm-studio/sim_runs'
const ids=existsSync(root)?readdirSync(root).filter(id=>existsSync(root+'/'+id+'/manifest.json')):[]
// Frozen incidents by recording, rule and replay second. New or absent local runs
// do not change which historical failures must survive when a record is present.
const incidents={
  '57df09bd':[[123,831,1421,1664,1950],[209,906,1722,2033],[]],
  '5f6fcaf1':[[227],[289,1712],[]],
  '60c8ff00':[[475,1365,1850],[534,1908],[]],
  // Three explain replies followed control-like prompts. Player waits were
  // 10458, 8178 and 8329 ms. Keep the original 30 incidents and these three.
  '6c09be9f':[[51,71,162,207,646,1347,1390,1418,1837,1880],[364],[847]],
  '6e4e255c':[[96],[],[]],
  ce86b485:[[1365,1850],[],[]],
  f0a5114b:[[70],[],[]]
}
let checked=0,red=0
for(const id of ids){
  function read(file){
    const path=root+'/'+id+'/'+file
    if(!existsSync(path))return
    const data=readFileSync(path,'utf8')
    return file.endsWith('.jsonl')?data.split('\n').filter(Boolean).map(s=>JSON.parse(s)):JSON.parse(data)
  }
  const run={manifest:read('manifest.json'),wire:read('wire_real.jsonl')??read('wire.jsonl'),
    summary:read('summary.json'),decisions:read('decisions.jsonl'),frames_index:read('frames/index.json'),trace:read('trace.jsonl')}
  const result=examineRun(run)
  assert.equal(JSON.stringify(result),JSON.stringify(examineRun(run)),id)
  if(id==='live_a96052757aad426e94437fe7c6556d9e'){
    const ledger=result.delivery_ledger
    assert.equal(ledger.source,'legacy_replay')
    for(const id of ['E01','E03']){
      const row=ledger.segments.find(r=>r.id===id)
      assert.equal(row.planned,true)
      assert.equal(row.started,'缺证')
      assert.equal(row.finished,'缺证')
    }
    for(const stage of ['started','finished']){
      assert.deepEqual(ledger.segments.filter(r=>r[stage]===true).map(r=>r.id).sort(),['M01','M02','M03','M10'])
      assert.equal(ledger[stage+'_rate'],4/ledger.total)
    }
  }
  const expected=id.startsWith('live_')&&incidents[id.slice(5,13)]
  if(expected){
    const issues=result.issues.filter(i=>i.severity==='red')
    const actual=['qa_latency','restart_after_interrupt','early_end'].map(rule=>
      issues.filter(i=>i.rule===rule).map(i=>Math.floor(i.t_s)))
    assert.deepEqual(actual,expected,id)
    assert.equal(issues.length,expected.flat().length,id)
    checked++
    red+=issues.length
    console.log(id.slice(5,13),Object.values(result.rules).map(r=>r.status+' '+r.count+'/'+r.samples+' '+(r.worst?.toFixed(2)??'-')).join(' | '),
      'hold',result.rules.dead_air.longest_hold_s)
    console.log(result.issues.map(i=>Math.floor(i.t_s)+' '+i.severity+' '+i.detail).join(' / '))
    console.log('QA red',result.issues.filter(i=>i.rule==='qa_latency'&&i.severity==='red').length,
      'sources',result.rules.photo_dropped.by_source)
    if(id.startsWith('live_ce86'))console.log(result.rules.restart_after_interrupt.comparisons)
  }
}
if(checked===Object.keys(incidents).length)assert.equal(red,33)
console.log(checked,'historical runs,',red,'red incidents matched')
console.log(ids.length,'runs checked')
