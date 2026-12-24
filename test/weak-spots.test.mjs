// Weak spots found on the owner's own dashboard (panel view, 2276 x 1300), 2026-12-24. The e2e scenario WEAK drives the
// same fixes with real mouse and keyboard; these check the logic underneath. Each test names the item it guards.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,mapLimits} from '../dist/fp400-zone-card.js';
import {inZone} from '../z2m/aqara-fp400.mjs';

const desk={name:'Desk',x_min:-115,x_max:85,y_min:-19,y_max:131,absence_timeout:3};
// A card on a wall sensor with Desk saved, without a page.
function card(){
    const c=Object.create(FP400ZoneCard.prototype),states={};
    Object.assign(c,{config:{device:'fp'},fp:{label:'fp',keys:null},saved:{1:desk},drafts:{1:{...desk}},base:{},dirty:new Set(),loaded:new Set([1,2,3,4,5,6,7,8]),saving:false,mode:'select',zoneMode:'software',modeChosen:true,
        rotation:0,limits:mapLimits('wall'),gridY0:0,snap:50,areaType:'interference',areaTool:'add',pendingAreas:[],pendingClears:new Set(),overwriteNative:new Set(),busy:{},panel:'zones',mounted:true,builtIn:'en',
        selected:null,target:null,view:{x:-400,y:-50,width:800,height:900}});
    for(const f of ['build','render','renderMap','renderList','renderInspector','renderLive','renderButtons','renderSettings'])c[f]=()=>{c.renders=(c.renders??0)+1;};
    c.notice=(text,type)=>{c.message=text;c.type=type;};
    c.focusedSettings=0;
    c.learnButton={closest:()=>null};
    c.shadowRoot={activeElement:null,querySelector:s=>s==='header [data-action="settings"]'?{focus:()=>{c.focusedSettings++;}}:s==='#settings'?{contains:el=>el===c.learnButton}:null};
    c.svg={classList:{remove(){},add(){}},focus(){}};
    c._hass={user:{is_admin:false},states};
    return c;
}
const occupied=(c,id,on)=>{c._hass.states[`binary_sensor.fp_software_zone_${id}_available`]={state:'on'};c._hass.states[`binary_sensor.fp_software_zone_${id}_occupancy`]={state:on?'on':'off'};};

test('B3: a held dot shows only inside a saved software zone that is still occupied, tested as the converter tests it',()=>{
    const c=card(),at=(x,y)=>c.inOccupiedZone({id:1,x,y});
    occupied(c,1,true);
    assert.equal(at(-25,82),true,'someone sitting at the desk');
    assert.equal(at(-160,260),false,'a dot outside every zone');
    assert.equal(at(85,0),false,'the right edge is outside, as in the converter');assert.equal(at(-115,-19),true,'the bottom-left corner is inside');
    occupied(c,1,false);assert.equal(at(-25,82),false,'the room emptied: the converter emptied the zone, so its last dots are ghosts');
    occupied(c,1,true);c._hass.states['binary_sensor.fp_software_zone_1_available']={state:'off'};assert.equal(at(-25,82),false,'a zone with no state yet');
    occupied(c,1,true);c.saved[1]=null;assert.equal(at(-25,82),false,'no saved zone');
    c.saved[1]='unmanaged';assert.equal(at(-25,82),false);
    c.saved[1]=desk;c.zoneMode='native';assert.equal(at(-25,82),false,'native zones never show held dots');
});

test('B3: a zone drawn on a turned map holds the same dots as the converter\'s inZone, in its own frame',()=>{
    const c=card(),turned={name:'Corner',x_min:0,x_max:200,y_min:100,y_max:300,absence_timeout:3,rotation:45};
    c.saved={1:turned};occupied(c,1,true);
    let inside=0;
    for(let x=-400;x<=400;x+=25)for(let y=-50;y<=600;y+=25){
        const t={id:1,x,y},want=inZone(t,turned);
        assert.equal(c.inOccupiedZone(t),want,`at ${x}, ${y}`);if(want)inside++;
    }
    assert.ok(inside>20,'the test covers the turned zone');
    // A spot inside the zone's own rectangle but outside it once turned, and the reverse.
    assert.equal(c.inOccupiedZone({id:1,x:150,y:250}),false);assert.equal(c.inOccupiedZone({id:1,x:-100,y:200}),true);
});

test('B4: the wheel zooms by how far it turned: a notch is x1.15, a touchpad tick barely moves, lines and pages count',()=>{
    const c=card(),start={x:-200,y:100,width:400,height:450},zoom=(deltaY,deltaMode=0)=>{c.view={...start};c.wheel({deltaY,deltaMode,preventDefault(){},clientX:0,clientY:0});return c.view.width/400;};
    c.point=()=>({x:0,y:400});
    assert.ok(Math.abs(zoom(100)-1.15)<.002,`a mouse notch out ${zoom(100)}`);assert.ok(Math.abs(zoom(-100)-1/1.15)<.002,'and in');
    assert.ok(zoom(4)<1.01,'a 4 px touchpad step');
    c.view={...start};
    for(let i=0;i<10;i++)c.wheel({deltaY:4,deltaMode:0,preventDefault(){},clientX:0,clientY:0});
    const w=c.view.width/400;assert.ok(w<1.1,`ten touchpad steps stay under 10%: ${w}`);
    assert.ok(Math.abs(zoom(3,1)-Math.exp(99*.0014))<.002,'three lines');assert.equal(zoom(1,2),zoom(300),'a page is as far as one event goes');
    assert.equal(zoom(5000),zoom(300),'a huge jump is capped');
});

