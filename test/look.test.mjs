// Weak spots in how the card looks (review 2026-12-24 on the owner's 2276 px panel view and his iPhone): the fitted view,
// the light/dark choice and the panel view, the phone layout in a narrow card, and zone tags on a turned map.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitView,FP400ZoneCard} from '../dist/fp400-zone-card.js';

test('L9: a wall map leaves 20 cm under the sensor when nothing is behind it, and 40 cm past the farthest point',()=>{
    // A room in front of the sensor: no band of nothing behind the wall, and the far side stays close (the buttons have their
    // own strip at the top of the map, so the view no longer needs a metre for them).
    assert.deepEqual(fitView([{x:-100,y:140},{x:150,y:340}]),{x:-190,y:-20,width:430,height:400});
    // Something reaches behind the sensor's wall line: it still shows, with the usual room under it.
    assert.deepEqual(fitView([{x:-115,y:-19},{x:85,y:331}]),{x:-205,y:-50,width:380,height:421});
    // A turned map keeps the sensor near the bottom the same way.
    assert.equal(fitView([{x:0,y:200},{x:100,y:300}],45).y,-20);
});

// Just enough of a browser for applyTheme: computed styles, a class list and a 1x1 canvas that knows a few colours.
function themed({bg,color,host={},canvas=true}){
    const saved={Element:globalThis.Element,getComputedStyle:globalThis.getComputedStyle,document:globalThis.document};
    class Element{constructor(){const set=new Set();this.classList={contains:c=>set.has(c),toggle:(c,on)=>{(on??!set.has(c))?set.add(c):set.delete(c);}};}}
    const known={'rgb(33, 33, 33)':[33,33,33,255],'rgb(225, 225, 225)':[225,225,225,255],'oklch(0.2 0 0)':[30,30,30,255],'rgba(0, 0, 0, 0.87)':[0,0,0,222],'rgba(0,0,0,0)':[0,0,0,0]};
    const ctx={_fill:[0,0,0,0],set fillStyle(v){if(known[v])this._fill=known[v];},get fillStyle(){return '';},clearRect(){},fillRect(){this._px=this._fill;},getImageData(){return {data:this._px??[0,0,0,0]};}};
    globalThis.Element=Element;
    const card=new Element(),c=Object.create(FP400ZoneCard.prototype);
    c.shadowRoot={querySelector:s=>s==='ha-card'?card:null};c.renderAreas=()=>{};
    const style={bg,color};
    globalThis.getComputedStyle=el=>el===c?{getPropertyValue:k=>host[k]??''}:{backgroundColor:style.bg,color:style.color};
    globalThis.document=canvas?{createElement:()=>({getContext:()=>ctx})}:undefined;
    return {c,card,style,host,restore:()=>Object.assign(globalThis,saved)};
}

test('L13: the theme is light when its text is dark, also on a see-through or oklch() card',()=>{
    for(const [bg,color,light] of [
        ['rgba(255, 255, 255, 0.4)','rgb(33, 33, 33)',true], // a glass card on a light theme
        ['oklch(0.985 0.005 250)','oklch(0.2 0 0)',true],
        ['rgb(255, 255, 255)','rgba(0, 0, 0, 0.87)',true],
        ['rgb(28, 28, 28)','rgb(225, 225, 225)',false], // Home Assistant's dark theme
        ['rgba(28, 28, 28, 0.35)','rgb(225, 225, 225)',false],
    ]){
        const t=themed({bg,color});
        try{t.c.applyTheme();assert.equal(t.card.classList.contains('light'),light,`${bg} / ${color}`);}finally{t.restore();}
    }
});

test('L13: without a canvas the card colour still decides, and a theme change is seen',()=>{
    const t=themed({bg:'rgb(255, 255, 255)',color:'rgb(33, 33, 33)',canvas:false});
    try{
        t.c.applyTheme();assert.equal(t.card.classList.contains('light'),true);
        t.style.bg='rgb(28, 28, 28)';t.c.applyTheme();assert.equal(t.card.classList.contains('light'),false);
    }finally{t.restore();}
});

test('L1: in Home Assistant\'s panel view the card is marked to fill the page, and only there',()=>{
    const t=themed({bg:'rgb(28, 28, 28)',color:'rgb(225, 225, 225)',host:{'--restore-card-border-radius':'12px'}});
    try{
        t.c.applyTheme();assert.equal(t.card.classList.contains('panel'),true);
        delete t.host['--restore-card-border-radius'];t.c.applyTheme();assert.equal(t.card.classList.contains('panel'),false,'checked again even when the colours stay');
    }finally{t.restore();}
});

test('L6: a card as narrow as a phone gets the phone layout on a wide screen too',()=>{
    const c=Object.create(FP400ZoneCard.prototype);
    c.getBoundingClientRect=()=>({width:500});assert.equal(c.narrow(),true);
    c.getBoundingClientRect=()=>({width:900});assert.equal(c.narrow(),false);
    c.getBoundingClientRect=()=>({width:0});assert.equal(c.narrow(),false,'a card not laid out yet goes by the screen');
});

test('L12: on a map turned by quarters a zone\'s tag sits inside the zone, at its top left on screen',()=>{
    const c=Object.create(FP400ZoneCard.prototype);c.zoneMode='software';
    const z={name:'Bed',x_min:-10,x_max:180,y_min:210,y_max:320,absence_timeout:3},anchor={x:z.x_min,y:-z.y_max},w=z.x_max-z.x_min,h=z.y_max-z.y_min;
    for(const by of [180,90,-90,-180]){
        const svg=c.zoneLabel(2,z,'zone','#9fa9ff',anchor,w,h,by,0,false,false,1);
        const [,mx,my,hx]=/^.*?d="M([-\d.]+) ([-\d.]+)H([-\d.]+)/.exec(svg).map(Number),r=6,x=mx-r,y=my,width=hx+r-x;
        const a=by*Math.PI/180,corners=[[z.x_min,-z.y_max],[z.x_max,-z.y_max],[z.x_max,-z.y_min],[z.x_min,-z.y_min]].map(([px,py])=>[px*Math.cos(a)-py*Math.sin(a),px*Math.sin(a)+py*Math.cos(a)]);
        const box={x0:Math.min(...corners.map(p=>p[0])),x1:Math.max(...corners.map(p=>p[0])),y0:Math.min(...corners.map(p=>p[1])),y1:Math.max(...corners.map(p=>p[1]))};
        assert.ok(x>=box.x0&&x+width<=box.x1&&y>=box.y0&&y+22<=box.y1,`turned ${by}: tag ${JSON.stringify({x,y,width})} outside ${JSON.stringify(box)}`);
        assert.ok(x-box.x0<10&&y-box.y0<10,`turned ${by}: the tag is at the top left`);
    }
});
