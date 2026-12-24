// Review of 2026-12-24: map input, touch and keyboard (F3, F8, F10, F22). The e2e scenarios FOCUS, TOUCH, WOBBLE, DEL,
// VIEW and FIT drive the same fixes with real input; these check the logic underneath.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,mapLimits,rangeBox,zoomView,canZoom,focusKey} from '../dist/fp400-zone-card.js';

const desk={name:'Desk',x_min:-115,x_max:85,y_min:-19,y_max:131,absence_timeout:3};
const box=rangeBox(0,mapLimits('wall'));
// An editor on the wall map, without a page.
function editor(){
    const c=Object.create(FP400ZoneCard.prototype);
    Object.assign(c,{config:{device:'fp'},saved:{1:desk,2:null},drafts:{1:{...desk},2:null},base:{},dirty:new Set(),loaded:new Set([1,2]),saving:false,mode:'select',zoneMode:'software',modeChosen:true,
        rotation:0,limits:mapLimits('wall'),gridY0:0,snap:10,pendingAreas:[],pendingClears:new Set(),overwriteNative:new Set(),busy:{},view:{x:-400,y:-50,width:800,height:900},selected:1,target:null});
    for(const f of ['build','render','renderMap','renderList','renderInspector','renderLive','renderButtons','renderSettings'])c[f]=()=>{};
    c.notice=text=>{c.message=text;};
    c.shadowRoot={querySelector:()=>null,activeElement:null};
    c.svg={classList:{remove(){},add(){}},focus(){},setPointerCapture(){},hasPointerCapture:()=>false};
    return c;
}
// A pointer at screen position x, y; the map maps one screen pixel to one centimetre.
const at=(x,y)=>({pointerId:1,clientX:x,clientY:y,x,y:-y});

test('F8: zoomView keeps the spot under the pointer and stays between 1.8 m and the whole range',()=>{
    const v={x:-400,y:-50,width:800,height:900};
    const z=zoomView(v,.5,{x:0,y:400},box);
    assert.deepEqual(z,{x:-200,y:175,width:400,height:450},'the spot at 0, 4 m stays where it was on screen');
    let small=v;for(let i=0;i<30;i++)small=zoomView(small,.8,undefined,box);
    assert.equal(small.width,180);assert.equal(small.height,180);
    let big=v;for(let i=0;i<30;i++)big=zoomView(big,1.25,undefined,box);
    assert.equal(big.width,box.x_max-box.x_min);assert.equal(big.height,box.y_max-box.y_min);
    assert.ok(big.x>=box.x_min&&big.y>=box.y_min&&big.x+big.width<=box.x_max&&big.y+big.height<=box.y_max,'and inside the range');
});

test('F8: canZoom says no only at a limit, so Zoom in and Zoom out turn off there and on again away from it',()=>{
    const v={x:-400,y:-50,width:800,height:900};
    assert.equal(canZoom(v,.8,box),true);assert.equal(canZoom(v,1.25,box),true);
    const small={x:0,y:0,width:180,height:180};
    assert.equal(canZoom(small,.8,box),false,'as small as it gets');assert.equal(canZoom(small,1.25,box),true);
    assert.equal(canZoom({x:0,y:0,width:180,height:400},.8,box),true,'one side can still shrink');
    const whole={x:box.x_min,y:box.y_min,width:box.x_max-box.x_min,height:box.y_max-box.y_min};
    assert.equal(canZoom(whole,1.25,box),false,'the whole range');assert.equal(canZoom(whole,.8,box),true);
});

test('F8: zoom, Fit and Done work while a save runs; editing actions still wait',()=>{
    const c=editor();c.saving=true;c.target=4;c.mapPoints=()=>[{x:-115,y:-19},{x:85,y:131}];
    c.action('zoom-in');assert.equal(c.view.width,640);
    c.action('zoom-out');assert.equal(c.view.width,800);
    c.action('fit');assert.ok(c.view.width<800,'Fit frames the zone');
    c.action('close-target');assert.equal(c.target,null);
    let saved=false;c.save=()=>{saved=true;};c.action('save');c.action('delete');
    assert.equal(saved,false);assert.equal(c.drafts[1].name,'Desk','editing still waits for the save');
});

