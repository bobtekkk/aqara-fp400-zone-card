// How the card finds its FP400 and the FP400's entities, and what it allows with an older converter (audit 2026-12-22).
// Unique IDs are made the way Zigbee2MQTT makes them (lib/extension/homeassistant.ts):
// <ieee>_<object_id>_<MQTT base topic>, where a switch's object_id is switch_<key> and every other one is the key.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,registryFp400s,gridStart} from '../dist/fp400-zone-card.js';

const uid=(ieee,entityId,key,base='zigbee2mqtt')=>`${ieee}_${entityId.startsWith('switch.')?'switch_':''}${key}_${base}`;
const ZONES=[1,2,3,4,5,6,7,8];
// One FP400's registry entries: zone configurations and a few settings, with entity IDs <prefix>_<key> unless renamed.
function fp400(ieee,prefix,{base='zigbee2mqtt',device=`${ieee}-device`,renamed={},off=[]}={}){
    const items=[...ZONES.map(n=>['text',`software_zone_${n}_config`]),['select','presence_sensitivity'],['switch','ai_high_precision'],['switch','people_only'],['sensor','targets_xy']];
    const entries={};
    for(const [domain,key] of items){
        const entityId=renamed[`${domain}.${key}`]??`${domain}.${prefix}_${key}`;
        entries[entityId]={entity_id:entityId,unique_id:uid(ieee,entityId,key,base),device_id:device,platform:'mqtt',...(off.includes(`${domain}.${key}`)?{disabled_by:'user'}:{})};
    }
    return entries;
}
function card({states={},config={}}={}){
    const c=Object.create(FP400ZoneCard.prototype);
    Object.assign(c,{zoneMode:'software',config,saved:{},drafts:{},base:{},dirty:new Set(),loaded:new Set(),overwriteNative:new Set(),pendingAreas:[],pendingClears:new Set(),areaType:'interference',areaTool:'add',mode:'select',saving:false,busy:{},rotation:0,gridY0:0,mqttBaseTopic:null,mqttFriendlyName:null,mqttGeneration:0,loadingGrace:15000,
        _hass:{states,user:{is_admin:false}},notice(text,type){this.message=text;this.messageType=type;},render(){},mount(){this.mounted=true;},ensureTrackingSubscription:async()=>{}});
    for(const f of ['renderList','renderInspector','renderMap','renderLive','renderButtons','renderSettings'])c[f]=()=>{};
    c.shadowRoot={querySelector:()=>({contains:()=>false})};
    return c;
}
// What Home Assistant shows: a state for every entity that is on, and hass.entities without the ones turned off
// (config/entity_registry/list_for_display leaves them out). get_entries still returns those.
function homeAssistant(entries,devices={}){
    const on=Object.values(entries).filter(e=>!e.disabled_by);
    const states=Object.fromEntries(on.map(e=>[e.entity_id,{state:e.entity_id.startsWith('text.')?'clear':'off',attributes:{}}]));
    const entities=Object.fromEntries(on.map(e=>[e.entity_id,{entity_id:e.entity_id,device_id:e.device_id,platform:'mqtt'}]));
    return {states,entities,devices,user:{is_admin:true},callWS:async({type,entity_ids})=>{
        assert.equal(type,'config/entity_registry/get_entries');
        return Object.fromEntries(entity_ids.map(id=>[id,entries[id]?{...entries[id]}:null]));
    }};
}
// A card that read the registry, like it does in Home Assistant.
async function loaded(entries,config={},devices={}){
    const hass=homeAssistant(entries,devices),c=card({states:hass.states});c._hass=hass;
    Object.defineProperty(c,'hass',{get(){return this._hass;},set(){}});
    c.setConfig(config);await c.loadRegistry(hass.entities);
    return c;
}

