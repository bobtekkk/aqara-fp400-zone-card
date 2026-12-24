// Review of 2026-12-24 (design B): leaving tools, painting, and what waits for Save. Each test names the finding it guards.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,mapLimits,maskHex} from '../dist/fp400-zone-card.js';

const desk={name:'Desk',x_min:-115,x_max:85,y_min:-19,y_max:131,absence_timeout:3};
const square={type:'interference',op:'add',rect:{x_min:0,x_max:100,y_min:100,y_max:200}};
// A card on a wall sensor with its zones loaded and ignore spots ready, without a page.
function card(){
    const c=Object.create(FP400ZoneCard.prototype),states={},els={};
    Object.assign(c,{config:{device:'fp'},fp:{label:'fp',keys:null},saved:{1:desk},drafts:{1:{...desk}},base:{},dirty:new Set(),loaded:new Set([1,2,3,4,5,6,7,8]),saving:false,mode:'select',zoneMode:'software',modeChosen:true,
        rotation:0,limits:mapLimits('wall'),gridY0:0,snap:50,areaType:'interference',areaTool:'add',pendingAreas:[],pendingClears:new Set(),overwriteNative:new Set(),busy:{},panel:'zones',mounted:true,builtIn:'en'});
    for(const f of ['render','renderMap','renderList','renderInspector','renderLive','renderButtons'])c[f]=()=>{};
    c.notice=(text,type)=>{c.message=text;c.type=type;};
    c.shadowRoot={querySelector:s=>els[s]??={contains:()=>false}};c.els=els;
    states['text.fp_software_zone_1_config']={state:JSON.stringify(desk)};
    states['sensor.fp_interference_mask_hex']={state:'0'.repeat(80)};
    for(const k of ['zone_add','zone_remove','clear'])states[`text.fp_interference_${k}`]={state:'unknown'};
    states['select.fp_installation_mode']={state:'wall',attributes:{options:['wall','ceiling']}};
    states['select.fp_side_installation']={state:'wall',attributes:{options:['wall','left_corner','right_corner']}};
    states['number.fp_map_rotation']={state:'0',attributes:{min:-180,max:180}};
    states['select.fp_coordinate_reverse']={state:'disabled',attributes:{options:['disabled','enabled','auto']}};
    states['select.fp_presence_sensitivity']={state:'medium',attributes:{options:['low','medium','high']}};
    c.calls=[];
    c._hass={user:{is_admin:false},states,callService:async(domain,service,data)=>{c.calls.push({domain,service,...data});if(domain==='select')states[data.entity_id]={...states[data.entity_id],state:data.option};}};
    return c;
}

test('F2: Done and Esc leave Areas but keep every painted shape and clear; only Discard drops them',()=>{
    const c=card();
    c.action('areas');assert.equal(c.mode,'areas');
    c.action('areas');assert.equal(c.mode,'select');assert.equal(c.message,'Areas closed.','with nothing painted, Done just closes');
    c.action('areas');c.pendingAreas.push({...square});c.pendingClears.add('interference');
    c.action('areas');
    assert.equal(c.mode,'select');assert.equal(c.pendingAreas.length,1);assert.equal(c.pendingClears.size,1);
    assert.equal(c.message,'2 unsaved area edits. Save to apply, or Discard to drop them.','the way out it names is still on screen');
    c.action('areas');c.svg={};c.keyDown({key:'Escape',target:c.svg});
    assert.equal(c.mode,'select');assert.equal(c.pendingAreas.length,1);assert.equal(c.pendingClears.size,1);
    c.action('discard');assert.equal(c.pendingAreas.length,0);assert.equal(c.pendingClears.size,0);assert.equal(c.message,'Changes discarded.');
});

test('F19: a failed or unconfirmed area save stays in Areas with its edits; only a full save leaves the tool',async()=>{
    const c=card();c.mode='areas';c.pendingAreas=[{...square}];
    c._hass.callService=async()=>{throw new Error('Home Assistant refused it.');};
    await c.save();
    assert.equal(c.mode,'areas','a failed call');assert.equal(c.pendingAreas.length,1);assert.equal(c.saving,false);assert.match(c.message,/refused/);
    c._hass.callService=async()=>{};c.waitForMask=async(type,test,message)=>{throw new Error(message);};
    await c.save();
    assert.equal(c.mode,'areas','a write the sensor never confirmed');assert.equal(c.pendingAreas.length,1);assert.match(c.message,/not confirmed/);
    c.waitForMask=async()=>{};
    await c.save();
    assert.equal(c.mode,'select');assert.equal(c.pendingAreas.length,0);assert.match(c.message,/^Saved/);
    // Outside Areas a failed save still lands on the usual select mode.
    c.mode='draw';c.mark(1,{...desk,name:'Office'});c.confirm=async()=>{throw new Error('Zone 1 was not confirmed.');};
    await c.save();assert.equal(c.mode,'select');assert.equal(c.dirty.has(1),true);
});

