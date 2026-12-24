// What the card says about its zones while it cannot read them (L12), and the names new zones get (F18).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,defaultNames,useLanguage,tr} from '../dist/fp400-zone-card.js';
import {entityRegistry} from './helpers/entity-registry.mjs';

function card(zones){
    const c=Object.create(FP400ZoneCard.prototype);
    Object.assign(c,{config:{device:'fp'},zoneMode:'software',saved:{},drafts:{},base:{},dirty:new Set(),loaded:new Set(),overwriteNative:new Set(),pendingAreas:[],pendingClears:new Set(),loadingGrace:15000,
        _hass:{states:{},user:{is_admin:true},callService:async()=>{}},notice(text,type){this.message=text;this.messageType=type;}});
    zones.forEach((state,i)=>{if(state!==undefined)c._hass.states[`text.fp_software_zone_${i+1}_config`]={state};});
    return c;
}
const eight=state=>Array(8).fill(state);

test('Zigbee2MQTT down is told apart from zones still on their way (L12)',()=>{
    assert.equal(card(eight('unavailable')).offline(),true,'every zone control is unavailable');
    assert.equal(card(eight('unavailable')).waitingOffline,true,'and nothing could be read yet');
    assert.equal(card(eight('unknown')).offline(),false,'unknown is still loading: the 15 s wait stays');
    assert.equal(card([...eight('unavailable').slice(0,7),'unknown']).offline(),false,'one still loading is not offline');
    assert.equal(card([...eight('unavailable').slice(0,6),undefined,undefined]).offline(),true,'zones Home Assistant does not have are left out');
    assert.equal(card(eight(undefined)).offline(),false,'no zone controls at all is another problem');
    const c=card(eight('unavailable'));c.zoneMode='native';
    assert.equal(c.offline(),false,'each kind of zone on its own');
    const known=card(eight('unavailable'));for(let id=1;id<=8;id++)known.loaded.add(id);
    assert.equal(known.waitingOffline,false,'zones read before stay on show');
});

test('a new zone is named in the card\'s language, and every language\'s default counts as unnamed (F18)',()=>{
    try{
        useLanguage('it');assert.equal(tr('Zone {id}',{id:3}),'Zona 3');
        useLanguage('en');assert.equal(tr('Zone {id}',{id:3}),'Zone 3');
    }finally{useLanguage('en');}
    assert.deepEqual(defaultNames(3),['Zone 3','Zona 3']);
});

for(const name of ['Zone 1','Zona 1'])test(`a zone still called "${name}" keeps Home Assistant's own entity names, in any card language (F18)`,async()=>{
    for(const language of ['en','it'])try{
        useLanguage(language);
        const c=card([]),id=(domain,key)=>`${domain}.fp_software_zone_1_${key}`;
        const r=entityRegistry(c._hass,{[id('binary_sensor','occupancy')]:null,[id('sensor','count')]:null,[id('text','config')]:null});
        const zone={name,x_min:0,x_max:100,y_min:0,y_max:100,absence_timeout:3};
        await c.nameEntities('software',{1:zone},{1:null});
        assert.deepEqual(Object.values(r.entries).map(e=>e.name),[null,null,null],`${language}: no "${name} occupancy"`);
        await c.nameEntities('software',{1:{...zone,name:'Studio'}},{1:zone});
        assert.deepEqual(Object.values(r.entries).map(e=>e.name),['Studio occupancy','Studio people','Studio zone configuration'],`${language}: a real name is used`);
        // "Zone 1 occupancy", as cards up to 0.7.3 named them, is still the card's own to change.
        for(const e of Object.values(r.entries))e.name=e.entity_id.startsWith('text.')?null:e.name.replace('Studio',name);
        await c.nameEntities('software',{1:{...zone,name:'Desk'}},{1:null});
        assert.deepEqual(Object.values(r.entries).map(e=>e.name),['Desk occupancy','Desk people','Desk zone configuration'],`${language}: "${name} …" names are the card's`);
    }finally{useLanguage('en');}
});