test('F3: focusKey finds the same control in a panel drawn anew',()=>{
    const el=(localName,data={})=>({localName,getAttribute:name=>Object.hasOwn(data,name.slice(5))?data[name.slice(5)]:null});
    assert.equal(focusKey(el('button',{action:'area-type',type:'entry_exit'})),'button[data-action="area-type"][data-type="entry_exit"]');
    assert.equal(focusKey(el('button',{zone:'2'})),'button[data-zone="2"]');
    assert.equal(focusKey(el('input',{field:'name',for:'1'})),'input[data-field="name"][data-for="1"]');
    assert.equal(focusKey(el('input',{setting:'number.fp_"x"\\'})),'input[data-setting="number.fp_\\"x\\"\\\\"]','quotes in a value are escaped');
    assert.equal(focusKey(el('summary')),'summary');
    assert.equal(focusKey(el('div')),null,'a plain element has nothing to find it by');
    assert.equal(focusKey(null),null);
});

test('F10: a move or resize starts only once the pointer has gone more than 4 px; a click selects without a change',()=>{
    for(const kind of ['move','resize']){
        const c=editor();c.point=e=>({x:e.x,y:e.y});
        c.drag={kind,corner:'ne',id:1,start:{x:0,y:0},original:{...desk},turn:0,pointer:1,clientStart:{x:0,y:0},moved:false};
        c.pointerMove(at(3,-1));
        assert.deepEqual(c.drafts[1],desk,`${kind}: 4 px is a wobble`);assert.equal(c.dirty.size,0);
        c.pointerEnd(at(3,-1));
        assert.deepEqual(c.drafts[1],desk);assert.equal(c.dirty.size,0,`${kind}: the click changed nothing`);assert.equal(c.message,undefined,`${kind}: and says nothing`);
        c.drag={kind,corner:'ne',id:1,start:{x:0,y:0},original:{...desk},turn:0,pointer:1,clientStart:{x:0,y:0},moved:false};
        c.pointerMove(at(5,0));assert.equal(c.drag.moved,true,`${kind}: 5 px is a drag`);
        c.pointerMove(at(40,-30));assert.equal(c.dirty.has(1),true,`${kind}: a real drag moves it`);
        c.pointerMove(at(1,0));assert.equal(c.drag.moved,true,`${kind}: and keeps following once it has started`);
    }
});

test('F22: Delete and Backspace press the Delete zone button, only while it can be pressed and not while typing',()=>{
    const c=editor(),pressed=[];let button={disabled:false,getClientRects:()=>[{}]};
    c.shadowRoot={querySelector:s=>s==='#inspector [data-action="delete"]'?button:null,activeElement:null};
    c.action=(action,el)=>pressed.push([action,el]);
    const key=(k,target=c.svg,outside=false)=>{let prevented=false;c.keyDown({key:k,target,preventDefault(){prevented=true;}},outside);return prevented;};
    assert.equal(key('Delete'),true);assert.deepEqual(pressed,[['delete',button]]);
    key('Backspace',{closest:s=>s==='#inspector'?{}:null});assert.equal(pressed.length,2,'on a card control too');
    key('Backspace',{closest:s=>s.startsWith('input')?{}:null});assert.equal(pressed.length,2,'not while typing in a field');
    key('Delete',{closest:s=>s==='#settings'?{}:null});assert.equal(pressed.length,2,'not in Settings');
    key('Delete',{},true);assert.equal(pressed.length,2,'not from the rest of the page');
    c.drag={kind:'move'};key('Delete');assert.equal(pressed.length,2,'not during a drag');c.drag=null;
    button={disabled:true,getClientRects:()=>[{}]};key('Delete');assert.equal(pressed.length,2,'not while the button is off');
    button={disabled:false,getClientRects:()=>[]};key('Delete');assert.equal(pressed.length,2,'not while the button is hidden');
    button=null;assert.equal(key('Delete'),false,'with no button nothing happens');
    c.saving=true;button={disabled:false,getClientRects:()=>[{}]};key('Delete');assert.equal(pressed.length,2,'not during a save');
});

test('F3: from the page, when the card was used last, the arrows move the selected zone and Esc closes a dot panel',()=>{
    const c=editor();c.snap=50;c.target=4;
    const key=k=>{let prevented=false;c.keyDown({key:k,target:{},preventDefault(){prevented=true;}},true);return prevented;};
    assert.equal(key('ArrowRight'),true);assert.equal(c.drafts[1].x_min,-65);
    key('Escape');assert.equal(c.target,null);
    c.selected=null;assert.equal(key('ArrowRight'),false,'with nothing selected the first arrow picks a zone only on the map');assert.equal(c.selected,null);
});