test('B6: Discard of a new zone, or Delete of one, lets go of it; a saved zone marked for removal stays picked',()=>{
    const c=card();
    c.mark(3,{name:'Zone 3',x_min:100,x_max:200,y_min:300,y_max:400,absence_timeout:3});c.selected=3;
    c.action('discard');assert.equal(c.selected,null,'the drawn zone is gone');assert.equal(c.message,'Changes discarded.');
    c.mark(3,{name:'Zone 3',x_min:100,x_max:200,y_min:300,y_max:400,absence_timeout:3});c.selected=3;
    c.action('delete');assert.equal(c.selected,null);assert.equal(c.message,'New zone removed.');
    c.selected=1;c.action('delete');assert.equal(c.selected,1,'Desk waits for Save, so its panel still says so');assert.equal(c.dirty.has(1),true);
    c.action('discard');assert.equal(c.selected,1,'and comes back picked');assert.deepEqual(c.drafts[1],desk);
});

test('B7: with no tool on, Esc closes Settings first, then lets go of the picked zone; it never drops an edit',()=>{
    const c=card(),esc=()=>c.keyDown({key:'Escape',target:c.svg});
    c.selected=1;c.panel='settings';c.mark(1,{...desk,name:'Office'});
    c.keyDown({key:'Escape',target:c.learnButton});assert.equal(c.panel,'zones');assert.equal(c.selected,1,'Settings closes first');assert.equal(c.focusedSettings,1,'from inside it, the keyboard goes back to the Settings button');
    c.panel='settings';esc();assert.equal(c.panel,'zones');assert.equal(c.selected,1);assert.equal(c.focusedSettings,1,'from the map, the map keeps the keyboard');
    esc();assert.equal(c.selected,null);assert.equal(c.dirty.has(1),true,'the edit stays');assert.equal(c.drafts[1].name,'Office');
    c.selected=1;c.mode='draw';esc();assert.equal(c.mode,'select');assert.equal(c.selected,1,'Esc in Draw only leaves Draw');
    c.target=2;esc();assert.equal(c.target,null);assert.equal(c.selected,1,'and closes a dot panel first');
    const field={closest:s=>/input/.test(s)?field:null};c.panel='settings';c.keyDown({key:'Escape',target:field});assert.equal(c.panel,'settings','Esc in a field is the field\'s');
});

test('B1: a number field\'s steps wait and go as one value; typed text, Enter and leaving the field apply at once',async()=>{
    const c=card(),applied=[],input=(value,extra={})=>({type:'number',value,defaultValue:'10',isConnected:true,dataset:{setting:'number.fp_absence_timeout'},...extra});
    c.applySetting=(t,d)=>applied.push([t.value,d]);
    const field=input('11');c.shadowRoot.activeElement=field;
    assert.equal(c.holdStep(field),true,'a step of the focused field waits');
    field.value='12';assert.equal(c.holdStep(field),true);field.value='15';assert.equal(c.holdStep(field),true);
    assert.equal(applied.length,0);
    await new Promise(r=>setTimeout(r,900));
    assert.deepEqual(applied,[['15',undefined]],'one write, with every step in it');
    // Steps back to where they began send nothing.
    field.value='11';c.holdStep(field);field.value='10';c.holdStep(field);c.flushStep();assert.equal(applied.length,1);
    // Left before the wait is over: applied then, once.
    field.value='13';c.holdStep(field,['number','zone_1_absence_timeout','Zone 1 empty delay',{unit:'s'}]);c.flushStep();
    assert.deepEqual(applied.at(-1),['13',['number','zone_1_absence_timeout','Zone 1 empty delay',{unit:'s'}]],'the native delay keeps its own description');
    await new Promise(r=>setTimeout(r,900));assert.equal(applied.length,2,'and the timer does not send it again');
    // Enter, a field that lost the focus, a select or a switch: not held.
    field.value='14';c.enterAt={el:field,at:Date.now()};assert.equal(c.holdStep(field),false,'Enter');
    c.shadowRoot.activeElement=null;assert.equal(c.holdStep(field),false,'typed, then left');
    const select={type:'select-one'};c.shadowRoot.activeElement=select;assert.equal(c.holdStep(select),false);
    // A held step that the field then sends again on leaving is applied once, by the caller.
    c.shadowRoot.activeElement=field;field.value='16';c.holdStep(field);c.shadowRoot.activeElement=null;assert.equal(c.holdStep(field),false);
    await new Promise(r=>setTimeout(r,900));assert.equal(applied.length,2,'the dropped step is not sent later');
    // A card taken off the page sends no step that was still waiting.
    c.listenOutside=()=>{};c.stopTrackingSubscription=()=>{};
    c.shadowRoot.activeElement=field;field.value='17';c.holdStep(field);c.disconnectedCallback();
    await new Promise(r=>setTimeout(r,900));assert.equal(applied.length,2);
});
