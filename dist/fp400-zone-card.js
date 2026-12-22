/* Aqara FP400 zone card for Home Assistant + Zigbee2MQTT. https://github.com/bobtekkk/aqara-fp400-zone-card (MIT License) */
const VERSION = '0.7.4';
const COLORS = ['#67e4b8','#9fa9ff','#f9bf73','#f28fad','#68cce8','#d6a0ef','#bddb79','#ff9d7a'];
const LIMITS = {x_min:-400,x_max:400,y_min:-50,y_max:1000};
// On the ceiling the sensor also sees behind itself (Aqara: about 5 × 6 m below it at 3 m), so the map goes all around it.
const CEILING_LIMITS = {x_min:-600,x_max:600,y_min:-600,y_max:600};
export const mapLimits = mounting => mounting==='ceiling'?CEILING_LIMITS:LIMITS;
// The sensor's own area masks, in sidebar order: the name on its button, the name inside a sentence, and a hint.
// The map draws them in reverse, so ignore spots end up on top.
export const AREAS = {
    interference:{label:'Ignore spot',name:'ignore spot',color:'#ff6b78',hint:'A spot that shows fake targets, like a fan, a curtain or a TV.'},
    entry_exit:{label:'Doorway',name:'doorway',color:'#ffd166',hint:'Where people walk in and out. The sensor picks people up and lets them go faster here.'},
    edge:{label:'Outside room',name:'outside room',color:'#8fa1ad',hint:'Behind a wall, a window or in the next room. The sensor stops watching these cells.'},
};
// What the sensor thinks a dot is (converter 0.7+): its word on the map, and what the target panel says about it.
// People keep the plain white dot; anything else is amber.
export const KINDS={person:['person',''],child:['child','The sensor thinks this is a child.'],pet:['pet','The sensor thinks this is a pet.'],vacuum:['vacuum','The sensor thinks this is a robot vacuum.'],fan:['fan','The sensor thinks this is a fan.'],curtain:['curtain','The sensor thinks this is a curtain.'],plant:['plant','The sensor thinks this is a plant.'],air_purifier:['purifier','The sensor thinks this is an air purifier.'],not_person:['object','The sensor thinks this is not a person.']};
// Sensor settings, shown when the converter provides them: [domain, key, label, select options or {unit, scale, min, hint}]; a switch may have a hint too.
// They apply right away, like in the Aqara app.
export const SETTINGS = [
    ['Detection',[
        ['select','presence_sensitivity','Sensitivity',{low:'Low',medium:'Medium',high:'High'}],
        ['number','absence_timeout','Empty after',{unit:'s'}],
        ['select','proximity_distance','Approach distance',{far:'Far',medium:'Medium',near:'Near'}],
        ['select','detection_direction','Movement events',{omnidirectional:'Any direction',left_right:'Left and right'}],
        ['number','forget_still_targets','Forget still dots after',{unit:'min',hint:'0 is off. A dot that has not moved at all for this long is probably a ghost, so the sensor is told to forget it. A real person comes back. People asleep can lie this still for over an hour, so use a long time in a bedroom.'}],
        ['switch','people_only','Zones count only people',{hint:'Zones ignore dots the sensor marks as a pet, robot vacuum, fan, curtain, plant or air purifier.'}],
    ]],
    ['Smart features',[
        ['switch','ai_high_precision','Better person recognition'],
        ['switch','ai_adaptive_sensitivity','Adaptive sensitivity'],
        ['switch','ai_interference_recognition','Find fake-target spots itself'],
        ['switch','ai_entry_exit_recognition','Find doorways itself'],
        ['switch','human_count_enabled','People counting'],
    ]],
    ['Mounting',[
        ['select','installation_mode','Mounted on',{wall:'Wall',ceiling:'Ceiling'}],
        ['select','side_installation','Wall position',{wall:'Flat on the wall',left_corner:'Left corner',right_corner:'Right corner'}],
        ['number','installation_height','Height',{unit:'cm',scale:10,min:1}],
        ['select','coordinate_reverse','Swap left and right',{disabled:'No',enabled:'Yes',auto:'Automatic'}],
        ['number','map_rotation','Turn the map',{unit:'°',hint:'Sensor in a corner? Try 45 or -45 so the room looks square on the map.'}],
    ]],
];
// What the card names a zone's entities in Home Assistant, e.g. "Desk occupancy". The configuration is named last: its
// name tells which zone name the others were given (nameEntities).
const ENTITY_NAMES = [['binary_sensor','occupancy','occupancy','occupancy'],['binary_sensor','available','tracking available'],['sensor','count','people'],['sensor','activity','activity'],['text','config','zone configuration']];
const escapeHTML = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = value => value == null ? null : typeof value==='string' ? value : {...value};
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
// The card speaks the language of the Home Assistant profile when TRANSLATIONS (near the end of this file) has it, and
// English otherwise (#31). The English text is the key, so a line nobody translated yet shows in English.
let language='en';
// Home Assistant's language code ('it', 'pt-BR'): that translation, else the one for its main language, else English.
export function pickLanguage(code){
    const full=String(code??''),main=full.split('-')[0];
    return Object.hasOwn(TRANSLATIONS,full)?full:Object.hasOwn(TRANSLATIONS,main)?main:'en';
}
export const useLanguage=code=>language=pickLanguage(code);
// A line in the current language, with its {name} parts filled in from values.
export function tr(text,values){
    const line=TRANSLATIONS[language]?.[text]??text;
    return values?line.replace(/\{(\w+)\}/g,(part,name)=>Object.hasOwn(values,name)?String(values[name]):part):line;
}
// A line about n things: the language's own rule picks the one form (English: 1; French: 0 and 1) or the other.
const pluralRules={};
export const trn=(n,one,other,values)=>tr((pluralRules[language]??=new Intl.PluralRules(language)).select(n)==='one'?one:other,{n,...values});
// Turn a point counter-clockwise by deg degrees around the sensor (x to the right, y away from the sensor).
export function turn(p,deg){
    if(!deg)return {x:p.x,y:p.y};
    const c=Math.cos(deg*Math.PI/180),s=Math.sin(deg*Math.PI/180);
    return {x:p.x*c-p.y*s,y:p.x*s+p.y*c};
}
// The box around the sensor's range, seen from a frame turned by deg (the map, or a zone drawn on a turned map).
export function rangeBox(deg,limits=LIMITS){
    if(!deg)return {...limits};
    const p=[[limits.x_min,limits.y_min],[limits.x_max,limits.y_min],[limits.x_max,limits.y_max],[limits.x_min,limits.y_max]].map(([x,y])=>turn({x,y},-deg));
    const lo=v=>Math.floor(v+1e-6),hi=v=>Math.ceil(v-1e-6); // whole centimetres, ignoring rounding noise
    return {x_min:lo(Math.min(...p.map(q=>q.x))),x_max:hi(Math.max(...p.map(q=>q.x))),y_min:lo(Math.min(...p.map(q=>q.y))),y_max:hi(Math.max(...p.map(q=>q.y)))};
}
// Live data re-renders many times a second; replacing unchanged nodes under the pointer swallows clicks.
const setHtml = (el,html) => {if(el._html!==html){el._html=html;el.innerHTML=html;}};
export function normalizeZone(value) {
    if(value == null || value === 'clear' || value === '') return null;
    if(typeof value === 'string')value=JSON.parse(value);
    if(!value || Array.isArray(value) || typeof value !== 'object')throw new Error('Invalid zone');
    const z={name:value.name,x_min:value.x_min,x_max:value.x_max,y_min:value.y_min,y_max:value.y_max,absence_timeout:value.absence_timeout ?? 3};
    if(typeof z.name!=='string' || !z.name.trim() || z.name.length>32)throw new Error(tr('Give the zone a name (up to 32 characters).'));
    for(const k of ['x_min','x_max','y_min','y_max'])if(!Number.isFinite(z[k]) || Math.abs(z[k])>2000)throw new Error(tr('Use valid zone dimensions.'));
    if(z.x_max<=z.x_min || z.y_max<=z.y_min)throw new Error(tr('Width and depth must be greater than zero.'));
    if(!Number.isInteger(z.absence_timeout) || z.absence_timeout<0 || z.absence_timeout>300)throw new Error(tr('Empty delay must be 0–300 seconds.'));
    const rotation=value.rotation??0;
    if(!Number.isFinite(rotation) || Math.abs(rotation)>180)throw new Error(tr('Zone rotation must be -180 to 180 degrees.'));
    if(rotation)z.rotation=rotation;
    return z;
}
const sameZone=(a,b)=>JSON.stringify(normalizeZone(a))===JSON.stringify(normalizeZone(b));
export function normalizeNativeZone(value){
    if(value===null||value==='clear')return null;
    if(value==='unmanaged')return value;
    if(typeof value==='string')value=JSON.parse(value);
    if(!value||Array.isArray(value)||typeof value!=='object')throw new Error('Invalid native zone');
    const z={name:value.name,mask_hex:value.mask_hex};
    if(typeof z.name!=='string'||!z.name.trim()||z.name.length>32)throw new Error(tr('Give the zone a name (up to 32 characters).'));
    if(typeof z.mask_hex!=='string'||!/^[0-9a-f]{80}$/i.test(z.mask_hex)||!/[1-9a-f]/i.test(z.mask_hex))throw new Error(tr('Paint at least one 0.5 m cell for the native zone.'));
    z.mask_hex=z.mask_hex.toLowerCase();
    if(value.type==='bed')z.type='bed'; // newer firmware watches a bed for someone asleep; no other type exists
    return z;
}
export function maskHex(bits){
    const bytes=new Uint8Array(40);for(const bit of bits)bytes[bit>>3]|=0x80>>(bit%8);
    return [...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export function rectangleFromPoints(a,b,step=50,box=LIMITS) {
    const snap=v=>step?Math.round(v/step)*step:v;
    const ax=clamp(snap(a.x),box.x_min,box.x_max),bx=clamp(snap(b.x),box.x_min,box.x_max);
    const ay=clamp(snap(a.y),box.y_min,box.y_max),by=clamp(snap(b.y),box.y_min,box.y_max);
    return {x_min:Math.min(ax,bx),x_max:Math.max(ax,bx),y_min:Math.min(ay,by),y_max:Math.max(ay,by)};
}
export function moveRectangle(zone,dx,dy,step=50,box=LIMITS) {
    const snap=v=>step?Math.round(v/step)*step:v;
    // Keep zones on the map, but never push one that is already outside further out (or make it jump in).
    dx=clamp(snap(dx),Math.min(0,box.x_min-zone.x_min),Math.max(0,box.x_max-zone.x_max));
    dy=clamp(snap(dy),Math.min(0,box.y_min-zone.y_min),Math.max(0,box.y_max-zone.y_max));
    return {...zone,x_min:zone.x_min+dx,x_max:zone.x_max+dx,y_min:zone.y_min+dy,y_max:zone.y_max+dy};
}
// Dots from targets_xy ("id:x:y;..."). Converter 0.7+ also sends tracking_targets over MQTT, which says for each dot
// whether it moves, what the sensor thinks it is, and whether zones ignore it. The rest of it is diagnostics.
export function parseTargets(value,details) {
    if(typeof value!=='string' || value==='none')return [];
    // The sensor tracks at most 10 dots; more can only come from a broken message.
    const known=new Map((Array.isArray(details)?details.slice(0,32):[]).map(d=>[d?.id,d]));
    return value.split(';',32).flatMap(item=>{
        const parts=item.split(':').map(Number);
        if(parts.length!==3 || !parts.every(Number.isFinite))return [];
        const t={id:parts[0],x:parts[1],y:parts[2]},d=known.get(t.id);
        if(typeof d?.moving==='boolean')t.moving=d.moving;
        if(typeof d?.type==='string'&&Object.hasOwn(KINDS,d.type))t.type=d.type;
        if(d?.ignored===true)t.ignored=true;
        return [t];
    });
}
// A view (map coordinates) around the given points and the sensor, inside the range of a map turned by deg.
export function fitView(points,deg=0,limits=LIMITS) {
    const box=rangeBox(deg,limits);
    // A ceiling sensor stays in the middle, so there is room to draw behind it too.
    if(limits===CEILING_LIMITS)points=[...points,...points.map(p=>({x:-p.x,y:-p.y}))];
    points=[...points,{x:0,y:0}];
    if(points.length===1)return deg?{x:box.x_min,y:box.y_min,width:box.x_max-box.x_min,height:box.y_max-box.y_min}:{x:-300,y:Math.max(box.y_min,-300),width:600,height:600};
    const x1=clamp(Math.min(...points.map(p=>p.x))-90,box.x_min,box.x_max-200), x2=clamp(Math.max(...points.map(p=>p.x))+90,box.x_min+200,box.x_max);
    const y1=clamp(Math.min(...points.map(p=>p.y))-60,box.y_min,box.y_max-200), y2=clamp(Math.max(...points.map(p=>p.y))+100,box.y_min+200,box.y_max);
    return {x:x1,y:y1,width:Math.max(300,x2-x1),height:Math.max(300,y2-y1)};
}
// The sensor's area masks: 20 rows x 16 columns of 50 cm cells covering x -400..400 and 10 m of y from y0.
// Columns run right to left (column 0 is x = 350..400). Must match worldToGrid in z2m/aqara-fp400.mjs (a test checks this).
// On a wall the rows start at the sensor; on the ceiling they start 5 m behind it, so the sensor sits in the middle (#19).
export const gridStart = mounting => mounting==='ceiling'?-500:0;
export function rectBits(r,y0=0){
    const r0=Math.max(0,Math.floor((r.y_min-y0)/50)),r1=Math.min(19,Math.ceil((r.y_max-y0)/50)-1);
    const c0=Math.max(0,8-Math.ceil(r.x_max/50)),c1=Math.min(15,7-Math.floor(r.x_min/50));
    const bits=[];for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++)bits.push(row*16+col);
    return bits;
}
const cellOf = (bit,y0=0) => ({x_min:350-(bit&15)*50,x_max:400-(bit&15)*50,y_min:y0+(bit>>4)*50,y_max:y0+(bit>>4)*50+50});
export function maskBits(hex){
    if(typeof hex!=='string'||!/^[0-9a-f]{80}$/i.test(hex))return null;
    const bits=new Set();
    for(let bit=0;bit<320;bit++)if(parseInt(hex.substr((bit>>3)*2,2),16)&(0x80>>(bit%8)))bits.add(bit);
    return bits;
}
// A shape painted on a turned map covers the cells whose centre lies inside it.
// Must match polygonCells in z2m/aqara-fp400.mjs (a test checks this).
export function polygonBits(points,y0=0){
    const bits=[];
    for(let bit=0;bit<320;bit++){
        const x=375-(bit&15)*50,y=y0+(bit>>4)*50+25;let inside=false;
        for(let i=0,j=points.length-1;i<points.length;j=i++){
            const [xi,yi]=points[i],[xj,yj]=points[j];
            if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)inside=!inside;
        }
        if(inside)bits.push(bit);
    }
    return bits;
}
// The corners of an area edit in the sensor's frame, as sent to the converter.
export function opPoints(op){
    const r=op.rect;
    return [[r.x_min,r.y_min],[r.x_max,r.y_min],[r.x_max,r.y_max],[r.x_min,r.y_max]].map(([x,y])=>{const p=turn({x,y},op.rotation??0);return [Math.round(p.x*10)/10||0,Math.round(p.y*10)/10||0];});
}
export const opBits=(op,y0=0)=>op.rotation?polygonBits(opPoints(op),y0):rectBits(op.rect,y0);
// What a mask will hold after Save: an optional clear, then each painted (add) or erased (remove) shape in order.
export function draftMask(saved,clear=false,ops=[],y0=0){
    const bits=new Set(clear?[]:saved??[]);
    for(const op of ops)for(const bit of opBits(op,y0))op.op==='remove'?bits.delete(bit):bits.add(bit);
    return bits;
}
// Entity IDs look like text.<device>_software_zone_1_config; <device> is the FP400's friendly name in Zigbee2MQTT.
// Any zone's configuration will do: zone 1's may be turned off in Home Assistant, which then has no state for it.
export function findDevices(hass){
    const found=new Set();
    for(const id of Object.keys(hass?.states??{})){const m=/^text\.([a-z0-9_]+)_software_zone_[1-8]_config$/.exec(id);if(m)found.add(m[1]);}
    return [...found];
}
export const findDevice=hass=>findDevices(hass)[0]??null;
// FP400s in the entity registry. Zigbee2MQTT gives each entity the fixed unique ID <ieee>_<object_id>_<MQTT base topic>
// (lib/extension/homeassistant.ts): the object_id is the key, with switch_ in front for a switch. This finds the card's
// entities even after Home Assistant renamed them, on any base topic. A zone configuration tells the base topic, which
// may hold _ and /. Each IEEE address and base topic is its own FP400, so a second Zigbee2MQTT's sensors never mix in.
export function registryFp400s(entries){
    const rows=Object.entries(entries??{}).map(([entityId,e])=>[entityId,e,/^(0x[0-9a-f]{16})_(.+)$/.exec(e?.unique_id??'')]).filter(([,,m])=>m),devices={};
    for(const [entityId,,[,ieee,rest]] of rows){const z=/^software_zone_[1-8]_config_(.+)$/.exec(rest);if(z&&entityId.startsWith('text.'))devices[`${ieee} ${z[1]}`]??={ieee,baseTopic:z[1],deviceId:null,keys:{}};}
    // The longest base topic first, so an ID ending in _zigbee2mqtt_upstairs goes to that topic and not to upstairs.
    const byTopic=Object.values(devices).sort((a,b)=>b.baseTopic.length-a.baseTopic.length);
    for(const [entityId,e,[,ieee,rest]] of rows){
        const device=byTopic.find(d=>d.ieee===ieee&&rest.length>d.baseTopic.length+1&&rest.endsWith(`_${d.baseTopic}`));if(!device)continue;
        const domain=entityId.split('.')[0],id=rest.slice(0,-device.baseTopic.length-1);
        if(e?.device_id)device.deviceId=e.device_id;
        device.keys[`${domain}.${domain==='switch'?id.replace(/^switch_/,''):id}`]=entityId;
    }
    // Named after zone 1's entity ID, or the first zone's that Home Assistant has when zone 1 is turned off.
    return Object.values(devices).map(d=>{const first=[1,2,3,4,5,6,7,8].map(n=>d.keys[`text.software_zone_${n}_config`]).find(Boolean);
        return {...d,label:/^text\.([a-z0-9_]+)_software_zone_[1-8]_config$/.exec(first)?.[1]??d.ieee};});
}
export function clampBlock(r,y0=0){
    const c={x_min:Math.max(-400,r.x_min),x_max:Math.min(400,r.x_max),y_min:Math.max(y0,r.y_min),y_max:Math.min(y0+1000,r.y_max)};
    return c.x_max-c.x_min>=50&&c.y_max-c.y_min>=50?c:null;
}
const areaPattern=(uid,type,color)=>type==='edge'
    ?`<pattern id="${uid}-edge" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="14" height="14" fill="#091117" fill-opacity=".82"/><line x1="0" y1="0" x2="0" y2="14" stroke="${color}" stroke-opacity=".5" stroke-width="1" vector-effect="non-scaling-stroke"/></pattern>`
    :`<pattern id="${uid}-${type}" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(${type==='interference'?45:-45})"><line x1="0" y1="0" x2="0" y2="10" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/></pattern>`;