test('device: office is the FP400 named office, never office_desk paired before it',()=>{
    const entries={...fp400('0x00000000000000aa','office_desk'),...fp400('0x00000000000000bb','office')};
    const pick=device=>{const c=card({states:homeAssistant(entries).states,config:{device}});c.registry=registryFp400s(entries);c.resolveDevice();return c;};
    let c=pick('office');
    assert.equal(c.fp.ieee,'0x00000000000000bb');assert.equal(c.entity('text','software_zone_1_config'),'text.office_software_zone_1_config');assert.equal(c.deviceNote,null);
    assert.equal(pick('office_desk').fp.ieee,'0x00000000000000aa');
    assert.equal(pick('0x00000000000000aa').fp.label,'office_desk','an IEEE address still picks its FP400');
    // Home Assistant adds _2 when a second FP400 has the same name; the one without it is office.
    const twins={...fp400('0x00000000000000cc','office',{renamed:Object.fromEntries(['text.software_zone_1_config','select.presence_sensitivity','switch.people_only'].map(k=>[k,`${k.split('.')[0]}.office_${k.split('.')[1]}_2`]))}),...fp400('0x00000000000000bb','office')};
    c=card({states:homeAssistant(twins).states,config:{device:'office'}});c.registry=registryFp400s(twins);c.resolveDevice();
    assert.equal(c.fp.ieee,'0x00000000000000bb');
    // Only office_desk left (office renamed): the card may show the only FP400, but must say it is not office.
    const alone=fp400('0x00000000000000aa','office_desk');
    c=card({states:homeAssistant(alone).states,config:{device:'office'}});c.registry=registryFp400s(alone);c.resolveDevice();
    assert.match(c.deviceNote??'',/device: office, which Home Assistant doesn't have/);
});

test('an entity-ID name still finds an FP400 whose zone 1 was renamed, but only when exactly one FP400 matches it',()=>{
    const renamed={'text.software_zone_1_config':'text.kitchen_zone_configuration'};
    const one={...fp400('0x00000000000000aa','kitchen_fp400',{renamed}),...fp400('0x00000000000000bb','hall')};
    let c=card({states:homeAssistant(one).states,config:{device:'kitchen_fp400'}});c.registry=registryFp400s(one);c.resolveDevice();
    assert.equal(c.fp.ieee,'0x00000000000000aa');assert.equal(c.fp.label,'0x00000000000000aa','its name is the IEEE address');assert.equal(c.deviceNote,null);
    assert.equal(c.entity('text','software_zone_1_config'),'text.kitchen_zone_configuration');
    // Two FP400s that each have an entity called kitchen_fp400_<key> (one of them renamed by hand).
    const two={...fp400('0x00000000000000aa','kitchen_fp400',{renamed:{...renamed,'switch.people_only':'switch.kitchen_people'}}),
        ...fp400('0x00000000000000bb','other',{renamed:{'text.software_zone_1_config':'text.other_zone','switch.people_only':'switch.kitchen_fp400_people_only'}})};
    c=card({states:homeAssistant(two).states,config:{device:'kitchen_fp400'}});c.registry=registryFp400s(two);c.resolveDevice();
    assert.equal(c.fp.keys,null,'two FP400s match: the card picks neither');assert.match(c.deviceNote,/Change device: to one of: 0x00000000000000aa, 0x00000000000000bb/);
});

test('the registry finds FP400s on any Zigbee2MQTT base topic, with their switches',()=>{
    const renamed={'select.presence_sensitivity':'select.office_detection','switch.ai_high_precision':'switch.office_recognition','switch.people_only':'switch.office_people'};
    for(const base of ['zigbee2mqtt','z2m','zigbee2mqtt_upstairs','home/zigbee_2']){
        const found=registryFp400s(fp400('0x54ef440000000001','office',{base,renamed}));
        assert.equal(found.length,1,base);
        const c=card();c.fp=found[0];c.config={};
        assert.equal(c.fp.baseTopic,base);assert.equal(c.device,'office',base);
        assert.equal(c.entity('select','presence_sensitivity'),'select.office_detection',base);
        assert.equal(c.entity('switch','ai_high_precision'),'switch.office_recognition',`${base}: switch unique IDs carry switch_`);
        assert.equal(c.entity('switch','people_only'),'switch.office_people',base);
        assert.equal(c.entity('text','software_zone_3_config'),'text.office_software_zone_3_config',base);
    }
});

test('live dots use the FP400\'s own base topic and Zigbee2MQTT name, unless the card sets mqtt_base_topic',async()=>{
    const entries=fp400('0x54ef440000000001','living_room_fp400',{base:'z2m',device:'dev1'}),devices={dev1:{name:'Living Room FP400',name_by_user:'Lounge'}};
    let c=await loaded(entries,{},devices);
    assert.ok(c.registry,'the registry was read');assert.equal(c.fp.deviceId,'dev1');
    assert.equal(c.mqttDeviceTopic(),'z2m/Living Room FP400');
    c=await loaded(entries,{mqtt_base_topic:'custom/base/'},devices);
    assert.equal(c.mqttDeviceTopic(),'custom/base/Living Room FP400','the card setting wins');
    c=card({states:{'text.fp_software_zone_1_config':{state:'clear'}}});c.setConfig({});
    assert.equal(c.mqttDeviceTopic(),'zigbee2mqtt/fp','without the registry, Zigbee2MQTT\'s default base topic');
    assert.throws(()=>c.setConfig({mqtt_base_topic:'  '}),/mqtt_base_topic must be non-empty/);
});

test('two Zigbee2MQTT instances never mix up their FP400s',async()=>{
    const entries={...fp400('0x54ef440000000001','hall',{device:'hall'}),...fp400('0x54ef440000000002','upstairs',{base:'zigbee2mqtt_upstairs',device:'up'})};
    const devices={hall:{name:'Hall FP400'},up:{name:'Upstairs FP400'}};
    let c=await loaded(entries,{device:'upstairs'},devices);
    assert.equal(c.registry.length,2);assert.equal(c.deviceNote,null);
    assert.equal(c.fp.ieee,'0x54ef440000000002');assert.equal(c.entity('text','software_zone_1_config'),'text.upstairs_software_zone_1_config');
    assert.equal(c.mqttDeviceTopic(),'zigbee2mqtt_upstairs/Upstairs FP400');
    c=await loaded(entries,{device:'hall'},devices);
    assert.equal(c.entity('switch','people_only'),'switch.hall_people_only');assert.equal(c.mqttDeviceTopic(),'zigbee2mqtt/Hall FP400');
    // A sensor moved from one instance to the other leaves old entities: each base topic keeps its own.
    const moved=registryFp400s({...fp400('0x54ef440000000003','old',{base:'upstairs'}),...fp400('0x54ef440000000003','new',{base:'zigbee2mqtt_upstairs'})});
    assert.deepEqual(moved.map(d=>[d.baseTopic,d.label,d.keys['switch.people_only']]),[['upstairs','old','switch.old_people_only'],['zigbee2mqtt_upstairs','new','switch.new_people_only']]);
});

test('a zone configuration turned off in Home Assistant leaves out just that zone, and the card says which entity',t=>{
    t.mock.timers.enable({apis:['Date'],now:1e6});
    const states=Object.fromEntries(ZONES.filter(n=>n!==8).map(n=>[`text.fp_software_zone_${n}_config`,{state:'clear'}]));
    const c=card({states,config:{device:'fp'}});c.fp={label:'fp',keys:null};c.sync();
    // Only after a while: a zone may still be on its way. The card's clock looks again.
    assert.equal(c.firstFit,undefined);t.mock.timers.tick(15001);c.offCheck();
    assert.equal(c.zonesKnown,true);assert.equal(c.firstFit,true,'the map is ready and Draw zone works');
    assert.match(c.message,/^Zone 8 is left out: text\.fp_software_zone_8_config is turned off or missing in Home Assistant\./);assert.equal(c.messageType,'error');
    assert.doesNotMatch(c.message,/Zigbee2MQTT/);
    assert.equal(c.freeId(),1);
    for(const n of ZONES.filter(n=>n!==8))states[`text.fp_software_zone_${n}_config`]={state:JSON.stringify({name:`Z${n}`,x_min:0,x_max:100,y_min:0,y_max:100})};
    c.sync();
    assert.equal(c.freeId(),null,'a zone Home Assistant doesn\'t have is never drawn into');
    assert.equal(Object.keys(c.savedZones('software')).length,7);assert.equal(c.modeChosen,true);
    // Two turned off: both are named.
    delete states['text.fp_software_zone_3_config'];
    const d=card({states,config:{device:'fp'}});d.fp={label:'fp',keys:null};d.sync();t.mock.timers.tick(15001);d.offCheck();
    assert.match(d.message,/^Zones 3, 8 are left out: text\.fp_software_zone_3_config, text\.fp_software_zone_8_config are turned off/);
    // Nothing at all is still "no zone controls", and a zone not sent yet still waits.
    const none=card({states:{},config:{device:'fp'}});none.fp={label:'fp',keys:null};none.sync();t.mock.timers.tick(15001);none.offCheck();assert.equal(none.zonesKnown,false);
    const late=card({states:{...states,'text.fp_software_zone_1_config':{state:'unknown'}},config:{device:'fp'}});late.fp={label:'fp',keys:null};late.sync();t.mock.timers.tick(15001);late.offCheck();assert.equal(late.firstFit,undefined);
});

test('with zone 1\'s configuration turned off the card still finds its FP400, with or without the registry',async t=>{
    t.mock.timers.enable({apis:['Date'],now:1e6});
    const entries=fp400('0x54ef440000000001','fp',{off:['text.software_zone_1_config']});
    const plain=card({states:homeAssistant(entries).states});plain.config={device:null};plain.resolveDevice();
    assert.equal(plain.device,'fp','found by its other zones');
    const c=await loaded(entries);
    assert.ok(c.registry,'the registry has it');assert.equal(c.device,'fp');assert.equal(c.fp.ieee,'0x54ef440000000001');
    c.sync();t.mock.timers.tick(15001);c.offCheck();
    assert.equal(c.firstFit,true);assert.match(c.message,/^Zone 1 is left out: text\.fp_software_zone_1_config is turned off/);
});

test('on the ceiling, areas need a converter with the centred grid (0.7+, which has people_only)',()=>{
    const states={'select.fp_installation_mode':{state:'ceiling'}};
    for(const t of ['interference','entry_exit','edge']){states[`sensor.fp_${t}_mask_hex`]={state:'0'.repeat(80)};for(const k of ['zone_add','zone_remove','clear'])states[`text.fp_${t}_${k}`]={state:'unknown'};}
    const c=card({states,config:{device:'fp'}});c.fp={label:'fp',keys:null};c.gridY0=gridStart('ceiling');
    assert.equal(c.areaReady('interference'),false,'converter 0.6.3 would put the cells 5 m away');
    assert.equal(c.areasPanel().match(/Needs the newer converter/g)?.length,3);
    c.action('areas');
    assert.equal(c.mode,'select');assert.match(c.message,/^On the ceiling, areas need the newer converter\./);
    states['switch.fp_people_only']={state:'off'};
    assert.equal(c.areaReady('interference'),true);assert.doesNotMatch(c.areasPanel(),/newer converter/);
    delete states['switch.fp_people_only'];c.gridY0=gridStart('wall');
    assert.equal(c.areaReady('interference'),true,'on a wall every converter uses the same grid');
});

// Review of the fixes above: the "left out" message must stay true while zones arrive, come back, or go.
const zone=(n,name)=>[`text.fp_software_zone_${n}_config`,{state:name?JSON.stringify({name,x_min:0,x_max:100,y_min:0,y_max:100}):'clear'}];
function watched(states){
    const c=card({states,config:{device:'fp'}});c.fp={label:'fp',keys:null};c.registryRead=true;
    c.shadowRoot={querySelector:s=>s==='#message'?{textContent:c.message}:{contains:()=>false}};
    return c;
}
test('zones that Zigbee2MQTT discovery sends a moment later are never called turned off',t=>{
    t.mock.timers.enable({apis:['Date'],now:1e6});
    // First pairing with the card open: zones 1-3 are there, the rest are still on their way.
    const states=Object.fromEntries([1,2,3].map(n=>zone(n)));
    const c=watched(states);c.sync();
    assert.equal(c.firstFit,undefined);assert.equal(c.message,undefined,'no false "left out" message');assert.deepEqual(c.offZones(),[]);
    t.mock.timers.tick(10000);Object.assign(states,Object.fromEntries([4,5].map(n=>zone(n))));c.sync();
    t.mock.timers.tick(10000);c.offCheck();
    assert.equal(c.firstFit,undefined,'15 s since the last zone arrived, not since the card opened');
    Object.assign(states,Object.fromEntries([6,7,8].map(n=>zone(n))));c.sync();
    assert.equal(c.firstFit,true);assert.equal(c.loaded.size,8);assert.equal(c.message,'All changes are saved.');
});
test('the "left out" message goes away when that zone is turned on again, and follows a zone turned off later',t=>{
    t.mock.timers.enable({apis:['Date'],now:1e6});
    const states=Object.fromEntries([zone(1,'Desk'),...[2,3,4,5,6,7].map(n=>zone(n))]);
    const c=watched(states);c.sync();t.mock.timers.tick(15001);c.offCheck();
    assert.match(c.message,/^Zone 8 is left out/);assert.equal(c.messageType,'error');
    // Turned on again in Home Assistant: the zone loads and the message no longer says it is off.
    states['text.fp_software_zone_8_config']={state:'unavailable'};c.sync();
    assert.equal(c.message,'All changes are saved.');assert.notEqual(c.messageType,'error');
    Object.assign(states,Object.fromEntries([zone(8)]));c.sync();assert.equal(c.loaded.size,8);assert.equal(c.message,'All changes are saved.');
    // Zone 7 turned off with the card open: named once it stayed away for a while, and only it.
    delete states['text.fp_software_zone_7_config'];c.sync();c.offCheck();assert.equal(c.message,'All changes are saved.');
    t.mock.timers.tick(15001);c.offCheck();assert.match(c.message,/^Zone 7 is left out: text\.fp_software_zone_7_config is turned off/);
    // Something else said since: turning zone 7 back on doesn't overwrite it.
    c.notice('1 zone with unsaved changes.');Object.assign(states,Object.fromEntries([zone(7)]));c.sync();
    assert.equal(c.message,'1 zone with unsaved changes.');
});
test('the README example does not pin mqtt_base_topic, which would override the base topic the card finds',async()=>{
    const {readFile}=await import('node:fs/promises');
    const readme=await readFile(new URL('../README.md',import.meta.url),'utf8');
    const examples=[...readme.matchAll(/```yaml\n([\s\S]*?)```/g)].map(m=>m[1]).filter(y=>/custom:fp400-zone-card/.test(y));
    assert.ok(examples.length>0);
    for(const y of examples)assert.doesNotMatch(y,/^\s*mqtt_base_topic:/m);
});
