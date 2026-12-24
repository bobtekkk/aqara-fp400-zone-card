// Audit of 2026-12-22: drawing, editing, saving and live dots. Each test names the finding it guards.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,mapLimits,normalizeZone,parseTargets,rectBits,maskHex} from '../dist/fp400-zone-card.js';

const device='0x54ef440000000001',configKey=`text.${device}_software_zone_1_config`,maskKey=`sensor.${device}_interference_mask_hex`;
const desk={name:'Desk',x_min:-115,x_max:85,y_min:-19,y_max:131,absence_timeout:3};
// Drawn behind a ceiling sensor (that map goes ±600 cm around it); the sensor was then set back to the wall.
const behind={name:'Hall',x_min:-200,x_max:0,y_min:-400,y_max:-200,absence_timeout:3};
// An editor on the wall map, without a page: drawing does nothing.
function editor(zone=desk){
    const c=Object.create(FP400ZoneCard.prototype);
    Object.assign(c,{config:{device},saved:{1:zone,2:null},drafts:{1:{...zone},2:null},base:{},dirty:new Set(),loaded:new Set([1,2]),saving:false,mode:'select',zoneMode:'software',modeChosen:true,
        rotation:0,limits:mapLimits('wall'),gridY0:0,snap:50,pendingAreas:[],pendingClears:new Set(),overwriteNative:new Set(),busy:{}});
    for(const f of ['render','renderMap','renderList','renderInspector','renderLive','renderButtons','renderSettings'])c[f]=()=>{};
    c.shadowRoot={querySelector:()=>({contains:()=>false})};
    c.notice=(text,type)=>{c.message=text;c.type=type;};
    c._hass={user:{is_admin:false},states:{[configKey]:{state:JSON.stringify(zone)}},callService:async()=>{}};
    return c;
}
// A card that reads live dots over MQTT, as an administrator's does.
function live(){
    const handlers=new Map(),card=Object.create(FP400ZoneCard.prototype);
    Object.defineProperty(card,'isConnected',{value:true});
    Object.assign(card,{config:{device:'fp'},fp:{label:'fp'},mqttBaseTopic:'zigbee2mqtt',mqttFriendlyName:null,mqttGeneration:0,target:null,forgetting:null,saving:false,busy:{}});
    card._hass={user:{is_admin:true},states:{},connection:{subscribeMessage:async(callback,{topic})=>{handlers.set(topic,callback);return ()=>handlers.delete(topic);}}};
    card.renderLive=()=>{};card.sync=()=>{};card.notice=text=>{card.message=text;};
    card.send=payload=>handlers.get('zigbee2mqtt/fp')({payload:JSON.stringify(payload)});
    return card;
}
const later=(ms,fn)=>{const now=Date.now;Date.now=()=>now()+ms;try{return fn();}finally{Date.now=now;}};

test('card-logic-3: dragging any corner of a zone outside the map keeps it a valid zone, and nothing throws',()=>{
    for(const corner of ['nw','ne','sw','se'])for(const [x,y] of [[-180,-380],[-700,-700],[300,600]]){
        const c=editor(behind),what=`${corner} to ${x},${y}`;c.point=e=>({x:e.x,y:e.y});
        c.drag={kind:'resize',corner,id:1,start:{x:-200,y:-400},original:{...behind},turn:0,pointer:1};
        assert.doesNotThrow(()=>c.pointerMove({pointerId:1,x,y}),what);
        const z=c.drafts[1];assert.doesNotThrow(()=>normalizeZone(z),`${what}: ${JSON.stringify(z)}`);
        // An edge stays on the map (x ±400, y -50..1000), or where it already was outside it.
        assert.ok(z.x_min>=-400&&z.x_max<=400&&z.y_min>=-400&&z.y_max<=1000,`${what}: ${JSON.stringify(z)}`);
        assert.equal(c.dirty.has(1),JSON.stringify(z)!==JSON.stringify(behind),what);
    }
});

test('card-logic-5: a save confirmed after the wait counts as ours, so the next edit saves without a false conflict',async()=>{
    const c=editor(),sent=[];
    c.mark(1,{...desk,name:'Office'});
    c._hass.callService=async(d,s,data)=>{sent.push(data.value);}; // Zigbee2MQTT is slow: nothing lands in time
    c.confirm=async()=>{throw new Error('Zone 1 was not confirmed.');};
    await c.save();assert.equal(c.dirty.has(1),true);
    c.mark(1,{...desk,name:'Office',x_max:135}); // the user moves it a bit more
    c._hass.states[configKey]={state:sent[0]};c.sync(); // and then the first write lands
    assert.equal(c.dirty.has(1),true,'the newer edit stays unsaved');assert.equal(c.drafts[1].x_max,135);
    delete c.confirm;c._hass.callService=async(d,s,data)=>{sent.push(data.value);c._hass.states[configKey]={state:data.value};c.sync();};
    await c.save();
    assert.doesNotMatch(c.message,/changed elsewhere/);assert.match(c.message,/^Saved/);
    assert.equal(sent.length,2);assert.equal(JSON.parse(sent[1]).x_max,135);assert.equal(c.dirty.size,0);
    // A change made somewhere else is still a conflict.
    c.mark(1,{...desk,name:'Mine'});c._hass.states[configKey]={state:JSON.stringify({...desk,name:'Theirs'})};c.sync();
    await c.save();assert.match(c.message,/changed elsewhere/);assert.equal(sent.length,2);
});