const STYLE=`
:host{display:block;height:100%;--ink:#eef5f6;--muted:#93a8b5;--line:#2b3d49;--accent:#67e4b8;font-family:Inter,system-ui,-apple-system,sans-serif;color:var(--ink)}
*{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:disabled{opacity:.4;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:3px}ha-card{display:flex;flex-direction:column;background:#101b24;border:1px solid var(--line);border-radius:18px;overflow:hidden;box-shadow:0 12px 45px #0002;margin:8px auto;max-width:1440px;height:calc(100dvh - 80px);color:var(--ink)}
header{padding:16px 24px 14px;display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid var(--line);flex-shrink:0}.eyebrow{font-size:10px;font-weight:750;letter-spacing:2px;color:var(--accent);margin-bottom:5px}h1{margin:0;font-size:22px;font-weight:650;letter-spacing:-.6px}.subtitle{font-size:12px;color:var(--muted);margin-top:5px}.header-actions{display:flex;gap:8px;align-items:center}.live{display:flex;align-items:center;gap:8px;font-size:12px;white-space:nowrap;border:1px solid var(--line);border-radius:30px;padding:8px 12px}.live i{width:7px;height:7px;background:#83929c;border-radius:50%}.live.fresh i{background:var(--accent);box-shadow:0 0 12px #67e4b844}.main{display:grid;grid-template-columns:minmax(0,1fr) 300px;flex:1;min-height:0;overflow:hidden}.canvas-panel{min-width:0;background:#101d27;display:flex;flex-direction:column;overflow:hidden}.toolbar{display:flex;align-items:center;justify-content:space-between;padding:10px 16px;gap:10px;border-bottom:1px solid var(--line);flex-shrink:0}.toolbar-group{display:flex;gap:6px;align-items:center}.btn{color:var(--ink);border:1px solid var(--line);background:#182833;border-radius:9px;padding:8px 12px;font-size:12px;font-weight:600;min-height:36px}.btn:hover:not(:disabled){background:#253b47}.btn.active{border-color:var(--accent);color:var(--accent);background:#173b35}.btn.primary{background:var(--accent);color:#09261b;border:0}.btn.primary:hover:not(:disabled){background:#89f1cd}.btn.icon{min-width:36px;padding:6px;font-size:16px}.btn.danger{color:#ffa5ae}.btn.subtle{background:transparent;border-color:transparent;color:var(--muted)}.map-wrap{flex:1;min-height:240px;position:relative;overflow:hidden;--rw:34px;--rh:22px}.map-canvas{position:absolute;top:0;left:var(--rw);right:0;bottom:var(--rh);overflow:hidden}.ruler-y,.ruler-x,.ruler-corner{position:absolute;pointer-events:none;background:#0d1820;color:#7a8f9c;font-size:9px;font-weight:600;letter-spacing:.3px}.ruler-y{top:0;bottom:var(--rh);left:0;width:var(--rw);border-right:1px solid var(--line)}.ruler-x{bottom:0;left:var(--rw);right:0;height:var(--rh);border-top:1px solid var(--line)}.ruler-corner{bottom:0;left:0;width:var(--rw);height:var(--rh);border-right:1px solid var(--line);border-top:1px solid var(--line)}.tick{position:absolute;white-space:nowrap;font-variant-numeric:tabular-nums}.ruler-y .tick{right:4px;text-align:right;transform:translateY(-50%)}.ruler-y .tick::after{content:"";position:absolute;right:-4px;top:50%;width:5px;height:1px;background:#4b6472}.ruler-y .tick.minor::after{width:3px;background:#3a5260}.ruler-x .tick{top:4px;text-align:center;transform:translateX(-50%);min-width:24px}.ruler-x .tick::before{content:"";position:absolute;top:-4px;left:50%;width:1px;height:4px;background:#4b6472;transform:translateX(-50%)}.ruler-x .tick.minor::before{height:3px;background:#3a5260}.map{width:100%;height:100%;display:block;touch-action:none;user-select:none;outline:none;cursor:grab}.map.draw,.map.areas{cursor:crosshair}.map.panning{cursor:grabbing}.map .zone-shape{cursor:move}.map .handle{cursor:nwse-resize}.map text{pointer-events:none;font-family:inherit}.map .target,.map .area-cell,.map .area-pending,.map .area-preview{pointer-events:none}.map.areas .area-pending{pointer-events:auto;cursor:pointer}.map:not(.draw):not(.areas) .target .hit{pointer-events:auto;cursor:pointer}.map .area-cell.gone{opacity:.22}.legend{display:flex;justify-content:space-between;gap:12px;padding:10px 20px;color:var(--muted);font-size:11px;border-top:1px solid var(--line);flex-shrink:0}.legend span{display:flex;gap:7px;align-items:center}.legend i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#fff}.sidebar{background:#14222c;border-left:1px solid var(--line);padding:18px 18px 18px;display:flex;flex-direction:column;gap:16px;overflow-y:auto;min-height:0}.sidebar.show-settings>section:not(.settings),.sidebar:not(.show-settings)>.settings{display:none}.section-title{display:flex;justify-content:space-between;align-items:center;font-size:10px;font-weight:750;letter-spacing:1.6px;color:var(--muted);margin:0 0 11px}.section-title span{letter-spacing:0;font-weight:400}.zone-list,.area-types{display:flex;flex-direction:column;gap:7px}.zone-row,.area-type{display:flex;align-items:center;gap:10px;width:100%;padding:12px 11px;text-align:left;color:var(--ink);background:#192b36;border:1px solid transparent;border-radius:10px}.zone-row.selected{border-color:var(--zone-color);background:#21353f}.area-type.selected{border-color:var(--area-color);background:#21353f}.zone-row .swatch,.area-type .swatch{width:9px;height:28px;border-radius:5px;background:var(--zone-color);flex-shrink:0}.area-type .swatch{background:repeating-linear-gradient(45deg,var(--area-color) 0 2px,transparent 2px 5px);border:1px solid var(--area-color)}.zone-row .zone-info{flex:1;min-width:0}.zone-row strong,.area-type strong{font-size:13px;font-weight:600;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.zone-row small,.area-type small{display:block;color:var(--muted);font-size:10px;margin-top:4px}.zone-row .dot{width:6px;height:6px;border-radius:50%;background:var(--zone-color)}.empty{font-size:12px;color:var(--muted);line-height:1.7;padding:18px 2px}.inspector{border-top:1px solid var(--line);padding-top:18px}.field{display:block;margin-bottom:13px;font-size:11px;color:var(--muted)}.field input,.field select,.setting select,.setting input[type=number]{display:block;width:100%;margin-top:6px;background:#0f1d27;color:var(--ink);border:1px solid var(--line);border-radius:8px;min-height:40px;padding:8px 10px;font-size:13px;outline-offset:1px}.fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}.fields .field{margin:0 0 12px}.inspector .btn{width:100%;margin-top:5px}.segmented{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:12px}.area-panel{margin-top:18px;padding-top:16px;border-top:1px dashed var(--line)}.area-chips{display:flex;flex-wrap:wrap;gap:6px}.area-chip{display:flex;align-items:center;gap:6px;font-size:11px;padding:4px 9px;border-radius:20px;background:#192b36}.area-chip i{width:8px;height:8px;border-radius:2px;background:var(--area-color)}.small-note{font-size:10px;color:var(--muted);line-height:1.6}.settings{display:flex;flex-direction:column}.settings-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}.settings-head .section-title{margin:0}.settings .section-title{margin-top:14px}.setting{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:12px;padding:5px 0}.setting select,.setting input[type=number]{width:140px;flex-shrink:0;margin:0;min-height:34px;padding:6px 8px;font-size:12px}.setting.toggle input{appearance:none;-webkit-appearance:none;width:36px;height:20px;margin:0;border-radius:20px;background:#2b3d49;position:relative;cursor:pointer;flex-shrink:0}.setting.toggle input::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#93a8b5;transition:left .15s}.setting.toggle input:checked{background:#1f5a49}.setting.toggle input:checked::after{left:19px;background:var(--accent)}.setting input:disabled,.setting select:disabled{opacity:.45;cursor:not-allowed}.settings .btn{width:100%;margin-top:6px}.settings .settings-head .btn{width:auto;margin:0;min-height:30px;min-width:30px;font-size:13px}.footer{display:flex;gap:15px;align-items:center;justify-content:space-between;padding:12px 20px;border-top:1px solid var(--line);background:#14232c;flex-shrink:0}.footer-actions{display:flex;gap:8px}.message{font-size:12px;color:var(--muted);line-height:1.5}.message.error{color:#ffa5ae}.message.success{color:var(--accent)}.shortcut{color:#718997;font-size:10px}.snap-select{background:#142630;color:var(--muted);border:1px solid var(--line);border-radius:8px;padding:8px;font-size:11px;min-height:38px}.count-pill{font-size:10px;padding:3px 7px;border-radius:20px;background:#233945;color:var(--muted)}
.tracking-help:not([hidden]){padding:10px 20px;background:#3a2631;color:#ffc2ce;font-size:12px;line-height:1.5;border-bottom:1px solid #67404b;overflow-wrap:anywhere}
@media(max-width:760px){:host{height:auto}ha-card{height:auto;display:block;margin:0;border-radius:16px}header{padding:16px}h1{font-size:20px}.subtitle{font-size:10px}.main{grid-template-columns:1fr;display:block;flex:none;overflow:visible}.canvas-panel{display:block;overflow:visible}.sidebar{border-left:0;border-top:1px solid var(--line);padding:16px;display:grid;grid-template-columns:1fr 1fr;gap:16px;overflow:visible}.sidebar.show-settings{grid-template-columns:1fr}.inspector{padding-top:0;border-top:0}.map-wrap{flex:none;height:52vh;min-height:340px;max-height:520px}.toolbar{padding:10px;flex-wrap:wrap}.toolbar .btn{padding:8px 10px}.legend{padding:12px;font-size:10px}.footer{padding:12px 16px;align-items:flex-start;flex-direction:column}.footer-actions{align-self:flex-end}.live{padding:7px 9px;font-size:10px}.shortcut,.legend .shortcut{display:none}}
@media(max-width:420px){.sidebar{grid-template-columns:1fr}.zone-list{display:grid;grid-template-columns:1fr 1fr}.inspector{border-top:1px solid var(--line);padding-top:16px}.map-wrap{min-height:320px}.toolbar-group{gap:4px}.btn{font-size:11px}.subtitle{max-width:225px;line-height:1.5}.live{max-width:116px;white-space:normal}.header-actions .label{display:none}}
`;

