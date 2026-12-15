import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,maskHex} from '../dist/fp400-zone-card.js';
// Which zones the card opens on (#29).
const software=JSON.stringify({name:'Desk',x_min:0,x_max:100,y_min:0,y_max:100}),native=JSON.stringify({name:'Sofa',mask_hex:maskHex([1,2])});
function storage(items={}){const kept=new Map(Object.entries(items));return {kept,getItem:key=>kept.get(key)??null,setItem:(key,value)=>{kept.set(key,value);}};}
const use=value=>Object.defineProperty(globalThis,'localStorage',{value,configurable:true,writable:true});
afterEach(()=>{delete globalThis.localStorage;});
// A card that was just opened: zones maps each kind to the saved state of its zone 1 (the rest are clear), or to nothing at all.
function opened(zones){
    const c=Object.create(FP400ZoneCard.prototype);
    Object.assign(c,{zoneMode:'software',config:{device:'fp'},saved:{},drafts:{},base:{},dirty:new Set(),loaded:new Set(),overwriteNative:new Set(),pendingAreas:[],pendingClears:new Set(),saving:false,busy:{},rotation:0,_hass:{states:{},user:{is_admin:false}},notice(text){this.message=text;},render(){}});
    for(const f of ['renderList','renderInspector','renderMap','renderLive','renderButtons','renderSettings'])c[f]=()=>{};
    c.shadowRoot={querySelector:()=>({contains:()=>false})};
    c.set=zones=>{for(const [kind,first] of Object.entries(zones))for(let n=1;n<=8;n++)c._hass.states[`text.fp_${kind}_zone_${n}_config`]={state:n===1?first:['unknown','unavailable'].includes(first)?first:'clear'};c.sync();};
    c.set(zones);return c;
}
test('the first time, the card opens on native zones only if those are the only ones in use',()=>{
    for(const [zones,mode] of [[{software},'software'],[{software,native},'software'],[{software:'clear',native},'native'],[{software:'clear',native:'clear'},'software'],
        [{software:'clear',native:'unmanaged'},'software']])assert.equal(opened(zones).zoneMode,mode,JSON.stringify(zones));
    const c=opened({software:'clear',native});assert.equal(c.loaded.size,8);assert.equal(c.drafts[1].name,'Sofa','its zones are loaded right away');
});
test('after that it opens on the zones used last in this browser',()=>{
    const local=storage();use(local);
    const c=opened({software,native});c.switchZones();assert.equal(c.zoneMode,'native');
    assert.equal(opened({software,native}).zoneMode,'native');
    const again=opened({software:'clear',native});again.switchZones();assert.equal(again.zoneMode,'software');
    assert.equal(opened({software:'clear',native}).zoneMode,'software','the last choice beats what is in use');
    assert.deepEqual([...local.kept],[['fp400-zone-card:fp:zones','software']]);
});
test('without native zones in Zigbee2MQTT the card opens on software zones, whatever it remembers',()=>{
    use(storage({'fp400-zone-card:fp:zones':'native'}));
    const c=opened({software});assert.equal(c.zoneMode,'software');assert.equal(c.drafts[1].name,'Desk');
    use(storage({'fp400-zone-card:fp:zones':'something else'}));assert.equal(opened({software,native}).zoneMode,'software');
});
test('the card decides when the zones are known, and then sticks to it',()=>{
    const c=opened({software:'unavailable',native:'unavailable'});assert.equal(c.zoneMode,'software');
    c.set({software:'clear',native:'unknown'});assert.equal(c.zoneMode,'software');
    const late=opened({software:'unknown',native});assert.equal(late.zoneMode,'software','native zones alone do not say that software ones are unused');
    late.set({software:'clear'});assert.equal(late.zoneMode,'native');
    const open=opened({software,native});open.set({software:'clear'});assert.equal(open.zoneMode,'software','deleting the last software zone does not switch an open card');
});
test('a card that finds its entities late does not switch while someone is editing',()=>{
    use(storage({'fp400-zone-card:fp:zones':'native'}));
    const start=edit=>{const c=opened({software});c.modeChosen=false;c._hass.entities={};c._hass.callWS=async()=>({});c.sync();assert.equal(c.modeChosen,false,'the registry was not read yet');if(edit)c.dirty.add(1);c.registryRead=true;c.set({native});return c;};
    assert.equal(start(false).zoneMode,'native');
    const c=start(true);assert.equal(c.zoneMode,'software');c.dirty.clear();c.sync();assert.equal(c.zoneMode,'software');
});
test('switching works without storage, and the card does not switch back by itself',()=>{
    use({getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');}});
    const c=opened({software:'clear',native});assert.equal(c.zoneMode,'native');
    c.switchZones();assert.equal(c.zoneMode,'software');c.sync();assert.equal(c.zoneMode,'software');
});
test('another FP400 in the same card gets its own choice',()=>{
    const c=opened({software:'clear',native});c.fp={label:'fp',keys:null};assert.equal(c.zoneMode,'native');
    c.config={device:'hall'};for(let n=1;n<=8;n++)c._hass.states[`text.hall_software_zone_${n}_config`]={state:n===1?software:'clear'};
    c.resolveDevice();c.sync();assert.equal(c.device,'hall');assert.equal(c.zoneMode,'software');assert.equal(c.drafts[1].name,'Desk');
});