test('F21: Mounted on, Wall position, Swap left and right and Turn the map wait while zone or area edits are unsaved; other settings do not',async()=>{
    const c=card(),row=(domain,key,extra)=>c.settingRow(domain,key,'Label',extra);
    const mounted=()=>row('select','installation_mode',{wall:'Wall',ceiling:'Ceiling'}),side=()=>row('select','side_installation',{wall:'Flat on the wall',left_corner:'Left corner',right_corner:'Right corner'});
    const turn=()=>row('number','map_rotation',{unit:'°'}),swap=()=>row('select','coordinate_reverse',{disabled:'No',enabled:'Yes',auto:'Automatic'}),sensitivity=()=>row('select','presence_sensitivity',{low:'Low',medium:'Medium',high:'High'});
    const off=html=>/<(select|input)[^>]* disabled/.test(html);
    assert.deepEqual([mounted(),side(),swap(),turn(),sensitivity()].map(off),[false,false,false,false,false],'nothing unsaved: all work');
    c.mark(1,{...desk,name:'Office'});
    assert.deepEqual([mounted(),side(),swap(),turn(),sensitivity()].map(off),[true,true,true,true,false],'a zone edit waits');
    c.panel='settings';c.renderSettings();
    assert.match(c.els['#settings'].innerHTML,/<p class="small-note lock-note">Save or discard your changes before you change how the sensor is mounted or turn the map\.<\/p>/);
    await c.applySetting({dataset:{setting:'select.fp_installation_mode'},value:'ceiling'});
    assert.deepEqual(c.calls,[],'nothing is sent while edits wait');assert.equal(c.type,'error');
    c.action('discard');c.pendingAreas.push({...square});
    assert.equal(off(turn()),true,'an area edit waits too');
    c.action('discard');c.renderSettings();
    assert.doesNotMatch(c.els['#settings'].innerHTML,/lock-note/);
    await c.applySetting({dataset:{setting:'select.fp_installation_mode'},value:'ceiling'});
    assert.deepEqual(c.calls.map(x=>[x.service,x.entity_id,x.option]),[['select_option','select.fp_installation_mode','ceiling']],'without edits it applies at once, with no question');
    assert.equal(c.message,'Saved: Mounted on.');
});

test('F14: sensor-zone Paint stays on after a stroke, until the other tool, the same tool again, Delete zone or Esc',()=>{
    const c=card(),cell=maskHex(new Set([70,71]));
    Object.assign(c,{zoneMode:'native',saved:{1:{name:'Sensor desk',mask_hex:cell}},drafts:{1:{name:'Sensor desk',mask_hex:cell}},selected:1});
    c._hass.states['text.fp_native_zone_1_config']={state:JSON.stringify({name:'Sensor desk',mask_hex:cell})};c._hass.states['sensor.fp_native_zone_1_status']={state:'ready'};
    c.svg={classList:{add(){},remove(){}},focus(){},setPointerCapture(){},hasPointerCapture:()=>false};
    const stroke=(from,to)=>{c.point=()=>from;c.pointerDown({pointerId:1,button:0,target:{closest:()=>null},preventDefault(){}});c.point=()=>to;c.pointerMove({pointerId:1});c.pointerEnd({pointerId:1});};
    const paint=tool=>c.action('native-paint',{dataset:{tool}});
    paint('add');assert.equal(c.mode,'native-paint');
    stroke({x:-125,y:225},{x:-25,y:275});assert.equal(c.mode,'native-paint','still painting after the first stroke');assert.equal(c.dirty.has(1),true);
    paint('remove');assert.equal(c.mode,'native-paint');assert.equal(c.nativeTool,'remove');
    paint('remove');assert.equal(c.mode,'select','pressing the tool that is on turns it off');
    paint('add');c.action('delete');assert.equal(c.mode,'select','a deleted zone is not painted back');
    c.action('discard');paint('add');c.keyDown({key:'Escape',target:c.svg});assert.equal(c.mode,'select');
});
// Review 12-24: while a setting that moves the whole map waits for the sensor, nothing is drawn on the old map.
test('Draw zone and Areas wait while Mounted on or Turn the map is being confirmed',()=>{
    const c=card();
    c.busy={'select.fp_installation_mode':true};
    c.action('draw');assert.equal(c.mode,'select');assert.match(c.message,/still confirming how it is mounted/);
    c.action('areas');assert.equal(c.mode,'select');
    c.busy={};c.action('draw');assert.equal(c.mode,'draw','once it is confirmed, they work');
});
