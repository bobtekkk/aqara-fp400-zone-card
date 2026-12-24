// Repairs to Fit after the 2026-12-24 review: the fitted view shows the room's far wall again (V1), and on a phone a press
// of Fit never changes the map's height (R1). The e2e scenario FITREPAIR drives the same with a real touchscreen.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FP400ZoneCard,fitView,mapLimits,rectBits} from '../dist/fp400-zone-card.js';

const desk={name:'Desk',x_min:-115,x_max:85,y_min:-19,y_max:131,absence_timeout:3};
const bed={name:'Bed',x_min:-10,x_max:180,y_min:210,y_max:320,absence_timeout:3};
// Ignore spots on every cell of the sensor's grid but the room, as the preview's ring and the owner's real room have.
const ring=room=>{const inside=new Set(rectBits(room)),bits=new Set();for(let bit=0;bit<320;bit++)if(!inside.has(bit))bits.add(bit);return bits;};
// A card on a wall sensor, without a page: zones, ignore spots, no dots.
function card({zones=[desk,bed],ignore=new Set(),narrow=false}={}){
    const c=Object.create(FP400ZoneCard.prototype),wrap={style:{props:{},setProperty(k,v){this.props[k]=v;},getPropertyValue(k){return this.props[k]??'';}}};
    Object.assign(c,{drafts:Object.fromEntries(zones.map((z,i)=>[i+1,{...z}])),zoneMode:'software',pendingAreas:[],pendingClears:new Set(),rotation:0,limits:mapLimits('wall'),gridY0:0,view:{x:-400,y:-50,width:800,height:900}});
    c.fresh=()=>false;c.targets=()=>[];
    c.draftBits=type=>type==='interference'?ignore:new Set();
    c.wrap=wrap;c.shadowRoot={querySelector:s=>s==='.map-wrap'?wrap:null,activeElement:null};
    c.svg={getBoundingClientRect:()=>({width:374})};
    c.getBoundingClientRect=()=>({width:narrow?390:1440});
    c.render=()=>{};
    return c;
}
const top=v=>v.y+v.height;
globalThis.innerHeight??=844; // a phone's window, for the map's 56% cap

test('V1: Fit shows the far wall of a room that ends 0.8 m past the farthest zone, with some of it beyond',()=>{
    // The preview's room: Bed ends at 3.2 m, the wall (the first ignore spots) is at 4.0 m.
    const c=card({ignore:ring({x_min:-200,x_max:250,y_min:0,y_max:400})});
    const v=fitView(c.mapPoints(),0,c.limits);
    assert.ok(top(v)>=440,`the view reaches past the wall at 4 m: ${JSON.stringify(v)}`);
    assert.ok(top(v)<=460,'but not a metre of ignore spots past it');
});

test('V1: the owner\'s room, whose wall is 0.2 m past a zone, keeps the fit it had',()=>{
    const c=card({zones:[desk,{...bed,y_max:330}],ignore:ring({x_min:-200,x_max:250,y_min:0,y_max:350})});
    assert.equal(top(fitView(c.mapPoints(),0,c.limits)),420);
});

test('V1: a wall more than a metre away, or ignore spots only beside the room, do not stretch the view',()=>{
    let c=card({ignore:ring({x_min:-200,x_max:250,y_min:0,y_max:450})});
    assert.equal(top(fitView(c.mapPoints(),0,c.limits)),360,'1.3 m of empty room: the view keeps 0.4 m past Bed');
    const sides=new Set([...ring({x_min:-200,x_max:250,y_min:0,y_max:1000})]);
    c=card({ignore:sides});
    assert.equal(top(fitView(c.mapPoints(),0,c.limits)),360,'ignore spots beside the room are no far wall');
    c=card();
    assert.equal(top(fitView(c.mapPoints(),0,c.limits)),360,'no ignore spots at all');
});

test('V1: the second press of Fit still shows every ignore spot',()=>{
    const c=card({ignore:ring({x_min:-200,x_max:250,y_min:0,y_max:400})});
    assert.equal(top(fitView(c.mapPoints(true),0,c.limits)),1000);
});

test('R1: on a phone the map gets its height from the room when it is first fitted, and Fit presses never change it',()=>{
    const c=card({narrow:true,ignore:ring({x_min:-200,x_max:250,y_min:0,y_max:400})});
    c.fitMap();
    const first=c.wrap.style.getPropertyValue('--map-h');
    assert.match(first,/^\d+px$/,'the first fit sizes the map');
    const heights=[];
    for(let i=0;i<4;i++){c.action('fit');heights.push(c.wrap.style.getPropertyValue('--map-h'));}
    assert.deepEqual(heights,[first,first,first,first],'Fit, Fit (every ignore spot), Fit, Fit');
    assert.equal(c.fitted.all,true,'the presses still switch between the room and everything');
});

test('R1: a new width sizes the map from the room, also while Fit shows every ignore spot',()=>{
    const c=card({narrow:true,ignore:ring({x_min:-200,x_max:250,y_min:0,y_max:400})});
    c.fitMap();const room=c.wrap.style.getPropertyValue('--map-h');
    c.action('fit');c.action('fit');assert.equal(c.fitted.all,true);
    c.mapHeight();
    assert.equal(c.wrap.style.getPropertyValue('--map-h'),room,'not from the taller view of everything');
    c.svg.getBoundingClientRect=()=>({width:300});c.mapHeight();
    assert.notEqual(c.wrap.style.getPropertyValue('--map-h'),room,'a narrower map is resized');
    // Zoomed or panned, the height stays (the view is no longer a fitted one).
    const now=c.wrap.style.getPropertyValue('--map-h');c.view={...c.view,y:c.view.y+10};c.svg.getBoundingClientRect=()=>({width:374});c.mapHeight();
    assert.equal(c.wrap.style.getPropertyValue('--map-h'),now);
});