export class FP400ZoneCard extends (globalThis.HTMLElement ?? class {}) {
    constructor(){
        super();this.attachShadow({mode:'open'});this.saved={};this.drafts={};this.base={};this.dirty=new Set();this.loaded=new Set();this.selected=null;this.mode='select';this.snap=50;this.view={x:-300,y:-50,width:600,height:600};this.limits=LIMITS;this.gridY0=0;this.saving=false;
        this.zoneMode='software';this.nativeTool='add';this.overwriteNative=new Set();this.panel='zones';this.areaType='interference';this.areaTool='add';this.pendingAreas=[];this.pendingClears=new Set();this.target=null;this.targetAt=null;this.forgetting=null;this.busy={};this.rotation=0;this.loadingGrace=15000;this.uid=`fp${Math.random().toString(36).slice(2)}`;
        this.mqttBaseTopic=null;this.mqttFriendlyName=null;this.mqttGeneration=0;
        this.mqttKey=null;this.mqttTopic=null;this.mqttConnection=null;this.mqttUnsub=null;
        this.mqttFailedKey=null;this.mqttFailedConnection=null;this.liveTracking=null;
    }
    // No device in the stub: the card finds the FP400 itself, so renaming the sensor later cannot break it.
    static getStubConfig(){return {};}
    setConfig(config){
        const device=config.device==null||config.device===''?null:String(config.device).toLowerCase();
        if(device!==null&&!/^[a-z0-9_]+$/.test(device))throw new Error('device must be the start of your FP400 entity IDs, for example living_room_fp400 or 0x54ef440000000001.');
        const mqttBaseTopic=config.mqtt_base_topic==null?null:String(config.mqtt_base_topic).trim().replace(/\/+$/,'');
        const mqttFriendlyName=config.mqtt_friendly_name==null?null:String(config.mqtt_friendly_name);
        if(mqttBaseTopic!==null&&(!mqttBaseTopic||/[#+]/.test(mqttBaseTopic)))throw new Error('mqtt_base_topic must be non-empty and must not contain MQTT wildcards.');
        if(mqttFriendlyName!==null&&(!mqttFriendlyName.trim()||/[#+]/.test(mqttFriendlyName)))throw new Error('mqtt_friendly_name must be non-empty and must not contain MQTT wildcards.');
        this.mqttBaseTopic=mqttBaseTopic;this.mqttFriendlyName=mqttFriendlyName;
        this.config={...config,device};this.resolvedAt=0;this.resolveDevice();this.watchedFor=undefined;if(!this.mounted)this.mount();if(this._hass)this.sync();
        void this.ensureTrackingSubscription();
    }
    get device(){return this.fp?.label??this.config?.device??null;}
    // The FP400s Home Assistant knows: from the entity registry once it was read, else by their usual entity IDs.
    candidates(){return this.registry??findDevices(this._hass).map(label=>({ieee:null,label,keys:null}));}
    // Use the configured FP400 (its name or IEEE address), else the first one. A configured one that Home Assistant
    // doesn't have (renamed sensor) is replaced by the only other FP400, and the card says so.
    resolveDevice(){
        const wanted=this.config?.device??null,before=this.fp?.label;
        if(!this._hass?.states){this.fp=wanted?{label:wanted,keys:null}:null;return;}
        const found=this.candidates();this.resolvedAt=Date.now();
        // An exact IEEE address or name beats any other FP400 (device: office is never office_desk). Else an FP400 with an
        // entity ID that is just <device>_<key> (zone 1 renamed, so its name is the IEEE address), if only one has one.
        const named=found.filter(c=>c.keys&&Object.entries(c.keys).some(([k,id])=>id===`${k.slice(0,k.indexOf('.'))}.${wanted}_${k.slice(k.indexOf('.')+1)}`));
        const hit=!wanted?found[0]:found.find(c=>c.ieee===wanted)??found.find(c=>c.label===wanted)??(named.length===1?named[0]:undefined),missing=Boolean(wanted)&&!hit&&found.length>0;
        this.fp=hit??(missing&&found.length===1?found[0]:wanted?{label:wanted,keys:null}:null);
        this.deviceNote=!missing?null:found.length===1
            ?tr('This card is set to device: {wanted}, which Home Assistant doesn\'t have (was the sensor renamed?). Showing {found} instead. Remove device: from the card, or change it.',{wanted,found:found[0].label})
            :tr('This card is set to device: {wanted}, which Home Assistant doesn\'t have (was the sensor renamed?). Change device: to one of: {found}.',{wanted,found:found.map(c=>c.label).join(', ')});
        if(before&&this.fp?.label!==before){this.saved={};this.drafts={};this.base={};this.dirty.clear();this.loaded.clear();this.overwriteNative.clear();this.firstFit=false;this.startedAt=null;this.modeChosen=false;this.named=null;}
        if(this.deviceNote)this.notice(this.deviceNote,'error');
    }
    // Read the entity registry whenever Home Assistant's entity list changes (a rename, a new device): it maps
    // Zigbee2MQTT's fixed unique IDs to the current entity IDs. Any user may read it; older versions fall back to names.
    async loadRegistry(entities){
        this.registryFor=entities;let registry=null;
        try{
            const mqtt=Object.values(entities).filter(e=>e.platform==='mqtt'),get=ids=>this._hass.callWS({type:'config/entity_registry/get_entries',entity_ids:ids});
            const texts=await get(mqtt.filter(e=>e.entity_id.startsWith('text.')).map(e=>e.entity_id));
            // Any zone's configuration on any base topic marks an FP400 (zone 1's may be turned off).
            const devices=new Set(Object.values(texts).filter(e=>/^0x[0-9a-f]{16}_software_zone_[1-8]_config_./.test(e?.unique_id??'')).map(e=>e.device_id));
            if(devices.size)registry=registryFp400s(await get(mqtt.filter(e=>devices.has(e.device_id)).map(e=>e.entity_id)));
        }catch{/* entity IDs are guessed from the usual names */}
        if(this.registryFor!==entities)return; // a newer read is under way
        this.registryRead=true;
        this.registry=registry?.length?registry:null;this.resolvedAt=0;this.resolveDevice();this.watchedFor=null;
        if(this._hass)this.hass=this._hass;
    }
    // Entities with changed IDs are only found once the registry was read.
    get registryPending(){return Boolean(this._hass?.entities&&this._hass.callWS&&!this.registryRead);}
    get native(){return this.zoneMode==='native';}
    get editing(){return Boolean(this.saving||this.drag||this.dirty.size||this.pendingAreas.length||this.pendingClears.size);}
    zoneKey(id,suffix){return `${this.native?'native':'software'}_zone_${id}_${suffix}`;}
    normalize(value){return this.native?normalizeNativeZone(value):normalizeZone(value);}
    same(a,b){return this.native?JSON.stringify(normalizeNativeZone(a))===JSON.stringify(normalizeNativeZone(b)):sameZone(a,b);}
    nativeOverwrite(id){return this.base[id]==='unmanaged'||this.saved[id]==='unmanaged'||this.state('text',`native_zone_${id}_config`)==='unmanaged';}
    nativeStatus(id){return this.state('sensor',`native_zone_${id}_status`);}
    nativeEditable(id){return this.loaded.has(id)&&['ready','error'].includes(this.nativeStatus(id))&&!['unknown','unavailable',undefined].includes(this.state('text',`native_zone_${id}_config`));}
    hasNativeControls(){return Array.from({length:8},(_,i)=>this.state('text',`native_zone_${i+1}_config`)).some(value=>value!==undefined);}
    nativeTimeoutBusy(){for(let id=1;id<=8;id++)if(this.busy[this.entity('number',`zone_${id}_absence_timeout`)])return true;return false;}
    nativeTimeoutReady(id){
        const z=this.saved[id],value=this.state('number',`zone_${id}_absence_timeout`);
        return Boolean(this.native&&z&&z!=='unmanaged'&&!this.saving&&this.nativeEditable(id)&&this.nativeStatus(id)==='ready'&&value!==undefined&&value!==''&&Number.isFinite(Number(value)));
    }
    switchZones(){
        if(this.editing||(this.native&&this.nativeTimeoutBusy())){this.notice(tr('Save or discard your changes before switching zone types.'),'error');return;}
        if(!this.native&&!this.hasNativeControls()){this.notice(tr('Enable native_zones in the FP400 device options in Zigbee2MQTT to use sensor zones.'),'error');return;}
        this.showZones(this.native?'software':'native');this.modeChosen=true;
        try{localStorage.setItem(this.modeKey,this.zoneMode);}catch{/* not remembered */}
        this.sync();this.render();
    }
    showZones(mode){
        this.zoneMode=mode;this.saved={};this.drafts={};this.base={};this.loaded.clear();this.overwriteNative.clear();
        this.selected=null;this.target=null;this.mode='select';this.firstFit=false;this.lastProblem=null;this.startedAt=null;this.watchedFor=null;
    }
    get modeKey(){return `fp400-zone-card:${this.device}:zones`;}
    // The card opens on the zones used last in this browser, or else on native zones if only those are in use (#29).
    chooseMode(){
        if(this.modeChosen)return;
        if(!this.editing){
            let last=null;try{last=localStorage.getItem(this.modeKey);}catch{/* nothing remembered */}
            const software=this.savedZones('software'),native=this.savedZones('native'),used=zones=>Object.values(zones).some(z=>z&&z!=='unmanaged');
            const mode=!this.hasNativeControls()?'software':['software','native'].includes(last)?last:software&&native&&used(native)&&!used(software)?'native':'software';
            if(mode!==this.zoneMode)this.showZones(mode);
        }
        this.modeChosen=!this.registryPending&&Boolean(this.savedZones(this.zoneMode));
    }
    // The saved zones of one kind by number (null: none); undefined until all eight are known. An unreadable one is left out,
    // and so is one that Home Assistant doesn't have.
    savedZones(kind){
        const zones={},off=this.offZones(kind);
        for(let id=1;id<=8;id++){
            if(off.includes(id))continue;
            const raw=this.state('text',`${kind}_zone_${id}_config`);
            if([undefined,'unknown','unavailable'].includes(raw))return undefined;
            try{zones[id]=kind==='native'?normalizeNativeZone(raw):normalizeZone(raw);}catch{/* sync() says so */}
        }
        return zones;
    }
    getCardSize(){return 12;}
    getGridOptions(){return {columns:'full',min_columns:12};}
    // Home Assistant hands over a new hass object for every entity change in the house; only ours matter.
    set hass(value){
        this._hass=value;useLanguage(value?.locale?.language??value?.language);if(!this.config)return;
        // Not during a drag: the map under the pointer would go, and the drag with it. It is built when the drag ends.
        if(this.mounted&&this.builtIn!==language&&!this.drag)this.build();
        if(value.entities&&value.callWS&&value.entities!==this.registryFor)this.loadRegistry(value.entities);
        // Look again if our FP400's entities are missing, at most every 5 s: scanning every entity is not free.
        if((!this.fp||[1,2,3,4,5,6,7,8].every(n=>value.states?.[this.entity('text',`software_zone_${n}_config`)]===undefined))&&Date.now()-(this.resolvedAt??0)>5000)this.resolveDevice();
        if(!this.device){this.notice(tr('No FP400 found. Install the Zigbee2MQTT converter (see the README) or set device: in the card.'),'error');return;}
        if(this.watchedFor!==this.fp){this.watchedFor=this.fp;this.watched=this.watchedEntities();this.seen=null;}
        let changed=!this.seen;this.seen??=new Map();
        for(const id of this.watched){const s=value.states?.[id];if(this.seen.get(id)!==s){this.seen.set(id,s);changed=true;}}
        if(changed)this.sync();
        void this.ensureTrackingSubscription();
    }
    watchedEntities(){
        const keys=[['sensor','targets_xy'],['sensor','tracking_status'],['sensor','tracking_last_update'],['text','remove_target'],['sensor','learning_result_time'],['button','spatial_learning'],['button','refresh_configuration']];
        for(const type of Object.keys(AREAS))keys.push(['sensor',`${type}_mask_hex`],['text',`${type}_mask_hex`],['text',`${type}_zone_add`],['text',`${type}_zone_remove`],['text',`${type}_clear`]);
        for(let i=1;i<=8;i++)keys.push(['text',`software_zone_${i}_config`],['binary_sensor',`software_zone_${i}_occupancy`],['binary_sensor',`software_zone_${i}_available`],['sensor',`software_zone_${i}_count`],['sensor',`software_zone_${i}_activity`]);
        for(let i=1;i<=8;i++)keys.push(['text',`native_zone_${i}_config`],['sensor',`native_zone_${i}_status`],['sensor',`native_zone_${i}_error`],['binary_sensor',`native_zone_${i}_occupancy`],['sensor',`native_zone_${i}_count`],['number',`zone_${i}_absence_timeout`]);
        for(const [,items] of SETTINGS)for(const [domain,key] of items)keys.push([domain,key]);
        keys.push(['sensor','learning_state'],['sensor','learning_result_code']);
        return keys.map(([domain,key])=>this.entity(domain,key));
    }
    get hass(){return this._hass;}
    // The HA device's discovery name is normally Zigbee2MQTT's MQTT friendly name.
    // Do NOT use name_by_user, which reflects only the user's HA rename. Advanced
    // Zigbee2MQTT setups can override the topic with mqtt_friendly_name. The base topic is the card's mqtt_base_topic,
    // else the one in the FP400's unique IDs, so a second Zigbee2MQTT's sensor is heard on its own topic.
    mqttDeviceTopic(){
        const haName=this.fp?.deviceId&&this._hass?.devices?.[this.fp.deviceId]?.name,base=this.mqttBaseTopic??this.fp?.baseTopic??'zigbee2mqtt';
        const friendly=this.mqttFriendlyName??(typeof haName==='string'&&haName?haName:this.device);
        if(typeof friendly!=='string'||!friendly.trim()||/[#+]/.test(friendly)||/[#+]/.test(base))return null;
        return `${base}/${friendly}`;
    }
    stopTrackingSubscription(){
        this.mqttGeneration=(this.mqttGeneration??0)+1;
        try{this.mqttUnsub?.();}catch{/* Connection may already be closed. */}
        this.mqttUnsub=null;this.mqttKey=null;this.mqttTopic=null;this.mqttConnection=null;this.liveTracking=null;
    }
    // HA's MQTT WebSocket command requires administrator privileges. A single
    // per-device subscription replaces the noisy tracking/mask/learning entities.
    async ensureTrackingSubscription(){
        const connection=this._hass?.connection;
        const topic=this.isConnected&&this._hass?.user?.is_admin&&connection?.subscribeMessage?this.mqttDeviceTopic():null;
        if(!topic){if(this.mqttKey)this.stopTrackingSubscription();return;}
        if(this.mqttKey===topic&&this.mqttConnection===connection)return;
        this.stopTrackingSubscription();
        if(this.mqttFailedKey===topic&&this.mqttFailedConnection===connection)return;
        this.mqttKey=topic;this.mqttTopic=topic;this.mqttConnection=connection;
        const generation=this.mqttGeneration;
        try{
            const unsubscribe=await connection.subscribeMessage(message=>{
                if(this.mqttGeneration!==generation||this.mqttTopic!==topic)return;
                let data;
                try{data=JSON.parse(message.payload);}catch{return;}
                if(!data||typeof data!=='object'||Array.isArray(data))return;
                const keys=['targets_xy','tracking_targets','tracking_last_update','tracking_status',
                    'interference_mask_hex','entry_exit_mask_hex','edge_mask_hex','learning_result_time']
                    .filter(key=>Object.hasOwn(data,key));
                if(!keys.length)return;
                const next={...this.liveTracking};let editorChanged=false,positionsChanged=false;
                for(const key of keys){
                    // Zigbee2MQTT sends short text (or null) and one list of at most 10 dots; anything else is dropped, so a
                    // malformed message cannot break drawing or freeze the tab.
                    const raw=data[key],value=key==='tracking_targets'?(Array.isArray(raw)?raw.slice(0,32):null):typeof raw==='string'&&raw.length<=1000?raw:null;
                    // tracking_targets is a new array in every payload, so values are compared as text.
                    if(JSON.stringify(next[key])===JSON.stringify(value))continue;
                    next[key]=value;
                    if(key.endsWith('_mask_hex')||key==='learning_result_time')editorChanged=true;
                    else positionsChanged=true;
                }
                if(!editorChanged&&!positionsChanged)return;
                this.liveTracking=next;
                // The expensive editor redraw is only needed for low-frequency
                // mask/learning changes. Positions update just the live overlay.
                if(editorChanged)this.sync();else this.renderLive();
            },{type:'mqtt/subscribe',topic});
            if(this.mqttGeneration!==generation||this.mqttTopic!==topic){unsubscribe?.();return;}
            this.mqttUnsub=unsubscribe;
            this.mqttFailedKey=null;this.mqttFailedConnection=null;
        }catch{
            if(this.mqttGeneration!==generation||this.mqttTopic!==topic)return;
            this.mqttFailedKey=topic;this.mqttFailedConnection=connection;
            this.stopTrackingSubscription();
            this.notice(tr('Live MQTT subscription failed. Verify the Home Assistant MQTT integration, or enable the tracking entities.'),'error');
        }
    }
    trackingValue(key){return this.liveTracking?.[key]??this.state('sensor',key);}
    liveTrackingHelp(){
        const keys=['targets_xy','tracking_last_update','tracking_status'];
        // Only entities HA doesn't have (disabled) need turning on; unavailable ones are just offline.
        const missing=keys.filter(key=>this.state('sensor',key)===undefined);
        if(!missing.length)return null;
        const names=missing.map(key=>this.entity('sensor',key)).join(', ');
        if(!this._hass?.user?.is_admin)return tr('Live dots need a Home Assistant administrator account, or enable these HA entities: {names}.',{names});
        if(this.mqttFailedKey||!this._hass?.connection?.subscribeMessage)return tr('Live MQTT is unavailable. Check the HA MQTT integration or enable these entities: {names}.',{names});
        return null;
    }
    connectedCallback(){this.clock??=setInterval(()=>{if(this.mounted){this.offCheck();this.renderLive();}},1000);if(this.mounted)this.resizeObs?.observe(this.svg);void this.ensureTrackingSubscription();}
    disconnectedCallback(){clearInterval(this.clock);this.clock=null;clearTimeout(this.learnTimer);clearTimeout(this.learnResultTimer);this.learnBefore=undefined;this.resizeObs?.disconnect();this.stopTrackingSubscription();}
    entity(domain,key){return this.fp?.keys?.[`${domain}.${key}`]??`${domain}.${this.device}_${key}`;}
    state(domain,key){return this._hass?.states?.[this.entity(domain,key)]?.state;}
    available(domain,key){return !['unavailable',undefined].includes(this.state(domain,key));}
    inside(selector){return this.shadowRoot.querySelector(selector).contains(this.shadowRoot.activeElement);}
    // Listeners on the shadow root itself are added once; build() makes everything inside it.
    mount(){
        this.shadowRoot.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b&&!b.disabled)this.action(b.dataset.action,b);const row=e.target.closest('[data-zone]');if(row&&!this.saving){this.selected=Number(row.dataset.zone);this.target=null;this.mode='select';this.render();}});
        this.shadowRoot.addEventListener('keydown',e=>this.keyDown(e));
        this.build();
    }
    // The card in the current language. Built again when the Home Assistant language changes; the last message stays.
    build(){
        const message=this.noticed&&this.shadowRoot.querySelector('#message');
        this.builtIn=language;this.resizeObs?.disconnect();
        this.shadowRoot.innerHTML=`<style>${STYLE}</style><ha-card>
<header><div><div class="eyebrow">${tr('AQARA FP400 · SPATIAL CONTROL')}</div><h1>${tr('Room zones')}</h1><div class="subtitle">${tr('Draw your room. Give every space its own presence sensor.')}</div></div><div class="header-actions"><div class="live" id="live"><i></i><span>${tr('Connecting')}</span></div><button class="btn" data-action="settings" aria-label="${tr('Sensor settings')}">⚙<span class="label"> ${tr('Settings')}</span></button></div></header>
<div id="tracking-help" class="tracking-help" hidden></div>
<div class="main"><section class="canvas-panel"><div class="toolbar"><div class="toolbar-group"><button class="btn" data-action="zone-mode" aria-label="${tr('Switch zone type')}">${tr('Software zones')}</button><button class="btn" data-action="draw">＋ ${tr('Draw zone')}</button><button class="btn" data-action="areas">▦ ${tr('Areas')}</button></div><div class="toolbar-group"><label><span class="shortcut">${tr('Snap')} </span><select class="snap-select" id="snap" aria-label="${tr('Grid snap')}"><option value="50">${tr('0.5 m grid')}</option><option value="10">${tr('0.1 m grid')}</option><option value="0">${tr('Free draw')}</option></select></label><button class="btn icon" data-action="zoom-in" aria-label="${tr('Zoom in')}">＋</button><button class="btn icon" data-action="zoom-out" aria-label="${tr('Zoom out')}">−</button><button class="btn" data-action="fit">${tr('Fit')}</button></div></div>
<div class="map-wrap"><div class="map-canvas"><svg class="map" tabindex="0" aria-label="${tr('Room map. Drag empty space to pan, wheel to zoom, drag a zone to move it, drag corners to resize, click a dot to inspect a target.')}" role="img"><defs><pattern id="${this.uid}-small" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M 50 0 L 0 0 0 50" fill="none" stroke="#2a3c48" stroke-width=".6" vector-effect="non-scaling-stroke"/></pattern><pattern id="${this.uid}-large" width="100" height="100" patternUnits="userSpaceOnUse"><rect width="100" height="100" fill="url(#${this.uid}-small)"/><path d="M 100 0 L 0 0 0 100" fill="none" stroke="#38505c" stroke-width=".7" vector-effect="non-scaling-stroke"/></pattern>${Object.entries(AREAS).map(([type,a])=>areaPattern(this.uid,type,a.color)).join('')}<clipPath id="${this.uid}-range"><rect id="range" x="-400" y="-1000" width="800" height="1050"/></clipPath></defs><rect x="-3000" y="-3000" width="6000" height="6000" fill="#101d27"/><rect x="-3000" y="-3000" width="6000" height="6000" fill="url(#${this.uid}-large)" clip-path="url(#${this.uid}-range)"/><g id="sensor-frame"><rect id="range-outline" x="-400" y="-1000" width="800" height="1050" fill="none" stroke="#4b6472" stroke-dasharray="4 6" vector-effect="non-scaling-stroke" visibility="hidden"/><path id="view-cone" d="M 0 0 L -400 -700 M 0 0 L 400 -700" stroke="#67e4b819" fill="none" stroke-dasharray="5 7" vector-effect="non-scaling-stroke"/><g id="areas"></g></g><g id="zones"></g><g id="sensor"></g><g id="targets"></g><g id="pending-areas"></g></svg></div><div class="ruler-y" id="ruler-y"></div><div class="ruler-x" id="ruler-x"></div><div class="ruler-corner"></div></div>
<div class="legend"><span><i></i>${tr('Live target positions')}</span><span id="map-hint">${tr('Drag the grid to pan · wheel to zoom · click a zone to select')}</span><span class="shortcut">${tr('Arrow keys nudge · Esc cancels')}</span></div></section>
<aside class="sidebar"><section><h2 class="section-title">${tr('YOUR ZONES')} <span id="zone-count">0 / 8</span></h2><div class="zone-list" id="zone-list"></div></section><section class="inspector" id="inspector"></section><section class="settings" id="settings"></section></aside></div>
<footer class="footer"><div class="message" id="message" role="status" aria-live="polite">${tr('Loading your saved zones…')}</div><div class="footer-actions"><button class="btn" data-action="discard" disabled>${tr('Discard')}</button><button class="btn primary" data-action="save" disabled>${tr('Save zones')}</button></div></footer></ha-card>`;
        this.mounted=true;this.svg=this.shadowRoot.querySelector('svg');
        if(message){const el=this.shadowRoot.querySelector('#message');el.textContent=message.textContent;el.className=message.className;}
        this.shadowRoot.querySelector('#snap').addEventListener('change',e=>{this.snap=Number(e.target.value);});
        this.shadowRoot.querySelector('#inspector').addEventListener('change',e=>{if(e.target.dataset.overwrite){const id=Number(e.target.dataset.overwrite);e.target.checked?this.overwriteNative.add(id):this.overwriteNative.delete(id);this.renderButtons();}else if(e.target.dataset.nativeTimeout){const id=Number(e.target.dataset.nativeTimeout);this.applySetting(e.target,['number',`zone_${id}_absence_timeout`,tr('Zone {id} empty delay',{id}),{unit:'s',min:0}]);}else this.editField(e);});
        this.shadowRoot.querySelector('#settings').addEventListener('change',e=>this.applySetting(e.target));
        this.svg.addEventListener('pointerdown',e=>this.pointerDown(e));this.svg.addEventListener('pointermove',e=>this.pointerMove(e));this.svg.addEventListener('pointerup',e=>this.pointerEnd(e));this.svg.addEventListener('pointercancel',e=>this.pointerEnd(e,true));this.svg.addEventListener('lostpointercapture',e=>this.pointerEnd(e,true));
        this.svg.addEventListener('wheel',e=>this.wheel(e),{passive:false});
        if(globalThis.ResizeObserver)(this.resizeObs??=new ResizeObserver(()=>this.renderRulers())).observe(this.svg);
        this.render();
    }
    sync(){
        this.chooseMode();this.nameZones();
        let changed=false;this.startedAt??=Date.now();
        // The map turn is kept with the sensor (converter 0.3+), so every dashboard shows the room the same way.
        const mounting=this.state('select','installation_mode'),limits=mapLimits(mounting),gridY0=gridStart(mounting);
        if(gridY0!==this.gridY0){this.gridY0=gridY0;changed=true;}
        if(limits!==this.limits){this.limits=limits;if(this.firstFit)this.view=fitView(this.mapPoints(),this.rotation,limits);changed=true;}
        const turned=Number(this.state('number','map_rotation')),rotation=Number.isFinite(turned)&&Math.abs(turned)<=180?turned:0;
        if(rotation!==this.rotation){this.rotation=rotation;if(this.firstFit)this.view=fitView(this.mapPoints(),rotation,this.limits);changed=true;}
        for(let id=1;id<=8;id++){
            const raw=this.state('text',this.zoneKey(id,'config'));
            if(raw===undefined || ['unknown','unavailable'].includes(raw))continue;
            try {
                const z=this.normalize(raw);
                // HA entities update separately: an unknown shape never replaces an edit's confirmed baseline.
                // The raw unmanaged state still requires explicit overwrite confirmation when saving.
                if(this.native&&z==='unmanaged'&&this.dirty.has(id))continue;
                if(!this.loaded.has(id)||!this.same(z,this.saved[id])){
                    this.saved[id]=z;this.loaded.add(id);changed=true;
                    if(!this.dirty.has(id))this.drafts[id]=clone(z);
                }
                // A save confirmed after the wait was ours: it becomes the baseline, so a newer edit is no conflict.
                const key=this.entity('text',this.zoneKey(id,'config'));
                if(this.unconfirmed?.[key]?.some(v=>this.same(z,v))){delete this.unconfirmed[key];if(this.dirty.has(id))this.base[id]=clone(z);}
                // A late confirmation can arrive as a status-only update after the configuration.
                if(this.dirty.has(id)&&!this.saving&&this.same(z,this.drafts[id])&&(!this.native||this.nativeStatus(id)==='ready')){this.dirty.delete(id);delete this.base[id];this.overwriteNative.delete(id);changed=true;this.notice(tr('Zone {id} was saved after all.',{id}),'success');}
            }catch {
                this.unreadable??={};
                if(this.unreadable[id]!==raw){this.unreadable[id]=raw;this.notice(tr('Zone {id} has an unreadable saved setting. It has not been replaced.',{id}),'error');}
            }
        }
        if(!this.firstFit && this.zonesKnown){
            const note=this.deviceNote??this.offNote();this.offShown=this.deviceNote?null:note;
            this.firstFit=true;this.lastProblem=null;this.view=fitView(this.mapPoints(),this.rotation,this.limits);this.selected=Number(Object.keys(this.drafts).find(id=>this.drafts[id]))||null;changed=true;this.notice(note??tr('All changes are saved.'),note?'error':'');
        }else this.offCheck();
        const areas=Object.keys(AREAS).map(t=>`${this.areaMask(t)}${this.areaReady(t)}${this.available('text',`${t}_zone_remove`)}`).join();
        if(areas!==this.lastAreas){this.lastAreas=areas;changed=true;}
        // The result time comes from the server's clock, so watch for it to change rather than comparing clocks.
        this.checkLearningResult();
        if(!this.drag){if(changed)this.renderList();if((changed||this.native)&&!this.inside('#inspector'))this.renderInspector();}
        if(this.native&&!this.hasNativeControls())this.notice(tr('Native zone controls are unavailable. Enable native_zones in Zigbee2MQTT, or discard edits to return to software zones.'),'error');
        if(this.panel==='settings'&&!this.inside('#settings'))this.renderSettings();
        this.renderMap();this.renderLive();this.renderButtons();
    }
    targets(){return parseTargets(this.trackingValue('targets_xy'),this.liveTracking?.tracking_targets);}
    // Fresh: a new report reached this browser in the last 30 s. Its time stamp comes from the Zigbee2MQTT host, whose clock
    // can be off from this one, so only the first stamp seen is judged by it (an old one never looks new).
    fresh(){
        const value=this.trackingValue('tracking_last_update'),seen=this.reportSeen;
        if(!seen||seen.value!==value){const time=typeof value==='string'?Date.parse(value):NaN;this.reportSeen={value,time,at:Number.isFinite(seen?.time)?Date.now():Math.min(Date.now(),time)};}
        return ['valid','partial'].includes(this.trackingValue('tracking_status')) && Number.isFinite(this.reportSeen.time) && Date.now()-this.reportSeen.at<30000;
    }
    // A zone shows a state whenever the converter has one (fresh positions, or held by the sensor's own presence).
    zoneLive(id){return this.native?this.nativeStatus(id)==='ready'&&['on','off'].includes(this.state('binary_sensor',this.zoneKey(id,'occupancy'))):this.state('binary_sensor',`software_zone_${id}_available`)==='on';}
    notice(text,type=''){if(!this.mounted)return;this.noticed=true;const el=this.shadowRoot.querySelector('#message');el.textContent=text;el.className=`message ${type}`;}
    // Checked before it is kept, so a shape that is not a valid zone never becomes the draft.
    mark(id,z){const unchanged=this.same(z,this.saved[id]);if(!this.dirty.has(id))this.base[id]=clone(this.saved[id]);this.drafts[id]=z;if(unchanged){this.dirty.delete(id);delete this.base[id];}else this.dirty.add(id);this.notice(this.dirty.size?trn(this.dirty.size,'{n} zone with unsaved changes.','{n} zones with unsaved changes.'):tr('All changes are saved.'));}
    action(action,el){
        if(action==='zone-mode'){this.switchZones();return;}
        if(action==='settings'){this.panel=this.panel==='settings'?'zones':'settings';this.render();return;}
        if(action==='learn'){this.learn();return;}
        if(action==='refresh'){this.press('refresh_configuration',tr('Asked the sensor for its current settings and areas.'));return;}
        if(this.saving)return;
        if(action==='save'){this.save();return;}
        if(action==='forget-target'){this.forgetTarget(this.target);return;}
        if(action==='discard'){for(const id of this.dirty)this.drafts[id]=clone(this.saved[id]);this.dirty.clear();this.base={};this.overwriteNative.clear();this.pendingAreas=[];this.pendingClears.clear();this.mode='select';this.notice(tr('Changes discarded.'));}
        else if(action==='native-paint'){if(!this.nativeEditable(this.selected))return;this.nativeTool=el.dataset.tool;this.mode='native-paint';this.notice(this.nativeTool==='remove'?tr('Drag to erase 0.5 m cells. Save to apply.'):tr('Drag to paint 0.5 m cells. Save to apply.'));}
        else if(action==='draw'){if(this.mode==='draw'){this.mode='select';this.render();return;}if(!this.zonesKnown){this.notice(tr('Wait for all eight zone controls to connect.'),'error');return;}if(this.freeId()===null){this.notice(tr('All eight zones are in use. Delete a zone to make room.'),'error');return;}this.mode='draw';this.target=null;this.notice(tr('Drag across the grid to draw a zone. Nothing changes until you save.'));}
        else if(action==='areas'){
            if(this.mode==='areas'){this.cancelAreas();return;}
            const ready=Object.keys(AREAS).filter(t=>this.areaReady(t));
            if(!ready.length){this.notice(this.needsNewerGrid()?tr('On the ceiling, areas need the newer converter. Update the FP400 converter in Zigbee2MQTT.'):tr('Area controls are missing. Update the FP400 converter in Zigbee2MQTT.'),'error');return;}
            if(!ready.includes(this.areaType))this.areaType=ready[0];
            this.mode='areas';this.selected=null;this.target=null;this.panel='zones';this.notice(this.areaHelp());
        }
        else if(action==='area-type'&&this.areaReady(el.dataset.type)){this.areaType=el.dataset.type;if(!this.available('text',`${this.areaType}_zone_remove`))this.areaTool='add';this.notice(this.areaHelp());}
        else if(action==='area-tool'){this.areaTool=el.dataset.tool;this.notice(this.areaHelp());}
        else if(action==='clear-area'){
            const t=this.areaType,area=tr(AREAS[t].name);
            if(this.pendingClears.delete(t))this.notice(tr('Clear undone.'));else {this.pendingClears.add(t);this.notice(tr('Every {area} cell will be cleared when you save.',{area}));}
        }
        else if(action==='ignore-target')this.ignoreSpot();
        else if(action==='close-target')this.target=null;
        else if(action==='fit')this.view=fitView(this.mapPoints(),this.rotation,this.limits);
        else if(action==='zoom-in'||action==='zoom-out')this.zoomAt(action==='zoom-in'?.8:1.25);
        else if(action==='delete'&&this.selected){if(this.native&&!this.nativeEditable(this.selected))return;this.mark(this.selected,null);this.notice(tr('Zone marked for removal. Save to apply, or Discard to undo.'));}
        this.render();
    }
    // Everything worth showing, in map coordinates. Outside-room cells are not part of the room, so they don't widen the view.
    mapPoints(){
        const corners=(r,deg)=>[[r.x_min,r.y_min],[r.x_max,r.y_min],[r.x_max,r.y_max],[r.x_min,r.y_max]].map(([x,y])=>turn({x,y},deg-this.rotation));
        return [...Object.values(this.drafts).filter(z=>z&&z!=='unmanaged').flatMap(z=>this.native?[...maskBits(z.mask_hex)].flatMap(bit=>corners(cellOf(bit,this.gridY0),0)):corners(z,z.rotation??0)),
            ...this.pendingAreas.filter(o=>o.type!=='edge'&&o.op==='add').flatMap(o=>corners(o.rect,o.rotation??0)),
            ...['interference','entry_exit'].flatMap(t=>[...this.draftBits(t)].flatMap(bit=>corners(cellOf(bit,this.gridY0),0))),
            ...(this.fresh()?this.targets():[]).map(t=>turn(t,-this.rotation))];
    }
    // An area drag as it will be saved: trimmed to the sensor grid on a straight map; on a turned map it must cover a cell.
    areaRect(r){
        if(!this.rotation)return clampBlock(r,this.gridY0);
        return r.x_max-r.x_min>=50&&r.y_max-r.y_min>=50&&polygonBits(opPoints({rect:r,rotation:this.rotation}),this.gridY0).length?r:null;
    }
    areaHelp(){
        const area=tr(AREAS[this.areaType].name);
        return `${this.areaTool==='remove'?tr('Drag on the map to erase {area} cells.',{area}):tr('Drag on the map to paint {area} cells.',{area})}${this.gridY0?` ${tr('On the ceiling, areas reach 5 m in front of and behind the sensor, and 4 m to each side.')}`:''} ${tr('Click a dashed shape to undo it. Nothing changes until you save.')}`;
    }
    cancelAreas(){
        const n=this.pendingAreas.length+this.pendingClears.size;this.pendingAreas=[];this.pendingClears.clear();this.mode='select';
        this.notice(n?trn(n,'{n} unsaved area edit removed.','{n} unsaved area edits removed.'):tr('Areas closed.'));this.render();
    }
    // Converter 0.6.3 and older put a ceiling sensor's area cells 5 m off (#19), and 0.6.4 added no entity to tell them
    // apart: people_only (0.7) is the first. Painting areas with an older one would mark cells 5 m from the drawing. A
    // people_only entity turned off in Home Assistant looks the same, and gets the same answer.
    needsNewerGrid(){return this.gridY0!==0&&this.state('switch','people_only')===undefined;}
    // An area type can be edited when its controls exist and its current mask is known.
    areaReady(type){return !this.needsNewerGrid()&&this.available('text',`${type}_zone_add`)&&this.available('text',`${type}_clear`)&&maskBits(this.areaMask(type))!==null;}
    areaMask(type){return this.trackingValue(`${type}_mask_hex`)??this.state('text',`${type}_mask_hex`);}
    draftBits(type){return draftMask(maskBits(this.areaMask(type)),this.pendingClears.has(type),this.pendingAreas.filter(o=>o.type===type),this.gridY0);}
    freeId(){const off=this.offZones();for(let id=1;id<=8;id++)if(this.loaded.has(id)&&!off.includes(id)&&!this.drafts[id]&&(!this.native||(this.nativeStatus(id)==='ready'&&this.nativeEditable(id))))return id;return null;}
    // Zones whose configuration Home Assistant doesn't have while it has the others': turned off there (it then keeps no
    // state), or removed in Zigbee2MQTT. They are left out, so they can't hold up the rest. Known once the registry was read,
    // and only once the same ones stayed away for loadingGrace: while discovery is still arriving, they come a moment later.
    offZones(kind=this.zoneMode){
        const off=[1,2,3,4,5,6,7,8].filter(id=>this.state('text',`${kind}_zone_${id}_config`)===undefined),key=`${this.device} ${off}`;
        this.absent??={};if(!off.length||off.length===8){delete this.absent[kind];return [];}
        if(this.absent[kind]?.key!==key)this.absent[kind]={key,at:Date.now()};
        return !this.registryPending&&Date.now()-this.absent[kind].at>this.loadingGrace?off:[];
    }
    // Every zone is known, apart from those Home Assistant doesn't have.
    get zonesKnown(){const off=this.offZones();return this.loaded.size===8||(off.length>0&&[1,2,3,4,5,6,7,8].every(id=>this.loaded.has(id)||off.includes(id)));}
    offNote(){
        const off=this.offZones();if(!off.length)return null;
        const names=off.map(id=>this.entity('text',this.zoneKey(id,'config'))).join(', ');
        return trn(off.length,'Zone {ids} is left out: {names} is turned off or missing in Home Assistant. Turn it on to use this zone.','Zones {ids} are left out: {names} are turned off or missing in Home Assistant. Turn them on to use these zones.',{ids:off.join(', '),names});
    }
    // Run by the clock too, as zones count as off only after a while: then the first fit can go ahead. Later the message
    // follows a zone turned on or off, but it replaces only what offNote() said.
    offCheck(){
        if(!this.firstFit){if(this.zonesKnown&&this._hass&&this.device)this.sync();return;}
        const note=this.offNote();if(this.deviceNote||this.saving||note===this.offShown)return;
        const ours=this.offShown&&this.shadowRoot.querySelector('#message')?.textContent===this.offShown;this.offShown=note;
        if(note)this.notice(note,'error');else if(ours)this.notice(this.dirty.size?trn(this.dirty.size,'{n} zone with unsaved changes.','{n} zones with unsaved changes.'):tr('All changes are saved.'));
    }
    point(event){const p=this.svg.createSVGPoint();p.x=event.clientX;p.y=event.clientY;const m=this.svg.getScreenCTM();if(!m)return {x:0,y:0};const v=p.matrixTransform(m.inverse());return {x:v.x,y:-v.y};}
    pointerDown(event){
        // A second finger (or a palm) must not take over a drag that is already running.
        if(this.saving||event.button>0||(this.drag&&this.drag.pointer!==event.pointerId))return;
        const p=this.point(event),handle=event.target.closest('[data-handle]'),zone=event.target.closest('[data-map-zone]'),dot=event.target.closest('[data-target]');
        if(this.native&&(this.mode==='draw'||this.mode==='native-paint')){
            const id=this.mode==='draw'?this.freeId():this.selected;if(id===null||!this.nativeEditable(id))return;
            this.drag={kind:'native-paint',id,start:p,original:clone(this.drafts[id]),prevSelected:this.selected,tool:this.mode==='draw'?'add':this.nativeTool,pointer:event.pointerId};this.selected=id;
        }else if(this.mode==='draw'){
            const id=this.freeId();if(id===null)return;this.drag={kind:'draw',id,start:p,original:clone(this.drafts[id]),prevSelected:this.selected,pointer:event.pointerId};this.selected=id;
        }else if(this.mode==='areas'){
            const hit=event.target.closest('[data-pending]');
            this.drag={kind:'area-draw',start:p,rect:null,hit:hit?Number(hit.dataset.pending):null,clientStart:{x:event.clientX,y:event.clientY},moved:false,pointer:event.pointerId};
        }else if(dot){
            const id=Number(dot.dataset.target),t=this.targets().find(t=>t.id===id);
            event.preventDefault();this.svg.focus({preventScroll:true});this.target=id;this.targetAt=t?{x:t.x,y:t.y}:null;this.selected=null;this.panel='zones';this.render();return;
        }else if(zone&&this.native){
            event.preventDefault();this.svg.focus({preventScroll:true});this.selected=Number(zone.dataset.mapZone);this.target=null;this.render();return;
        }else if(zone){
            const id=Number(zone.dataset.mapZone);this.selected=id;this.target=null;this.drag={kind:handle?'resize':'move',corner:handle?.dataset.handle,id,start:p,original:clone(this.drafts[id]),turn:this.rotation-(this.drafts[id].rotation??0),pointer:event.pointerId};
        }else {
            this.drag={kind:'pan',startView:{...this.view},clientStart:{x:event.clientX,y:event.clientY},scale:this.svg.getScreenCTM()?.a||1,moved:false,pointer:event.pointerId};
            this.svg.classList.add('panning');
        }
        event.preventDefault();this.svg.focus({preventScroll:true});this.svg.setPointerCapture(event.pointerId);this.renderList();this.renderInspector();this.renderMap();
    }
    pointerMove(event){
        if(!this.drag||event.pointerId!==this.drag.pointer)return;
        const d=this.drag;
        if(d.kind==='pan'){
            const dx=(event.clientX-d.clientStart.x)/d.scale,dy=(event.clientY-d.clientStart.y)/d.scale;
            if(Math.abs(event.clientX-d.clientStart.x)+Math.abs(event.clientY-d.clientStart.y)>4)d.moved=true;
            const w=d.startView.width,h=d.startView.height,box=rangeBox(this.rotation,this.limits);
            this.view={x:clamp(d.startView.x-dx,box.x_min,box.x_max-w),y:clamp(d.startView.y+dy,box.y_min,box.y_max-h),width:w,height:h};
            this.renderMap();this.renderLive();return;
        }
        const p=this.point(event);let z;
        if(d.kind==='native-paint'){
            const rect=this.areaRect(rectangleFromPoints(d.start,p,50,rangeBox(this.rotation,this.limits)));
            const original=d.original&&d.original!=='unmanaged'?d.original:null;
            const bits=new Set(original?maskBits(original.mask_hex):[]);
            if(rect)for(const bit of opBits({rect,rotation:this.rotation},this.gridY0))d.tool==='remove'?bits.delete(bit):bits.add(bit);
            if(bits.size)this.mark(d.id,{name:`Zone ${d.id}`,...original,mask_hex:maskHex(bits)}); // a bed stays a bed
            else this.mark(d.id,d.original);
            d.empty=Boolean(original)&&!bits.size;
            this.renderMap();this.renderButtons();return;
        }
        if(d.kind==='area-draw'){
            if(Math.abs(event.clientX-d.clientStart.x)+Math.abs(event.clientY-d.clientStart.y)>4)d.moved=true;
            d.rect=d.moved?this.areaRect(rectangleFromPoints(d.start,p,50,rangeBox(this.rotation,this.limits))):null;
            this.renderAreas();return;
        }
        if(d.kind==='draw'){
            // A new zone keeps the map's turn, so it stays square with the room.
            const r=rectangleFromPoints(d.start,p,this.snap,rangeBox(this.rotation,this.limits));
            z=r.x_max-r.x_min<10||r.y_max-r.y_min<10?d.original:{name:`Zone ${d.id}`,...r,absence_timeout:3,...(this.rotation?{rotation:this.rotation}:{})};
        }else if(d.kind==='move'){
            const a=turn(d.start,d.turn),b=turn(p,d.turn);
            z=moveRectangle(d.original,b.x-a.x,b.y-a.y,this.snap,rangeBox(d.original.rotation??0,this.limits));
        }else {
            z=clone(d.original);const snap=v=>this.snap?Math.round(v/this.snap)*this.snap:v,q=turn(p,d.turn),box=rangeBox(z.rotation??0,this.limits);
            // An edge stays on the map, but one already outside it may stay where it is, so a zone off the map keeps a size.
            if(d.corner.includes('w'))z.x_min=clamp(snap(q.x),Math.min(box.x_min,z.x_min),z.x_max-10);
            if(d.corner.includes('e'))z.x_max=clamp(snap(q.x),z.x_min+10,Math.max(box.x_max,z.x_max));
            if(d.corner.includes('n'))z.y_max=clamp(snap(q.y),z.y_min+10,Math.max(box.y_max,z.y_max));
            if(d.corner.includes('s'))z.y_min=clamp(snap(q.y),Math.min(box.y_min,z.y_min),z.y_max-10);
        }
        this.mark(d.id,z);this.renderMap();this.renderButtons();
    }
    pointerEnd(event,cancel=false){
        if(!this.drag||event.pointerId!==this.drag.pointer)return;
        const d=this.drag;this.drag=null;this.svg.classList.remove('panning');
        if(this.svg.hasPointerCapture(event.pointerId))this.svg.releasePointerCapture(event.pointerId);
        if(this.builtIn!==language)this.build(); // the language changed during the drag
        if(d.kind==='pan'){if(!d.moved&&(this.selected!==null||this.target!==null)){this.selected=null;this.target=null;this.render();}return;}
        if(d.kind==='area-draw'){
            if(!cancel&&d.rect)this.pendingAreas.push({type:this.areaType,op:this.areaTool,rect:d.rect,...(this.rotation?{rotation:this.rotation}:{})});
            else if(!cancel&&!d.moved&&d.hit!==null)this.pendingAreas.splice(d.hit,1);
            else {this.render();return;}
            const n=this.pendingAreas.length;
            this.notice(n?trn(n,'{n} unsaved area edit. Save to apply, or Cancel areas to drop it.','{n} unsaved area edits. Save to apply, or Cancel areas to drop them.'):tr('No unsaved area edits.'));
            this.render();return;
        }
        if(cancel)this.mark(d.id,d.original);
        if(d.kind==='native-paint'){if(d.empty&&!cancel)this.notice(tr('Use Delete zone to remove all its cells.'));if(!this.drafts[d.id]||this.drafts[d.id]==='unmanaged')this.selected=d.prevSelected;this.mode='select';this.render();return;}
        if(d.kind==='draw'&&!this.drafts[d.id]){this.selected=d.prevSelected;this.render();return;}
        this.mode='select';this.render();
    }
    // Zoom keeping world point p (default: view centre) at the same place on screen.
    zoomAt(factor,p){
        const v=this.view,box=rangeBox(this.rotation,this.limits),width=clamp(v.width*factor,180,box.x_max-box.x_min),height=clamp(v.height*factor,180,box.y_max-box.y_min);
        p??={x:v.x+v.width/2,y:v.y+v.height/2};
        this.view={x:clamp(p.x-(p.x-v.x)/v.width*width,box.x_min,box.x_max-width),y:clamp(p.y-(p.y-v.y)/v.height*height,box.y_min,box.y_max-height),width,height};
    }
    wheel(event){
        event.preventDefault();
        this.zoomAt(Math.pow(1.15,Math.sign(event.deltaY)),this.point(event));
        this.renderMap();this.renderLive();
    }
    keyDown(event){
        if(this.saving)return;
        // Esc in a field (Settings, zone details) belongs to that field: it must not throw unsaved edits away.
        if(event.key==='Escape'&&event.target?.closest?.('input,select,textarea'))return;
        if(event.key==='Escape'){
            const d=this.drag;
            if(d){
                this.drag=null;this.svg.classList.remove('panning');
                if(['draw','move','resize','native-paint'].includes(d.kind))this.mark(d.id,d.original);
                if(d.kind==='draw')this.selected=d.prevSelected;
                if(this.builtIn!==language)this.build();else this.render();return; // build() draws it all
            }
            if(this.mode==='areas'){this.cancelAreas();return;}
            this.mode='select';this.target=null;this.render();return;
        }
        if(event.target!==this.svg)return;
        const z=this.drafts[this.selected];if(this.native||!z||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
        event.preventDefault();const step=event.shiftKey?10:(this.snap||10);
        // Arrows move along the map; a zone drawn on a differently turned map moves in its own frame.
        const d=turn({x:event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0,y:event.key==='ArrowDown'?-step:event.key==='ArrowUp'?step:0},this.rotation-(z.rotation??0));
        this.mark(this.selected,moveRectangle(z,d.x,d.y,0,rangeBox(z.rotation??0,this.limits)));this.render();
    }
    editField(event){
        // Use the zone the field was rendered for: clicking another zone selects it before this change event fires.
        const field=event.target.dataset.field,id=Number(event.target.dataset.for);if(!field||!this.drafts[id]||this.saving)return;
        this.shadowRoot.querySelector('#inspector')._html=null; // inputs hold typed text; always re-render them
        const z=clone(this.drafts[id]);try{
            if(this.native){
                if(z==='unmanaged'||!this.nativeEditable(id))return;
                if(field==='name')z.name=event.target.value;
                if(field==='bed'){delete z.type;if(event.target.checked)z.type='bed';}
                normalizeNativeZone(z);this.mark(id,z);this.render();return;
            }
            if(field==='name')z.name=event.target.value;
            else {
                const value=Number(event.target.value);if(!event.target.value.trim()||!Number.isFinite(value))throw new Error(tr('Enter a valid number.'));
                const cx=(z.x_min+z.x_max)/2,cy=(z.y_min+z.y_max)/2,w=z.x_max-z.x_min,h=z.y_max-z.y_min;
                if(field==='width'){z.x_min=Math.round(cx-value*50);z.x_max=Math.round(cx+value*50);}
                if(field==='depth'){z.y_min=Math.round(cy-value*50);z.y_max=Math.round(cy+value*50);}
                if(field==='x'){z.x_min=Math.round(value*100-w/2);z.x_max=Math.round(value*100+w/2);}
                if(field==='y'){z.y_min=Math.round(value*100-h/2);z.y_max=Math.round(value*100+h/2);}
                if(field==='absence_timeout')z.absence_timeout=value;
            }
            normalizeZone(z);const box=rangeBox(z.rotation??0,this.limits);
            // Only a new size or place must fit the map: a zone left outside it (mounting changed) can still be renamed.
            if(['width','depth','x','y'].includes(field)&&(z.x_min<box.x_min||z.x_max>box.x_max||z.y_min<box.y_min||z.y_max>box.y_max))throw new Error(tr('Keep this rectangle within the sensor\'s range shown on the map.'));
            this.mark(id,z);this.render();
        }catch(error){this.notice(error.message,'error');this.renderInspector();}
    }
    render(){if(!this.mounted)return;this.renderMap();this.renderList();this.renderInspector();this.renderSettings();this.renderLive();this.renderButtons();}
    renderMap(){
        if(!this.mounted)return;
        const v=this.view,scale=v.width/700,fs=12*scale,handle=8*scale;
        this.svg.setAttribute('viewBox',`${v.x} ${-v.y-v.height} ${v.width} ${v.height}`);this.svg.classList.toggle('draw',this.mode==='draw');this.svg.classList.toggle('areas',this.mode==='areas'||this.mode==='native-paint');
        // The map is drawn square to the room: things in the sensor's own frame are turned onto it (SVG rotate(a) turns by -a).
        for(const sel of ['#sensor-frame','#range'])this.shadowRoot.querySelector(sel).setAttribute('transform',`rotate(${this.rotation})`);
        this.shadowRoot.querySelector('#range-outline').setAttribute('visibility',this.rotation?'visible':'hidden'); // on a turned map the grid's edge is hard to see
        const l=this.limits;for(const sel of ['#range','#range-outline']){const r=this.shadowRoot.querySelector(sel);r.setAttribute('x',l.x_min);r.setAttribute('y',-l.y_max);r.setAttribute('width',l.x_max-l.x_min);r.setAttribute('height',l.y_max-l.y_min);}
        this.shadowRoot.querySelector('#view-cone').setAttribute('visibility',l===CEILING_LIMITS?'hidden':'visible');
        const shapes=Object.entries(this.drafts).filter(([,z])=>z&&z!=='unmanaged').map(([id,z])=>{
            if(this.native){
                const c=COLORS[id-1],dirty=this.dirty.has(Number(id)),occupied=!dirty&&this.zoneLive(id)&&this.state('binary_sensor',this.zoneKey(id,'occupancy'))==='on';
                return `<g data-map-zone="${id}" transform="rotate(${this.rotation})">${[...maskBits(z.mask_hex)].map(bit=>{const r=cellOf(bit,this.gridY0);return `<rect x="${r.x_min}" y="${-r.y_max}" width="50" height="50" fill="${c}" fill-opacity="${occupied?.4:.18}" stroke="${c}" stroke-width="${Number(id)===this.selected?2:1}" ${dirty?'stroke-dasharray="4 3"':''} vector-effect="non-scaling-stroke"/>`;}).join('')}</g>`;
            }
            const selected=Number(id)===this.selected,c=COLORS[id-1],dirty=this.dirty.has(Number(id)),occupied=!dirty&&this.state('binary_sensor',`software_zone_${id}_occupancy`)==='on'&&this.zoneLive(id);
            const w=z.x_max-z.x_min,h=z.y_max-z.y_min;
            const handles=selected?[[z.x_min,-z.y_max,'nw'],[z.x_max,-z.y_max,'ne'],[z.x_min,-z.y_min,'sw'],[z.x_max,-z.y_min,'se']].map(([x,y,corner])=>`<rect class="handle" data-handle="${corner}" x="${x-handle/2}" y="${y-handle/2}" width="${handle}" height="${handle}" rx="${1.5*scale}" fill="${c}" stroke="#10212a" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join(''):'';
            const by=this.rotation-(z.rotation??0);
            return `<g data-map-zone="${id}"${by?` transform="rotate(${by})"`:''}><rect class="zone-shape" x="${z.x_min}" y="${-z.y_max}" width="${w}" height="${h}" rx="${4*scale}" fill="${c}" fill-opacity="${occupied?.23:.11}" stroke="${c}" stroke-width="${selected?2:1.3}" ${dirty?'stroke-dasharray="5 4"':''} vector-effect="non-scaling-stroke"/><text x="${z.x_min+10*scale}" y="${-z.y_max+19*scale}" fill="${c}" font-size="${fs}" font-weight="650">${escapeHTML(z.name.length>18?z.name.slice(0,17)+'…':z.name)}</text><text x="${z.x_min+10*scale}" y="${-z.y_max+34*scale}" fill="${c}" opacity=".7" font-size="${fs*.77}">${(w/100).toFixed(1)} × ${(h/100).toFixed(1)} m${dirty?` · ${tr('unsaved')}`:''}</text>${handles}</g>`;
        }).join('');
        setHtml(this.shadowRoot.querySelector('#zones'),shapes);
        setHtml(this.shadowRoot.querySelector('#sensor'),`<g><circle cx="0" cy="0" r="${17*scale}" fill="#162d36" stroke="#67e4b870" vector-effect="non-scaling-stroke"/><path d="M ${-6*scale} ${4*scale} L 0 ${-8*scale} L ${6*scale} ${4*scale} Z" fill="#67e4b8" transform="rotate(${this.rotation})"/><text x="${24*scale}" y="${4*scale}" fill="#91b4bd" font-size="${fs*.8}" letter-spacing="${scale}">FP400</text></g>`);
        this.renderAreas();
        this.renderRulers();
    }
    // Saved cells, plus what Save will change: new cells as drawn, cells about to go faded.
    renderAreas(){
        let cells='';
        for(const type of Object.keys(AREAS).reverse()){
            const saved=maskBits(this.areaMask(type))??new Set(),draft=this.draftBits(type);
            for(const bit of new Set([...saved,...draft])){
                const c=cellOf(bit,this.gridY0);
                cells+=`<rect class="area-cell${!draft.has(bit)?' gone':saved.has(bit)?'':' new'}" data-type="${type}" x="${c.x_min}" y="${-c.y_max}" width="50" height="50" fill="url(#${this.uid}-${type})" stroke="${AREAS[type].color}55" stroke-width=".7" vector-effect="non-scaling-stroke"/>`;
            }
        }
        setHtml(this.shadowRoot.querySelector('#areas'),cells);
        const rect=(r,type,op,attrs,preview,by=0)=>`<rect ${attrs}${by?` transform="rotate(${by})"`:''} x="${r.x_min}" y="${-r.y_max}" width="${r.x_max-r.x_min}" height="${r.y_max-r.y_min}" fill="${!preview?'transparent':op==='remove'?'#0b151c':`url(#${this.uid}-${type})`}" fill-opacity="${preview?.6:1}" stroke="${op==='remove'?'#eef5f6':AREAS[type].color}" stroke-width="1.6" stroke-dasharray="${op==='remove'?'3 4':'6 4'}" vector-effect="non-scaling-stroke"/>`;
        let html=this.pendingAreas.map((o,i)=>rect(o.rect,o.type,o.op,`class="area-pending ${o.op}" data-pending="${i}" data-type="${o.type}"`,false,this.rotation-(o.rotation??0))).join('');
        if(this.drag?.kind==='area-draw'&&this.drag.rect)html+=rect(this.drag.rect,this.areaType,this.areaTool,'class="area-preview"',true);
        setHtml(this.shadowRoot.querySelector('#pending-areas'),html);
    }
    renderRulers(){
        // The SVG keeps its aspect ratio, so map through the real screen transform, not the viewBox.
        const m=this.svg.getScreenCTM(),r=this.svg.getBoundingClientRect();if(!m||!r.width||!r.height)return;
        const ticks=(from,to,pos,side)=>{
            let html='';
            for(let w=Math.ceil(from/50)*50;w<=to;w+=50){const major=w%100===0;html+=`<div class="tick${major?'':' minor'}" style="${side}:${pos(w).toFixed(1)}px">${major?(Math.abs(w)<1?'0':w/100):''}</div>`;}
            return html;
        };
        setHtml(this.shadowRoot.querySelector('#ruler-y'),ticks((m.f-r.bottom)/m.d,(m.f-r.top)/m.d,y=>m.f-m.d*y-r.top,'top'));
        setHtml(this.shadowRoot.querySelector('#ruler-x'),ticks((r.left-m.e)/m.a,(r.right-m.e)/m.a,x=>m.a*x+m.e-r.left,'left'));
    }
    renderLive(){
        if(!this.mounted)return;
        const fresh=this.fresh(),targets=fresh?this.targets():[],live=this.shadowRoot.querySelector('#live');
        const help=this.liveTrackingHelp(),helpEl=this.shadowRoot.querySelector('#tracking-help');
        if(helpEl){helpEl.hidden=!help;if(help)helpEl.textContent=help;}
        const held=!fresh&&this.trackingValue('tracking_status')==='held';
        live.classList.toggle('fresh',fresh);live.querySelector('span').textContent=help?tr('Live dots need admin or sensors'):fresh?trn(targets.length,'Live · {n} target','Live · {n} targets'):held?tr('Positions paused'):tr('Positions unavailable');
        live.title=help??(fresh?'':held?tr('No new positions: nobody is moving, or the sensor paused them. Zones keep their last state while the sensor still detects someone, and empty when it detects nobody.')
            :tr('No position reports from the sensor in the last 30 seconds. Check that the FP400 is online in Zigbee2MQTT. If this lasts, set Mounted on and Wall position in Settings.'));
        const scale=this.view.width/700,seen=targets.find(t=>t.id===this.target);
        if(seen)this.targetAt={x:seen.x,y:seen.y};
        // A still dot is a ring, what is not a person is amber and named, and a dot that zones ignore fades.
        let html=targets.map(t=>{
            const sel=t.id===this.target,v=turn(t,-this.rotation),kind=KINDS[t.type],thing=kind&&!['person','child'].includes(t.type),color=thing?'#ffb74d':'#f6fbff',still=t.moving===false;
            const about=[...(t.moving===undefined?[]:[still?tr('still'):tr('moving')]),...(kind?[tr(kind[0])]:[]),...(t.ignored?[tr('zones ignore it')]:[])];
            return `<g class="target" data-target="${t.id}"${t.ignored?' opacity=".45"':''}>${about.length?`<title>${tr('Dot {n}',{n:t.id+1})} · ${about.join(' · ')}</title>`:''}<circle class="hit" cx="${v.x}" cy="${-v.y}" r="${15*scale}" fill="${sel?'#ff6b7830':'#ffffff12'}"${sel?' stroke="#ff9aa5" stroke-width="1.5" vector-effect="non-scaling-stroke"':''}/><circle cx="${v.x}" cy="${-v.y}" r="${6*scale}" fill="${still?'#101d27':color}" stroke="${still?color:'#142731'}" stroke-width="2" vector-effect="non-scaling-stroke"/><text x="${v.x+11*scale}" y="${-v.y-11*scale}" fill="${thing?color:'#fff'}" font-size="${10*scale}">${t.id+1}${thing?` · ${tr(kind[0])}`:''}</text></g>`;
        }).join('');
        // Where the selected target was last seen, so a flickering ghost can still be dealt with.
        if(this.target!==null&&!seen&&this.targetAt){const a=turn(this.targetAt,-this.rotation);html+=`<g class="target lost"><circle cx="${a.x}" cy="${-a.y}" r="${15*scale}" fill="none" stroke="#ff9aa5" stroke-width="1.2" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/><text x="${a.x+11*scale}" y="${-a.y-11*scale}" fill="#ff9aa5" font-size="${10*scale}">${this.target+1}</text></g>`;}
        setHtml(this.shadowRoot.querySelector('#targets'),html);
        // Zones that never arrive must not look deleted: after a while, say why they are missing.
        if(!this.firstFit&&this.startedAt&&Date.now()-this.startedAt>this.loadingGrace){
            const problem=this.deviceNote??this.loadingProblem();
            if(problem!==this.lastProblem){this.lastProblem=problem;this.notice(problem,'error');}
        }
        if(!this.drag){this.renderList();if(this.target!==null&&!this.inside('#inspector'))this.renderInspector();}
    }
    loadingProblem(){
        const zones=[1,2,3,4,5,6,7,8].map(id=>this.state('text',this.zoneKey(id,'config')));
        if(this.native&&zones.every(z=>z===undefined))return tr('Enable native_zones in the FP400 device options in Zigbee2MQTT to use sensor zones.');
        if(zones.every(z=>z===undefined))return tr('Home Assistant has no zone controls for the FP400 "{device}". Check that the converter is installed and that Zigbee2MQTT has restarted (see the README).',{device:this.device});
        if(zones.some(z=>z==='unavailable'))return tr('Zigbee2MQTT or the FP400 is offline right now. Your zones are kept in Zigbee2MQTT and come back when it reconnects.');
        return tr('Zigbee2MQTT has not sent your saved zones yet. After a restart this can take a minute.');
    }
    renderList(){
        const rows=[];
        for(let id=1;id<=8;id++){
            const z=this.drafts[id],removed=!z&&this.dirty.has(id)&&this.saved[id];if(!z&&!removed)continue;
            const dirty=this.dirty.has(id),fresh=this.zoneLive(id),on=this.state('binary_sensor',this.zoneKey(id,'occupancy'))==='on';
            const count=Number(this.state('sensor',this.zoneKey(id,'count'))),activity=this.native?null:this.state('sensor',`software_zone_${id}_activity`);
            const people=count>0?` · ${trn(count,'{n} person','{n} people')}${['moving','still'].includes(activity)?`, ${tr(activity)}`:''}`:'';
            const status=this.native?this.nativeStatus(id):null;
            rows.push({id,name:z==='unmanaged'||removed==='unmanaged'?`Zone ${id}`:(z||removed).name,z,dot:!dirty&&fresh&&on,status:removed?tr('Will be removed'):dirty?tr('Unsaved changes'):status==='pending'?tr('Saving…'):status==='error'?tr('Write failed'):z==='unmanaged'?`${tr('Shape unknown')}${fresh?on?` · ${tr('Occupied')}${people}`:` · ${tr('Empty')}`:''}`:!fresh?this.native?tr('Waiting for sensor'):tr('Waiting for positions'):on?`${tr('Occupied')}${people}`:tr('Empty')});
        }
        // Rows are rebuilt only when names or selection change; live status updates in place, so clicks are never lost.
        const list=this.shadowRoot.querySelector('#zone-list');
        const empty=!this.zonesKnown?`<div class="empty">${escapeHTML(this.lastProblem??tr('Loading your saved zones…'))}</div>`:`<div class="empty">${tr('Your room is a blank canvas.<br>Choose <b>Draw zone</b> to add your first area.')}</div>`;
        setHtml(list,rows.map(r=>`<button class="zone-row ${r.id===this.selected?'selected':''}" style="--zone-color:${COLORS[r.id-1]}" data-zone="${r.id}" ${this.saving?'disabled':''}><span class="swatch"></span><span class="zone-info"><strong>${escapeHTML(r.name)}</strong><small></small></span><span class="dot"></span></button>`).join('')||empty);
        for(const r of rows){const row=list.querySelector(`[data-zone="${r.id}"]`),small=row.querySelector('small');if(small.textContent!==r.status)small.textContent=r.status;row.querySelector('.dot').hidden=!r.dot;}
        this.shadowRoot.querySelector('#zone-count').textContent=`${rows.filter(r=>r.z).length} / 8`;
    }
    renderInspector(){
        if(!this.mounted)return;
        const el=this.shadowRoot.querySelector('#inspector');
        if(this.native&&this.mode!=='areas'&&this.target===null){this.renderNativeInspector(el);return;}
        if(this.mode==='areas'){setHtml(el,this.areasPanel());return;}
        if(this.target!==null){setHtml(el,this.targetPanel());return;}
        const z=this.drafts[this.selected];
        const input=(label,key,value,type='number',extra='')=>`<label class="field">${label}<input data-field="${key}" data-for="${this.selected}" type="${type}" value="${escapeHTML(value)}" ${extra} ${this.saving?'disabled':''}/></label>`;
        setHtml(el,!z?`<h2 class="section-title">${tr('ZONE DETAILS')}</h2><div class="empty">${this.selected&&this.dirty.has(this.selected)?tr('This zone will be removed when you save.'):tr('Select a zone to adjust its size, position and empty delay.')}</div><p class="small-note">${tr('Draw up to eight rectangles. Drag a zone to move it; drag a corner to resize it. Click a dot to see a target.')}</p>${this.areasSummary()}`
            :`<h2 class="section-title">${tr('ZONE DETAILS')} <span class="count-pill">${this.selected}</span></h2>${input(tr('Name'),'name',z.name,'text','maxlength="32"')}<div class="fields">${input(tr('Width · m'),'width',((z.x_max-z.x_min)/100).toFixed(2),'number','min="0.1" max="8" step="0.1"')}${input(tr('Depth · m'),'depth',((z.y_max-z.y_min)/100).toFixed(2),'number','min="0.1" max="10" step="0.1"')}${input(tr('Centre X · m'),'x',((z.x_min+z.x_max)/200).toFixed(2),'number','step="0.1"')}${input(tr('Centre Y · m'),'y',((z.y_min+z.y_max)/200).toFixed(2),'number','step="0.1"')}</div>${input(tr('Empty delay · seconds'),'absence_timeout',z.absence_timeout,'number','min="0" max="300" step="1"')}<p class="small-note">${tr('Wait this long after a target leaves before marking the zone empty.')}</p><button class="btn danger" data-action="delete" ${this.saving?'disabled':''}>${tr('Delete zone')}</button>${this.areasSummary()}`);
    }
    renderNativeInspector(el){
        const id=this.selected,z=this.drafts[id],overwrite=this.nativeOverwrite(id);
        const disabled=this.saving||!this.nativeEditable(id),off=disabled?'disabled':'',unknown=z==='unmanaged';
        const input=(label,key,value,type='number',extra='')=>`<label class="field">${label}<input data-field="${key}" data-for="${id}" type="${type}" value="${escapeHTML(value)}" ${extra} ${off}/></label>`;
        const error=this.state('sensor',`native_zone_${id}_error`);
        const timeoutId=this.entity('number',`zone_${id}_absence_timeout`),timeout=this._hass?.states?.[timeoutId],ready=this.nativeTimeoutReady(id);
        // Bed zones need converter 0.7+ (older ones drop the type, so Save would never be confirmed); people_only came with it.
        const timeoutField=`<label class="field">${tr('Empty delay · seconds')}<input data-setting="${timeoutId}" data-native-timeout="${id}" type="number" min="0" max="${timeout?.attributes?.max??300}" step="1" value="${ready?escapeHTML(timeout.state):''}" ${ready&&!this.busy[timeoutId]?'':'disabled'}/></label><p class="small-note">${ready?tr('Applies immediately to this sensor zone.'):tr('Available after this zone is saved and the sensor is ready.')}</p>`;
        setHtml(el,`<h2 class="section-title">${tr('SENSOR ZONE')} ${id?`<span class="count-pill">${id}</span>`:''}</h2>`+
            (z?`${unknown?`<p class="small-note">${tr('The sensor geometry for this slot is not confirmed. Paint a replacement only if you intend to write this slot.')}</p>`:`${input(tr('Name'),'name',z.name,'text','maxlength="32"')}${this.state('switch','people_only')===undefined?'':`<p class="small-note"><label><input type="checkbox" data-field="bed" data-for="${id}" ${z.type==='bed'?'checked':''} ${off}/> ${tr('Bed zone')}</label><br>${tr('Newer sensor firmware (0062 and later) watches a bed more closely for someone asleep.')}</p>`}${timeoutField}<p class="small-note">${trn(maskBits(z.mask_hex).size,'{n} cell · 0.5 m grid.','{n} cells · 0.5 m grid.')}</p>`}<div class="segmented"><button class="btn" data-action="native-paint" data-tool="add" ${off}>${tr('Paint')}</button><button class="btn" data-action="native-paint" data-tool="remove" ${unknown?'disabled':off}>${tr('Erase')}</button></div><button class="btn danger" data-action="delete" ${off}>${tr('Delete zone')}</button>`
            :`<p class="small-note">${id&&this.dirty.has(id)?tr('This zone will be removed when you save.'):tr('Draw a sensor zone, or select one to paint or erase 0.5 m cells. Software zones stay separate.')}</p>`)+
            (overwrite?`<label class="small-note"><input type="checkbox" data-overwrite="${id}" ${this.overwriteNative.has(id)?'checked':''} ${this.saving?'disabled':''}/> ${tr('I confirm writing or deleting sensor zone {id}.',{id})}</label>`:'')+
            (this.nativeStatus(id)==='error'&&error?`<p class="message error">${escapeHTML(error)}</p>`:'')+this.areasSummary());
    }
    areasPanel(){
        const types=Object.entries(AREAS).map(([type,a])=>{
            const ready=this.areaReady(type),saved=maskBits(this.areaMask(type)),draft=this.draftBits(type);
            const changed=saved&&(draft.size!==saved.size||[...draft].some(b=>!saved.has(b)));
            const status=ready?`${trn(draft.size,'{n} cell','{n} cells')}${changed?` · ${tr('unsaved')}`:''}`:this.available('text',`${type}_zone_add`)&&!this.needsNewerGrid()?tr('Waiting for the sensor'):tr('Needs the newer converter');
            return `<button class="area-type${type===this.areaType?' selected':''}" data-action="area-type" data-type="${type}" style="--area-color:${a.color}" ${ready&&!this.saving?'':'disabled'}><span class="swatch"></span><span class="zone-info"><strong>${tr(a.label)}</strong><small>${status}</small></span></button>`;
        }).join('');
        const a=AREAS[this.areaType],clearing=this.pendingClears.has(this.areaType),cells=maskBits(this.areaMask(this.areaType))?.size??0,canErase=this.available('text',`${this.areaType}_zone_remove`);
        const tool=(name,label,ok=true)=>`<button class="btn${this.areaTool===name?' active':''}" data-action="area-tool" data-tool="${name}" ${ok&&!this.saving?'':'disabled'}>${label}</button>`;
        return `<h2 class="section-title">${tr('AREAS')}</h2><div class="area-types">${types}</div><p class="small-note">${tr(a.hint)}</p><div class="segmented">${tool('add',tr('Paint'))}${tool('remove',tr('Erase'),canErase)}</div><p class="small-note">${tr('Drag on the map in 0.5 m cells. Click a dashed shape to undo it. Nothing changes until you save.')}</p><button class="btn danger" data-action="clear-area" ${this.saving||(!cells&&!clearing)?'disabled':''}>${clearing?tr('Undo clear'):tr('Clear all {area} cells',{area:tr(a.name)})}</button>`;
    }
    areasSummary(){
        if(!Object.keys(AREAS).some(t=>this.areaReady(t)))return '';
        const chips=Object.entries(AREAS).map(([type,a])=>{const n=this.draftBits(type).size;return n?`<span class="area-chip" style="--area-color:${a.color}"><i></i>${tr(a.label)} · ${n}</span>`:'';}).join('');
        return `<div class="area-panel"><h2 class="section-title">${tr('AREAS')}</h2>${chips?`<div class="area-chips">${chips}</div>`:''}<p class="small-note">${chips?'':`${tr('None yet.')} `}${tr('Use <b>Areas</b> to mark fake-target spots, doorways and space outside the room.')}</p></div>`;
    }
    targetPanel(){
        const id=this.target,seen=this.fresh()?this.targets().find(t=>t.id===id):undefined,off=this.saving?'disabled':'';
        // What the sensor knows about the dot (converter 0.7+), in plain words.
        const about=seen?[seen.moving===undefined?'':seen.moving?tr('Moving right now.'):tr('Still right now.'),KINDS[seen.type]?.[1]?tr(KINDS[seen.type][1]):'',seen.ignored?tr('Zones ignore it.'):''].filter(Boolean).join(' '):'';
        return `<h2 class="section-title">${tr('TARGET')} <span class="count-pill">${id+1}</span></h2><p class="small-note">${seen?tr('The sensor sees something here right now.'):tr('The sensor does not see this target right now.')}${about?` ${about}`:''} ${tr('Not a person? Make the sensor forget it. If it keeps coming back in the same spot, ignore that spot.')}</p><button class="btn" data-action="forget-target" ${this.forgetting!==null||!this.available('text','remove_target')?'disabled':off}>${this.forgetting!==null?tr('Forgetting…'):tr('Forget this target')}</button><button class="btn" data-action="ignore-target" ${this.targetAt&&this.areaReady('interference')?off:'disabled'}>${tr('Ignore this spot')}</button><button class="btn subtle" data-action="close-target">${tr('Done')}</button>`;
    }
    renderSettings(){
        if(!this.mounted||this.panel!=='settings')return;
        const groups=SETTINGS.map(([title,items])=>{const rows=items.map(item=>this.settingRow(...item)).join('');return rows?`<h2 class="section-title">${tr(title).toLocaleUpperCase(language)}</h2>${rows}`:'';}).join('');
        const learned=Date.parse(this.trackingValue('learning_result_time')),room=[];
        if(this.available('button','spatial_learning'))room.push(`<button class="btn" data-action="learn">${this.learnArmed?tr('Room empty? Press again to start'):tr('Learn the empty room')}</button><p class="small-note">${tr('Teaches the sensor what your empty room looks like.')} ${Number.isFinite(learned)?tr('Last done {time}.',{time:new Date(learned).toLocaleString()}):''}</p>`);
        if(this.available('button','refresh_configuration'))room.push(`<button class="btn" data-action="refresh">${tr('Read settings from the sensor')}</button>`);
        setHtml(this.shadowRoot.querySelector('#settings'),`<div class="settings-head"><h2 class="section-title">${tr('SENSOR SETTINGS')}</h2><button class="btn icon" data-action="settings" aria-label="${tr('Close settings')}">✕</button></div>${groups||`<div class="empty">${tr('No settings found. Update the FP400 converter in Zigbee2MQTT.')}</div>`}${room.length?`<h2 class="section-title">${tr('ROOM')}</h2>${room.join('')}`:''}<p class="small-note">${tr('Changes apply right away.')}</p>`);
    }
    settingRow(domain,key,label,extra){
        const id=this.entity(domain,key),s=this._hass?.states?.[id];if(!s)return '';
        label=escapeHTML(tr(label));
        const attrs=`data-setting="${id}" aria-label="${label}" ${s.state==='unavailable'||this.busy[id]?'disabled':''}`,tip=extra?.hint?` title="${escapeHTML(tr(extra.hint))}"`:'';
        if(domain==='switch')return `<label class="setting toggle"${tip}><span>${label}</span><input type="checkbox" role="switch" ${attrs} ${s.state==='on'?'checked':''}></label>`;
        if(domain==='select'){
            const values=(s.attributes?.options??Object.keys(extra)).filter(v=>v in extra);
            return `<label class="setting"><span>${label}</span><select ${attrs}>${values.includes(s.state)?'':`<option value="" selected disabled>${tr('Not set')}</option>`}${values.map(v=>`<option value="${v}" ${v===s.state?'selected':''}>${tr(extra[v])}</option>`).join('')}</select></label>`;
        }
        const value=Number(s.state),a=s.attributes??{},{unit,scale=1,min=a.min??0}=extra;
        return `<label class="setting"${tip}><span>${label} · ${unit}</span><input type="number" ${attrs} min="${min/scale}" max="${(a.max??65535)/scale}" step="1" value="${s.state!==''&&Number.isFinite(value)?value/scale:''}"></label>`;
    }
    // Settings apply at once and count as done only when the sensor's reported state matches.
    async applySetting(input,descriptor){
        const id=input.dataset.setting;if(!id||this.busy[id])return;
        const domain=id.split('.')[0],item=descriptor??SETTINGS.flatMap(([,items])=>items).find(([d,k])=>d===domain&&this.entity(d,k)===id);if(!item)return;
        const nativeId=Number(input.dataset.nativeTimeout);if(nativeId&&(!this.nativeTimeoutReady(nativeId)||id!==this.entity('number',`zone_${nativeId}_absence_timeout`)))return;
        const [, ,english,extra]=item,label=tr(english),a=this._hass.states[id]?.attributes??{},data={entity_id:id};let service,expected;
        try{
            if(domain==='switch'){service=input.checked?'turn_on':'turn_off';expected=input.checked?'on':'off';}
            else if(domain==='select'){service='select_option';data.option=expected=input.value;}
            else {
                const {scale=1,min=a.min??0}=extra,value=Math.round(Number(input.value)*scale),max=a.max??Infinity;
                if(!input.value.trim()||!Number.isFinite(value)||value<min||value>max)throw new Error(tr('{label}: enter a number from {min} to {max}.',{label,min:min/scale,max:max/scale}));
                service='set_value';data.value=expected=value;
            }
            this.busy[id]=true;this.renderSettings();if(nativeId){this.renderInspector();this.renderButtons();}this.notice(tr('Saving {label}…',{label}));
            await this._hass.callService(domain,service,data);
            await this.waitUntil(()=>{const now=this._hass.states[id]?.state;return domain==='number'?Number(now)===expected:now===expected;},tr('The sensor did not confirm {label}. Check it again in a moment.',{label}));
            this.notice(tr('Saved: {label}.',{label}),'success');
        }catch(error){this.notice(error?.message??String(error),'error');}
        finally{delete this.busy[id];this.shadowRoot.querySelector('#settings')._html=null;this.renderSettings();if(nativeId){this.shadowRoot.querySelector('#inspector')._html=null;this.renderInspector();this.renderButtons();}}
    }
    async press(key,message){
        try{await this._hass.callService('button','press',{entity_id:this.entity('button',key)});this.notice(message,'success');return true;}
        catch(error){this.notice(error?.message??String(error),'error');return false;}
    }
    // Starting learning clears the last result, so wait for a newer result event rather than any change.
    // The result time comes from the server's clock, so it is only compared with the one seen before.
    checkLearningResult(){
        const time=this.trackingValue('learning_result_time');
        if(this.learnBefore===undefined||!Number.isFinite(Date.parse(time))||Date.parse(time)<=Date.parse(this.learnBefore)||this.state('sensor','learning_state')!=='result_received')return false;
        clearTimeout(this.learnResultTimer);this.learnBefore=undefined;
        const code=Number(this.state('sensor','learning_result_code'));
        if(code>0)this.notice(tr('Room learning finished with code {code}.',{code}));else this.notice(tr('Room learning finished.'),'success');
        return true;
    }
    // Learning needs an empty room, so the first press only asks.
    async learn(){
        if(this.learnBefore!==undefined)return;
        clearTimeout(this.learnTimer);
        if(!this.learnArmed){this.learnArmed=true;this.learnTimer=setTimeout(()=>{this.learnArmed=false;this.renderSettings();},8000);this.notice(tr('Leave the room empty, then press again. It takes about 10 seconds.'));this.renderSettings();return;}
        this.learnArmed=false;this.renderSettings();
        this.learnBefore=this.trackingValue('learning_result_time')??'';
        try{await this._hass.callService('button','press',{entity_id:this.entity('button','spatial_learning')});}
        catch(error){this.learnBefore=undefined;this.notice(error?.message??String(error),'error');return;}
        if(this.learnBefore===undefined||this.checkLearningResult())return;
        this.notice(tr('Learning the room. Stay out for about 10 seconds.'),'success');
        this.learnResultTimer=setTimeout(()=>{this.learnBefore=undefined;this.notice(tr('No learning result from the sensor after 30 seconds. Try again with the room empty.'),'error');},30000);
    }
    // The sensor drops the track; a real person is picked up again within seconds.
    async forgetTarget(id){
        if(id===null||this.forgetting!==null)return;
        this.forgetting=id;this.renderInspector();
        try{
            await this._hass.callService('text','set_value',{entity_id:this.entity('text','remove_target'),value:String(id)});
            this.notice(tr('Asked the sensor to forget target {n}…',{n:id+1}));
            await this.waitUntil(()=>!this.targets().some(t=>t.id===id),'',12000);
            this.notice(tr('Target {n} is gone. If it comes back in the same spot, use Ignore this spot.',{n:id+1}),'success');
        }catch(error){this.notice(error?.message||tr('The sensor still sees target {n}. If it is not a person, use Ignore this spot.',{n:id+1}),'error');}
        finally{this.forgetting=null;this.renderInspector();}
    }
    // A 1 x 1 m ignore spot around where the target was seen, left unsaved so it can be checked first.
    ignoreSpot(){
        const a=this.targetAt;if(!a)return;
        const x=Math.round(a.x/50)*50,y=Math.round(a.y/50)*50,rect=clampBlock({x_min:x-50,x_max:x+50,y_min:y-50,y_max:y+50},this.gridY0);
        if(!rect){this.notice(tr('That spot is outside the sensor grid.'),'error');return;}
        this.pendingAreas.push({type:'interference',op:'add',rect});
        this.notice(tr('Marked 1 × 1 m around target {n} to ignore. Save to apply, or click the dashed square to undo.',{n:this.target+1}));
        this.areaType='interference';this.areaTool='add';this.mode='areas';this.target=null;
    }
    renderButtons(){
        const areaChanges=this.pendingAreas.length>0||this.pendingClears.size>0;
        const hasChanges=this.dirty.size>0||areaChanges;
        const missing=[...this.dirty].some(id=>['unknown','unavailable',undefined].includes(this.state('text',this.zoneKey(id,'config')))||(this.native&&!this.nativeEditable(id)))||[...this.pendingClears,...this.pendingAreas.map(o=>o.type)].some(t=>!this.areaReady(t));
        const save=this.shadowRoot.querySelector('[data-action="save"]');
        const nativeBusy=this.native&&this.nativeTimeoutBusy();
        save.disabled=this.saving||nativeBusy||!hasChanges||missing;
        save.textContent=this.saving?tr('Saving…'):this.dirty.size&&areaChanges?tr('Save all'):areaChanges?tr('Save areas'):tr('Save zones');
        this.shadowRoot.querySelector('[data-action="discard"]').disabled=this.saving||!hasChanges;
        const switcher=this.shadowRoot.querySelector('[data-action="zone-mode"]');
        switcher.textContent=this.native?tr('Native zones'):tr('Software zones');switcher.classList.toggle('active',this.native);
        switcher.disabled=this.editing||nativeBusy;
        switcher.title=this.native?tr('Switch to software zones'):this.hasNativeControls()?tr('Switch to native sensor zones'):tr('Enable native_zones in Zigbee2MQTT to use sensor zones');
        this.shadowRoot.querySelector('#snap').disabled=this.native;
        this.shadowRoot.querySelector('#snap').value=String(this.native?50:this.snap);
        const drawBtn=this.shadowRoot.querySelector('[data-action="draw"]');
        drawBtn.classList.toggle('active',this.mode==='draw');
        drawBtn.disabled=this.saving||!this.zonesKnown||(this.mode!=='draw'&&this.freeId()===null);
        drawBtn.textContent=this.mode==='draw'?`✕ ${tr('Cancel draw')}`:`＋ ${tr('Draw zone')}`;
        const areasBtn=this.shadowRoot.querySelector('[data-action="areas"]');
        areasBtn.classList.toggle('active',this.mode==='areas');
        // Areas a ceiling sensor can't paint yet keep the button, so a click says why.
        areasBtn.disabled=this.saving||(this.mode!=='areas'&&!Object.keys(AREAS).some(t=>this.areaReady(t)||(this.needsNewerGrid()&&this.available('text',`${t}_zone_add`))));
        areasBtn.textContent=this.mode==='areas'?`✕ ${tr('Cancel areas')}`:`▦ ${tr('Areas')}`;
        this.shadowRoot.querySelector('header [data-action="settings"]').classList.toggle('active',this.panel==='settings');
        this.shadowRoot.querySelector('.sidebar').classList.toggle('show-settings',this.panel==='settings');
        this.svg.setAttribute('aria-label',this.native?tr('Room map. Drag empty space to pan, wheel to zoom, select a sensor zone and choose Paint or Erase to edit its cells.'):tr('Room map. Drag empty space to pan, wheel to zoom, drag a zone to move it, drag corners to resize, click a dot to inspect a target.'));
        this.shadowRoot.querySelector('.legend .shortcut').textContent=this.native?tr('Esc cancels'):tr('Arrow keys nudge · Esc cancels');
        this.shadowRoot.querySelector('#map-hint').textContent=
            this.mode==='native-paint'?(this.nativeTool==='remove'?tr('Drag to erase sensor cells · Esc cancels'):tr('Drag to paint sensor cells · Esc cancels')):
            this.mode==='draw'?tr('Drag across the grid to draw a new zone'):
            this.mode==='areas'?(this.areaTool==='remove'?tr('Drag to erase {area} cells · click a dashed shape to undo it',{area:tr(AREAS[this.areaType].name)}):tr('Drag to paint {area} cells · click a dashed shape to undo it',{area:tr(AREAS[this.areaType].name)})):
            this.native&&this.selected?tr('Choose Paint or Erase to edit sensor cells · wheel to zoom'):
            this.selected?tr('Drag zone to move · corners to resize · wheel to zoom'):
            tr('Drag empty space to pan · wheel to zoom · click a zone or a dot');
    }
    async waitUntil(test,message,timeout=15000){
        const until=Date.now()+timeout;
        while(Date.now()<until){if(test())return;await new Promise(resolve=>setTimeout(resolve,150));}
        throw new Error(message);
    }
    confirm(id,expected,timeout){return this.waitUntil(()=>this.loaded.has(id)&&this.same(this.saved[id],expected),tr('Zone {id} was not confirmed. Its unsaved edit is kept; check the connection and retry.',{id}),timeout);}
    waitForMask(type,test,message,timeout){return this.waitUntil(()=>{const bits=maskBits(this.areaMask(type));return Boolean(bits&&test(bits));},message,timeout);}
    // Once per visit, for both kinds of zones: names for zones saved by someone who is not an admin or before an entity
    // existed, and repairs of names that older versions left behind.
    nameZones(){
        if(this.registryPending)return;
        for(const kind of ['software','native']){
            const zones=this.named?.has(kind)?undefined:this.savedZones(kind);if(!zones)continue;
            (this.named??=new Set()).add(kind);
            for(const id of Object.keys(zones))if(zones[id]==='unmanaged')delete zones[id];
            void this.nameEntities(kind,zones);
        }
    }
    // Admins get entities named after the zone: "Desk occupancy", or "Desk sensor occupancy" for a native zone, so the two
    // kinds never share a name. A zone still called "Zone 1" and an empty slot keep Home Assistant's own names, which say
    // which kind they are ("Software zone 1 occupancy", #25). Only those and names the card gave change, never one typed by
    // hand. The registry has the plain name: since Home Assistant 2026.11 the friendly name also starts with the device's.
    async nameEntities(kind,zones,before=zones){
        if(!this._hass.user?.is_admin||!this._hass.callWS)return;
        const items=ENTITY_NAMES.filter(([,key])=>kind==='software'||!['available','activity'].includes(key));
        const entity=(id,domain,key)=>this.entity(domain,`${kind}_zone_${id}_${key}`);
        let entries;
        try{entries=await this._hass.callWS({type:'config/entity_registry/get_entries',entity_ids:Object.keys(zones).flatMap(id=>items.map(([domain,key])=>entity(id,domain,key)))});}catch{return;}
        for(const [id,z] of Object.entries(zones)){
            const unnamed=`Zone ${id}`,given=/^(.+) zone configuration$/.exec(entries?.[entity(id,'text','config')]?.name??'')?.[1];
            for(const [domain,key,label,device_class] of items){
                const entity_id=entity(id,domain,key),entry=entries?.[entity_id];if(!entry)continue;
                // Before 0.7.3 native names had no "sensor" in them.
                const names=name=>kind==='native'?[`${name} sensor ${label}`,`${name} ${label}`]:[`${name} ${label}`];
                if(entry.name&&![before[id]?.name,given,unnamed].some(name=>name&&names(name).includes(entry.name)))continue;
                const name=z&&z.name!==unnamed?names(z.name)[0]:null,change={};
                if(name!==(entry.name||null))change.name=name;
                if(z&&device_class&&!entry.device_class&&!entry.original_device_class)change.device_class=device_class;
                if(!Object.keys(change).length)continue;
                try{await this._hass.callWS({type:'config/entity_registry/update',entity_id,...change});}catch{/* A display-name restriction does not undo a confirmed zone. */}
            }
        }
    }
    async save(){
        if(this.native&&this.nativeTimeoutBusy()){this.notice(tr('Wait for the sensor to confirm the zone empty delay.'),'error');return;}
        if(this.saving||(!this.dirty.size&&!this.pendingAreas.length&&!this.pendingClears.size))return;
        const ids=[...this.dirty].sort(),completed=[],kind=this.zoneMode;let areasDone=0;
        // Area edits are kept in centimetres: after a mounting change one can lie wholly outside the sensor grid. It cannot
        // be sent, so it is dropped, and the user is told rather than shown 'Saved'.
        const fits=this.pendingAreas.filter(o=>opBits(o,this.gridY0).length),dropped=this.pendingAreas.length-fits.length;this.pendingAreas=fits;
        const droppedNote=dropped?trn(dropped,'{n} area edit was dropped: after the mounting change it is outside the sensor grid, so it cannot be saved.','{n} area edits were dropped: after the mounting change they are outside the sensor grid, so they cannot be saved.'):'';
        try{
            const nativeValues={};
            for(const id of ids){
                this.normalize(this.drafts[id]);if(!this.same(this.saved[id],this.base[id]))throw new Error(tr('Zone {id} changed elsewhere. Discard these edits, then try again.',{id}));
                if(this.native){
                    if(!this.nativeEditable(id))throw new Error(tr('Wait for native zone {id} to connect.',{id}));
                    const z=this.drafts[id],overwrite=this.nativeOverwrite(id);
                    if(z==='unmanaged')throw new Error(tr('Paint the replacement for zone {id}.',{id}));
                    if(overwrite&&!this.overwriteNative.has(id))throw new Error(tr('Confirm writing or deleting sensor zone {id}.',{id}));
                    nativeValues[id]=z?JSON.stringify({...z,...(overwrite?{overwrite:true}:{})}):overwrite?JSON.stringify({clear:true,overwrite:true}):'clear';
                    if(nativeValues[id].length>255)throw new Error(tr('Zone {id} exceeds Home Assistant\'s 255-character limit. Shorten its name.',{id}));
                }
            }
            this.saving=true;this.render();
            for(const id of ids){
                const z=clone(this.drafts[id]),old=this.saved[id];this.notice(z?tr('Saving {label}…',{label:z.name}):tr('Saving zone {id} removal…',{id}));
                const before=this._hass.states?.[this.entity('sensor',`native_zone_${id}_status`)],key=this.entity('text',this.zoneKey(id,'config'));
                // Kept until confirmed: a write that lands after the wait is still ours (sync).
                (this.unconfirmed??={})[key]=[...(this.unconfirmed[key]??[]),z];
                await this._hass.callService('text','set_value',{entity_id:key,value:this.native?nativeValues[id]:z?JSON.stringify(z):'clear'});
                if(this.native)await this.waitUntil(()=>{
                    const status=this._hass.states?.[this.entity('sensor',`native_zone_${id}_status`)];
                    if(status?.state==='error'&&status!==before)throw new Error(this.state('sensor',`native_zone_${id}_error`)||tr('Native zone {id} failed.',{id}));
                    return status?.state==='ready'&&this.loaded.has(id)&&this.same(this.saved[id],z);
                },tr('Native zone {id} was not confirmed. Its unsaved edit is kept; check the connection and retry.',{id}),45000);
                else await this.confirm(id,z);
                this.dirty.delete(id);delete this.base[id];delete this.unconfirmed[key];this.overwriteNative.delete(id);completed.push(id);
                await this.nameEntities(kind,{[id]:z},{[id]:old});
            }
            for(const type of Object.keys(AREAS)){
                if(!this.pendingClears.has(type))continue;
                const area=tr(AREAS[type].name);this.notice(tr('Clearing every {area} cell…',{area}));
                await this._hass.callService('text','set_value',{entity_id:this.entity('text',`${type}_clear`),value:'confirm'});
                await this.waitForMask(type,bits=>bits.size===0,tr('The sensor did not confirm clearing the {area} cells. Press Save to retry.',{area}));
                this.pendingClears.delete(type);areasDone++;
            }
            // The converter edits a mask read-modify-write, so each edit must land before the next is sent.
            const total=this.pendingAreas.length;
            for(let n=1;this.pendingAreas.length;n++){
                const edit=this.pendingAreas[0],{type}=edit,remove=edit.op==='remove',need=opBits(edit,this.gridY0),have=maskBits(this.areaMask(type));
                const done=bits=>need.every(bit=>bits.has(bit)===!remove);
                if(!have||!done(have)){
                    this.notice(tr('Saving area edit {n} of {total}…',{n,total}));
                    await this._hass.callService('text','set_value',{entity_id:this.entity('text',`${type}_zone_${remove?'remove':'add'}`),value:JSON.stringify(edit.rotation?{points:opPoints(edit)}:edit.rect)});
                    await this.waitForMask(type,done,tr('Area edit {n} was not confirmed by the sensor. It is still unsaved; press Save to retry.',{n}));
                }
                this.pendingAreas.shift();areasDone++;
            }
            const done=completed.length+areasDone;
            if(dropped)this.notice(`${done?`${tr('{n} saved.',{n:done})} `:''}${droppedNote}`,'error');
            else this.notice(areasDone?tr('Saved. The sensor now uses your areas.'):this.native?tr('Saved. Native zones are active on the sensor.'):tr('Saved. Your zones are active in Home Assistant.'),'success');
        }catch(error){
            const done=completed.length+areasDone;
            this.notice(`${done?`${tr('{n} saved.',{n:done})} `:''}${error.message ?? tr('Could not save. Your edits are kept.')}${dropped?` ${droppedNote}`:''}`,'error');
        }
        finally{this.saving=false;this.mode='select';this.render();}
    }
}
// Translations (#31), one line each: 'English':'translation'. A line that is missing shows in English. Keep the {name}
// parts and any <b> or <br> exactly as they are. To add a language: copy the it block, name it with Home Assistant's
// language code (fr, de, pt-BR), translate the right-hand side of each line, and run npm test: it checks that every line
// is still used by the card and keeps its {name} parts, and lists the lines still missing.
export const TRANSLATIONS={
    it:{
        '{n} area edit was dropped: after the mounting change it is outside the sensor grid, so it cannot be saved.':'{n} modifica alle aree è stata scartata: con il nuovo montaggio è fuori dalla griglia del sensore, quindi non si può salvare.',
        '{n} area edits were dropped: after the mounting change they are outside the sensor grid, so they cannot be saved.':'{n} modifiche alle aree sono state scartate: con il nuovo montaggio sono fuori dalla griglia del sensore, quindi non si possono salvare.',
        'AQARA FP400 · SPATIAL CONTROL':'AQARA FP400 · CONTROLLO SPAZIALE',
        'Room zones':'Zone della stanza',
        'Draw your room. Give every space its own presence sensor.':'Disegna la tua stanza. Dai a ogni spazio il suo sensore di presenza.',
        'Connecting':'Connessione',
        'Sensor settings':'Impostazioni del sensore',
        'Settings':'Impostazioni',
        'Switch zone type':'Cambia tipo di zone',
        'Software zones':'Zone software',
        'Native zones':'Zone native',
        'Draw zone':'Disegna zona',
        'Cancel draw':'Annulla disegno',
        'Areas':'Aree',
        'Cancel areas':'Annulla aree',
        'Snap':'Aggancio',
        'Grid snap':'Aggancio alla griglia',
        '0.5 m grid':'Griglia 0,5 m',
        '0.1 m grid':'Griglia 0,1 m',
        'Free draw':'Disegno libero',
        'Zoom in':'Ingrandisci',
        'Zoom out':'Riduci',
        'Fit':'Adatta',
        'Room map. Drag empty space to pan, wheel to zoom, drag a zone to move it, drag corners to resize, click a dot to inspect a target.':'Mappa della stanza. Trascina uno spazio vuoto per spostare la vista, usa la rotella per lo zoom, trascina una zona per spostarla, trascina gli angoli per ridimensionarla, clicca un pallino per vedere un rilevamento.',
        'Room map. Drag empty space to pan, wheel to zoom, select a sensor zone and choose Paint or Erase to edit its cells.':'Mappa della stanza. Trascina uno spazio vuoto per spostare la vista, usa la rotella per lo zoom, seleziona una zona del sensore e scegli Dipingi o Cancella per modificarne le celle.',
        'Live target positions':'Posizioni in tempo reale',
        'Drag the grid to pan · wheel to zoom · click a zone to select':'Trascina la griglia per spostarti · rotella per lo zoom · clicca una zona per selezionarla',
        'Arrow keys nudge · Esc cancels':'Frecce per spostare · Esc annulla',
        'Esc cancels':'Esc annulla',
        'YOUR ZONES':'LE TUE ZONE',
        'Loading your saved zones…':'Caricamento delle zone salvate…',
        'Discard':'Scarta',
        'Save zones':'Salva zone',
        'Save areas':'Salva aree',
        'Save all':'Salva tutto',
        'Saving…':'Salvataggio…',
        // Areas: the name on its button, the name inside a sentence, and the hint.
        'Ignore spot':'Punto da ignorare',
        'ignore spot':'punto da ignorare',
        'A spot that shows fake targets, like a fan, a curtain or a TV.':'Un punto dove compaiono rilevamenti falsi, come un ventilatore, una tenda o una TV.',
        'Doorway':'Ingresso',
        'doorway':'ingresso',
        'Where people walk in and out. The sensor picks people up and lets them go faster here.':'Dove le persone entrano ed escono. Qui il sensore le rileva e le lascia andare più in fretta.',
        'Outside room':'Fuori stanza',
        'outside room':'fuori stanza',
        'Behind a wall, a window or in the next room. The sensor stops watching these cells.':'Dietro un muro, una finestra o nella stanza accanto. Il sensore smette di guardare queste celle.',
        // What the sensor thinks a dot is: the word on the map, then what the target panel says.
        'person':'persona',
        'child':'bambino',
        'pet':'animale',
        'vacuum':'robot',
        'fan':'ventilatore',
        'curtain':'tenda',
        'plant':'pianta',
        'purifier':'purificatore',
        'object':'oggetto',
        'The sensor thinks this is a child.':'Il sensore pensa che sia un bambino.',
        'The sensor thinks this is a pet.':'Il sensore pensa che sia un animale.',
        'The sensor thinks this is a robot vacuum.':'Il sensore pensa che sia un robot aspirapolvere.',
        'The sensor thinks this is a fan.':'Il sensore pensa che sia un ventilatore.',
        'The sensor thinks this is a curtain.':'Il sensore pensa che sia una tenda.',
        'The sensor thinks this is a plant.':'Il sensore pensa che sia una pianta.',
        'The sensor thinks this is an air purifier.':"Il sensore pensa che sia un purificatore d'aria.",
        'The sensor thinks this is not a person.':'Il sensore pensa che non sia una persona.',
        // Sensor settings
        'Detection':'Rilevamento',
        'Sensitivity':'Sensibilità',
        'Low':'Bassa',
        'Medium':'Media',
        'High':'Alta',
        'Empty after':'Vuota dopo',
        'Approach distance':'Distanza di avvicinamento',
        'Far':'Lontana',
        'Near':'Vicina',
        'Movement events':'Eventi di movimento',
        'Any direction':'Ogni direzione',
        'Left and right':'Destra e sinistra',
        'Forget still dots after':'Dimentica i pallini fermi dopo',
        '0 is off. A dot that has not moved at all for this long is probably a ghost, so the sensor is told to forget it. A real person comes back. People asleep can lie this still for over an hour, so use a long time in a bedroom.':"0 = spento. Un pallino che non si è mosso per tutto questo tempo è probabilmente un fantasma, quindi il sensore lo dimentica. Una persona vera ricompare. Chi dorme può restare immobile anche più di un'ora, quindi in camera da letto usa un tempo lungo.",
        'Zones count only people':'Le zone contano solo le persone',
        'Zones ignore dots the sensor marks as a pet, robot vacuum, fan, curtain, plant or air purifier.':"Le zone ignorano i pallini che il sensore riconosce come animale, robot aspirapolvere, ventilatore, tenda, pianta o purificatore d'aria.",
        'Smart features':'Funzioni intelligenti',
        'Better person recognition':'Riconoscimento persone migliore',
        'Adaptive sensitivity':'Sensibilità adattiva',
        'Find fake-target spots itself':'Trova da solo i punti con rilevamenti falsi',
        'Find doorways itself':'Trova da solo gli ingressi',
        'People counting':'Conteggio persone',
        'Mounting':'Installazione',
        'Mounted on':'Montato a',
        'Wall':'Parete',
        'Ceiling':'Soffitto',
        'Wall position':'Posizione sulla parete',
        'Flat on the wall':'Piatto a parete',
        'Left corner':'Angolo sinistro',
        'Right corner':'Angolo destro',
        'Height':'Altezza',
        'Swap left and right':'Inverti destra e sinistra',
        'No':'No',
        'Yes':'Sì',
        'Automatic':'Automatico',
        'Turn the map':'Ruota la mappa',
        'Sensor in a corner? Try 45 or -45 so the room looks square on the map.':'Sensore in un angolo? Prova 45 o -45, così la stanza appare dritta sulla mappa.',
        'Not set':'Non impostato',
        // Messages and panels, in the order the card uses them
        'Give the zone a name (up to 32 characters).':'Dai un nome alla zona (massimo 32 caratteri).',
        'Use valid zone dimensions.':'Usa dimensioni valide per la zona.',
        'Width and depth must be greater than zero.':'Larghezza e profondità devono essere maggiori di zero.',
        'Empty delay must be 0–300 seconds.':'Il ritardo assenza deve essere tra 0 e 300 secondi.',
        'Zone rotation must be -180 to 180 degrees.':'La rotazione della zona deve essere tra -180 e 180 gradi.',
        'Paint at least one 0.5 m cell for the native zone.':'Dipingi almeno una cella da 0,5 m per la zona nativa.',
        "This card is set to device: {wanted}, which Home Assistant doesn't have (was the sensor renamed?). Showing {found} instead. Remove device: from the card, or change it.":'Questa card è impostata su device: {wanted}, che Home Assistant non ha (il sensore è stato rinominato?). Mostro invece {found}. Togli device: dalla card, o cambialo.',
        "This card is set to device: {wanted}, which Home Assistant doesn't have (was the sensor renamed?). Change device: to one of: {found}.":'Questa card è impostata su device: {wanted}, che Home Assistant non ha (il sensore è stato rinominato?). Cambia device: in uno di questi: {found}.',
        'Save or discard your changes before switching zone types.':'Salva o scarta le modifiche prima di cambiare tipo di zone.',
        'Enable native_zones in the FP400 device options in Zigbee2MQTT to use sensor zones.':"Per usare le zone del sensore, attiva native_zones nelle opzioni dell'FP400 in Zigbee2MQTT.",
        'No FP400 found. Install the Zigbee2MQTT converter (see the README) or set device: in the card.':'Nessun FP400 trovato. Installa il converter per Zigbee2MQTT (vedi il README) o imposta device: nella card.',
        'Live MQTT subscription failed. Verify the Home Assistant MQTT integration, or enable the tracking entities.':"Collegamento MQTT in tempo reale non riuscito. Controlla l'integrazione MQTT di Home Assistant, o attiva le entità di tracciamento.",
        'Live dots need a Home Assistant administrator account, or enable these HA entities: {names}.':'I pallini in tempo reale richiedono un account amministratore di Home Assistant, oppure attiva queste entità: {names}.',
        'Live MQTT is unavailable. Check the HA MQTT integration or enable these entities: {names}.':"MQTT in tempo reale non disponibile. Controlla l'integrazione MQTT di HA o attiva queste entità: {names}.",
        'Zone {id} empty delay':'Ritardo assenza zona {id}',
        'Zone {id} was saved after all.':'La zona {id} è stata salvata comunque.',
        'Zone {id} has an unreadable saved setting. It has not been replaced.':"La zona {id} ha un'impostazione salvata illeggibile. Non è stata sostituita.",
        'All changes are saved.':'Tutte le modifiche sono salvate.',
        'Native zone controls are unavailable. Enable native_zones in Zigbee2MQTT, or discard edits to return to software zones.':'I controlli delle zone native non sono disponibili. Attiva native_zones in Zigbee2MQTT, o scarta le modifiche per tornare alle zone software.',
        '{n} zone with unsaved changes.':'{n} zona con modifiche non salvate.',
        '{n} zones with unsaved changes.':'{n} zone con modifiche non salvate.',
        'Asked the sensor for its current settings and areas.':'Chieste al sensore le impostazioni e le aree attuali.',
        'Changes discarded.':'Modifiche scartate.',
        'Drag to paint 0.5 m cells. Save to apply.':'Trascina per dipingere celle da 0,5 m. Salva per applicare.',
        'Drag to erase 0.5 m cells. Save to apply.':'Trascina per cancellare celle da 0,5 m. Salva per applicare.',
        'Wait for all eight zone controls to connect.':'Attendi che tutti e otto i controlli delle zone si colleghino.',
        'All eight zones are in use. Delete a zone to make room.':'Tutte e otto le zone sono in uso. Elimina una zona per fare spazio.',
        'Drag across the grid to draw a zone. Nothing changes until you save.':'Trascina sulla griglia per disegnare una zona. Non cambia nulla finché non salvi.',
        'Area controls are missing. Update the FP400 converter in Zigbee2MQTT.':"Mancano i controlli delle aree. Aggiorna il converter dell'FP400 in Zigbee2MQTT.",
        'Clear undone.':'Cancellazione annullata.',
        'Every {area} cell will be cleared when you save.':'Tutte le celle «{area}» verranno cancellate quando salvi.',
        'Zone marked for removal. Save to apply, or Discard to undo.':'Zona segnata per la rimozione. Salva per applicare, o Scarta per annullare.',
        'Drag on the map to paint {area} cells.':'Trascina sulla mappa per dipingere celle «{area}».',
        'Drag on the map to erase {area} cells.':'Trascina sulla mappa per cancellare celle «{area}».',
        'On the ceiling, areas reach 5 m in front of and behind the sensor, and 4 m to each side.':'Sul soffitto le aree arrivano a 5 m davanti e dietro al sensore, e a 4 m per lato.',
        'Click a dashed shape to undo it. Nothing changes until you save.':'Clicca una forma tratteggiata per annullarla. Non cambia nulla finché non salvi.',
        '{n} unsaved area edit removed.':'{n} modifica alle aree non salvata rimossa.',
        '{n} unsaved area edits removed.':'{n} modifiche alle aree non salvate rimosse.',
        'Areas closed.':'Aree chiuse.',
        '{n} unsaved area edit. Save to apply, or Cancel areas to drop it.':'{n} modifica alle aree non salvata. Salva per applicarla, o Annulla aree per toglierla.',
        '{n} unsaved area edits. Save to apply, or Cancel areas to drop them.':'{n} modifiche alle aree non salvate. Salva per applicarle, o Annulla aree per toglierle.',
        'No unsaved area edits.':'Nessuna modifica alle aree da salvare.',
        'Use Delete zone to remove all its cells.':'Usa Elimina zona per togliere tutte le sue celle.',
        'Enter a valid number.':'Inserisci un numero valido.',
        "Keep this rectangle within the sensor's range shown on the map.":'Tieni questo rettangolo dentro la portata del sensore mostrata sulla mappa.',
        'unsaved':'da salvare',
        'Live dots need admin or sensors':'Pallini: serve admin o entità',
        'Live · {n} target':'Live · {n} rilevamento',
        'Live · {n} targets':'Live · {n} rilevamenti',
        'Positions paused':'Posizioni in pausa',
        'Positions unavailable':'Posizioni non disponibili',
        'No new positions: nobody is moving, or the sensor paused them. Zones keep their last state while the sensor still detects someone, and empty when it detects nobody.':"Nessuna posizione nuova: nessuno si muove, o il sensore le ha messe in pausa. Le zone tengono l'ultimo stato finché il sensore rileva qualcuno, e si svuotano quando non rileva nessuno.",
        'No position reports from the sensor in the last 30 seconds. Check that the FP400 is online in Zigbee2MQTT. If this lasts, set Mounted on and Wall position in Settings.':"Nessuna posizione dal sensore negli ultimi 30 secondi. Controlla che l'FP400 sia online in Zigbee2MQTT. Se continua, imposta Montato a e Posizione sulla parete nelle Impostazioni.",
        'still':'fermo',
        'moving':'in movimento',
        'zones ignore it':'ignorato dalle zone',
        'Dot {n}':'Pallino {n}',
        'Home Assistant has no zone controls for the FP400 "{device}". Check that the converter is installed and that Zigbee2MQTT has restarted (see the README).':"Home Assistant non ha i controlli delle zone per l'FP400 \"{device}\". Controlla che il converter sia installato e che Zigbee2MQTT sia stato riavviato (vedi il README).",
        'Zigbee2MQTT or the FP400 is offline right now. Your zones are kept in Zigbee2MQTT and come back when it reconnects.':"Zigbee2MQTT o l'FP400 sono offline in questo momento. Le tue zone restano salvate in Zigbee2MQTT e tornano quando si riconnette.",
        'Zigbee2MQTT has not sent your saved zones yet. After a restart this can take a minute.':'Zigbee2MQTT non ha ancora inviato le zone salvate. Dopo un riavvio può volerci un minuto.',
        '{n} person':'{n} persona',
        '{n} people':'{n} persone',
        'Will be removed':'Verrà rimossa',
        'Unsaved changes':'Modifiche non salvate',
        'Write failed':'Scrittura non riuscita',
        'Shape unknown':'Forma sconosciuta',
        'Occupied':'Occupata',
        'Empty':'Vuota',
        'Waiting for sensor':'In attesa del sensore',
        'Waiting for positions':'In attesa delle posizioni',
        'Your room is a blank canvas.<br>Choose <b>Draw zone</b> to add your first area.':'La tua stanza è una tela bianca.<br>Scegli <b>Disegna zona</b> per aggiungere la prima zona.',
        'ZONE DETAILS':'DETTAGLI ZONA',
        'This zone will be removed when you save.':'Questa zona verrà rimossa quando salvi.',
        'Select a zone to adjust its size, position and empty delay.':'Seleziona una zona per regolarne dimensioni, posizione e ritardo assenza.',
        'Draw up to eight rectangles. Drag a zone to move it; drag a corner to resize it. Click a dot to see a target.':'Disegna fino a otto rettangoli. Trascina una zona per spostarla; trascina un angolo per ridimensionarla. Clicca un pallino per vedere un rilevamento.',
        'Name':'Nome',
        'Width · m':'Larghezza · m',
        'Depth · m':'Profondità · m',
        'Centre X · m':'Centro X · m',
        'Centre Y · m':'Centro Y · m',
        'Empty delay · seconds':'Ritardo assenza · secondi',
        'Wait this long after a target leaves before marking the zone empty.':'Quanto aspettare dopo che un rilevamento se ne va prima di segnare la zona come vuota.',
        'Delete zone':'Elimina zona',
        'Applies immediately to this sensor zone.':'Si applica subito a questa zona del sensore.',
        'Available after this zone is saved and the sensor is ready.':'Disponibile dopo che la zona è salvata e il sensore è pronto.',
        'SENSOR ZONE':'ZONA DEL SENSORE',
        'The sensor geometry for this slot is not confirmed. Paint a replacement only if you intend to write this slot.':'La forma salvata nel sensore per questo posto non è confermata. Dipingine una nuova solo se vuoi davvero scrivere questo posto.',
        'Bed zone':'Zona letto',
        'Newer sensor firmware (0062 and later) watches a bed more closely for someone asleep.':'Il firmware più recente del sensore (0062 e successivi) controlla il letto con più attenzione per chi dorme.',
        '{n} cell · 0.5 m grid.':'{n} cella · griglia 0,5 m.',
        '{n} cells · 0.5 m grid.':'{n} celle · griglia 0,5 m.',
        'Paint':'Dipingi',
        'Erase':'Cancella',
        'Draw a sensor zone, or select one to paint or erase 0.5 m cells. Software zones stay separate.':'Disegna una zona del sensore, o selezionane una per dipingere o cancellare celle da 0,5 m. Le zone software restano separate.',
        'I confirm writing or deleting sensor zone {id}.':'Confermo di scrivere o eliminare la zona del sensore {id}.',
        '{n} cell':'{n} cella',
        '{n} cells':'{n} celle',
        'Waiting for the sensor':'In attesa del sensore',
        'Needs the newer converter':'Serve il converter più recente',
        'On the ceiling, areas need the newer converter. Update the FP400 converter in Zigbee2MQTT.':'Sul soffitto le aree richiedono il converter più recente. Aggiorna il converter FP400 in Zigbee2MQTT.',
        'Zone {ids} is left out: {names} is turned off or missing in Home Assistant. Turn it on to use this zone.':'La zona {ids} è esclusa: in Home Assistant l\'entità {names} è disattivata o non esiste. Attivala per usare questa zona.',
        'Zones {ids} are left out: {names} are turned off or missing in Home Assistant. Turn them on to use these zones.':'Le zone {ids} sono escluse: in Home Assistant le entità {names} sono disattivate o non esistono. Attivale per usare queste zone.',
        'AREAS':'AREE',
        'Drag on the map in 0.5 m cells. Click a dashed shape to undo it. Nothing changes until you save.':'Trascina sulla mappa, a celle da 0,5 m. Clicca una forma tratteggiata per annullarla. Non cambia nulla finché non salvi.',
        'Undo clear':'Annulla cancellazione',
        'Clear all {area} cells':'Cancella tutte le celle «{area}»',
        'None yet.':'Ancora nessuna.',
        'Use <b>Areas</b> to mark fake-target spots, doorways and space outside the room.':'Usa <b>Aree</b> per segnare i punti con rilevamenti falsi, gli ingressi e lo spazio fuori dalla stanza.',
        'Moving right now.':'Si muove adesso.',
        'Still right now.':'Fermo adesso.',
        'Zones ignore it.':'Le zone lo ignorano.',
        'TARGET':'RILEVAMENTO',
        'The sensor sees something here right now.':'Il sensore vede qualcosa qui adesso.',
        'The sensor does not see this target right now.':'Il sensore non vede questo rilevamento adesso.',
        'Not a person? Make the sensor forget it. If it keeps coming back in the same spot, ignore that spot.':'Non è una persona? Fallo dimenticare al sensore. Se torna sempre nello stesso punto, ignora quel punto.',
        'Forgetting…':'Lo dimentico…',
        'Forget this target':'Dimentica questo rilevamento',
        'Ignore this spot':'Ignora questo punto',
        'Done':'Fatto',
        'Room empty? Press again to start':'Stanza vuota? Premi di nuovo per iniziare',
        'Learn the empty room':'Impara la stanza vuota',
        'Teaches the sensor what your empty room looks like.':"Insegna al sensore com'è la stanza vuota.",
        'Last done {time}.':'Ultima volta: {time}.',
        'Read settings from the sensor':'Leggi le impostazioni dal sensore',
        'SENSOR SETTINGS':'IMPOSTAZIONI DEL SENSORE',
        'Close settings':'Chiudi impostazioni',
        'No settings found. Update the FP400 converter in Zigbee2MQTT.':"Nessuna impostazione trovata. Aggiorna il converter dell'FP400 in Zigbee2MQTT.",
        'ROOM':'STANZA',
        'Changes apply right away.':'Le modifiche si applicano subito.',
        '{label}: enter a number from {min} to {max}.':'{label}: inserisci un numero da {min} a {max}.',
        'Saving {label}…':'Salvataggio di {label}…',
        'The sensor did not confirm {label}. Check it again in a moment.':'Il sensore non ha confermato {label}. Ricontrolla tra un momento.',
        'Saved: {label}.':'Salvato: {label}.',
        'Room learning finished with code {code}.':'Apprendimento della stanza finito con codice {code}.',
        'Room learning finished.':'Apprendimento della stanza finito.',
        'Leave the room empty, then press again. It takes about 10 seconds.':'Lascia la stanza vuota, poi premi di nuovo. Ci vogliono circa 10 secondi.',
        'Learning the room. Stay out for about 10 seconds.':'Sto imparando la stanza. Resta fuori per circa 10 secondi.',
        'No learning result from the sensor after 30 seconds. Try again with the room empty.':'Nessun risultato dal sensore dopo 30 secondi. Riprova con la stanza vuota.',
        'Asked the sensor to forget target {n}…':'Chiesto al sensore di dimenticare il rilevamento {n}…',
        'Target {n} is gone. If it comes back in the same spot, use Ignore this spot.':'Il rilevamento {n} è sparito. Se torna nello stesso punto, usa Ignora questo punto.',
        'The sensor still sees target {n}. If it is not a person, use Ignore this spot.':'Il sensore vede ancora il rilevamento {n}. Se non è una persona, usa Ignora questo punto.',
        'That spot is outside the sensor grid.':'Quel punto è fuori dalla griglia del sensore.',
        'Marked 1 × 1 m around target {n} to ignore. Save to apply, or click the dashed square to undo.':'Segnato da ignorare 1 × 1 m intorno al rilevamento {n}. Salva per applicare, o clicca il quadrato tratteggiato per annullare.',
        'Switch to software zones':'Passa alle zone software',
        'Switch to native sensor zones':'Passa alle zone native del sensore',
        'Enable native_zones in Zigbee2MQTT to use sensor zones':'Attiva native_zones in Zigbee2MQTT per usare le zone del sensore',
        'Drag to paint sensor cells · Esc cancels':'Trascina per dipingere celle del sensore · Esc annulla',
        'Drag to erase sensor cells · Esc cancels':'Trascina per cancellare celle del sensore · Esc annulla',
        'Drag across the grid to draw a new zone':'Trascina sulla griglia per disegnare una nuova zona',
        'Drag to paint {area} cells · click a dashed shape to undo it':'Trascina per dipingere celle «{area}» · clicca una forma tratteggiata per annullarla',
        'Drag to erase {area} cells · click a dashed shape to undo it':'Trascina per cancellare celle «{area}» · clicca una forma tratteggiata per annullarla',
        'Choose Paint or Erase to edit sensor cells · wheel to zoom':'Scegli Dipingi o Cancella per modificare le celle del sensore · rotella per lo zoom',
        'Drag zone to move · corners to resize · wheel to zoom':'Trascina la zona per spostarla · gli angoli per ridimensionarla · rotella per lo zoom',
        'Drag empty space to pan · wheel to zoom · click a zone or a dot':'Trascina uno spazio vuoto per spostarti · rotella per lo zoom · clicca una zona o un pallino',
        'Zone {id} was not confirmed. Its unsaved edit is kept; check the connection and retry.':'La zona {id} non è stata confermata. La modifica non salvata resta; controlla la connessione e riprova.',
        'Wait for the sensor to confirm the zone empty delay.':'Attendi che il sensore confermi il ritardo assenza della zona.',
        'Zone {id} changed elsewhere. Discard these edits, then try again.':'La zona {id} è stata cambiata altrove. Scarta queste modifiche, poi riprova.',
        'Wait for native zone {id} to connect.':'Attendi che la zona nativa {id} si colleghi.',
        'Paint the replacement for zone {id}.':'Dipingi la nuova forma della zona {id}.',
        'Confirm writing or deleting sensor zone {id}.':'Conferma di scrivere o eliminare la zona del sensore {id}.',
        "Zone {id} exceeds Home Assistant's 255-character limit. Shorten its name.":'La zona {id} supera il limite di 255 caratteri di Home Assistant. Accorcia il nome.',
        'Saving zone {id} removal…':'Rimozione della zona {id}…',
        'Native zone {id} failed.':'Zona nativa {id} non riuscita.',
        'Native zone {id} was not confirmed. Its unsaved edit is kept; check the connection and retry.':'La zona nativa {id} non è stata confermata. La modifica non salvata resta; controlla la connessione e riprova.',
        'Clearing every {area} cell…':'Cancellazione di tutte le celle «{area}»…',
        'The sensor did not confirm clearing the {area} cells. Press Save to retry.':'Il sensore non ha confermato la cancellazione delle celle «{area}». Premi Salva per riprovare.',
        'Saving area edit {n} of {total}…':'Salvataggio della modifica alle aree {n} di {total}…',
        'Area edit {n} was not confirmed by the sensor. It is still unsaved; press Save to retry.':'Il sensore non ha confermato la modifica alle aree {n}. Non è ancora salvata; premi Salva per riprovare.',
        'Saved. The sensor now uses your areas.':'Salvato. Il sensore ora usa le tue aree.',
        'Saved. Native zones are active on the sensor.':'Salvato. Le zone native sono attive sul sensore.',
        'Saved. Your zones are active in Home Assistant.':'Salvato. Le tue zone sono attive in Home Assistant.',
        '{n} saved.':'Salvati: {n}.',
        'Could not save. Your edits are kept.':'Impossibile salvare. Le modifiche restano.',
    },
};
if(globalThis.customElements&&!customElements.get('fp400-zone-card')){
    customElements.define('fp400-zone-card',FP400ZoneCard);
    window.customCards=window.customCards||[];
    window.customCards.push({type:'fp400-zone-card',name:'Aqara FP400 Zone Card',description:'Draw presence zones, doorways and ignore spots for an Aqara FP400 on Zigbee2MQTT.',preview:false,documentationURL:'https://github.com/bobtekkk/aqara-fp400-zone-card'});
    console.info(`%c FP400-ZONE-CARD %c ${VERSION} `,'color:#09261b;background:#67e4b8;font-weight:700','color:#67e4b8;background:#101b24');
}