// A fake converter for ignore spots: each edit lands a little after the call, like the real one.
function areaSensor(c){
    const bits=new Set(),calls=[];c._hass.states[maskKey]={state:maskHex(bits)};
    c._hass.callService=async(d,s,data)=>{calls.push(data.entity_id.slice(device.length+6));setTimeout(()=>{for(const b of rectBits(JSON.parse(data.value)))bits.add(b);c._hass.states[maskKey]={state:maskHex(bits)};},20);};
    return {bits,calls};
}
test('card-logic-6: an area edit that a mounting change left outside the sensor grid is dropped and said so, never "Saved"',async()=>{
    // Painted behind a ceiling sensor, then the sensor was set to the wall, where the grid starts at the sensor.
    const off={type:'interference',op:'add',rect:{x_min:-200,x_max:0,y_min:-400,y_max:-250}},on={type:'interference',op:'add',rect:{x_min:0,x_max:100,y_min:100,y_max:200}};
    let c=editor(),sensor=areaSensor(c);c.pendingAreas=[off];
    await c.save();
    assert.deepEqual(sensor.calls,[],'nothing to send');assert.deepEqual(c.pendingAreas,[]);
    assert.doesNotMatch(c.message,/Saved/);assert.match(c.message,/^1 area edit was dropped: after the mounting change it is outside the sensor grid/);assert.equal(c.type,'error');
    c=editor();sensor=areaSensor(c);c.pendingAreas=[off,on,{...off}];
    await c.save();
    assert.deepEqual(sensor.calls,['interference_zone_add']);assert.deepEqual([...sensor.bits].sort((a,b)=>a-b),rectBits(on.rect));
    assert.equal(c.message,'1 saved. 2 area edits were dropped: after the mounting change they are outside the sensor grid, so they cannot be saved.');assert.equal(c.type,'error');
});

test('card-logic-7: a zone outside the map can be renamed and get a new empty delay; a new size or place must still fit',()=>{
    const c=editor(behind),edit=(field,value)=>c.editField({target:{dataset:{field,for:'1'},value}});
    edit('name','Hallway');assert.equal(c.drafts[1].name,'Hallway');assert.equal(c.dirty.has(1),true);
    edit('absence_timeout','10');assert.equal(c.drafts[1].absence_timeout,10);
    edit('x','-1.5');assert.match(c.message,/within the sensor's range/);assert.deepEqual(c.drafts[1],{...behind,name:'Hallway',absence_timeout:10},'not moved');
});

test('card-logic-8: Esc in a field keeps the unsaved area edits; Esc on the map leaves Areas and keeps them too (F2)',()=>{
    const c=editor(),field={closest:selector=>/input/.test(selector)?field:null};
    c.mode='areas';c.pendingAreas=[{type:'interference',op:'add',rect:{x_min:0,x_max:100,y_min:0,y_max:100}}];
    c.keyDown({key:'Escape',target:field});
    assert.equal(c.pendingAreas.length,1);assert.equal(c.mode,'areas');
    c.svg={};c.keyDown({key:'Escape',target:c.svg});
    assert.equal(c.pendingAreas.length,1,'only Discard drops area edits');assert.equal(c.mode,'select');
    assert.equal(c.message,'1 unsaved area edit. Save to apply, or Discard to drop it.');
});

test('card-logic-10: live dots do not need this browser\'s clock to match the Zigbee2MQTT host\'s',async()=>{
    const card=live();await card.ensureTrackingSubscription();
    const report=offset=>card.send({targets_xy:'1:0:100',tracking_status:'valid',tracking_last_update:new Date(Date.now()+offset).toISOString()});
    // The host clock is 40 s behind this browser.
    report(-40000);assert.equal(card.fresh(),false,'the first stamp seen is judged by its own time, so an old one never looks new');
    report(-39000);assert.equal(card.fresh(),true,'a new report is fresh when it arrives');
    assert.equal(later(29000,()=>card.fresh()),true);assert.equal(later(31000,()=>card.fresh()),false,'and goes stale 30 s after it arrived');
    // The host clock is a minute ahead: stale 30 s after the last report, not 90 s.
    report(60000);assert.equal(card.fresh(),true);assert.equal(later(31000,()=>card.fresh()),false);
    card.stopTrackingSubscription();
});

test('card-security-3: a malformed live message is dropped instead of breaking drawing, and huge lists are capped',async()=>{
    const card=live();await card.ensureTrackingSubscription();
    card._hass.states['sensor.fp_learning_state']={state:'result_received'};card.learnBefore='';
    const bad={toString:0}; // throws when turned into text
    card.send({targets_xy:5,tracking_targets:[{id:1,type:bad,moving:true}],tracking_status:'valid',tracking_last_update:bad,interference_mask_hex:bad,entry_exit_mask_hex:[1],edge_mask_hex:{},learning_result_time:bad});
    assert.doesNotThrow(()=>{card.targets();card.fresh();card.checkLearningResult();for(const t of ['interference','entry_exit','edge'])String(card.areaMask(t));});
    assert.deepEqual(card.targets(),[]);assert.equal(card.fresh(),false);
    card.send({targets_xy:'1:0:100',tracking_targets:[{id:1,type:bad,moving:true}],tracking_status:'valid',tracking_last_update:new Date().toISOString()});
    assert.deepEqual(card.targets(),[{id:1,x:0,y:100,moving:true}],'the next good report draws again; the bad type is left out');
    const many=Array.from({length:100000},(_,i)=>`${i}:0:100`).join(';');
    card.send({targets_xy:many,tracking_targets:Array.from({length:100000},(_,i)=>({id:i,moving:true})),tracking_last_update:new Date(Date.now()+1).toISOString()});
    assert.ok(card.targets().length<=32&&card.liveTracking.tracking_targets.length<=32,'never more than a few dozen dots');
    assert.equal(parseTargets(many).length,32);assert.deepEqual(parseTargets(5),[]);assert.deepEqual(parseTargets({}),[]);
    card.stopTrackingSubscription();
});
