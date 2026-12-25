/* Aqara FP400 zone card for Home Assistant + Zigbee2MQTT. https://github.com/bobtekkk/aqara-fp400-zone-card (MIT License) */
const VERSION = '0.9.1';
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
// Settings that move the whole map. With zone or area edits waiting they would land somewhere else on it, so they wait
// until those are saved or discarded (F21).
const MAP_SETTINGS=['installation_mode','side_installation','coordinate_reverse','map_rotation'];
const MAP_SETTING_ENTITIES=[['select','installation_mode'],['select','side_installation'],['select','coordinate_reverse'],['number','map_rotation']];
// What the card names a zone's entities in Home Assistant, e.g. "Desk occupancy". The configuration is named last: its
// name tells which zone name the others were given (nameEntities).
const ENTITY_NAMES = [['binary_sensor','occupancy','occupancy','occupancy'],['binary_sensor','available','tracking available'],['sensor','count','people'],['sensor','activity','activity'],['text','config','zone configuration']];
// A new zone's name until it is given one, in the card's language (F18): "Zone 3", "Zona 3".
const defaultName = id => tr('Zone {id}',{id});
// That name in English and in every language the card has, so a zone drawn in any of them still counts as unnamed.
export const defaultNames = id => [...new Set(['Zone {id}',...Object.values(TRANSLATIONS).map(lines=>lines['Zone {id}'])].filter(Boolean))].map(line=>line.replace('{id}',id));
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
// Screen pixels the map keeps free at its top for the floating buttons, and at its bottom (wall) for the ruler.
const MAP_TOP=60,RULER_PAD=26;
// A pointer that moves less than this many screen pixels has not dragged anything: a click that wobbles a little (F10).
const DRAG_PX=4;
// A finger may wobble a bit more and still tap.
const TAP_PX=10;
const quote=value=>String(value).replace(/["\\]/g,'\\$&');
// What a control does, as a selector that finds the same control again after its panel was drawn anew (F3).
const FOCUS_KEYS=['action','tool','type','zone','field','for','setting','overwrite','native-timeout'];
export function focusKey(el){
    if(!el?.getAttribute)return null;
    const parts=FOCUS_KEYS.map(name=>el.getAttribute(`data-${name}`)).map((value,i)=>value===null?'':`[data-${FOCUS_KEYS[i]}="${quote(value)}"]`).join('');
    return parts?`${el.localName}${parts}`:el.localName==='summary'?'summary':null;
}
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
// The view zoomed by factor (below 1 zooms in) around world point p (default: its centre), which stays at the same place
// on screen. It never gets smaller than 1.8 m or bigger than the range box.
export function zoomView(v,factor,p,box){
    const width=clamp(v.width*factor,180,box.x_max-box.x_min),height=clamp(v.height*factor,180,box.y_max-box.y_min);
    p??={x:v.x+v.width/2,y:v.y+v.height/2};
    return {x:clamp(p.x-(p.x-v.x)/v.width*width,box.x_min,box.x_max-width),y:clamp(p.y-(p.y-v.y)/v.height*height,box.y_min,box.y_max-height),width,height};
}
// Whether zooming by factor still changes the view's size, so Zoom in and Zoom out can turn off at their limits (F8).
export function canZoom(v,factor,box){
    const z=zoomView(v,factor,undefined,box);
    return factor<1?z.width<v.width-.5||z.height<v.height-.5:z.width>v.width+.5||z.height>v.height+.5;
}
// A view (map coordinates) around the given points and the sensor, inside the range of a map turned by deg.
export function fitView(points,deg=0,limits=LIMITS) {
    const box=rangeBox(deg,limits);
    // A ceiling sensor stays in the middle, so there is room to draw behind it too.
    if(limits===CEILING_LIMITS)points=[...points,...points.map(p=>({x:-p.x,y:-p.y}))];
    points=[...points,{x:0,y:0}];
    if(points.length===1)return deg?{x:box.x_min,y:box.y_min,width:box.x_max-box.x_min,height:box.y_max-box.y_min}:{x:-300,y:Math.max(box.y_min,-300),width:600,height:600};
    const x1=clamp(Math.min(...points.map(p=>p.x))-90,box.x_min,box.x_max-200), x2=clamp(Math.max(...points.map(p=>p.x))+90,box.x_min+200,box.x_max);
    // The map keeps a strip for its buttons itself (setViewBox), so a little room past the farthest point is enough. A wall
    // sensor with nothing in front of it lower down gets just 20 cm under it, not a band of nothing behind the wall.
    const behind=limits!==CEILING_LIMITS&&!points.slice(0,-1).some(p=>p.y<0);
    const y1=behind?Math.max(box.y_min,-20):clamp(Math.min(...points.map(p=>p.y))-60,box.y_min,box.y_max-200), y2=clamp(Math.max(...points.map(p=>p.y))+40,box.y_min+200,box.y_max);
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
// Small line icons (24-unit grid, drawn with the text colour), so every button lines up the same way in any font.
const ICONS={
    plus:'<path d="M12 5v14M5 12h14"/>',
    close:'<path d="M18 6 6 18M6 6l12 12"/>',
    check:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    back:'<path d="M19 12H5M12 19l-7-7 7-7"/>',
    settings:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
    areas:'<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M3.5 12.5 12.5 3.5M3.5 20 20 3.5M11.5 20.5l9-9"/>',
    zoomIn:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M11 8v6M8 11h6"/>',
    zoomOut:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M8 11h6"/>',
    fit:'<path d="M8 3.5H5.5a2 2 0 0 0-2 2V8M20.5 8V5.5a2 2 0 0 0-2-2H16M3.5 16v2.5a2 2 0 0 0 2 2H8M16 20.5h2.5a2 2 0 0 0 2-2V16"/><rect x="8" y="8" width="8" height="8" rx="1.5"/>',
    help:'<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6M12 17h.01"/>',
    more:'<circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/>',
    trash:'<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5h6V7"/>',
    brush:'<path d="M12 20h8M16.5 3.6a2.1 2.1 0 0 1 3 3L7.5 18.6 3.5 19.5l.9-4Z"/>',
    eraser:'<path d="m7 20-3.3-3.3a2.3 2.3 0 0 1 0-3.3L13.4 3.7a2.3 2.3 0 0 1 3.3 0l3.6 3.6a2.3 2.3 0 0 1 0 3.3L11 20M20 20H7M8.5 8.6l6.9 6.9"/>',
    person:'<circle cx="12" cy="7.5" r="3.8"/><path d="M4.5 20.5v-.8a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v.8"/>',
    ban:'<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
    forget:'<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
    bed:'<path d="M3 5v14M3 10h14a4 4 0 0 1 4 4v5M3 16h18M7 10v6"/>',
    refresh:'<path d="M20.5 12a8.5 8.5 0 0 1-14.6 5.9L3.5 15.5M3.5 12A8.5 8.5 0 0 1 18.1 6.1l2.4 2.4M20.5 3.5v5h-5M3.5 20.5v-5h5"/>',
    learn:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
    chevron:'<path d="m6 9 6 6 6-6"/>',
    swap:'<path d="M7.5 4 4 7.5 7.5 11M4 7.5h13M16.5 13l3.5 3.5-3.5 3.5M20 16.5H7"/>',
    spinner:'<path d="M20.5 12a8.5 8.5 0 1 1-5.8-8.1"/>',
};
// The same icon drawn by CSS, for places before the map in the card: the map must stay the card's first <svg>.
const maskIcon=(name,size=18)=>`<span class="ic-mask" aria-hidden="true" style="width:${size}px;height:${size}px;--icon:url('data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`).replace(/'/g,'%27')}')"></span>`;
const icon=(name,size=18)=>`<svg class="ic ic-${name}" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
// A set of 0.5 m cells as one shape: the squares in one path (no seams between neighbours), and the line around them.
const cellsPath=(bits,y0=0)=>[...bits].map(bit=>{const c=cellOf(bit,y0);return `M${c.x_min} ${-c.y_max}h50v50h-50z`;}).join('');
function outlinePath(bits,y0=0){
    let d='';
    for(const bit of bits){
        const row=bit>>4,col=bit&15,c=cellOf(bit,y0);
        if(col===0||!bits.has(bit-1))d+=`M${c.x_max} ${-c.y_min}V${-c.y_max}`; // column col-1 is the one to the right
        if(col===15||!bits.has(bit+1))d+=`M${c.x_min} ${-c.y_min}V${-c.y_max}`;
        if(row===19||!bits.has(bit+16))d+=`M${c.x_min} ${-c.y_max}H${c.x_max}`;
        if(row===0||!bits.has(bit-16))d+=`M${c.x_min} ${-c.y_min}H${c.x_max}`;
    }
    return d;
}
// The phone layout, with the panels under the map. A phone gets it from the width of its screen, and so does a card in a
// narrow dashboard column, from its own width (the host is the container fp400).
const NARROW=`
  ha-card{display:block;height:auto;margin:0;overflow:clip}
  header{min-height:56px;padding:8px 6px 8px 16px}
  h1{flex-shrink:0;font-size:18px;overflow:visible}
  .header-actions{flex:1 1 0;justify-content:flex-end}
  .live-note{right:8px;width:calc(100% - 16px)}
  .live{height:auto;min-height:30px;max-width:none;min-width:0;padding:4px 10px;border-radius:15px;font-size:12px;line-height:1.25;white-space:normal}
  .live span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
  .main{display:block;padding:0 8px 8px}
  .canvas-panel{border-radius:12px}
  .map-wrap{flex:none;height:var(--map-h,56vh);min-height:340px;max-height:540px}
  .map-top{top:8px;left:8px;right:8px}
  .map-zoom{right:8px;bottom:8px}
  .map-zoom .icon-btn{width:36px;height:36px}
  .legend{left:8px;right:56px;bottom:8px;width:auto}
  ha-card.settings-open .canvas-panel{display:none}
  .sidebar{overflow:visible;gap:18px;padding:16px 2px 4px}
  .sidebar.show-settings{padding-bottom:4px}
  .sidebar.show-settings::after{content:none}
  .sidebar.has-target .inspector,.sidebar.areas-open .inspector{order:-1}
  .zone-row{min-height:54px;padding:8px 12px}
  .zone-row strong{font-size:15px}
  .savebar{position:sticky;bottom:0;z-index:5;margin:12px -8px -8px;border-radius:16px 16px 0 0;box-shadow:0 -6px 22px rgba(0,0,0,.3);background:linear-gradient(var(--bar),var(--bar)),var(--primary-background-color,#111)}
  .savebar[data-state=changes]{flex-direction:row;align-items:center;flex-wrap:wrap}
  .savebar[data-state=changes] .savebar-text{flex:1;min-width:160px}
  .savebar .footer-actions{flex:1 0 100%}
  .shortcut{display:none}
  /* Two fingers zoom on a touch screen, so Zoom in and Zoom out step aside: they covered a zone's corner there. */
  @media(pointer:coarse){.map-zoom [data-action=zoom-in],.map-zoom [data-action=zoom-out]{display:none}}
`;
// Colours come from the Home Assistant theme; the card's own calm dark palette is the fallback. ha-card gets the class
// light on a light theme (applyTheme), which only darkens what would be too pale on white.
// The host is a flow root, so the card's margin stays inside it and the page is never taller than the window. It is also
// the container the phone layout asks about, so a card in a narrow dashboard column gets it too, not only a phone.
const STYLE=`
:host{display:flow-root;height:100%;container:fp400/inline-size;contain-intrinsic-inline-size:360px;
  --fp-bg:var(--ha-card-background,var(--card-background-color,#101b24));
  --ink:var(--primary-text-color,#eef5f6);
  --muted:var(--secondary-text-color,#93a8b5);
  --line:var(--divider-color,#22323d);
  font-family:var(--ha-font-family-body,Roboto,system-ui,-apple-system,"Segoe UI",sans-serif);color:var(--ink);-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer}
button:disabled{cursor:not-allowed}
:focus-visible{outline:2px solid var(--accent-ink);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ic{display:block;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ic-more circle{fill:currentColor;stroke:none}
.ic-mask{display:block;flex-shrink:0;background:currentColor;-webkit-mask:var(--icon) center/contain no-repeat;mask:var(--icon) center/contain no-repeat}
.ic-spinner{animation:fp-spin .8s linear infinite}
/* Isolated, so the card's floating parts stay under Home Assistant's top bar when the page scrolls. */
ha-card{display:flex;flex-direction:column;margin:8px auto;max-width:1440px;height:calc(100dvh - 80px);overflow:hidden;isolation:isolate;
  background:var(--fp-bg);color:var(--ink);font-size:14px;line-height:1.4;
  border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--line));border-radius:var(--ha-card-border-radius,12px);box-shadow:var(--ha-card-box-shadow,none);
  --accent:var(--primary-color,#67e4b8);--accent-ink:color-mix(in srgb,var(--accent) 78%,var(--ink));--on-accent:var(--text-primary-color,#06281c);
  --danger:var(--error-color,#ff8a95);--danger-ink:var(--danger);--warn:var(--warning-color,#ffb74d);--warn-ink:var(--warn);
  --raised:color-mix(in srgb,var(--ink) 5%,var(--fp-bg));
  --inset:color-mix(in srgb,var(--ink) 8%,var(--fp-bg));
  --hover:color-mix(in srgb,var(--ink) 13%,var(--fp-bg));
  --switch-off:color-mix(in srgb,var(--ink) 24%,var(--fp-bg));
  --map-bg:color-mix(in srgb,#000 22%,var(--fp-bg));
  --grid-minor:color-mix(in srgb,var(--ink) 5%,var(--map-bg));
  --grid-major:color-mix(in srgb,var(--ink) 10%,var(--map-bg));
  --range-line:color-mix(in srgb,var(--ink) 22%,var(--map-bg));
  --glass:color-mix(in srgb,var(--fp-bg) 84%,transparent);
  /* The card colour on the page colour: panels that float over other text stay readable on a see-through card. */
  --solid-bg:linear-gradient(var(--fp-bg),var(--fp-bg)),var(--primary-background-color,#111);
  --float:0 2px 10px rgba(0,0,0,.28);
  --veil:rgba(0,0,0,.4)}
ha-card.light{--accent-ink:color-mix(in srgb,var(--accent) 62%,var(--ink));--map-bg:color-mix(in srgb,var(--ink) 4%,var(--fp-bg));--veil:rgba(30,40,50,.11);--float:0 2px 10px rgba(0,0,0,.12);--warn-ink:#8a5300;--danger-ink:var(--error-color,#c62828)}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:60px;padding:10px 12px 10px 20px;flex-shrink:0}
h1{margin:0;font-size:20px;font-weight:var(--ha-font-weight-medium,500);line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.header-actions{display:flex;align-items:center;gap:6px;min-width:0}
.live{display:inline-flex;align-items:center;gap:8px;height:32px;max-width:300px;padding:0 13px;border-radius:16px;background:var(--inset);color:var(--muted);font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden}
.live span{overflow:hidden;text-overflow:ellipsis}
.live i{width:8px;height:8px;border-radius:50%;background:currentColor;flex-shrink:0}
.live.fresh{background:color-mix(in srgb,var(--accent) 15%,var(--fp-bg));color:var(--accent-ink)}
.live.fresh i{background:var(--accent);animation:fp-pulse 2.4s ease-out infinite}
.live.problem{background:color-mix(in srgb,var(--warn) 15%,var(--fp-bg));color:var(--warn-ink)}
.live{border:0;text-align:left}
.live:disabled{cursor:default}
.live .ic-mask{display:block;margin:0 -3px 0 -2px;opacity:.8}
.header-actions .icon-btn{flex-shrink:0}
.live:disabled .ic-mask{display:none}
.live:not(:disabled):hover,.live[aria-expanded=true]{box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 40%,transparent)}
header{position:relative}
.live-note{position:absolute;top:calc(100% - 4px);right:58px;z-index:6;width:min(320px,calc(100% - 70px));padding:12px 14px;border-radius:14px;background:var(--solid-bg);box-shadow:0 8px 28px rgba(0,0,0,.35);font-size:13px;line-height:1.45;color:var(--ink)}
.live-note[hidden]{display:none}
.icon-btn{display:inline-grid;place-items:center;width:40px;height:40px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--ink)}
.icon-btn:hover:not(:disabled){background:var(--hover)}
.icon-btn.active{background:color-mix(in srgb,var(--accent) 18%,var(--fp-bg));color:var(--accent-ink)}
.icon-btn:disabled{opacity:.38}
.tracking-help:not([hidden]){margin:0 12px 10px;padding:10px 14px;border-radius:10px;background:color-mix(in srgb,var(--warn) 14%,var(--fp-bg));color:var(--warn-ink);font-size:13px;line-height:1.45;overflow-wrap:anywhere}
/* The side panel is as tall as what it holds (it scrolls when that is more than the card), so the save bar comes right
   under the zone just edited, not in the far corner of a tall card. */
.main{display:grid;grid-template-columns:minmax(0,1fr) var(--side,340px);grid-template-rows:minmax(0,max-content) auto 1fr;column-gap:14px;flex:1;min-height:0;padding:0 12px 12px}
/* The zone list and Settings share one width, so the map does not jump when Settings opens or closes. */
.canvas-panel{grid-column:1;grid-row:1/-1;min-width:0;min-height:0;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:var(--map-bg)}
.map-wrap{flex:1;min-height:240px;position:relative;overflow:hidden}
.map-canvas{position:absolute;inset:0;overflow:hidden}
.map{width:100%;height:100%;display:block;touch-action:none;user-select:none;-webkit-user-select:none;outline:none;cursor:grab}
/* One finger scrolls the page past the map; the selected zone, two fingers and the drawing tools work the map (F5). Not
   every browser honours touch-action on SVG shapes, so the card also holds those touches itself (holdTouch). */
.map.scrolls{touch-action:pan-y}
.map.scrolls .grab{touch-action:none}
.map:focus-visible:not(.by-pointer){outline:2px solid color-mix(in srgb,var(--accent-ink) 55%,transparent);outline-offset:-2px}
.map.draw,.map.areas{cursor:crosshair}
.map.panning{cursor:grabbing}
.map:not(.draw):not(.areas) .zone-shape{cursor:move}.map .zone-label{pointer-events:none}
.map .native .cell{cursor:pointer}
.map [data-handle=nw],.map [data-handle=se]{cursor:nwse-resize}
.map [data-handle=ne],.map [data-handle=sw]{cursor:nesw-resize}
.map [data-handle=n],.map [data-handle=s]{cursor:ns-resize}
.map [data-handle=e],.map [data-handle=w]{cursor:ew-resize}
.map text{pointer-events:none;font-family:inherit}
.map .target,.map .area-cell,.map .area-fill,.map .area-outline,.map .area-pending,.map .area-preview,.map .native-label,.map .cell-fill,.map .cell-outline{pointer-events:none}
.map.areas .area-pending{pointer-events:auto;cursor:pointer}
.map:not(.draw):not(.areas) .target .hit{pointer-events:auto;cursor:pointer}
.map-bg{fill:var(--map-bg)}
.grid-minor{stroke:var(--grid-minor)}
.grid-major{stroke:var(--grid-major)}
.range-outline{fill:none;stroke:var(--range-line);stroke-width:1px}
.cone-a{stop-color:var(--accent);stop-opacity:.05}
.cone-b{stop-color:var(--accent);stop-opacity:0}
.area-cell{fill:none}
.area-fill.edge:not([fill]){fill:var(--veil)}
.area-fill.entry_exit:not([fill]){fill:#ffd166;fill-opacity:.13}
.area-fill.gone{opacity:.3}
.area-outline{fill:none;stroke-width:1px}
.area-outline.interference{stroke:#ff6b78;stroke-opacity:.5}
.area-outline.entry_exit{stroke:#ffd166;stroke-opacity:.8;stroke-dasharray:5 4}
.area-outline.edge{stroke:var(--ink);stroke-opacity:.16}
ha-card.light .area-outline.entry_exit{stroke:#b07d00;stroke-opacity:.9}
.map.areas .area-outline{stroke-opacity:.85}
.veil{fill:var(--veil)}
.area-pending.remove,.area-preview.remove{stroke:var(--ink)}
.area-preview.remove{fill:var(--map-bg)}
.zone{--zs:var(--zc)}
ha-card.light .zone{--zs:color-mix(in srgb,var(--zc) 60%,#000)}
.zone-shape{fill:var(--zc);fill-opacity:.12;stroke:var(--zs);stroke-width:1.5px}
.zone.occ .zone-shape{fill-opacity:.27;stroke-width:2px}
.zone.sel .zone-shape{fill-opacity:.2;stroke-width:2.5px}
.zone.sel.occ .zone-shape{fill-opacity:.32}
.zone.dirty .zone-shape,.zone.dirty .cell-outline{stroke-dasharray:7 5}
.zone.dim{opacity:.5}
.zone-glow{fill:none;stroke:var(--zc);stroke-opacity:.22;stroke-width:9px}
.zone-glow.sel-glow{stroke-opacity:.32;stroke-width:12px}
.native.sel .cell-fill{fill-opacity:.3}
.native.sel.occ .cell-fill{fill-opacity:.42}
.zone .pill{fill:color-mix(in srgb,var(--zc) 22%,var(--map-bg))}
.zone .pill-text{fill:var(--zs);font-weight:600}
.zone.occ .pill{fill:var(--zc)}
.zone.occ .pill-text,.zone.occ .pill-count{fill:#08201a}
.zone .pill-count{fill:var(--zs);font-weight:700}
.pill-icon{fill:none;stroke:#08201a;stroke-width:2.6;stroke-linecap:round}
.zone-meta{fill:var(--ink);font-weight:500;paint-order:stroke;stroke:var(--map-bg);stroke-linejoin:round}
.handle-hit{fill:transparent}
.handle-dot{fill:#fff;stroke:var(--zs);stroke-width:2px}
.native .cell{fill:transparent}
.native .cell-fill{fill:var(--zc);fill-opacity:.2}
.native.occ .cell-fill{fill-opacity:.38}
.native .cell-outline{fill:none;stroke:var(--zs);stroke-width:1.5px}
.native.sel .cell-outline{stroke-width:3px}
.sensor-halo{fill:var(--accent);fill-opacity:.12}
.sensor-wedge{fill:var(--accent);fill-opacity:.45}
.sensor-body{fill:var(--accent);stroke:var(--map-bg);stroke-width:2px}
.sensor-name{fill:var(--muted);font-weight:600}
.target.still .dot{fill:var(--map-bg)}
.target:not(.still):not(.thing) .dot{filter:drop-shadow(0 0 4px rgba(255,255,255,.45))}
ha-card.light .target.still:not(.thing) .dot{stroke:var(--ink)}
ha-card.light .target:not(.still):not(.thing) .dot{filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))}
/* On white a moving person is a dark dot, so it never looks like a still one (a pale ring). */
ha-card.light .target:not(.still):not(.thing) .dot{fill:var(--ink);stroke:#fff}
ha-card.light .target.thing .tlabel{fill:#8a5300}
.tlabel{font-weight:600;paint-order:stroke;stroke:var(--map-bg);stroke-linejoin:round}
ha-card.light .target:not(.thing) .tlabel{fill:var(--ink)}
.tlabel .num{display:none}
.target:hover .tlabel .num,.target.sel .tlabel .num{display:inline}
.sel-ring,.sel-pulse{fill:none;stroke:var(--accent);stroke-width:2px}
.sel-pulse{transform-box:fill-box;transform-origin:center;animation:fp-ring 1.8s ease-out infinite}
.target.held{opacity:.45}.target.held .hit{pointer-events:none}
.target.lost circle{fill:none;stroke:var(--accent);stroke-width:1.5px;stroke-dasharray:3 3}
.target.lost text{fill:var(--accent-ink)}
.ruler-x,.ruler-y{position:absolute;z-index:1;pointer-events:none;color:var(--muted);font-size:11px;font-weight:500;font-variant-numeric:tabular-nums}
.ruler-x{left:0;right:0;bottom:6px;height:18px}
.ruler-y{top:0;bottom:0;left:6px;width:0}
.tick{position:absolute;white-space:nowrap;padding:0 5px;line-height:18px;border-radius:9px;background:color-mix(in srgb,var(--map-bg) 70%,transparent)}
.ruler-x .tick{transform:translateX(-50%)}
.ruler-y .tick{left:0;transform:translateY(-50%)}
.map-top{position:absolute;top:12px;left:12px;right:68px;z-index:2;display:flex;flex-direction:column;align-items:flex-start;gap:8px;pointer-events:none;container-type:inline-size}
.map-tools{display:flex;flex-wrap:nowrap;align-items:center;gap:4px;max-width:100%;padding:4px;border-radius:14px;background:var(--glass);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:var(--float);pointer-events:auto}
.map-tools.more-open{flex-wrap:wrap}
.map-hint{display:none;max-width:min(100%,720px);padding:7px 12px;border-radius:10px;background:var(--glass);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:var(--float);font-size:13px;line-height:1.4;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.map-hint.show{display:block}
ha-card.offline .map-tools{display:none}

.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;padding:0 14px;border:0;border-radius:10px;background:var(--inset);color:var(--ink);font-size:14px;font-weight:500;line-height:1.2;white-space:nowrap;text-align:left}
.btn:hover:not(:disabled){background:var(--hover)}
.btn:disabled{opacity:.42}
.btn.active{background:color-mix(in srgb,var(--accent) 22%,var(--fp-bg));color:var(--accent-ink)}
.btn.tonal{background:color-mix(in srgb,var(--accent) 16%,var(--fp-bg));color:var(--accent-ink)}
.btn.tonal:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 26%,var(--fp-bg))}
.btn.primary{background:var(--accent);color:var(--on-accent);font-weight:600}
.btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 82%,#fff)}
.btn.primary:disabled{background:var(--inset);color:var(--muted);opacity:1}
.btn.text{background:transparent;padding:0 10px}
.btn.text:hover:not(:disabled){background:var(--inset)}
.btn.danger{color:var(--danger-ink)}
.btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--danger) 14%,var(--fp-bg))}
.btn.wide{width:100%;justify-content:flex-start}
.map-tools .btn[hidden]{display:none}
.map-tools .btn:not(.tonal):not(.active){background:transparent}
.map-tools .btn:not(.tonal):not(.active):hover:not(:disabled){background:var(--inset)}
.btn.more{display:none;padding:0 10px}
.map-tools .btn.more[aria-expanded=true]{background:var(--hover)}
.map-tools .btn.zone-switch{gap:7px;padding:0 12px 0 10px;font-size:13px}
.map-tools .btn.zone-switch:not(.active){background:var(--inset)}
.map-tools .btn.zone-switch:not(.active):not(.tonal):hover:not(:disabled){background:var(--hover)}
.map-tools .btn.zone-switch .ic{color:var(--muted)}
.map-tools .btn.zone-switch.active .ic{color:currentColor}
.map-tools .btn.zone-switch.unavailable{color:var(--muted)}
.map-tools .btn.zone-switch[hidden]{display:none!important}
.snap-wrap{display:none}
.map-tools.show-snap .snap-wrap{display:inline-flex}
select{appearance:none;-webkit-appearance:none;height:36px;border:0;border-radius:10px;padding:0 30px 0 12px;background-color:var(--inset);color:var(--ink);font-size:13px;
  background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);background-position:calc(100% - 16px) 50%,calc(100% - 11px) 50%;background-size:5px 5px;background-repeat:no-repeat}
select:hover:not(:disabled){background-color:var(--hover)}
select:disabled{opacity:.45;cursor:not-allowed}
select option{background:var(--solid-bg);color:var(--ink)}
.map-zoom{position:absolute;right:12px;bottom:12px;z-index:2;display:flex;flex-direction:column;gap:2px;padding:4px;border-radius:14px;background:var(--glass);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:var(--float)}
.map-zoom .icon-btn{width:38px;height:38px;border-radius:10px}
.map-zoom .sep{height:1px;margin:3px 6px;background:var(--line)}
.legend{position:absolute;right:66px;bottom:12px;z-index:3;width:290px;display:flex;flex-direction:column;gap:9px;padding:14px 16px;border-radius:14px;background:var(--solid-bg);box-shadow:0 8px 28px rgba(0,0,0,.35);font-size:13px;line-height:1.45;color:var(--muted)}
.legend[hidden]{display:none}
.legend strong{color:var(--ink);font-size:14px;font-weight:600}
.legend-row{display:flex;align-items:center;gap:10px;color:var(--ink)}
.legend-row i{width:14px;height:14px;flex-shrink:0;display:inline-block;border-radius:50%}
.lg-dot{background:#f6fbff;box-shadow:0 0 0 2px #142731}
ha-card.light .lg-dot{background:var(--ink);box-shadow:0 0 0 2px #fff,0 0 0 3px var(--ink)}
.lg-ring{box-shadow:inset 0 0 0 2px var(--ink)}
.lg-thing{box-shadow:inset 0 0 0 2px #ffb74d}
.legend-row i.lg-area{border-radius:3px;background:repeating-linear-gradient(45deg,var(--area-color) 0 1.5px,transparent 1.5px 4px);box-shadow:inset 0 0 0 1px var(--area-color)}
.legend p{margin:0}
.legend .touch-tip{display:none}
.map-empty{position:absolute;inset:0;z-index:1;display:grid;grid-template-rows:2fr auto 3fr;justify-items:center;pointer-events:none}
.map-empty .btn{grid-row:2}
.map-empty[hidden]{display:none}
.map-empty .btn{pointer-events:auto;min-height:52px;padding:0 24px;border-radius:26px;font-size:16px;box-shadow:0 8px 28px rgba(0,0,0,.3)}
/* Positioned, so what is hidden for screen readers in it scrolls with it and never makes the page taller. */
.sidebar{grid-column:2;grid-row:1;min-height:0;position:relative;overflow-x:hidden;overflow-y:auto;display:flex;flex-direction:column;gap:22px;padding:2px 2px 12px;scrollbar-width:thin}
.sidebar.show-settings>section:not(.settings),.sidebar:not(.show-settings)>.settings{display:none}
.sidebar.show-settings{padding-bottom:0}
.sidebar.show-settings::after{content:"";position:sticky;bottom:0;flex:none;height:34px;margin-top:-22px;background:linear-gradient(to bottom,transparent,var(--fp-bg));pointer-events:none}
.section-title{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:0 0 10px;font-size:14px;font-weight:var(--ha-font-weight-medium,500);line-height:1.3;letter-spacing:0;color:var(--muted)}
.cap{display:inline-block;text-transform:lowercase}
.cap::first-letter{text-transform:uppercase}
#zone-count{font-size:12px;font-weight:500;font-variant-numeric:tabular-nums}
.zone-list,.area-types{display:flex;flex-direction:column;gap:6px}
.area-types{margin-bottom:12px}
.map.area-edit .zone{opacity:.45}
.zone-row,.area-type{display:flex;align-items:center;gap:12px;width:100%;min-height:60px;padding:10px 12px 10px 14px;border:0;border-radius:12px;background:var(--raised);color:var(--ink);text-align:left}
.zone-row:hover:not(:disabled),.area-type:hover:not(:disabled){background:var(--hover)}
.zone-row.selected{background:color-mix(in srgb,var(--zone-color) 15%,var(--fp-bg));box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--zone-color) 55%,transparent)}
.area-type.selected{background:color-mix(in srgb,var(--area-color) 13%,var(--fp-bg));box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--area-color) 60%,transparent)}
.zone-row:disabled,.area-type:disabled{opacity:.5}
.zone-row .swatch{width:12px;height:12px;border-radius:50%;background:var(--zone-color);flex-shrink:0}
.area-type .swatch{width:14px;height:30px;border-radius:5px;flex-shrink:0;background:repeating-linear-gradient(45deg,var(--area-color) 0 2px,transparent 2px 5px);box-shadow:inset 0 0 0 1.5px var(--area-color)}
.zone-info{flex:1;min-width:0}
.zone-row strong,.area-type strong{display:block;font-size:16px;font-weight:var(--ha-font-weight-medium,500);line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zone-row small,.area-type small{display:block;margin-top:2px;font-size:13px;line-height:1.35;color:var(--muted)}
/* Two lines, so a longer language still says how many people are in the zone and whether they move. */
.zone-row small{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;white-space:normal}
@container fp400 (min-width:761px){.two-line .zone-row small{min-height:2.7em}}
.occ{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 9px;border-radius:13px;background:var(--zone-color);color:#08201a;font-size:13px;font-weight:700;flex-shrink:0}
.occ[hidden]{display:none}
.occ .ic{stroke-width:2.6}
.occ b:empty{display:none}
.empty{margin:0;padding:14px 16px;border-radius:12px;background:var(--raised);font-size:14px;line-height:1.55;color:var(--muted)}
.empty b{color:var(--ink);font-weight:600}
.empty.problem{background:color-mix(in srgb,var(--warn) 13%,var(--fp-bg));color:var(--ink)}
.skeleton{height:60px;margin-bottom:6px;border-radius:12px;background:linear-gradient(90deg,var(--raised) 20%,var(--inset) 50%,var(--raised) 80%);background-size:200% 100%;animation:fp-shimmer 1.6s linear infinite}
.inspector:empty{display:none}
.small-note{margin:0 0 12px;font-size:13px;line-height:1.45;color:var(--muted)}
.small-note b{color:var(--ink);font-weight:600}
.field{display:block;margin:0 0 12px}
.field-label{display:block;margin:0 0 6px;font-size:13px;color:var(--muted)}
.input-wrap{display:flex;align-items:center;min-height:44px;border-radius:10px;background:var(--inset);transition:box-shadow .15s}
.input-wrap:hover{box-shadow:inset 0 0 0 1px var(--line)}
.input-wrap:focus-within{box-shadow:inset 0 0 0 2px var(--accent-ink)}
.input-wrap:has(input:disabled){opacity:.5}
.input-wrap input{flex:1;width:100%;min-width:0;height:44px;padding:0 12px;border:0;background:transparent;color:var(--ink);font-size:15px;outline:none}
.suffix{padding-right:12px;font-style:normal;font-size:13px;color:var(--muted);white-space:nowrap}
.fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.fields .field{margin:0}
.geo{margin:0 0 12px;border-radius:12px;background:var(--raised)}
.geo summary{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;border-radius:12px;cursor:pointer;list-style:none;font-size:14px;font-weight:500}
.geo summary::-webkit-details-marker{display:none}
.geo summary:hover{background:var(--inset)}
.geo-sum{margin-left:auto;font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.geo .ic-chevron{transition:transform .15s;color:var(--muted)}
.geo[open] .ic-chevron{transform:rotate(180deg)}
.geo .fields{padding:2px 12px 12px}
.geo .input-wrap{background:var(--inset);min-height:40px}
.geo .input-wrap input{height:40px;font-size:14px}
.segmented{display:grid;grid-template-columns:1fr 1fr;gap:3px;margin:0 0 12px;padding:3px;border-radius:12px;background:var(--inset)}
.segmented .btn{min-height:38px;border-radius:9px;background:transparent;color:var(--muted)}
.segmented .btn:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 5%,transparent);color:var(--ink)}
.segmented .btn.active,.segmented .btn.active:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 24%,var(--fp-bg));color:var(--accent-ink);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.25)}
.inspector .btn.danger{margin-left:-2px;padding:0 10px}
.inspector-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px}
.inspector-head .section-title{margin:0}
.inspector .inspector-head .btn.danger{min-height:32px;margin:-4px -2px -4px 0;font-size:13px}
.area-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.area-chip{display:inline-flex;align-items:center;gap:8px;height:30px;padding:0 12px;border-radius:15px;background:var(--raised);font-size:13px}
.area-chip i{width:10px;height:10px;border-radius:3px;background:var(--area-color)}
.target-card{padding:16px;border-radius:14px;background:var(--raised)}
.target-card .section-title{font-size:16px;color:var(--ink)}
.target-actions{display:flex;flex-direction:column;gap:8px}
.target-actions .btn{justify-content:flex-start}
.toggle-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 12px;margin:0 0 12px;padding:10px 12px;border-radius:12px;background:var(--raised)}
.toggle-label{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;cursor:pointer}.toggle-label>span:first-child{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:500}
.toggle-row .small-note{grid-column:1/-1;margin:0}
.confirm{display:flex;align-items:flex-start;gap:10px;margin:0 0 12px;padding:12px;border-radius:12px;background:color-mix(in srgb,var(--warn) 13%,var(--fp-bg));font-size:13px;line-height:1.45;cursor:pointer}
.confirm input{appearance:none;-webkit-appearance:none;display:grid;place-content:center;width:20px;height:20px;margin:0;flex-shrink:0;border-radius:6px;box-shadow:inset 0 0 0 2px var(--muted);cursor:pointer}
.confirm input:checked{background:var(--accent);box-shadow:none}
.confirm input:checked::after{content:"";width:10px;height:5px;border:solid var(--on-accent);border-width:0 0 2px 2px;transform:translateY(-1px) rotate(-45deg)}
.error-note{margin:0 0 12px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--danger) 13%,var(--fp-bg));color:var(--danger-ink);font-size:13px}
.settings{display:flex;flex-direction:column;gap:16px}
.settings-head{display:flex;align-items:flex-start;gap:6px;margin-left:-6px}
.settings-head .section-title{margin:8px 0 2px;font-size:18px;color:var(--ink)}
.settings-head .small-note{margin:0}
.set-group{padding:2px 14px;border-radius:14px;background:var(--raised)}
.group-title{margin:0 0 6px 4px;font-size:13px;font-weight:var(--ha-font-weight-medium,500);color:var(--muted)}
.lock-note{margin:0 0 8px 4px}
.setting{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:12px;min-height:52px;padding:8px 0;font-size:14px;line-height:1.35;border-top:1px solid color-mix(in srgb,var(--ink) 7%,transparent);cursor:pointer}
.set-group .setting:first-child{border-top:0}
.setting>span:first-child{grid-column:1}
.setting select{grid-column:2;width:150px}
.setting .input-wrap{grid-column:2;width:150px;min-height:38px}
.setting .input-wrap input{height:38px;font-size:14px;padding-right:6px}
.setting input[type=checkbox]{justify-self:end}
.hint{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin:-4px 0 10px;padding:0;font-size:12.5px;line-height:1.45;color:var(--muted)}
.hint.long{cursor:pointer}
.hint.long:hover{color:var(--ink)}
.hint.open{display:block}
.setting input[type=checkbox],.toggle-row input{appearance:none;-webkit-appearance:none;grid-column:2;position:relative;width:40px;height:24px;margin:0;flex-shrink:0;border-radius:12px;background:var(--switch-off);cursor:pointer;transition:background .15s}
.setting input[type=checkbox]::after,.toggle-row input::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.35);transition:left .15s}
.setting input[type=checkbox]:checked,.toggle-row input:checked{background:var(--accent)}
.setting input[type=checkbox]:checked::after,.toggle-row input:checked::after{left:19px}
.setting input:disabled,.setting select:disabled,.toggle-row input:disabled{opacity:.45;cursor:not-allowed}
.set-group.room{display:flex;flex-direction:column;gap:8px;padding:12px 14px}
.set-group.room .small-note{margin:0 0 4px}
.savebar{grid-column:2;grid-row:2;display:flex;flex-direction:column;gap:12px;margin-top:10px;padding:14px;border-radius:14px;--bar:var(--raised);background:var(--bar)}
.savebar:not([data-state=idle]){animation:fp-rise .18s ease-out}
/* At rest the bar is out of sight but still there, so a screen reader hears each new message. */
.savebar[data-state=idle]{position:absolute;width:1px;height:1px;margin:0;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.savebar[data-state=changes],.savebar[data-state=saving]{--bar:color-mix(in srgb,var(--accent) 13%,var(--fp-bg));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 38%,transparent)}
.savebar[data-state=error]{--bar:color-mix(in srgb,var(--danger) 13%,var(--fp-bg))}
.savebar-head{display:flex;align-items:center;gap:9px;font-size:16px;font-weight:var(--ha-font-weight-medium,500)}
.savebar-head:empty{display:none}
.savebar-head i{width:9px;height:9px;border-radius:50%;background:var(--accent)}
.message{font-size:13px;line-height:1.45;color:var(--muted)}
.savebar[data-state=toast] .message,.savebar[data-state=error] .message{font-size:14px;color:var(--ink)}
.message.error,.savebar[data-state=error] .message.error{color:var(--danger-ink)}
.message.success,.savebar[data-state=toast] .message.success{color:var(--accent-ink)}
/* A setting saved while zone or area edits still wait is no 'all saved': the bar keeps its unsaved look (F7). */
.savebar[data-state=changes] .message.success{color:var(--muted)}
.message.dup{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.footer-actions{display:flex;gap:8px}
.savebar:not([data-state=changes]):not([data-state=saving]) .footer-actions{display:none}
.footer-actions .btn.primary{flex:1;min-height:42px}
.footer-actions .btn.text{min-height:42px}
@keyframes fp-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 55%,transparent)}70%,100%{box-shadow:0 0 0 7px transparent}}
@keyframes fp-ring{from{transform:scale(1);opacity:.7}to{transform:scale(2.1);opacity:0}}
@keyframes fp-spin{to{transform:rotate(360deg)}}
@keyframes fp-shimmer{to{background-position:-200% 0}}
@keyframes fp-rise{from{transform:translateY(6px);opacity:0}}
/* A small map keeps one row of buttons: the hint drops its second part, zone type and snap move behind the ⋯ button,
   and while one main tool is on the other one shows only its icon. */
@container (max-width:640px){.map-hint .rest{display:none}}
@container (max-width:560px){
  .map-tools .btn.more{display:inline-flex;order:1}
  .map-tools .zone-switch,.map-tools .snap-wrap{order:2}
  .map-tools:not(.more-open) .zone-switch,.map-tools:not(.more-open) .snap-wrap{display:none}
  .map-tools.more-open .snap-wrap{display:inline-flex}
}
@container (max-width:400px){
  .map-tools.mode-areas .btn[data-action=draw],.map-tools.mode-draw .btn[data-action=areas]{padding:0 10px}
  .map-tools.mode-areas .btn[data-action=draw] span,.map-tools.mode-draw .btn[data-action=areas] span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
}
/* Longer words (French) or a wider font can still overflow a small map. renderButtons measures the row, and fold-1
   folds the tool that is not on to its icon; fold-2 folds both. The words stay for screen readers. */
.map-tools.fold-1:not(.mode-areas) .btn[data-action=areas],.map-tools.fold-1.mode-areas .btn[data-action=draw],.map-tools.fold-2 .btn[data-action=draw],.map-tools.fold-2 .btn[data-action=areas]{padding:0 10px}
.map-tools.fold-1:not(.mode-areas) .btn[data-action=areas] span,.map-tools.fold-1.mode-areas .btn[data-action=draw] span,.map-tools.fold-2 .btn[data-action=draw] span,.map-tools.fold-2 .btn[data-action=areas] span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
/* A panel view gives the card the whole page: it fills it, and the view's own setting draws it without a frame. The view
   grows with what is in it, so the card is also never taller than the window under Home Assistant's top bar: else open
   Settings would make it taller, and the page with it. */
@container fp400 (min-width:761px){ha-card.panel{max-width:none;margin:0;height:100%;max-height:calc(100dvh - var(--header-height,56px))}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@media(pointer:coarse){.shortcut{display:none}.legend .touch-tip{display:block}}
@media(max-width:760px){
  :host{height:auto}
${NARROW}}
@container fp400 (max-width:760px){
${NARROW}}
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
        // Not during a drag or a pinch: the map under the pointer would go, and the drag with it. It is built when it ends.
        if(this.mounted&&this.builtIn!==language&&!this.drag&&!this.pinch)this.build();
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
    connectedCallback(){this.clock??=setInterval(()=>{if(this.mounted){this.offCheck();this.renderLive();this.renderBar();this.applyTheme();}},1000);if(this.mounted){this.resizeObs?.observe(this.svg);this.applyTheme();}this.listenOutside(true);void this.ensureTrackingSubscription();}
    disconnectedCallback(){clearInterval(this.clock);this.clock=null;clearTimeout(this.stepTimer);this.step=null;clearTimeout(this.learnTimer);this.learnArmed=false;clearTimeout(this.learnResultTimer);this.learnBefore=undefined;this.resizeObs?.disconnect();this.listenOutside(false);this.stopTrackingSubscription();}
    // Esc still reaches the card when a click on it left the keyboard focus nowhere (on a plain part of the card, or on a
    // control that was drawn anew), until something else is used (F3). The arrows do not: there they scroll the page.
    // A press anywhere else on the page closes what floats over the card: the Live note, the map key and the extra buttons.
    listenOutside(on){
        const doc=globalThis.document;if(!doc?.addEventListener)return;
        this.outside??={
            pointerdown:e=>{
                const inside=e.composedPath().includes(this);this.lastUsed=inside;this.refocus=null;
                if(!inside&&this.mounted){if(this.liveOpen){this.liveOpen=false;this.renderLive();}if(this.legendOpen||this.moreOpen){this.legendOpen=false;this.moreOpen=false;this.renderButtons();}}
            },
            focusin:e=>{this.lastUsed=e.composedPath().includes(this);this.refocus=null;},
            keydown:e=>{if(e.key==='Escape'&&this.lastUsed&&!e.defaultPrevented&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.composedPath().includes(this)&&this.focusNowhere())this.keyDown(e,true);},
        };
        for(const [type,listener] of Object.entries(this.outside))doc[on?'addEventListener':'removeEventListener'](type,listener,type!=='keydown');
    }
    // No element on the page has the keyboard focus.
    focusNowhere(){const a=globalThis.document?.activeElement;return !this.shadowRoot?.activeElement&&(!a||a===globalThis.document.body||a===globalThis.document.documentElement);}
    // A panel drawn anew replaces the control the keyboard was on. The focus goes to the same control in the new panel, so
    // Tab, Esc, the arrows and Enter keep working (F3). If it is gone, the map gets the focus; if it is turned off for a
    // moment (a setting being saved), it gets the focus back once it is on again, unless something else was used meanwhile.
    keepFocus(el,draw,now=false){
        const root=this.shadowRoot,a=root?.activeElement;
        // A field that loses the focus (Tab, a click elsewhere) sends its change before the focus has moved on. The panel is
        // drawn once the focus has landed, so the control it lands on is still there to take it.
        if(!now&&!a&&this.focusFrom?.isConnected&&el?.contains?.(this.focusFrom)){
            const waiting=(this.later??=new Map()).has(el);this.later.set(el,draw);
            if(!waiting)setTimeout(()=>{const later=this.later.get(el);this.later.delete(el);if(later)this.keepFocus(el,later,true);});
            return;
        }
        this.later?.delete(el);
        const had=Boolean(a&&a!==el&&el?.contains?.(a)),key=had?focusKey(a):null;
        draw();
        const want=key??(this.refocus?.el===el&&this.focusNowhere()?this.refocus.key:null);
        if(!want&&!had)return;
        if(root.activeElement&&el.contains(root.activeElement))return; // the control was not drawn anew
        const next=want&&el.querySelector(want);
        if(next&&!next.disabled){
            next.focus({preventScroll:true});
            if(root.activeElement===next){
                // Typed text stays selected as it was (a number field can't tell, so all of it is, as after Tab).
                if(['text','number','search'].includes(a?.type)&&a.type===next.type)try{a.selectionStart===null?next.select():next.setSelectionRange(a.selectionStart,a.selectionEnd,a.selectionDirection);}catch{/* no selection here */}
                this.refocus=null;return;
            }
        }
        if(next){this.refocus={el,key:want};return;}
        this.refocus=null;
        if(had&&this.svg?.getClientRects?.().length)this.svg.focus({preventScroll:true});
    }
    entity(domain,key){return this.fp?.keys?.[`${domain}.${key}`]??`${domain}.${this.device}_${key}`;}
    state(domain,key){return this._hass?.states?.[this.entity(domain,key)]?.state;}
    available(domain,key){return !['unavailable',undefined].includes(this.state(domain,key));}
    // A field in this part holds typed text that is not applied yet, or a select there has the focus (it may be open), so
    // drawing the part anew would lose it. Anything else keeps the focus when it is drawn anew (keepFocus).
    inside(selector){
        // A button being pressed is not replaced under the pointer, or its click would be lost; the panel is drawn once the press ends.
        if(this.pressing&&Date.now()-this.pressAt<5000&&this.shadowRoot.querySelector(selector)?.contains(this.pressing)){this.pressedLate=true;return true;}
        const a=this.shadowRoot.activeElement;if(!a?.matches?.('input,select,textarea')||!this.shadowRoot.querySelector(selector).contains(a))return false;
        return a.localName==='select'||(a.type==='checkbox'?a.checked!==a.defaultChecked:a.value!==a.defaultValue);
    }
    // Listeners on the shadow root itself are added once; build() makes everything inside it.
    mount(){
        this.shadowRoot.addEventListener('click',e=>{
            // 'Ignore this spot' swaps the panel under the pointer: the second click of a double-click there must not land on
            // what took its place (F17). Single clicks and keys are never dropped.
            const g=this.clickGuard;if(g&&e.detail>1&&Date.now()<g.until&&Math.abs(e.clientX-g.x)<10&&Math.abs(e.clientY-g.y)<10)return;
            // A long settings hint opens on a tap; it is not part of the control above it.
            const hint=e.target.closest('.hint[data-hint]');if(hint){hint.classList.toggle('open');(this.openHints??=new Set())[hint.classList.contains('open')?'add':'delete'](hint.dataset.hint);return;}
            const b=e.target.closest('[data-action]');if(b&&!b.disabled){if(b.dataset.action==='ignore-target')this.clickGuard={until:Date.now()+700,x:e.clientX,y:e.clientY};this.action(b.dataset.action,b);}const row=e.target.closest('[data-zone]');if(row&&!this.saving){this.closeAreas();this.selected=Number(row.dataset.zone);this.target=null;this.mode='select';this.legendOpen=false;this.moreOpen=false;this.render();}});
        this.shadowRoot.addEventListener('keydown',e=>this.keyDown(e));
        // A press on a panel control, from pointer down until its click has run (see inside()).
        this.shadowRoot.addEventListener('pointerdown',e=>{if(!e.composedPath().includes(this.svg)){this.pressing=e.target.closest?.('button,label,[data-action]')??null;this.pressAt=Date.now();}});
        const released=()=>{if(!this.pressing)return;setTimeout(()=>{this.pressing=null;if(this.pressedLate){this.pressedLate=false;if(this.mounted&&!this.drag){if(!this.inside('#inspector'))this.renderInspector();if(this.panel==='settings'&&!this.inside('#settings'))this.renderSettings();}}},0);};
        this.shadowRoot.addEventListener('pointerup',released);this.shadowRoot.addEventListener('pointercancel',released);
        // Where the keyboard focus is in the card, or was until it moved on (keepFocus).
        this.shadowRoot.addEventListener('focusin',e=>{this.focusFrom=e.target;});
        this.shadowRoot.addEventListener('focusout',e=>{if(!e.relatedTarget||!this.shadowRoot.contains(e.relatedTarget))this.focusFrom=null;});
        this.build();
    }
    // True on a phone-sized screen or in a card as narrow as one, where the panels sit below the map (NARROW).
    narrow(){const w=this.getBoundingClientRect?.().width;return (w>0&&w<=760)||Boolean(globalThis.matchMedia?.('(max-width: 760px)').matches);}
    // The card in the current language. Built again when the Home Assistant language changes; the last message stays.
    build(){
        const message=this.noticed&&this.shadowRoot.querySelector('#message'),u=this.uid;
        this.builtIn=language;this.resizeObs?.disconnect();this.fontFamily=null;this.patternKey=null;this.themeKey=null;this.touches=new Map();this.pinch=null;
        this.coarse=Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches);
        this.shadowRoot.innerHTML=`<style>${STYLE}</style><ha-card>
<header><h1>${tr('Room zones')}</h1><div class="header-actions"><button class="live" id="live" type="button" aria-expanded="false" aria-controls="live-note" disabled><i></i><span>${tr('Connecting')}</span>${maskIcon('help',14)}</button><button class="icon-btn" data-action="settings" aria-label="${tr('Sensor settings')}" title="${tr('Settings')}">${maskIcon('settings',22)}</button></div><div class="live-note" id="live-note" hidden></div></header>
<div id="tracking-help" class="tracking-help" hidden></div>
<div class="main"><section class="canvas-panel"><div class="map-wrap"><div class="map-canvas"><svg class="map" tabindex="0" aria-label="${tr('Room map. Drag empty space to pan, wheel to zoom, drag a zone to move it, drag corners to resize, click a dot to inspect a target.')}" role="img"><defs><pattern id="${u}-small" width="50" height="50" patternUnits="userSpaceOnUse"><path class="grid-minor" d="M 50 0 L 0 0 0 50" fill="none" stroke-width="1" vector-effect="non-scaling-stroke"/></pattern><pattern id="${u}-large" width="100" height="100" patternUnits="userSpaceOnUse"><rect width="100" height="100" fill="url(#${u}-small)"/><path class="grid-major" d="M 100 0 L 0 0 0 100" fill="none" stroke-width="1" vector-effect="non-scaling-stroke"/></pattern><radialGradient id="${u}-cone" cx="0" cy="0" r="1000" gradientUnits="userSpaceOnUse"><stop offset="0" class="cone-a"/><stop offset="1" class="cone-b"/></radialGradient><clipPath id="${u}-range"><rect id="range" x="-400" y="-1000" width="800" height="1050"/></clipPath><clipPath id="${u}-range-local"><rect id="range-local" x="-400" y="-1000" width="800" height="1050"/></clipPath></defs><defs id="dyn-defs"></defs><rect class="map-bg" x="-3000" y="-3000" width="6000" height="6000"/><rect x="-3000" y="-3000" width="6000" height="6000" fill="url(#${u}-large)" clip-path="url(#${u}-range)"/><g id="sensor-frame"><path id="view-cone" d="M 0 0 L -3464 -2000 L 3464 -2000 Z" fill="url(#${u}-cone)" clip-path="url(#${u}-range-local)"/><g id="areas"></g><path id="range-outline" class="range-outline" d="" vector-effect="non-scaling-stroke"/></g><g id="zones"></g><g id="sensor"></g><g id="targets"></g><g id="pending-areas"></g></svg></div><div class="ruler-y" id="ruler-y"></div><div class="ruler-x" id="ruler-x"></div>
<div class="map-top"><div class="map-tools"><button class="btn zone-switch" data-action="zone-mode" aria-label="${tr('Switch zone type')}">${icon('swap')}<span>${tr('Software zones')}</span></button><button class="btn tonal" data-action="draw">${icon('plus')}<span>${tr('Draw zone')}</span></button><button class="btn" data-action="areas">${icon('areas')}<span>${tr('Areas')}</span></button><label class="snap-wrap" title="${tr('Snap')}"><select class="snap-select" id="snap" aria-label="${tr('Grid snap')}"><option value="50">${tr('0.5 m grid')}</option><option value="10">${tr('0.1 m grid')}</option><option value="0">${tr('Free draw')}</option></select></label><button class="btn more" data-action="more" aria-label="${tr('More')}" title="${tr('More')}" aria-expanded="false">${icon('more')}</button></div><div class="map-hint" id="map-hint">${tr('Drag the grid to pan · wheel to zoom · click a zone to select')}</div></div>
<div class="map-empty" id="map-empty" hidden><button class="btn primary" data-action="draw-first">${icon('plus',20)}<span>${tr('Draw zone')}</span></button></div>
<div class="map-zoom"><button class="icon-btn" data-action="zoom-in" aria-label="${tr('Zoom in')}" title="${tr('Zoom in')}">${icon('zoomIn')}</button><button class="icon-btn" data-action="zoom-out" aria-label="${tr('Zoom out')}" title="${tr('Zoom out')}">${icon('zoomOut')}</button><button class="icon-btn" data-action="fit" aria-label="${tr('Fit')}" title="${tr('Fit')}">${icon('fit')}</button><span class="sep"></span><button class="icon-btn" data-action="legend" aria-label="${tr('Map key')}" title="${tr('Map key')}" aria-expanded="false">${icon('help')}</button></div>
<div class="legend" id="legend" hidden><strong>${tr('Map key')}</strong><div class="legend-row"><i class="lg-dot"></i><span>${tr('Live target positions')}</span></div><div class="legend-row"><i class="lg-ring"></i><span class="cap">${tr('still')}</span></div><div class="legend-row"><i class="lg-thing"></i><span>${tr('The sensor thinks this is not a person.')}</span></div>${Object.values(AREAS).map(a=>`<div class="legend-row"><i class="lg-area" style="--area-color:${a.color}"></i><span>${tr(a.label)}</span></div>`).join('')}<p>${tr('Draw up to eight rectangles. Drag a zone to move it; drag a corner to resize it. Click a dot to see a target.')}</p><p class="shortcut">${tr('Arrow keys nudge · Esc cancels')}</p><p class="touch-tip"></p></div></div></section>
<aside class="sidebar"><section class="zones-section"><h2 class="section-title"><span class="cap">${tr('YOUR ZONES')}</span><span id="zone-count">0 / 8</span></h2><div class="zone-list" id="zone-list"></div></section><section class="inspector" id="inspector"></section><section class="settings" id="settings"></section></aside>
<div class="savebar footer" id="savebar" data-state="idle"><div class="savebar-text"><div class="savebar-head" id="savebar-head"></div><div class="message" id="message" role="status" aria-live="polite">${tr('Loading your saved zones…')}</div></div><div class="footer-actions"><button class="btn text" data-action="discard" disabled>${tr('Discard')}</button><button class="btn primary" data-action="save" disabled><span>${tr('Save zones')}</span></button></div></div></div></ha-card>`;
        this.mounted=true;this.svg=this.shadowRoot.querySelector('svg.map');
        if(message){const el=this.shadowRoot.querySelector('#message');el.textContent=message.textContent;el.className=message.className;}
        this.shadowRoot.querySelector('#snap').addEventListener('change',e=>{this.snap=Number(e.target.value);});
        this.shadowRoot.querySelector('#inspector').addEventListener('change',e=>{if(e.target.dataset.overwrite){const id=Number(e.target.dataset.overwrite);e.target.checked?this.overwriteNative.add(id):this.overwriteNative.delete(id);this.renderButtons();}else if(e.target.dataset.nativeTimeout){const id=Number(e.target.dataset.nativeTimeout),item=['number',`zone_${id}_absence_timeout`,tr('Zone {id} empty delay',{id}),{unit:'s',min:0}];if(!this.holdStep(e.target,item))this.applySetting(e.target,item);}else this.editField(e);});
        // The folded size fields stay open or closed the way they were left.
        this.shadowRoot.querySelector('#inspector').addEventListener('toggle',e=>{if(e.target.classList?.contains('geo'))this.geoOpen=e.target.open;},true);
        this.shadowRoot.querySelector('#settings').addEventListener('change',e=>{if(!this.holdStep(e.target))this.applySetting(e.target);});
        // Settings apply at once, so a number field's steps (arrow keys, its spinner) are sent as one value once they rest,
        // on Enter, or when the field is left (holdStep). The wheel never steps one: it scrolls the panel, as anywhere else.
        for(const sel of ['#settings','#inspector']){
            const part=this.shadowRoot.querySelector(sel);
            part.addEventListener('focusout',e=>{if(e.target===this.step?.target)this.flushStep();});
            part.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.type==='number'){this.enterAt={el:e.target,at:Date.now()};if(e.target===this.step?.target)this.flushStep();}});
            part.addEventListener('keyup',e=>{if(e.key==='Enter')this.enterAt=null;});
        }
        this.shadowRoot.querySelector('.sidebar').addEventListener('wheel',e=>{const t=e.target;if(t.matches?.('input[type=number]')&&t===this.shadowRoot.activeElement)t.blur();},{passive:true});
        this.svg.addEventListener('pointerdown',e=>this.pointerDown(e));this.svg.addEventListener('pointermove',e=>this.pointerMove(e));this.svg.addEventListener('pointerup',e=>this.pointerEnd(e));this.svg.addEventListener('pointercancel',e=>this.pointerEnd(e,true));this.svg.addEventListener('lostpointercapture',e=>this.pointerEnd(e,true));
        this.svg.addEventListener('wheel',e=>this.wheel(e),{passive:false});
        for(const type of ['touchstart','touchmove'])this.svg.addEventListener(type,e=>this.holdTouch(e),{passive:false});
        // A pen that hovers is known before it touches, so its first stroke already works the map.
        this.svg.addEventListener('pointerover',e=>{if(e.pointerType==='pen')this.usePen(true);});
        this.svg.addEventListener('focus',()=>{if(Date.now()-(this.pointerAt??0)>300)this.svg.classList.remove('by-pointer');});
        // Labels, handles and dots are sized in screen pixels, so a new size redraws the map, not just the rulers.
        if(globalThis.ResizeObserver)(this.resizeObs??=new ResizeObserver(entries=>{const r=entries.at(-1)?.contentRect,wider=r&&(r.width!==this.svgSize?.w||!this.shadowRoot.querySelector('.map-wrap')?.style.getPropertyValue('--map-h'));if(r)this.svgSize={w:r.width,h:r.height};if(wider)this.mapHeight();this.renderMap();this.renderLive();this.fitTools(true);})).observe(this.svg);
        globalThis.document?.fonts?.ready?.then(()=>this.fitTools(true));
        // The Live pill tells why positions are missing on a tap too, as a hover tooltip never shows on touch (F16). Another
        // tap, a tap anywhere else or Esc closes it.
        const live=this.shadowRoot.querySelector('#live');this.liveOpen=false;
        live.addEventListener('click',()=>{this.liveOpen=!this.liveOpen;this.renderLive();});
        this.shadowRoot.querySelector('ha-card').addEventListener('pointerdown',e=>{if(this.liveOpen&&!e.target.closest('#live,#live-note')){this.liveOpen=false;this.renderLive();}});
        this.shadowRoot.querySelector('ha-card').addEventListener('keydown',e=>{if(e.key==='Escape'&&this.liveOpen){e.stopPropagation();this.liveOpen=false;this.renderLive();}},true);
        this.render();this.applyTheme();
    }
    // A light Home Assistant theme gets darker accents where the pale ones would vanish on white. Run by the clock too.
    applyTheme(){
        const card=this.shadowRoot?.querySelector?.('ha-card');if(!globalThis.Element||!(card instanceof globalThis.Element))return;
        // Home Assistant's panel view (one card on the whole page) is the only one that sets this: the card fills the page.
        const panel=getComputedStyle(this).getPropertyValue('--restore-card-border-radius').trim()!=='';
        if(card.classList.contains('panel')!==panel)card.classList.toggle('panel',panel);
        const style=getComputedStyle(card),bg=style.backgroundColor,color=style.color,key=`${bg}|${color}`;if(key===this.themeKey)return;this.themeKey=key;
        // Dark text means a light theme. Told by the text, as a see-through card colour says little about what is behind it;
        // a canvas reads any colour the browser knows (oklch() too). Without one, the card colour decides.
        let light=null;
        const ctx=this.themeCtx??=globalThis.document?.createElement?.('canvas')?.getContext?.('2d',{willReadFrequently:true})??null;
        if(ctx){
            ctx.clearRect(0,0,1,1);ctx.fillStyle='rgba(0,0,0,0)';ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
            const [r,g,b,a]=ctx.getImageData(0,0,1,1).data;if(a>0)light=(.2126*r+.7152*g+.0722*b)/255<.5;
        }
        if(light===null){
            const n=(bg.match(/[\d.]+/g)??[]).map(Number),scale=bg.startsWith('color(')?255:1,[r=0,g=0,b=0]=n.slice(0,3).map(v=>v*scale),alpha=n.length>3?n[3]:1;
            light=alpha>.5&&(.2126*r+.7152*g+.0722*b)/255>.6;
        }
        if(card.classList.contains('light')!==light){card.classList.toggle('light',light);this.patternKey=null;this.renderAreas();}
    }
    // Text width for the map's name labels.
    measure(text,size=13,weight=600){
        const ctx=this.measureCtx??=globalThis.document?.createElement('canvas').getContext('2d');if(!ctx)return text.length*size*.6;
        this.fontFamily??=getComputedStyle(this.svg).fontFamily||'sans-serif';
        ctx.font=`${weight} ${size}px ${this.fontFamily}`;return ctx.measureText(text).width;
    }
    sync(){
        this.chooseMode();this.nameZones();
        let changed=false;this.startedAt??=Date.now();
        // The map turn is kept with the sensor (converter 0.3+), so every dashboard shows the room the same way.
        const mounting=this.state('select','installation_mode'),limits=mapLimits(mounting),gridY0=gridStart(mounting);
        if(gridY0!==this.gridY0){this.gridY0=gridY0;changed=true;}
        if(limits!==this.limits){this.limits=limits;if(this.firstFit)this.fitMap();changed=true;}
        const turned=Number(this.state('number','map_rotation')),rotation=Number.isFinite(turned)&&Math.abs(turned)<=180?turned:0;
        if(rotation!==this.rotation){this.rotation=rotation;if(this.firstFit)this.fitMap();changed=true;}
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
            this.firstFit=true;this.lastProblem=null;this.fitMap();this.selected=null;changed=true;this.notice(note??tr('All changes are saved.'),note?'error':'');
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
    // The dot lies in a saved software zone that the converter holds as occupied. Tested as the converter does (inZone):
    // a zone drawn on a turned map looks at the dot from its own frame.
    inOccupiedZone(t){
        if(this.native)return false;
        for(let id=1;id<=8;id++){
            const z=this.saved[id];if(!z||typeof z!=='object'||!this.zoneLive(id)||this.state('binary_sensor',this.zoneKey(id,'occupancy'))!=='on')continue;
            const p=turn(t,-(z.rotation??0));
            if(p.x>=z.x_min&&p.x<z.x_max&&p.y>=z.y_min&&p.y<z.y_max)return true;
        }
        return false;
    }
    notice(text,type=''){if(!this.mounted)return;this.noticed=true;const el=this.shadowRoot.querySelector('#message');el.textContent=text;el.className=`message ${type}`;this.noticeAt=Date.now();this.renderBar();}
    // Checked before it is kept, so a shape that is not a valid zone never becomes the draft.
    mark(id,z){const unchanged=this.same(z,this.saved[id]);if(!this.dirty.has(id))this.base[id]=clone(this.saved[id]);this.drafts[id]=z;if(unchanged){this.dirty.delete(id);delete this.base[id];}else this.dirty.add(id);this.notice(this.dirty.size?trn(this.dirty.size,'{n} zone with unsaved changes.','{n} zones with unsaved changes.'):tr('All changes are saved.'));}
    action(action,el){
        // Save and Discard go away with the bar once nothing is unsaved: the keyboard then goes to the picked zone's row, or
        // to the map (renderBar). Told now, as a Save turned off for the save loses the focus before it ends.
        if(action==='save'||action==='discard')this.barFocus=Boolean(this.shadowRoot.activeElement?.closest?.('#savebar'));
        if(action==='draw-first')action='draw';
        // While a setting that moves the whole map is being confirmed, nothing is drawn on the old map.
        if(['draw','areas','native-paint'].includes(action)&&this.mode==='select'&&this.mapMoving()){this.notice(tr('Wait a moment: the sensor is still confirming how it is mounted.'),'error');return;}
        // Only what the card shows: the phone's extra buttons and the map key.
        if(action==='more'){this.moreOpen=!this.moreOpen;this.renderButtons();return;}
        if(action==='legend'){this.legendOpen=!this.legendOpen;this.renderButtons();return;}
        if(action==='zone-mode'){this.switchZones();return;}
        if(action==='settings'){
            // Closed from inside, the keyboard goes back to the button that opened it (F3).
            const back=this.panel==='settings'&&this.shadowRoot.querySelector('#settings')?.contains(this.shadowRoot.activeElement);
            this.panel=this.panel==='settings'?'zones':'settings';this.render();
            if(back)this.shadowRoot.querySelector('header [data-action="settings"]')?.focus({preventScroll:true});
            if(this.panel==='settings'&&this.narrow())this.shadowRoot.querySelector('#settings')?.scrollIntoView?.({block:'start'});return;
        }
        if(action==='learn'){this.learn();return;}
        if(action==='refresh'){this.refresh();return;}
        // What the map shows works during a save too (F8).
        if(['fit','zoom-in','zoom-out','close-target'].includes(action)){
            if(action==='close-target')this.target=null;
            // Fit frames the room; pressed again straight away, it shows every ignore spot and doorway too.
            else if(action==='fit'){const all=Boolean(this.fitted&&!this.fitted.all&&['x','y','width','height'].every(key=>this.fitted.view[key]===this.view[key]));this.fitted={view:this.fitMap(all,false),all};}
            else this.zoomAt(action==='zoom-in'?.8:1.25);
            this.render();return;
        }
        if(this.saving)return;
        if(action==='save'){this.save();return;}
        if(action==='forget-target'){this.forgetTarget(this.target);return;}
        // A zone that was only drawn is gone after Discard, so it is not picked any more (nor is it after Delete).
        if(action==='discard'){for(const id of this.dirty)this.drafts[id]=clone(this.saved[id]);this.dirty.clear();this.base={};this.overwriteNative.clear();this.pendingAreas=[];this.pendingClears.clear();this.mode='select';if(this.selected&&!this.drafts[this.selected])this.selected=null;this.notice(tr('Changes discarded.'));}
        else if(action==='native-paint'){if(!this.nativeEditable(this.selected))return;if(this.mode==='native-paint'&&this.nativeTool===el.dataset.tool){this.mode='select';this.render();return;}this.nativeTool=el.dataset.tool;this.mode='native-paint';this.notice(this.nativeTool==='remove'?tr('Drag to erase 0.5 m cells. Save to apply.'):tr('Drag to paint 0.5 m cells. Save to apply.'));}
        else if(action==='draw'){if(this.mode==='draw'){this.mode='select';this.render();return;}if(!this.zonesKnown){this.notice(tr('Wait for all eight zone controls to connect.'),'error');return;}if(this.freeId()===null){this.notice(tr('All eight zones are in use. Delete a zone to make room.'),'error');return;}this.mode='draw';this.target=null;this.panel='zones';this.notice(tr('Drag across the grid to draw a zone. Nothing changes until you save.'));}
        else if(action==='areas'){
            if(this.mode==='areas'){this.closeAreas();this.render();return;}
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
        else if(action==='delete'&&this.selected){if(this.native&&!this.nativeEditable(this.selected))return;if(this.mode==='native-paint')this.mode='select';this.mark(this.selected,null);if(this.dirty.has(this.selected))this.notice(tr('Zone marked for removal. Save to apply, or Discard to undo.'));else {this.selected=null;this.notice(tr('New zone removed.'));}}
        this.render();
    }
    // The view around the room (or everything, see mapPoints). The Fit button passes size=false, so it never resizes the map.
    fitMap(all=false,size=true){
        const v=this.view=this.fitShape=fitView(this.mapPoints(all),this.rotation,this.limits);
        if(!all)this.roomShape=v;
        if(size)this.mapHeight();
        return v;
    }
    // On a phone the map gets as tall as the fitted room needs, up to 56% of the screen, so its spare height is not an empty
    // band above the room. It is set when the map is first fitted or turned, and again when the map gets a new width (Home
    // Assistant often fits it before the card is on screen), but only while the view is still a fitted one: zoom and pan never
    // make it jump. Fit keeps the height, so the button stays under the finger and the view fits inside it (R1).
    mapHeight(){
        const v=this.roomShape,wrap=this.shadowRoot?.querySelector?.('.map-wrap'),w=this.svg?.getBoundingClientRect?.().width;
        if(!v||this.view!==this.fitShape||!wrap?.style||!(w>0)||!this.narrow())return;
        wrap.style.setProperty('--map-h',`${Math.round(clamp(w*v.height/v.width+(this.limits===CEILING_LIMITS?0:RULER_PAD)+MAP_TOP,300,.56*(globalThis.innerHeight||0)))}px`);
    }
    // Everything worth showing, in map coordinates. Outside-room cells are not part of the room, so they don't widen the view.
    // Ignore spots and doorways around a room can reach far past it, so they only count up to 0.5 m beyond the zones,
    // the dots and the sensor (S1); all of them do when asked (the second press of Fit) or when there is nothing else.
    // The far wall counts up to 1 m past the zones, by its near edge only, so the end of the room shows (V1).
    mapPoints(all=false){
        const corners=(r,deg)=>[[r.x_min,r.y_min],[r.x_max,r.y_min],[r.x_max,r.y_max],[r.x_min,r.y_max]].map(([x,y])=>turn({x,y},deg-this.rotation));
        const core=[...Object.values(this.drafts).filter(z=>z&&z!=='unmanaged').flatMap(z=>this.native?[...maskBits(z.mask_hex)].flatMap(bit=>corners(cellOf(bit,this.gridY0),0)):corners(z,z.rotation??0)),
            ...this.pendingAreas.filter(o=>o.type!=='edge'&&o.op==='add').flatMap(o=>corners(o.rect,o.rotation??0)),
            ...(this.fresh()?this.targets():[]).map(t=>turn(t,-this.rotation))];
        const cells=['interference','entry_exit'].flatMap(t=>[...this.draftBits(t)].map(bit=>corners(cellOf(bit,this.gridY0),0)));
        if(all||!core.length)return [...core,...cells.flat()];
        const xs=core.map(p=>p.x),ys=core.map(p=>p.y),near={x_min:Math.min(...xs,0)-50,x_max:Math.max(...xs,0)+50,y_min:Math.min(...ys,0)-50,y_max:Math.max(...ys,0)+50};
        const touches=c=>Math.max(...c.map(p=>p.x))>near.x_min&&Math.min(...c.map(p=>p.x))<near.x_max&&Math.max(...c.map(p=>p.y))>near.y_min&&Math.min(...c.map(p=>p.y))<near.y_max;
        const top=Math.max(...ys,0),left=Math.min(...xs,0),right=Math.max(...xs,0);
        const wall=cells.filter(c=>Math.max(...c.map(p=>p.x))>left&&Math.min(...c.map(p=>p.x))<right).map(c=>Math.min(...c.map(p=>p.y))).filter(y=>y>=top&&y<top+100);
        return [...core,...cells.filter(touches).flat().map(p=>({x:clamp(p.x,near.x_min,near.x_max),y:clamp(p.y,near.y_min,near.y_max)})),...wall.length?[{x:0,y:Math.min(...wall)}]:[]];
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
    // Painted shapes and cleared types wait for Save; only Discard drops them (F2).
    areaEditsNote(){const n=this.pendingAreas.length+this.pendingClears.size;return n?trn(n,'{n} unsaved area edit. Save to apply, or Discard to drop it.','{n} unsaved area edits. Save to apply, or Discard to drop them.'):'';}
    // Every way out of the area tool (Done, Esc, a zone row) keeps the edits.
    closeAreas(){if(this.mode!=='areas')return;this.mode='select';this.notice(this.areaEditsNote()||tr('Areas closed.'));}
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
        // The map's focus ring is for keyboard use only, not after a click.
        this.svg.classList.add('by-pointer');this.pointerAt=Date.now();
        // A click on the map closes the map key and the phone's extra buttons.
        if(this.legendOpen||this.moreOpen){this.legendOpen=false;this.moreOpen=false;this.renderButtons();}
        const touch=event.pointerType==='touch';
        // A pen works the map like a mouse, so the page must not scroll under it; from its next stroke on it doesn't.
        this.usePen(event.pointerType==='pen');
        // A second finger pinches, also during a save: the view is not an edit.
        if(touch&&this.touchDown(event))return;
        // A second finger (or a palm) must not take over a drag that is already running.
        if(this.saving||event.button>0||(this.drag&&this.drag.pointer!==event.pointerId))return;
        const p=this.point(event),handle=event.target.closest('[data-handle]'),zone=event.target.closest('[data-map-zone]'),dot=event.target.closest('[data-target]');
        const from={clientStart:{x:event.clientX,y:event.clientY},moved:false,pointer:event.pointerId,touch:event.pointerType==='touch',at:Date.now()};
        // A setting that moves the whole map is being confirmed: the map can be looked at, not drawn on or edited.
        if(this.mapMoving()&&(this.mode!=='select'||zone&&!dot&&!touch)){event.preventDefault();this.notice(tr('Wait a moment: the sensor is still confirming how it is mounted.'),'error');return;}
        if(this.native&&(this.mode==='draw'||this.mode==='native-paint')){
            const id=this.mode==='draw'?this.freeId():this.selected;if(id===null||!this.nativeEditable(id))return;
            this.drag={kind:'native-paint',id,start:p,original:clone(this.drafts[id]),prevSelected:this.selected,tool:this.mode==='draw'?'add':this.nativeTool,...from};this.selected=id;
        }else if(this.mode==='draw'){
            const id=this.freeId();if(id===null)return;this.drag={kind:'draw',id,start:p,original:clone(this.drafts[id]),prevSelected:this.selected,...from};this.selected=id;
        }else if(this.mode==='areas'){
            const hit=event.target.closest('[data-pending]');
            this.drag={kind:'area-draw',start:p,rect:null,hit:hit?Number(hit.dataset.pending):null,...from};
        }else if(touch&&(dot||zone&&(this.native||Number(zone.dataset.mapZone)!==this.selected)||!zone)){
            // One finger scrolls the page past the map (F5). What it lands on is picked only once it lifts without moving: a
            // dot, a zone (a zone that is selected already can be dragged), or nothing, which drops the selection.
            this.drag={kind:'tap',target:dot?Number(dot.dataset.target):null,zone:!dot&&zone?Number(zone.dataset.mapZone):null,...from};
            this.svg.setPointerCapture?.(event.pointerId);return;
        }else if(dot){
            event.preventDefault();this.svg.focus({preventScroll:true});this.pickTarget(Number(dot.dataset.target));return;
        }else if(zone&&this.native){
            event.preventDefault();this.svg.focus({preventScroll:true});this.selected=Number(zone.dataset.mapZone);this.target=null;this.panel='zones';this.render();return;
        }else if(zone){
            const id=Number(zone.dataset.mapZone);this.selected=id;this.target=null;if(this.panel==='settings'){this.panel='zones';this.renderButtons();}this.drag={kind:handle?'resize':'move',corner:handle?.dataset.handle,id,start:p,original:clone(this.drafts[id]),turn:this.rotation-(this.drafts[id].rotation??0),...from};
        }else {
            this.drag={kind:'pan',startView:{...this.view},scale:this.svg.getScreenCTM()?.a||1,...from};
            this.svg.classList.add('panning');
        }
        event.preventDefault();this.svg.focus({preventScroll:true});this.svg.setPointerCapture(event.pointerId);this.renderList();this.renderInspector();this.renderMap();
    }
    usePen(pen){if(pen!==Boolean(this.penUsed)){this.penUsed=pen;this.svg.classList.toggle('scrolls',this.mode==='select'&&!pen);}}
    pickTarget(id){const t=this.targets().find(t=>t.id===id);this.target=id;this.targetAt=t?{x:t.x,y:t.y}:null;this.selected=null;this.panel='zones';this.render();}
    // Fingers on the map, so two of them can pinch to zoom and pan. Returns true when this finger is not a drag of its own.
    touchDown(event){
        // A new touch: fingers whose end was never seen are forgotten.
        if(event.isPrimary||!this.touches)this.touches=new Map();
        this.touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
        if(this.touches.size<2)return false;
        if(this.pinch||this.touches.size>2)return true;
        // A palm next to a finger that is already drawing or moving something does not take over (test R). A second finger
        // that lands soon after the first is a pinch, even if the first one slid a little: its move is undone.
        const d=this.drag;if(d&&d.moved&&d.kind!=='tap'&&!(d.touch&&['move','resize','pan'].includes(d.kind)&&Date.now()-d.at<300))return true;
        if(d)this.dropDrag(d);
        const [a,b]=[...this.touches.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
        this.pinch={ids:[...this.touches.keys()],dist:Math.max(Math.hypot(a.x-b.x,a.y-b.y),1),view:{...this.view},at:this.point({clientX:mid.x,clientY:mid.y})};
        for(const id of this.pinch.ids)try{this.svg.setPointerCapture(id);}catch{/* that finger is already gone */}
        return true;
    }
    // Two fingers: the map grows or shrinks with the gap between them, and the spot between them follows them.
    pinchMove(){
        const p=this.pinch,[a,b]=p.ids.map(id=>this.touches.get(id));if(!a||!b)return;
        const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2},box=rangeBox(this.rotation,this.limits);
        this.view=zoomView(p.view,p.dist/Math.max(Math.hypot(a.x-b.x,a.y-b.y),1),p.at,box);this.setViewBox();
        const m=this.svg.getScreenCTM(),v=this.view;
        if(m?.a&&m?.d){const sx=m.a*p.at.x+m.e,sy=-m.d*p.at.y+m.f;this.view={...v,x:clamp(v.x+(sx-mid.x)/m.a,box.x_min,box.x_max-v.width),y:clamp(v.y+(mid.y-sy)/m.d,box.y_min,box.y_max-v.height)};}
        this.renderMap();this.renderLive();
    }
    // A drag the first finger had started is dropped when a second one comes to pinch: nothing it did stays.
    dropDrag(d){
        this.drag=null;this.svg.classList.remove('panning');
        if(['draw','move','resize','native-paint'].includes(d.kind)&&JSON.stringify(this.drafts[d.id])!==JSON.stringify(d.original))this.mark(d.id,d.original);
        if(['draw','native-paint'].includes(d.kind))this.selected=d.prevSelected;
        if(d.kind!=='tap')this.render();
    }
    // The browser scrolls the page when one finger moves over the map (touch-action: pan-y), but not while a finger works the
    // map: on the selected zone, with two fingers, or with a pen. SVG shapes don't take touch-action in Chromium, so those
    // touches are held here. The pointer events come first, so this.drag and this.pinch already say what the touch does.
    // Once a move is held, the browser leaves the rest of that touch alone, so the finger left after a pinch scrolls nothing.
    holdTouch(event){if(event.cancelable&&(this.pinch||(this.drag&&this.drag.kind!=='tap')))event.preventDefault();}
    pointerMove(event){
        if(this.touches?.has(event.pointerId))this.touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
        if(this.pinch){if(this.pinch.ids.includes(event.pointerId))this.pinchMove();return;}
        if(!this.drag||event.pointerId!==this.drag.pointer)return;
        // How far the pointer went on screen (a drag made without a start on screen has no threshold).
        const d=this.drag,far=d.clientStart?Math.abs(event.clientX-d.clientStart.x)+Math.abs(event.clientY-d.clientStart.y):Infinity;
        if(d.kind==='tap'){if(far>TAP_PX)d.moved=true;return;}
        if(far>DRAG_PX)d.moved=true;
        // A click that wobbles a little selects a zone without moving it (F10).
        if(['move','resize'].includes(d.kind)&&!d.moved)return;
        if(d.kind==='pan'){
            const dx=(event.clientX-d.clientStart.x)/d.scale,dy=(event.clientY-d.clientStart.y)/d.scale;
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
            if(bits.size)this.mark(d.id,{name:defaultName(d.id),...original,mask_hex:maskHex(bits)}); // a bed stays a bed
            else this.mark(d.id,d.original);
            d.empty=Boolean(original)&&!bits.size;
            this.renderMap();this.renderButtons();return;
        }
        if(d.kind==='area-draw'){
            d.rect=d.moved?this.areaRect(rectangleFromPoints(d.start,p,50,rangeBox(this.rotation,this.limits))):null;
            this.renderAreas();return;
        }
        if(d.kind==='draw'){
            // A new zone keeps the map's turn, so it stays square with the room.
            const r=rectangleFromPoints(d.start,p,this.snap,rangeBox(this.rotation,this.limits));
            z=r.x_max-r.x_min<10||r.y_max-r.y_min<10?d.original:{name:defaultName(d.id),...r,absence_timeout:3,...(this.rotation?{rotation:this.rotation}:{})};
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
        this.touches?.delete(event.pointerId);
        if(this.pinch?.ids.includes(event.pointerId)){
            // The other finger does nothing more until it lifts too.
            this.pinch=null;if(this.svg.hasPointerCapture(event.pointerId))this.svg.releasePointerCapture(event.pointerId);
            if(this.builtIn!==language)this.build();return;
        }
        if(!this.drag||event.pointerId!==this.drag.pointer)return;
        const d=this.drag;this.drag=null;this.svg.classList.remove('panning');
        if(this.svg.hasPointerCapture(event.pointerId))this.svg.releasePointerCapture(event.pointerId);
        if(this.builtIn!==language)this.build(); // the language changed during the drag
        // A finger lifted where it landed picks what it landed on, as a click does. One that scrolled the page picks nothing.
        if(d.kind==='tap'){
            if(cancel||d.moved)return;
            this.svg.focus({preventScroll:true});
            if(d.target!==null)this.pickTarget(d.target);
            else if(d.zone!==null){this.selected=d.zone;this.target=null;this.panel='zones';this.render();}
            else if(this.selected!==null||this.target!==null){this.selected=null;this.target=null;this.render();}
            return;
        }
        if(d.kind==='pan'){if(!d.moved&&(this.selected!==null||this.target!==null)){this.selected=null;this.target=null;this.render();}return;}
        if(d.kind==='area-draw'){
            if(!cancel&&d.rect)this.pendingAreas.push({type:this.areaType,op:this.areaTool,rect:d.rect,...(this.rotation?{rotation:this.rotation}:{})});
            else if(!cancel&&!d.moved&&d.hit!==null)this.pendingAreas.splice(d.hit,1);
            else {this.render();return;}
            this.notice(this.areaEditsNote()||tr('No unsaved area edits.'));
            this.render();return;
        }
        // A cancelled drag goes back to where it began; one that never moved changed nothing, so it says nothing either.
        if(cancel&&JSON.stringify(this.drafts[d.id])!==JSON.stringify(d.original))this.mark(d.id,d.original);
        if(d.kind==='native-paint'){if(d.empty&&!cancel)this.notice(tr('Use Delete zone to remove all its cells.'));if(!this.drafts[d.id]||this.drafts[d.id]==='unmanaged')this.selected=d.prevSelected;if(this.mode!=='native-paint')this.mode='select';this.render();return;} // Paint and Erase stay on, as in Areas (F14)
        if(d.kind==='draw'&&!this.drafts[d.id]){this.selected=d.prevSelected;this.render();return;}
        this.mode='select';this.render();
    }
    // Zoom keeping world point p (default: view centre) at the same place on screen.
    zoomAt(factor,p){this.view=zoomView(this.view,factor,p,rangeBox(this.rotation,this.limits));}
    // The zoom follows how far the wheel turned: one notch of a mouse wheel (100 px) is x1.15, while a touchpad's flick or
    // pinch, many small steps, zooms smoothly instead of jumping to the limit. Lines and pages count as pixels.
    wheel(event){
        event.preventDefault();
        const dy=event.deltaMode===1?event.deltaY*33:event.deltaMode===2?event.deltaY*400:event.deltaY;
        this.zoomAt(Math.exp(clamp(dy,-300,300)*0.0014),this.point(event));
        this.renderMap();this.renderLive();
    }
    // outside: the key reached the page, not the card, but the card was used last and nothing has the focus (F3).
    keyDown(event,outside=false){
        if(event.target===this.svg)this.svg.classList?.remove('by-pointer');
        if(this.saving)return;
        // Esc in a field (Settings, zone details) belongs to that field: it must not throw unsaved edits away.
        const field=!outside&&event.target?.closest?.('input,select,textarea');
        if(event.key==='Escape'&&field)return;
        if(event.key==='Escape'){
            const d=this.drag;
            if(d){
                this.drag=null;this.svg.classList.remove('panning');
                if(['draw','move','resize','native-paint'].includes(d.kind))this.mark(d.id,d.original);
                if(d.kind==='draw')this.selected=d.prevSelected;
                if(this.builtIn!==language)this.build();else this.render();return; // build() draws it all
            }
            // An open map key or ⋯ menu closes first.
            if(this.legendOpen||this.moreOpen){this.legendOpen=false;this.moreOpen=false;this.renderButtons();return;}
            if(this.mode==='areas'){this.closeAreas();this.render();return;}
            // With no tool on, Esc closes Settings (from inside it, the keyboard goes back to its button), or else lets go of
            // the picked zone. Neither throws an edit away.
            if(this.mode==='select'&&this.target===null){
                if(this.panel==='settings'){
                    const back=outside||this.shadowRoot.querySelector('#settings')?.contains(event.target);
                    this.panel='zones';this.render();if(back)this.shadowRoot.querySelector('header [data-action="settings"]')?.focus({preventScroll:true});return;
                }
                this.selected=null;
            }
            this.mode='select';this.target=null;this.render();return;
        }
        // The other keys work the selected zone.
        // Only on the map itself, or on the selected zone's own row in the list; never with Ctrl, Alt or Meta held, which
        // belong to the browser (Alt+Left is Back, Ctrl+Backspace deletes a word).
        const map=event.target===this.svg,row=event.target?.closest?.('.zone-row');
        if(event.altKey||event.ctrlKey||event.metaKey)return;
        if(!map&&!(row&&Number(row.dataset.zone)===this.selected))return;
        // Delete and Backspace do what the Delete zone button does, while it is there to press (F22). Save still applies it.
        // Only from inside the card: a key pressed elsewhere on the page never removes a zone.
        if(event.key==='Delete'||event.key==='Backspace'){
            if(outside)return;
            const button=this.shadowRoot.querySelector('#inspector [data-action="delete"]');
            if(this.drag||!button||button.disabled||!button.getClientRects().length)return;
            event.preventDefault();this.action('delete',button);return;
        }
        const z=this.drafts[this.selected];if(this.native||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)||this.mapMoving())return;
        // The card opens with nothing selected: the first arrow on the map picks the first zone, the next ones move it.
        if(!z){const first=[1,2,3,4,5,6,7,8].find(id=>this.drafts[id]);if(map&&first&&this.mode==='select'){event.preventDefault();this.selected=first;this.target=null;this.render();}return;}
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
    // Map units per screen pixel: labels, handles and dots keep one size on screen at any zoom and card size.
    px(){const a=this.svg?.getScreenCTM?.()?.a;return a>0&&Number.isFinite(a)?1/a:this.view.width/700;}
    setViewBox(){
        const v=this.view,l=this.limits,size=this.svgSize;
        // On a wall a strip below the range is left for the ruler, so it never sits on a zone at the sensor, and on any map a
        // strip at the top for the buttons that float over it, so they never hide the far wall. Both are screen pixels.
        const bottom=l===CEILING_LIMITS?0:RULER_PAD,s=size?.w>0&&size?.h>MAP_TOP+bottom?Math.min(size.w/v.width,(size.h-bottom-MAP_TOP)/v.height):0;
        const pad=s?bottom/s:0,padTop=s?MAP_TOP/s:0;
        this.svg.setAttribute('viewBox',`${v.x} ${-v.y-v.height-padTop} ${v.width} ${v.height+pad+padTop}`);
    }
    // Zoom in and Zoom out turn off at their limits, and on again once the view moves away from them (F8). The keyboard
    // moves on to the other one rather than to nowhere.
    renderZoom(){
        const root=this.shadowRoot,box=rangeBox(this.rotation,this.limits),buttons=[['zoom-in',.8],['zoom-out',1.25]].map(([action,factor])=>[root.querySelector(`[data-action="${action}"]`),!canZoom(this.view,factor,box)]);
        for(const [i,[button,off]] of buttons.entries()){
            if(!button||button.disabled===off)continue;
            const had=root.activeElement===button;button.disabled=off;
            if(off&&had&&!buttons[1-i][1])buttons[1-i][0]?.focus({preventScroll:true});
        }
    }
    renderMap(){
        if(!this.mounted)return;
        const l=this.limits;this.setViewBox();this.renderZoom();
        // One finger scrolls the page while you look; drawing, painting and a pen keep it on the map (F5).
        this.svg.classList.toggle('scrolls',this.mode==='select'&&!this.penUsed);
        this.svg.classList.toggle('draw',this.mode==='draw');this.svg.classList.toggle('areas',this.mode==='areas'||this.mode==='native-paint');this.svg.classList.toggle('area-edit',this.mode==='areas');
        const k=this.k=this.px();
        // The map is drawn square to the room: things in the sensor's own frame are turned onto it (SVG rotate(a) turns by -a).
        for(const sel of ['#sensor-frame','#range'])this.shadowRoot.querySelector(sel).setAttribute('transform',`rotate(${this.rotation})`);
        for(const sel of ['#range','#range-local']){const r=this.shadowRoot.querySelector(sel);r.setAttribute('x',l.x_min);r.setAttribute('y',-l.y_max);r.setAttribute('width',l.x_max-l.x_min);r.setAttribute('height',l.y_max-l.y_min);}
        // The edge of what the sensor sees. On a wall the strip behind it is no real edge, so that side stays open.
        this.shadowRoot.querySelector('#range-outline').setAttribute('d',l===CEILING_LIMITS?`M${l.x_min} ${-l.y_min}V${-l.y_max}H${l.x_max}V${-l.y_min}Z`:`M${l.x_min} ${-l.y_min}V${-l.y_max}H${l.x_max}V${-l.y_min}`);
        // On a wall the spare room of a tall or wide card goes to the far side of the room, so the sensor sits at the bottom.
        this.svg.setAttribute('preserveAspectRatio',l===CEILING_LIMITS?'xMidYMid meet':'xMidYMax meet');
        this.shadowRoot.querySelector('#view-cone').setAttribute('visibility',l===CEILING_LIMITS?'hidden':'visible');
        const someSelected=this.selected&&this.drafts[this.selected]&&this.drafts[this.selected]!=='unmanaged';
        let shapes='',labels='';
        for(const [id,z] of Object.entries(this.drafts)){
            if(!z||z==='unmanaged')continue;
            const n=Number(id),c=COLORS[n-1],dirty=this.dirty.has(n),selected=n===this.selected;
            const occupied=!dirty&&this.zoneLive(id)&&this.state('binary_sensor',this.zoneKey(n,'occupancy'))==='on',count=occupied?Number(this.state('sensor',this.zoneKey(n,'count'))):0;
            const cls=`zone${occupied?' occ':''}${selected?' sel':''}${selected&&!this.native?' grab':''}${dirty?' dirty':''}${someSelected&&!selected?' dim':''}`;
            let anchor,width,height,by;
            if(this.native){
                const bits=maskBits(z.mask_hex)??new Set();
                const cells=[...bits].map(bit=>{const r=cellOf(bit,this.gridY0);return `<rect class="cell" x="${r.x_min}" y="${-r.y_max}" width="50" height="50"/>`;}).join('');
                const outline=outlinePath(bits,this.gridY0),glow=selected||occupied?`<path class="zone-glow${selected?' sel-glow':''}" d="${outline}" vector-effect="non-scaling-stroke"/>`:'';
                shapes+=`<g class="${cls} native" style="--zc:${c}" data-map-zone="${id}" transform="rotate(${this.rotation})">${glow}<path class="cell-fill" d="${cellsPath(bits,this.gridY0)}"/><path class="cell-outline" d="${outline}" vector-effect="non-scaling-stroke"/>${cells}</g>`;
                // The label goes on the top row's leftmost cell.
                const top=[...bits].map(bit=>cellOf(bit,this.gridY0)).sort((a,b)=>b.y_max-a.y_max||a.x_min-b.x_min)[0];
                if(!top)continue;
                anchor={x:top.x_min,y:-top.y_max};width=50*[...bits].filter(bit=>cellOf(bit,this.gridY0).y_max===top.y_max).length;by=this.rotation;
                height=top.y_max-Math.min(...[...bits].map(bit=>cellOf(bit,this.gridY0).y_min));
            }else{
                const w=z.x_max-z.x_min,h=z.y_max-z.y_min;by=this.rotation-(z.rotation??0);
                const side=Math.min(w,h)/k,corner=(x,y,name)=>{const hit=Math.min(this.coarse?44:28,Math.max(12,side/3))*k,dot=5.5*k;return `<g class="handle" data-handle="${name}"><rect class="handle-hit" x="${x-hit/2}" y="${y-hit/2}" width="${hit}" height="${hit}"/><circle class="handle-dot" cx="${x}" cy="${y}" r="${dot}" vector-effect="non-scaling-stroke"/></g>`;};
                // Corners resize only in the select tool; while drawing, a drag there draws a new zone.
                const handles=selected&&this.mode==='select'?[[z.x_min,-z.y_max,'nw'],[z.x_max,-z.y_max,'ne'],[z.x_min,-z.y_min,'sw'],[z.x_max,-z.y_min,'se']].map(([x,y,name])=>corner(x,y,name)).join(''):'';
                shapes+=`<g class="${cls}" style="--zc:${c}" data-map-zone="${id}"${by?` transform="rotate(${by})"`:''}>${occupied?`<rect class="zone-glow" x="${z.x_min}" y="${-z.y_max}" width="${w}" height="${h}" rx="${4*k}" vector-effect="non-scaling-stroke"/>`:''}<rect class="zone-shape" x="${z.x_min}" y="${-z.y_max}" width="${w}" height="${h}" rx="${4*k}" vector-effect="non-scaling-stroke"/>${handles}</g>`;
                anchor={x:z.x_min,y:-z.y_max};width=w;height=h;
            }
            labels+=this.zoneLabel(id,z,cls,c,anchor,width,height,by,count,dirty,selected,k);
        }
        setHtml(this.shadowRoot.querySelector('#zones'),shapes+labels);
        const ring=14*k,wedge=`M 0 ${-7*k} L ${-9*k} ${-25*k} A ${27*k} ${27*k} 0 0 1 ${9*k} ${-25*k} Z`;
        setHtml(this.shadowRoot.querySelector('#sensor'),`<g class="sensor"><title>FP400</title><circle class="sensor-halo" cx="0" cy="0" r="${ring}"/><path class="sensor-wedge" d="${wedge}" transform="rotate(${this.rotation})"/><circle class="sensor-body" cx="0" cy="0" r="${5.5*k}" vector-effect="non-scaling-stroke"/><text class="sensor-name" x="${18*k}" y="${4*k}" font-size="${10*k}" letter-spacing="${.8*k}">FP400</text></g>`);
        this.renderAreas();
        this.renderRulers();
    }
    // A zone's name on the map: a tag at its top-left corner, solid when someone is in it, with size and state when it matters.
    zoneLabel(id,z,cls,c,anchor,width,height,by,count,dirty,selected,k){
        // A zone turned a quarter or half way round: its corner on the top left of the screen is another one now, and a
        // quarter turn swaps its width and height on screen.
        const square=by%90===0&&by%360!==0,box=[[0,0],[width,0],[width,height],[0,height]].map(([dx,dy])=>{const a=by*Math.PI/180,x=anchor.x+dx,y=anchor.y+dy;return {x:x*Math.cos(a)-y*Math.sin(a),y:x*Math.sin(a)+y*Math.cos(a)};});
        if(square&&by%180!==0)[width,height]=[height,width];
        const h=22*k,pad=8*k,font=12.5*k,occupied=cls.includes(' occ'),icon=occupied?16*k:0;
        const tail=count>1?String(count):'',tailW=tail?this.measure(tail,12,700)*k+5*k:0;
        // A tiny zone gets no name (its colour and the list say which it is), only the person tag while someone is in it.
        // A narrow one lets its tag reach past its edge rather than cut the name to a letter or two (S2).
        const tiny=width/k<40;if(tiny&&!occupied)return '';
        const room=Math.max(140,width/k-12)*k-2*pad-icon-tailW;
        let name=tiny?'':z.name||defaultName(id);
        if(this.measure(name)*k>room){while(name.length>1&&this.measure(`${name}…`)*k>room)name=name.slice(0,-1);name=`${name.trimEnd()}…`;}
        const w=name?this.measure(name)*k+2*pad+icon+tailW:2*pad+icon+tailW-4*k;
        // A turned zone gets its tag on the turned corner, still upright: inside the zone on the top left when it is turned
        // by quarters, else at its own top-left corner.
        let x=anchor.x+6*k,y=anchor.y+6*k;
        if(square){x=Math.min(...box.map(p=>p.x))+6*k;y=Math.min(...box.map(p=>p.y))+6*k;}
        else if(by){x=box[0].x+4*k;y=box[0].y+4*k;}
        const r=6*k,pill=`M${x+r} ${y}H${x+w-r}A${r} ${r} 0 0 1 ${x+w} ${y+r}V${y+h-r}A${r} ${r} 0 0 1 ${x+w-r} ${y+h}H${x+r}A${r} ${r} 0 0 1 ${x} ${y+h-r}V${y+r}A${r} ${r} 0 0 1 ${x+r} ${y}Z`;
        const person=occupied?`<g transform="translate(${x+pad-2*k} ${y+4*k}) scale(${14*k/24})"><path class="pill-icon" d="M12 3.8a3.6 3.6 0 1 1 0 7.2a3.6 3.6 0 1 1 0-7.2M5 20.5v-.6a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v.6"/></g>`:'';
        // Size and 'unsaved' only where they fit inside the zone, under its tag; the side panel always has them.
        let meta=[...(selected&&!this.native?[`${((z.x_max-z.x_min)/100).toFixed(1)} × ${((z.y_max-z.y_min)/100).toFixed(1)} m`]:[]),...(dirty?[tr('unsaved')]:[])].join(' · ');
        if(meta&&(this.measure(meta,11,500)+14>width/k||height/k<h/k+30))meta='';
        return `<g class="${cls} zone-label" style="--zc:${c}" data-map-zone="${id}"><path class="pill" d="${pill}"/>${person}<text class="pill-text" x="${x+pad+icon}" y="${y+15.5*k}" font-size="${font}">${escapeHTML(name)}</text>${tail?`<text class="pill-count" x="${x+w-pad-tailW+5*k}" y="${y+15.5*k}" font-size="${12*k}">${tail}</text>`:''}${meta?`<text class="zone-meta" x="${x+2*k}" y="${y+h+15*k}" font-size="${11*k}" stroke-width="${3*k}">${escapeHTML(meta)}</text>`:''}</g>`;
    }
    // Hatching sized in screen pixels: quiet while you look at zones, stronger while you edit areas.
    areaDefs(k){
        const editing=this.mode==='areas',u=this.uid,light=Boolean(this.shadowRoot.querySelector('ha-card')?.classList?.contains('light')),key=`${Math.round(k*50)} ${editing} ${light}`;if(key===this.patternKey)return;this.patternKey=key;
        const hatch=(id,color,angle,bg,line,gap)=>`<pattern id="${u}-${id}" width="${gap*k}" height="${gap*k}" patternUnits="userSpaceOnUse" patternTransform="rotate(${angle})"><rect width="${gap*k}" height="${gap*k}" fill="${color}" fill-opacity="${bg}"/><rect x="0" y="0" width="${1.4*k}" height="${gap*k}" fill="${color}" fill-opacity="${line}"/></pattern>`;
        setHtml(this.shadowRoot.querySelector('#dyn-defs'),
            // At rest a ring of ignore spots round a room stays a quiet texture, not the loudest thing on the map.
            hatch('interference',AREAS.interference.color,45,editing?.12:.05,editing?.7:.18,editing?6:9)+
            hatch('entry_exit',light?'#c28a00':AREAS.entry_exit.color,-45,editing?.16:.12,editing?.75:light?.6:.4,editing?6:9)+
            hatch('edge',AREAS.edge.color,45,editing?.2:0,editing?.4:0,7));
    }
    // Saved cells, plus what Save will change: new cells as drawn, cells about to go faded. Each type is one shape with
    // an outline around it; the cells themselves stay as rectangles underneath, so each one can be found and counted.
    renderAreas(){
        const k=this.k??this.px();this.areaDefs(k);
        const editing=this.mode==='areas';let fills='',cells='';
        for(const type of Object.keys(AREAS).reverse()){
            const saved=maskBits(this.areaMask(type))??new Set(),draft=this.draftBits(type);
            const fill=type==='edge'&&!editing?'':` fill="url(#${this.uid}-${type})"`;
            for(const bit of new Set([...saved,...draft])){
                const c=cellOf(bit,this.gridY0),gone=!draft.has(bit);
                cells+=gone?`<rect class="area-cell area-fill gone ${type}" data-type="${type}" x="${c.x_min}" y="${-c.y_max}" width="50" height="50"${fill}/>`
                    :`<rect class="area-cell${saved.has(bit)?'':' new'}" data-type="${type}" x="${c.x_min}" y="${-c.y_max}" width="50" height="50"/>`;
            }
            if(draft.size){
                if(type==='edge')fills+=`<path class="area-fill edge veil" d="${cellsPath(draft,this.gridY0)}"/>`;
                fills+=`<path class="area-fill ${type}" d="${cellsPath(draft,this.gridY0)}"${type==='edge'&&!editing?' fill="none"':fill}/><path class="area-outline ${type}" d="${outlinePath(draft,this.gridY0)}" vector-effect="non-scaling-stroke"/>`;
            }
        }
        setHtml(this.shadowRoot.querySelector('#areas'),fills+cells);
        const rect=(r,type,op,attrs,preview,by=0)=>`<rect ${attrs}${by?` transform="rotate(${by})"`:''} x="${r.x_min}" y="${-r.y_max}" width="${r.x_max-r.x_min}" height="${r.y_max-r.y_min}" rx="${2*k}" fill="${!preview?'transparent':op==='remove'?'var(--map-bg)':`url(#${this.uid}-${type})`}" fill-opacity="${preview?.75:1}" stroke="${op==='remove'?'currentColor':AREAS[type].color}" stroke-width="1.6" stroke-dasharray="${op==='remove'?'3 4':'6 4'}" vector-effect="non-scaling-stroke"/>`;
        let html=this.pendingAreas.map((o,i)=>rect(o.rect,o.type,o.op,`class="area-pending ${o.op}" data-pending="${i}" data-type="${o.type}"`,false,this.rotation-(o.rotation??0))).join('');
        if(this.drag?.kind==='area-draw'&&this.drag.rect)html+=rect(this.drag.rect,this.areaType,this.areaTool,`class="area-preview ${this.areaTool==='remove'?'remove':''}"`,true);
        setHtml(this.shadowRoot.querySelector('#pending-areas'),html);
    }
    // Whole metres along the bottom and left edge, inside the map, out of the way of the floating buttons.
    renderRulers(){
        // The SVG keeps its aspect ratio, so map through the real screen transform, not the viewBox.
        const m=this.svg.getScreenCTM(),r=this.svg.getBoundingClientRect();if(!m||!r.width||!r.height)return;
        const perMetre=m.a*100,step=perMetre>=40?100:perMetre>=18?200:500;
        const top=this.shadowRoot.querySelector('.map-top')?.getBoundingClientRect(),zoom=this.shadowRoot.querySelector('.map-zoom')?.getBoundingClientRect();
        const yFrom=(top&&top.height?top.bottom-r.top:0)+10,xTo=(zoom&&zoom.width?zoom.left-r.left:r.width)-18;
        const ticks=(from,to,pos,side,min,max)=>{
            let html='';
            for(let w=Math.ceil(from/step)*step;w<=to;w+=step){const p=pos(w);if(p<min||p>max)continue;html+=`<div class="tick" style="${side}:${p.toFixed(1)}px">${Math.abs(w)<1?'0':w/100}</div>`;}
            return html;
        };
        setHtml(this.shadowRoot.querySelector('#ruler-y'),ticks((m.f-r.bottom)/m.d,(m.f-r.top)/m.d,y=>m.f-m.d*y-r.top,'top',yFrom,r.height-34));
        setHtml(this.shadowRoot.querySelector('#ruler-x'),ticks((r.left-m.e)/m.a,(r.right-m.e)/m.a,x=>m.a*x+m.e-r.left,'left',34,xTo));
    }
    renderLive(){
        if(!this.mounted)return;
        const fresh=this.fresh(),targets=fresh?this.targets():[],live=this.shadowRoot.querySelector('#live');
        const help=this.liveTrackingHelp(),helpEl=this.shadowRoot.querySelector('#tracking-help');
        if(helpEl){helpEl.hidden=!help;if(help)helpEl.textContent=help;}
        const held=!fresh&&this.trackingValue('tracking_status')==='held';
        live.classList.toggle('fresh',fresh);live.classList.toggle('problem',!fresh&&!held&&!help);live.querySelector('span').textContent=help?tr('Live dots need admin or sensors'):fresh?trn(targets.length,'Live · {n} target','Live · {n} targets'):held?tr('Positions paused'):tr('Positions unavailable');
        const why=help||fresh?'':held?tr('No new positions: nobody is moving, or the sensor paused them. Zones keep their last state while the sensor still detects someone, and empty when it detects nobody.')
            :tr('No position reports from the sensor in the last 30 seconds. Check that the FP400 is online in Zigbee2MQTT. If this lasts, set Mounted on and Wall position in Settings.');
        // The reason also opens under the pill on a tap; help that needs it is already shown under the header.
        live.title=help??why;live.disabled=!why;if(!why)this.liveOpen=false;
        live.setAttribute('aria-expanded',String(Boolean(this.liveOpen)));
        const note=this.shadowRoot.querySelector('#live-note');note.hidden=!this.liveOpen;if(note.textContent!==why)note.textContent=why;
        const k=this.px(),seen=targets.find(t=>t.id===this.target);
        if(seen)this.targetAt={x:seen.x,y:seen.y};
        // A still dot is a ring, what is not a person is amber and named, and a dot that zones ignore fades. Numbers show on
        // hover and for the selected dot.
        let html=targets.map(t=>{
            const sel=t.id===this.target,v=turn(t,-this.rotation),kind=KINDS[t.type],thing=kind&&!['person','child'].includes(t.type),color=thing?'#ffb74d':'#f6fbff',still=t.moving===false;
            const about=[...(t.moving===undefined?[]:[still?tr('still'):tr('moving')]),...(kind?[tr(kind[0])]:[]),...(t.ignored?[tr('zones ignore it')]:[])];
            return `<g class="target${still?' still':''}${thing?' thing':''}${sel?' sel':''}" data-target="${t.id}"${t.ignored?' opacity=".45"':''}>${about.length?`<title>${tr('Dot {n}',{n:t.id+1})} · ${about.join(' · ')}</title>`:''}<circle class="hit" cx="${v.x}" cy="${-v.y}" r="${(this.coarse?22:16)*k}" fill="transparent"/><circle class="dot" cx="${v.x}" cy="${-v.y}" r="${6*k}" fill="${still?'#101d27':color}" stroke="${still?color:'#142731'}" stroke-width="2" vector-effect="non-scaling-stroke"/>${sel?`<circle class="sel-pulse" cx="${v.x}" cy="${-v.y}" r="${11*k}" vector-effect="non-scaling-stroke"/><circle class="sel-ring" cx="${v.x}" cy="${-v.y}" r="${11*k}" vector-effect="non-scaling-stroke"/>`:''}<text class="tlabel" x="${v.x+10*k}" y="${-v.y-9*k}" fill="${thing?color:'#fff'}" font-size="${11*k}" stroke-width="${3*k}"><tspan class="num">${t.id+1}${thing?' · ':''}</tspan>${thing?`<tspan>${tr(kind[0])}</tspan>`:''}</text></g>`;
        }).join('');
        // Positions pause while nobody moves, yet the sensor still sees someone: a dot last seen in a zone that is still held
        // occupied stays there, faded, so someone sitting still does not vanish. Nothing else: the converter empties every
        // zone once the room is empty, while its last positions stay, so they would be ghosts. They can't be picked.
        if(held&&!help&&!this.native)html+=this.targets().filter(t=>this.inOccupiedZone(t)).map(t=>{const v=turn(t,-this.rotation);return `<g class="target still held"><title>${tr('still')}</title><circle class="dot" cx="${v.x}" cy="${-v.y}" r="${6*k}" fill="#101d27" stroke="#f6fbff" stroke-width="2" vector-effect="non-scaling-stroke"/></g>`;}).join('');
        // Where the selected target was last seen, so a flickering ghost can still be dealt with.
        if(this.target!==null&&!seen&&this.targetAt){const a=turn(this.targetAt,-this.rotation);html+=`<g class="target lost"><circle cx="${a.x}" cy="${-a.y}" r="${11*k}" vector-effect="non-scaling-stroke"/><text x="${a.x+14*k}" y="${-a.y-10*k}" font-size="${11*k}">${this.target+1}</text></g>`;}
        setHtml(this.shadowRoot.querySelector('#targets'),html);
        // Zones that never arrive must not look deleted: after a while, say why they are missing. Offline is clear at once.
        if(!this.firstFit&&this.startedAt&&(Date.now()-this.startedAt>this.loadingGrace||this.offline())){
            const problem=this.deviceNote??this.loadingProblem();
            if(problem!==this.lastProblem){this.lastProblem=problem;this.notice(problem,'error');}
        }
        // Back from offline before the usual wait is over: the offline line goes, and the card waits for the zones as usual.
        else if(!this.firstFit&&this.lastProblem&&this.wasOffline&&!this.offline()){this.lastProblem=null;this.notice(tr('Loading your saved zones…'));}
        this.wasOffline=!this.firstFit&&this.offline();
        if(!this.drag){this.renderList();if(this.target!==null&&!this.inside('#inspector'))this.renderInspector();}
    }
    loadingProblem(){
        const zones=[1,2,3,4,5,6,7,8].map(id=>this.state('text',this.zoneKey(id,'config')));
        if(this.native&&zones.every(z=>z===undefined))return tr('Enable native_zones in the FP400 device options in Zigbee2MQTT to use sensor zones.');
        if(zones.every(z=>z===undefined))return tr('Home Assistant has no zone controls for the FP400 "{device}". Check that the converter is installed and that Zigbee2MQTT has restarted (see the README).',{device:this.device});
        if(zones.some(z=>z==='unavailable'))return tr('Zigbee2MQTT or the FP400 is offline right now. Your zones are kept in Zigbee2MQTT and come back when it reconnects.');
        return tr('Zigbee2MQTT has not sent your saved zones yet. After a restart this can take a minute.');
    }
    // Zigbee2MQTT or the FP400 is down: Home Assistant has this kind's zone controls, and every one of them is unavailable.
    // Unlike zones still on their way, that needs no wait (L12).
    offline(){const zones=[1,2,3,4,5,6,7,8].map(id=>this.state('text',this.zoneKey(id,'config'))).filter(z=>z!==undefined);return zones.length>0&&zones.every(z=>z==='unavailable');}
    // Offline before the zones could be read: the card says so, shows no count and keeps its editing tools away.
    get waitingOffline(){return !this.zonesKnown&&this.offline();}
    renderList(){const list=this.shadowRoot.querySelector('#zone-list');if(list)this.keepFocus(list,()=>this.drawList(list));}
    drawList(list){
        // A translated status line can need two lines in the side panel: it always gets room for two, so a row never grows and
        // shrinks while people come and go, moving what sits under it.
        list.classList.toggle('two-line',language!=='en');
        const rows=[];
        for(let id=1;id<=8;id++){
            const z=this.drafts[id],removed=!z&&this.dirty.has(id)&&this.saved[id];if(!z&&!removed)continue;
            const dirty=this.dirty.has(id),fresh=this.zoneLive(id),on=this.state('binary_sensor',this.zoneKey(id,'occupancy'))==='on';
            const count=Number(this.state('sensor',this.zoneKey(id,'count'))),activity=this.native?null:this.state('sensor',`software_zone_${id}_activity`);
            const people=count>0?` · ${trn(count,'{n} person','{n} people')}${['moving','still'].includes(activity)?`, ${tr(activity)}`:''}`:'';
            const status=this.native?this.nativeStatus(id):null;
            rows.push({id,name:z==='unmanaged'||removed==='unmanaged'?defaultName(id):(z||removed).name,z,dot:!dirty&&fresh&&on,count:count>1?String(count):'',status:removed?tr('Will be removed'):dirty?tr('Unsaved changes'):status==='pending'?tr('Saving…'):status==='error'?tr('Write failed'):z==='unmanaged'?`${tr('Shape unknown')}${fresh?on?` · ${tr('Occupied')}${people}`:` · ${tr('Empty')}`:''}`:!fresh?this.native?tr('Waiting for sensor'):tr('Waiting for positions'):on?`${tr('Occupied')}${people}`:tr('Empty')});
        }
        // Rows are rebuilt only when names or selection change; live status updates in place, so clicks are never lost.
        const empty=!this.zonesKnown?this.lastProblem?`<div class="empty problem">${escapeHTML(this.lastProblem)}</div>`:`<div class="skeleton"></div><div class="skeleton"></div><p class="small-note">${tr('Loading your saved zones…')}</p>`
            :`<div class="empty">${tr('Your room is a blank canvas.<br>Choose <b>Draw zone</b> to add your first area.')}</div>`;
        setHtml(list,rows.map(r=>`<button class="zone-row ${r.id===this.selected?'selected':''}" style="--zone-color:${COLORS[r.id-1]}" data-zone="${r.id}" ${this.saving?'disabled':''}><span class="swatch"></span><span class="zone-info"><strong>${escapeHTML(r.name)}</strong><small></small></span><span class="occ" hidden>${icon('person',14)}<b></b></span></button>`).join('')||empty);
        for(const r of rows){
            const row=list.querySelector(`[data-zone="${r.id}"]`),small=row.querySelector('small'),occ=row.querySelector('.occ'),n=occ.querySelector('b');
            if(small.textContent!==r.status){small.textContent=r.status;small.title=r.status;}occ.hidden=!r.dot;if(n.textContent!==r.count)n.textContent=r.count;
        }
        // Until the zones are read, the count is not known: '0 / 8' would read as no zones (L12).
        this.shadowRoot.querySelector('#zone-count').textContent=this.zonesKnown?`${rows.filter(r=>r.z).length} / 8`:'– / 8';
    }
    // A form field: the label, and the unit inside the box (from "Width · m").
    field(label,input){const [text,unit]=label.split(' · ');return `<label class="field"><span class="field-label">${text}</span><span class="input-wrap">${input}${unit?`<i class="suffix">${unit}</i>`:''}</span></label>`;}
    renderInspector(){if(this.mounted){const el=this.shadowRoot.querySelector('#inspector');this.keepFocus(el,()=>this.drawInspector(el));}}
    drawInspector(el){
        this.shadowRoot.querySelector('.sidebar')?.classList?.toggle('has-target',this.target!==null&&this.mode!=='areas');
        if(this.native&&this.mode!=='areas'&&this.target===null){this.renderNativeInspector(el);return;}
        if(this.mode==='areas'){setHtml(el,this.areasPanel());return;}
        if(this.target!==null){setHtml(el,this.targetPanel());return;}
        const z=this.drafts[this.selected];
        const input=(label,key,value,type='number',extra='')=>this.field(label,`<input data-field="${key}" data-for="${this.selected}" type="${type}" value="${escapeHTML(value)}" ${extra} ${this.saving?'disabled':''}/>`);
        this.geoOpen??=!this.narrow();
        if(!z){const any=Object.values(this.drafts).some(Boolean);setHtml(el,this.selected&&this.dirty.has(this.selected)?`<div class="empty">${tr('This zone will be removed when you save.')}</div>`:`${any?`<p class="small-note">${tr('Select a zone to adjust its size, position and empty delay.')}</p>`:''}${this.areasSummary()}`);return;}
        const size=`${((z.x_max-z.x_min)/100).toFixed(1)} × ${((z.y_max-z.y_min)/100).toFixed(1)} m`;
        // Delete sits by the title, so it stays in view above the save bar (S7).
        setHtml(el,`<div class="inspector-head"><h2 class="section-title"><span class="cap">${tr('ZONE DETAILS')}</span></h2><button class="btn text danger" data-action="delete" ${this.saving?'disabled':''}>${icon('trash')}<span>${tr('Delete zone')}</span></button></div>${input(tr('Name'),'name',z.name,'text','maxlength="32"')}${input(tr('Empty delay · seconds'),'absence_timeout',z.absence_timeout,'number','min="0" max="300" step="1"')}<p class="small-note">${tr('Wait this long after a target leaves before marking the zone empty.')}</p>`+
            `<details class="geo"${this.geoOpen?' open':''}><summary>${tr('Size and position')}<span class="geo-sum">${size}</span>${icon('chevron',16)}</summary><div class="fields">${input(tr('Width · m'),'width',((z.x_max-z.x_min)/100).toFixed(2),'number','min="0.1" max="8" step="0.1"')}${input(tr('Depth · m'),'depth',((z.y_max-z.y_min)/100).toFixed(2),'number','min="0.1" max="10" step="0.1"')}${input(tr('Centre X · m'),'x',((z.x_min+z.x_max)/200).toFixed(2),'number','step="0.1"')}${input(tr('Centre Y · m'),'y',((z.y_min+z.y_max)/200).toFixed(2),'number','step="0.1"')}</div></details>`);
    }
    renderNativeInspector(el){
        const id=this.selected,z=this.drafts[id],overwrite=this.nativeOverwrite(id);
        const disabled=this.saving||!this.nativeEditable(id),off=disabled?'disabled':'',unknown=z==='unmanaged';
        const input=(label,key,value,type='number',extra='')=>this.field(label,`<input data-field="${key}" data-for="${id}" type="${type}" value="${escapeHTML(value)}" ${extra} ${off}/>`);
        const error=this.state('sensor',`native_zone_${id}_error`);
        const timeoutId=this.entity('number',`zone_${id}_absence_timeout`),timeout=this._hass?.states?.[timeoutId],ready=this.nativeTimeoutReady(id);
        // Bed zones need converter 0.7+ (older ones drop the type, so Save would never be confirmed); people_only came with it.
        const timeoutField=`${this.field(tr('Empty delay · seconds'),`<input data-setting="${timeoutId}" data-native-timeout="${id}" type="number" min="0" max="${timeout?.attributes?.max??300}" step="1" value="${ready?escapeHTML(timeout.state):''}" ${ready&&!this.busy[timeoutId]?'':'disabled'}/>`)}<p class="small-note">${ready?tr('Applies immediately to this sensor zone.'):tr('Available after this zone is saved and the sensor is ready.')}</p>`;
        const tool=(name,label,glyph,ok)=>`<button class="btn${this.mode==='native-paint'&&this.nativeTool===name?' active':''}" data-action="native-paint" data-tool="${name}" ${ok}>${icon(glyph)}<span>${label}</span></button>`;
        // The overwrite confirmation comes before the buttons it unlocks (S5); Delete sits by the title (S7).
        const confirm=overwrite?`<label class="confirm"><input type="checkbox" data-overwrite="${id}" ${this.overwriteNative.has(id)?'checked':''} ${this.saving?'disabled':''}/><span>${tr('I confirm writing or deleting sensor zone {id}.',{id})}</span></label>`:'';
        const del=z?`<button class="btn text danger" data-action="delete" ${off}>${icon('trash')}<span>${tr('Delete zone')}</span></button>`:'';
        setHtml(el,(id?`<div class="inspector-head"><h2 class="section-title"><span class="cap">${tr('SENSOR ZONE')}</span></h2>${del}</div>`:'')+
            (z?`${unknown?`<p class="small-note">${tr('The sensor geometry for this slot is not confirmed. Paint a replacement only if you intend to write this slot.')}</p>`:`${input(tr('Name'),'name',z.name,'text','maxlength="32"')}${this.state('switch','people_only')===undefined?'':`<div class="toggle-row"><label class="toggle-label"><span>${icon('bed')}${tr('Bed zone')}</span><input type="checkbox" role="switch" data-field="bed" data-for="${id}" ${z.type==='bed'?'checked':''} ${off}/></label><span class="small-note">${tr('Newer sensor firmware (0062 and later) watches a bed more closely for someone asleep.')}</span></div>`}${timeoutField}<p class="small-note">${trn(maskBits(z.mask_hex).size,'{n} cell · 0.5 m grid.','{n} cells · 0.5 m grid.')}</p>`}${confirm}<div class="segmented">${tool('add',tr('Paint'),'brush',off)}${tool('remove',tr('Erase'),'eraser',unknown?'disabled':off)}</div>`
            :`<p class="small-note">${id&&this.dirty.has(id)?tr('This zone will be removed when you save.'):tr('Draw a sensor zone, or select one to paint or erase 0.5 m cells. Software zones stay separate.')}</p>${confirm}`)+
            (this.nativeStatus(id)==='error'&&error?`<p class="error-note">${escapeHTML(error)}</p>`:'')+(z?'':this.areasSummary()));
    }
    areasPanel(){
        const types=Object.entries(AREAS).map(([type,a])=>{
            const ready=this.areaReady(type),saved=maskBits(this.areaMask(type)),draft=this.draftBits(type);
            const changed=saved&&(draft.size!==saved.size||[...draft].some(b=>!saved.has(b)));
            const status=ready?`${trn(draft.size,'{n} cell','{n} cells')}${changed?` · ${tr('unsaved')}`:''}`:this.available('text',`${type}_zone_add`)&&!this.needsNewerGrid()?tr('Waiting for the sensor'):tr('Needs the newer converter');
            return `<button class="area-type${type===this.areaType?' selected':''}" data-action="area-type" data-type="${type}" style="--area-color:${a.color}" ${ready&&!this.saving?'':'disabled'}><span class="swatch"></span><span class="zone-info"><strong>${tr(a.label)}</strong><small>${status}</small></span></button>`;
        }).join('');
        const a=AREAS[this.areaType],clearing=this.pendingClears.has(this.areaType),cells=maskBits(this.areaMask(this.areaType))?.size??0,canErase=this.available('text',`${this.areaType}_zone_remove`);
        const tool=(name,label,glyph,ok=true)=>`<button class="btn${this.areaTool===name?' active':''}" data-action="area-tool" data-tool="${name}" ${ok&&!this.saving?'':'disabled'}>${icon(glyph)}<span>${label}</span></button>`;
        return `<h2 class="section-title"><span class="cap">${tr('AREAS')}</span></h2><div class="area-types">${types}</div><p class="small-note area-hint">${tr(a.hint)}</p><div class="segmented">${tool('add',tr('Paint'),'brush')}${tool('remove',tr('Erase'),'eraser',canErase)}</div><p class="small-note">${tr('Drag on the map in 0.5 m cells. Click a dashed shape to undo it. Nothing changes until you save.')}</p><button class="btn text danger" data-action="clear-area" ${this.saving||(!cells&&!clearing)?'disabled':''}>${clearing?icon('refresh'):icon('trash')}<span>${clearing?tr('Undo clear'):tr('Clear all {area} cells',{area:tr(a.name)})}</span></button>`;
    }
    areasSummary(){
        if(!Object.keys(AREAS).some(t=>this.areaReady(t)))return '';
        const chips=Object.entries(AREAS).map(([type,a])=>{const n=this.draftBits(type).size;return n?`<span class="area-chip" style="--area-color:${a.color}"><i></i>${tr(a.label)} · ${n}</span>`:'';}).join('');
        return `<div class="area-panel"><h2 class="section-title"><span class="cap">${tr('AREAS')}</span></h2>${chips?`<div class="area-chips">${chips}</div>`:''}<p class="small-note">${chips?'':`${tr('None yet.')} `}${tr('Use <b>Areas</b> to mark fake-target spots, doorways and space outside the room.')}</p></div>`;
    }
    targetPanel(){
        const id=this.target,seen=this.fresh()?this.targets().find(t=>t.id===id):undefined,off=this.saving?'disabled':'';
        // What the sensor knows about the dot (converter 0.7+), in plain words.
        const about=seen?[seen.moving===undefined?'':seen.moving?tr('Moving right now.'):tr('Still right now.'),KINDS[seen.type]?.[1]?tr(KINDS[seen.type][1]):'',seen.ignored?tr('Zones ignore it.'):''].filter(Boolean).join(' '):'';
        return `<div class="target-card"><h2 class="section-title"><span><span class="cap">${tr('TARGET')}</span> ${id+1}</span></h2><p class="small-note">${seen?tr('The sensor sees something here right now.'):tr('The sensor does not see this target right now.')}${about?` ${about}`:''} ${tr('Not a person? Make the sensor forget it. If it keeps coming back in the same spot, ignore that spot.')}</p><div class="target-actions"><button class="btn tonal" data-action="forget-target" ${this.forgetting!==null||!this.available('text','remove_target')?'disabled':off}>${this.forgetting!==null?icon('spinner'):icon('forget')}<span>${this.forgetting!==null?tr('Forgetting…'):tr('Forget this target')}</span></button><button class="btn" data-action="ignore-target" ${this.targetAt&&this.areaReady('interference')?off:'disabled'}${this.areaReady('interference')?'':` title="${tr('Area controls are missing. Update the FP400 converter in Zigbee2MQTT.')}"`}>${icon('ban')}<span>${tr('Ignore this spot')}</span></button><button class="btn text" data-action="close-target">${tr('Done')}</button></div></div>`;
    }
    renderSettings(){if(this.mounted&&this.panel==='settings'){const el=this.shadowRoot.querySelector('#settings');this.keepFocus(el,()=>this.drawSettings(el));}}
    drawSettings(el){
        const groups=SETTINGS.map(([title,items])=>{const rows=items.map(item=>this.settingRow(...item)).join(''),locked=items.some(([domain,key])=>this.mapLocked(key)&&this._hass?.states?.[this.entity(domain,key)]);return rows?`<div class="set-block"><h3 class="group-title"><span class="cap">${tr(title).toLocaleUpperCase(language)}</span></h3>${locked?`<p class="small-note lock-note">${tr('Save or discard your changes before you change how the sensor is mounted or turn the map.')}</p>`:''}<div class="set-group">${rows}</div></div>`:'';}).join('');
        const learned=Date.parse(this.trackingValue('learning_result_time')),room=[];
        const learning=this.learnBefore!==undefined;
        if(this.available('button','spatial_learning'))room.push(`<button class="btn ${this.learnArmed?'primary':'tonal'} wide" data-action="learn" ${learning?'disabled':''}>${learning?icon('spinner'):icon('learn')}<span>${learning?tr('Learning…'):this.learnArmed?tr('Room empty? Press again to start'):tr('Learn the empty room')}</span></button><p class="small-note">${tr('Teaches the sensor what your empty room looks like.')} ${Number.isFinite(learned)?tr('Last done {time}.',{time:new Date(learned).toLocaleString()}):''}</p>`);
        if(this.available('button','refresh_configuration'))room.push(`<button class="btn wide" data-action="refresh" ${this.refreshing?'disabled':''}>${icon('refresh')}<span>${tr('Read settings from the sensor')}</span></button><p class="small-note">${tr('Use this when the settings or areas here do not match the sensor, for example after a change in the Aqara app.')}</p>`);
        setHtml(el,`<div class="settings-head"><button class="icon-btn" data-action="settings" aria-label="${tr('Close settings')}" title="${tr('Close settings')}">${icon('back',22)}</button><div><h2 class="section-title"><span class="cap">${tr('SENSOR SETTINGS')}</span></h2><p class="small-note">${tr('Changes apply right away.')}</p></div></div>${groups||`<div class="empty">${tr('No settings found. Update the FP400 converter in Zigbee2MQTT.')}</div>`}${room.length?`<div class="set-block"><h3 class="group-title"><span class="cap">${tr('ROOM')}</span></h3><div class="set-group room">${room.join('')}</div></div>`:''}`);
    }
    settingRow(domain,key,label,extra){
        const id=this.entity(domain,key),s=this._hass?.states?.[id];if(!s)return '';
        label=escapeHTML(tr(label));
        const hint=extra?.hint?escapeHTML(tr(extra.hint)):'';
        // The hint sits outside the label, so tapping it never changes the setting (it applies at once). A long one shows
        // two lines and opens on a tap.
        const hintId=`${this.uid}-hint-${key}`,open=this.openHints?.has(key);
        const attrs=`data-setting="${id}" aria-label="${label}"${hint?` aria-describedby="${hintId}"`:''} ${s.state==='unavailable'||this.busy[id]||this.mapLocked(key)?'disabled':''}`,tip=hint?` title="${hint}"`:'';
        const note=hint?`<p class="hint${hint.length>110?' long':''}${open?' open':''}" id="${hintId}" data-hint="${key}">${hint}</p>`:'';
        if(domain==='switch')return `<label class="setting toggle"${tip}><span>${label}</span><input type="checkbox" role="switch" ${attrs} ${s.state==='on'?'checked':''}></label>${note}`;
        if(domain==='select'){
            const values=(s.attributes?.options??Object.keys(extra)).filter(v=>v in extra);
            return `<label class="setting"><span>${label}</span><select ${attrs}>${values.includes(s.state)?'':`<option value="" selected disabled>${tr('Not set')}</option>`}${values.map(v=>`<option value="${v}" ${v===s.state?'selected':''}>${tr(extra[v])}</option>`).join('')}</select></label>${note}`;
        }
        const value=Number(s.state),a=s.attributes??{},{unit,scale=1,min=a.min??0}=extra;
        return `<label class="setting"${tip}><span>${label}<span class="sr"> · ${unit}</span></span><span class="input-wrap"><input type="number" ${attrs} min="${min/scale}" max="${(a.max??65535)/scale}" step="1" value="${s.state!==''&&Number.isFinite(value)?value/scale:''}"><i class="suffix">${unit}</i></span></label>${note}`;
    }
    mapLocked(key){return MAP_SETTINGS.includes(key)&&this.pendingCount()>0;}
    // A setting that moves the whole map is still waiting for the sensor's confirmation.
    mapMoving(){return MAP_SETTING_ENTITIES.some(([domain,key])=>this.busy?.[this.entity(domain,key)]);}
    // A change from a number field that still has the focus is a step (arrow keys, the spinner): every step sends one, and
    // the field turns off after the first while the sensor confirms it, so five presses would give one. Held here, it is
    // applied 800 ms after the last step, on Enter, or when the field loses the focus. Typed text, sent on Enter or when
    // the field is left, applies at once. Returns true when the change waits.
    holdStep(input,descriptor){
        const enter=this.enterAt?.el===input&&Date.now()-this.enterAt.at<1000;this.enterAt=null;
        if(input.type!=='number'||input!==this.shadowRoot.activeElement||enter){if(this.step?.target===input){clearTimeout(this.stepTimer);this.step=null;}return false;}
        this.step={target:input,descriptor};clearTimeout(this.stepTimer);this.stepTimer=setTimeout(()=>this.flushStep(),800);return true;
    }
    // Steps that end where they began change nothing.
    flushStep(){clearTimeout(this.stepTimer);const s=this.step;this.step=null;if(s?.target.isConnected&&s.target.value!==s.target.defaultValue)this.applySetting(s.target,s.descriptor);}
    // Settings apply at once and count as done only when the sensor's reported state matches.
    async applySetting(input,descriptor){
        const id=input.dataset.setting;if(!id||this.busy[id])return;
        const domain=id.split('.')[0],item=descriptor??SETTINGS.flatMap(([,items])=>items).find(([d,k])=>d===domain&&this.entity(d,k)===id);if(!item)return;
        if(this.mapLocked(item[1])){this.notice(tr('Save or discard your changes before you change how the sensor is mounted or turn the map.'),'error');this.shadowRoot.querySelector('#settings')._html=null;this.renderSettings();return;}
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
        clearTimeout(this.learnResultTimer);this.learnBefore=undefined;this.renderSettings();
        // 0 is the sensor's usual success; any other code is shown as a problem (F11).
        const code=Number(this.state('sensor','learning_result_code'));
        if(Number.isFinite(code)&&code!==0)this.notice(tr('Room learning finished with code {code}.',{code}),'error');else this.notice(tr('Room learning finished.'),'success');
        return true;
    }
    // Learning needs an empty room, so the first press only asks. A second press within half a second is the same
    // double-click, so it cannot skip the question; the question goes away with the 8 s it waits for (F11).
    async learn(){
        if(this.learnBefore!==undefined||(this.learnArmed&&Date.now()-this.learnArmedAt<500))return;
        clearTimeout(this.learnTimer);
        if(!this.learnArmed){
            const ask=tr('Leave the room empty, then press again. It takes about 10 seconds.');
            this.learnArmed=true;this.learnArmedAt=Date.now();
            this.learnTimer=setTimeout(()=>{this.learnArmed=false;this.renderSettings();if(this.shadowRoot.querySelector('#message')?.textContent===ask)this.notice('');},8000);
            this.notice(ask);this.renderSettings();return;
        }
        // While it runs the button says so and can't be pressed (F8).
        this.learnArmed=false;this.learnBefore=this.trackingValue('learning_result_time')??'';this.renderSettings();
        try{await this._hass.callService('button','press',{entity_id:this.entity('button','spatial_learning')});}
        catch(error){this.learnBefore=undefined;this.renderSettings();this.notice(error?.message??String(error),'error');return;}
        if(this.learnBefore===undefined||this.checkLearningResult())return;
        this.notice(tr('Learning the room. Stay out for about 10 seconds.'),'success');
        this.learnResultTimer=setTimeout(()=>{this.learnBefore=undefined;this.renderSettings();this.notice(tr('No learning result from the sensor after 30 seconds. Try again with the room empty.'),'error');},30000);
    }
    // The button rests for a moment after a press, so a double-click asks the sensor only once (F12).
    async refresh(){
        if(this.refreshing)return;
        this.refreshing=true;this.renderSettings();
        await Promise.all([this.press('refresh_configuration',tr('Asked the sensor for its current settings and areas.')),new Promise(resolve=>setTimeout(resolve,1500))]);
        this.refreshing=false;this.renderSettings();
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
    // The map buttons stay on one row inside the map: when the words don't fit, first the tool that is not on, then both,
    // show only their icon. Measured, so it works for every language and font. It only measures again when the row or the
    // map width changed, so a sensor update doesn't cost a layout.
    fitTools(force){
        const tools=this.shadowRoot?.querySelector('.map-tools');if(!tools)return;
        const key=[tools.textContent,tools.className.replace(/ ?fold-\d/g,''),this.svgSize?.w].join('|');
        if(!force&&key===this.toolsKey)return;
        this.toolsKey=key;
        tools.classList.remove('fold-1','fold-2');
        if(tools.classList.contains('more-open')||!tools.clientWidth)return;
        for(const fold of ['fold-1','fold-2']){if(tools.scrollWidth<=tools.clientWidth+1)return;tools.classList.remove('fold-1');tools.classList.add(fold);}
    }
    renderButtons(){
        const areaChanges=this.pendingAreas.length>0||this.pendingClears.size>0;
        const hasChanges=this.dirty.size>0||areaChanges;
        const missing=[...this.dirty].some(id=>['unknown','unavailable',undefined].includes(this.state('text',this.zoneKey(id,'config')))||(this.native&&!this.nativeEditable(id)))||[...this.pendingClears,...this.pendingAreas.map(o=>o.type)].some(t=>!this.areaReady(t));
        const root=this.shadowRoot,save=root.querySelector('[data-action="save"]');
        const nativeBusy=this.native&&this.nativeTimeoutBusy();
        save.disabled=this.saving||nativeBusy||!hasChanges||missing;
        setHtml(save,`${this.saving?icon('spinner',16):''}<span>${this.saving?tr('Saving…'):this.dirty.size&&areaChanges?tr('Save all'):areaChanges?tr('Save areas'):tr('Save zones')}</span>`);
        root.querySelector('[data-action="discard"]').disabled=this.saving||!hasChanges;
        // One button that names the kind on show and flips to the other one (its tooltip says which).
        const switcher=root.querySelector('[data-action="zone-mode"]');
        setHtml(switcher,`${icon('swap')}<span>${this.native?tr('Native zones'):tr('Software zones')}</span>`);
        switcher.classList.toggle('active',this.native);switcher.classList.toggle('unavailable',!this.native&&!this.hasNativeControls());
        switcher.disabled=this.editing||nativeBusy;
        switcher.title=switcher.disabled&&!this.saving?tr('Save or discard your changes before switching zone types.'):this.native?tr('Switch to software zones'):this.hasNativeControls()?tr('Switch to native sensor zones'):tr('Enable native_zones in Zigbee2MQTT to use sensor zones');
        // Without native zones in Zigbee2MQTT there is nothing to switch to, so the button stays away. On native zones it
        // always shows, so the way back is there even when their controls went missing.
        switcher.hidden=!this.native&&!this.hasNativeControls();
        root.querySelector('#snap').disabled=this.native||this.mode==='areas';
        root.querySelector('#snap').value=String(this.native?50:this.snap);
        const tools=root.querySelector('.map-tools'),softwareSelected=!this.native&&this.drafts[this.selected]&&this.drafts[this.selected]!=='unmanaged';
        tools.classList.toggle('show-snap',!this.native&&(this.mode==='draw'||Boolean(softwareSelected)));
        tools.classList.toggle('more-open',Boolean(this.moreOpen));
        // While one main tool is on, the other one folds to its icon on a small map.
        tools.classList.toggle('mode-draw',this.mode==='draw');tools.classList.toggle('mode-areas',this.mode==='areas');
        root.querySelector('[data-action="more"]').setAttribute('aria-expanded',String(Boolean(this.moreOpen)));
        const drawBtn=root.querySelector('[data-action="draw"]');
        drawBtn.classList.toggle('active',this.mode==='draw');drawBtn.classList.toggle('tonal',this.mode!=='draw');
        drawBtn.disabled=this.saving||!this.zonesKnown||(this.mode!=='draw'&&this.freeId()===null);
        const off=this.offZones(),full=[1,2,3,4,5,6,7,8].filter(id=>!off.includes(id)).every(id=>this.drafts[id]);
        drawBtn.title=this.saving?'':!this.zonesKnown?tr('Wait for all eight zone controls to connect.'):drawBtn.disabled&&full?tr('All eight zones are in use. Delete a zone to make room.'):'';
        setHtml(drawBtn,this.mode==='draw'?`${icon('close')}<span>${tr('Cancel draw')}</span>`:`${icon('plus')}<span>${tr('Draw zone')}</span>`);
        const areasBtn=root.querySelector('[data-action="areas"]');
        areasBtn.classList.toggle('active',this.mode==='areas');
        // Areas a ceiling sensor can't paint yet keep the button, so a click says why.
        areasBtn.disabled=this.saving||(this.mode!=='areas'&&!Object.keys(AREAS).some(t=>this.areaReady(t)||(this.needsNewerGrid()&&this.available('text',`${t}_zone_add`))));
        setHtml(areasBtn,this.mode==='areas'?`${icon('check')}<span>${tr('Done')}</span>`:`${icon('areas')}<span>${tr('Areas')}</span>`);
        const empty=root.querySelector('#map-empty');
        empty.hidden=!(this.mode==='select'&&this.target===null&&!drawBtn.disabled&&this.zonesKnown&&!Object.values(this.drafts).some(Boolean));
        // The big Draw zone in an empty room is the only one on show.
        drawBtn.hidden=!empty.hidden&&this.mode==='select';
        this.fitTools();
        const legend=root.querySelector('#legend'),legendBtn=root.querySelector('[data-action="legend"]');
        legend.hidden=!this.legendOpen;legendBtn.classList.toggle('active',Boolean(this.legendOpen));legendBtn.setAttribute('aria-expanded',String(Boolean(this.legendOpen)));
        root.querySelector('header [data-action="settings"]').classList.toggle('active',this.panel==='settings');
        root.querySelector('ha-card').classList.toggle('settings-open',this.panel==='settings');
        root.querySelector('.sidebar').classList.toggle('show-settings',this.panel==='settings');
        // On a phone the area panel (types, Paint and Erase) comes first while painting, right under the map.
        root.querySelector('.sidebar').classList.toggle('areas-open',this.mode==='areas');
        this.svg.setAttribute('aria-label',this.native?tr('Room map. Drag empty space to pan, wheel to zoom, select a sensor zone and choose Paint or Erase to edit its cells.'):tr('Room map. Drag empty space to pan, wheel to zoom, drag a zone to move it, drag corners to resize, click a dot to inspect a target.'));
        root.querySelector('.legend .shortcut').textContent=this.native?tr('Esc cancels'):tr('Arrow keys nudge · Esc cancels');
        // On a touch screen two fingers zoom, not a wheel (F5); the map key says so in place of the keyboard tips. One part
        // only, so a small map shows all of it.
        const touchTip=this.native?tr('Choose Paint or Erase to edit sensor cells, or pinch to zoom'):tr('Drag the selected zone to move it, or pinch to zoom');
        root.querySelector('.legend .touch-tip').textContent=touchTip;
        // The hint floats under the buttons only while it says something you need now. A zone that was removed (Delete, or
        // Discard of a new one) is not there to drag.
        const picked=Boolean(this.selected&&this.drafts[this.selected]&&(this.native||this.drafts[this.selected]!=='unmanaged'));
        const hint=root.querySelector('#map-hint'),hintText=
            this.mode==='native-paint'?(this.nativeTool==='remove'?tr('Drag to erase sensor cells · Esc cancels'):tr('Drag to paint sensor cells · Esc cancels')):
            this.mode==='draw'?tr('Drag across the grid to draw a new zone'):
            this.mode==='areas'?(this.areaTool==='remove'?tr('Drag to erase {area} cells · click a dashed shape to undo it',{area:tr(AREAS[this.areaType].name)}):tr('Drag to paint {area} cells · click a dashed shape to undo it',{area:tr(AREAS[this.areaType].name)})):
            picked&&this.coarse?touchTip:
            this.native&&picked?tr('Choose Paint or Erase to edit sensor cells · wheel to zoom'):
            picked?tr('Drag zone to move · corners to resize · wheel to zoom'):
            tr('Drag empty space to pan · wheel to zoom · click a zone or a dot');
        // One line: on a small map only the part before the first ' · ' shows; the tooltip has it all.
        const [first,...rest]=hintText.split(' · ');
        setHtml(hint,`${escapeHTML(first)}${rest.length?`<span class="rest"> · ${escapeHTML(rest.join(' · '))}</span>`:''}`);hint.title=hintText;
        hint.classList.toggle('show',this.mode!=='select'||(picked&&this.target===null&&!this.narrow()));
        // Nothing can be drawn or switched while Zigbee2MQTT is down, so the tools step aside until it is back (L12).
        root.querySelector('ha-card').classList.toggle('offline',this.waitingOffline);
        this.renderBar();
    }
    // Edits waiting for Save: zones, painted area shapes and cleared area types.
    pendingCount(){return this.dirty.size+this.pendingAreas.length+this.pendingClears.size;}
    // The bar under the side panel: away while everything is saved, a clear count with Save and Discard while something
    // is not, and each new message for a few seconds. Errors stay until the next message.
    renderBar(){
        const root=this.shadowRoot,bar=root?.querySelector?.('#savebar');if(!this.mounted||!bar)return;
        const msg=root.querySelector('#message'),head=root.querySelector('#savebar-head'),text=msg.textContent,n=this.pendingCount();
        const error=msg.classList.contains('error'),recent=Date.now()-(this.noticeAt??0)<8000;
        // Help that the map already shows, what the bar itself says, and what the map plainly did (Areas closed) are not repeated.
        const shown=[tr('Drag across the grid to draw a zone. Nothing changes until you save.'),tr('Drag to erase 0.5 m cells. Save to apply.'),tr('Drag to paint 0.5 m cells. Save to apply.'),this.mode==='areas'?this.areaHelp():null,tr('All changes are saved.'),tr('Areas closed.'),
            trn(this.dirty.size,'{n} zone with unsaved changes.','{n} zones with unsaved changes.')];
        const dup=shown.includes(text)||(!this.zonesKnown&&text===(this.lastProblem??tr('Loading your saved zones…')));
        const state=this.saving?'saving':n?'changes':error&&!dup?'error':recent&&!dup&&text?'toast':'idle';
        if(bar.dataset.state!==state)bar.dataset.state=state;
        // Saved or discarded from the keyboard: the focus stays in the card, unless something else took it meanwhile. A save
        // that failed keeps the bar, and the keyboard is back on its buttons.
        if(this.barFocus&&state!=='saving'){
            this.barFocus=false;
            if(this.focusNowhere()||bar.contains(root.activeElement)){
                const next=state==='changes'?[...bar.querySelectorAll('.footer-actions .btn')].reverse().find(b=>!b.disabled):(this.selected&&root.querySelector(`#zone-list [data-zone="${this.selected}"]`))||this.svg;
                next?.focus({preventScroll:true});
            }
        }
        setHtml(head,state==='changes'?`<i></i>${trn(n,'{n} unsaved change','{n} unsaved changes')}`:'');
        msg.classList.toggle('dup',dup&&state!=='saving');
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
    // kinds never share a name. A zone still called "Zone 1" (or "Zona 1", in any language the card has) and an empty slot
    // keep Home Assistant's own names, which say which kind they are ("Software zone 1 occupancy", #25). Only those and
    // names the card gave change, never one typed by hand. The registry has the plain name: since Home Assistant 2026.11
    // the friendly name also starts with the device's.
    async nameEntities(kind,zones,before=zones){
        if(!this._hass.user?.is_admin||!this._hass.callWS)return;
        const items=ENTITY_NAMES.filter(([,key])=>kind==='software'||!['available','activity'].includes(key));
        const entity=(id,domain,key)=>this.entity(domain,`${kind}_zone_${id}_${key}`);
        let entries;
        try{entries=await this._hass.callWS({type:'config/entity_registry/get_entries',entity_ids:Object.keys(zones).flatMap(id=>items.map(([domain,key])=>entity(id,domain,key)))});}catch{return;}
        for(const [id,z] of Object.entries(zones)){
            const unnamed=defaultNames(id),given=/^(.+) zone configuration$/.exec(entries?.[entity(id,'text','config')]?.name??'')?.[1];
            for(const [domain,key,label,device_class] of items){
                const entity_id=entity(id,domain,key),entry=entries?.[entity_id];if(!entry)continue;
                // Before 0.7.3 native names had no "sensor" in them.
                const names=name=>kind==='native'?[`${name} sensor ${label}`,`${name} ${label}`]:[`${name} ${label}`];
                if(entry.name&&![before[id]?.name,given,...unnamed].some(name=>name&&names(name).includes(entry.name)))continue;
                const name=z&&!unnamed.includes(z.name)?names(z.name)[0]:null,change={};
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
        // A failed or unconfirmed area save stays in Areas, so its dashed shapes can still be clicked away (F19).
        finally{this.saving=false;if(this.mode!=='areas'||!this.pendingCount())this.mode='select';this.render();}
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
        'Room zones':'Zone della stanza',
        'Connecting':'Connessione',
        'Sensor settings':'Impostazioni del sensore',
        'Settings':'Impostazioni',
        'Switch zone type':'Cambia tipo di zone',
        'Software zones':'Zone software',
        'Native zones':'Zone native',
        'Draw zone':'Disegna zona',
        'Cancel draw':'Annulla disegno',
        'Areas':'Aree',
        'Snap':'Aggancio',
        'Grid snap':'Aggancio alla griglia',
        '0.5 m grid':'Griglia 0,5 m',
        '0.1 m grid':'Griglia 0,1 m',
        'Free draw':'Disegno libero',
        'Zoom in':'Ingrandisci',
        'Zoom out':'Riduci',
        'Fit':'Adatta',
        'Map key':'Legenda',
        'More':'Altro',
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
        '{n} unsaved change':'{n} modifica non salvata',
        '{n} unsaved changes':'{n} modifiche non salvate',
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
        'Zone {id}':'Zona {id}',
        'Zone {id} empty delay':'Ritardo assenza zona {id}',
        'Zone {id} was saved after all.':'La zona {id} è stata salvata comunque.',
        'Zone {id} has an unreadable saved setting. It has not been replaced.':"La zona {id} ha un'impostazione salvata illeggibile. Non è stata sostituita.",
        'All changes are saved.':'Tutte le modifiche sono salvate.',
        'Native zone controls are unavailable. Enable native_zones in Zigbee2MQTT, or discard edits to return to software zones.':'I controlli delle zone native non sono disponibili. Attiva native_zones in Zigbee2MQTT, o scarta le modifiche per tornare alle zone software.',
        'Size and position':'Dimensioni e posizione',
        'New zone removed.':'Nuova zona rimossa.',
        'Use this when the settings or areas here do not match the sensor, for example after a change in the Aqara app.':'Usalo quando le impostazioni o le aree qui non corrispondono al sensore, per esempio dopo una modifica nell\'app Aqara.',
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
        'Areas closed.':'Aree chiuse.',
        '{n} unsaved area edit. Save to apply, or Discard to drop it.':'{n} modifica alle aree non salvata. Salva per applicarla, o Scarta per toglierla.',
        '{n} unsaved area edits. Save to apply, or Discard to drop them.':'{n} modifiche alle aree non salvate. Salva per applicarle, o Scarta per toglierle.',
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
        'Save or discard your changes before you change how the sensor is mounted or turn the map.':'Salva o scarta le modifiche prima di cambiare come è montato il sensore o di ruotare la mappa.',
        '{label}: enter a number from {min} to {max}.':'{label}: inserisci un numero da {min} a {max}.',
        'Saving {label}…':'Salvataggio di {label}…',
        'The sensor did not confirm {label}. Check it again in a moment.':'Il sensore non ha confermato {label}. Ricontrolla tra un momento.',
        'Saved: {label}.':'Salvato: {label}.',
        'Room learning finished with code {code}.':'Apprendimento della stanza finito con codice {code}.',
        'Room learning finished.':'Apprendimento della stanza finito.',
        'Leave the room empty, then press again. It takes about 10 seconds.':'Lascia la stanza vuota, poi premi di nuovo. Ci vogliono circa 10 secondi.',
        'Learning…':'Sto imparando…',
        'Wait a moment: the sensor is still confirming how it is mounted.':'Un momento: il sensore sta ancora confermando come è montato.',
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
        'Choose Paint or Erase to edit sensor cells, or pinch to zoom':'Scegli Dipingi o Cancella per modificare le celle del sensore, o usa due dita per lo zoom',
        'Drag the selected zone to move it, or pinch to zoom':'Trascina la zona selezionata per spostarla, o usa due dita per lo zoom',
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
    fr:{
        '{n} area edit was dropped: after the mounting change it is outside the sensor grid, so it cannot be saved.':'{n} modification de secteur a été écartée\u00a0: après le changement de montage, elle se trouve hors de la grille du capteur et ne peut pas être enregistrée.',
        '{n} area edits were dropped: after the mounting change they are outside the sensor grid, so they cannot be saved.':'{n} modifications de secteurs ont été écartées\u00a0: après le changement de montage, elles se trouvent hors de la grille du capteur et ne peuvent pas être enregistrées.',
        'Room zones':'Zones de la pièce',
        'Connecting':'Connexion',
        'Sensor settings':'Paramètres du capteur',
        'Settings':'Paramètres',
        'Switch zone type':'Changer de type de zones',
        'Software zones':'Zones logicielles',
        'Native zones':'Zones natives',
        'Draw zone':'Dessiner une zone',
        'Cancel draw':'Annuler le dessin',
        'Areas':'Secteurs',
        'Snap':'Aimantation',
        'Grid snap':'Aimantation à la grille',
        '0.5 m grid':'Grille 0,5\u00a0m',
        '0.1 m grid':'Grille 0,1\u00a0m',
        'Free draw':'Dessin libre',
        'Zoom in':'Zoomer',
        'Zoom out':'Dézoomer',
        'Fit':'Ajuster',
        'Map key':'Légende',
        'More':'Plus',
        'Room map. Drag empty space to pan, wheel to zoom, drag a zone to move it, drag corners to resize, click a dot to inspect a target.':'Plan de la pièce. Faites glisser un espace vide pour déplacer la vue, utilisez la molette pour zoomer, faites glisser une zone pour la déplacer, tirez les coins pour la redimensionner, cliquez sur un point pour inspecter une cible.',
        'Room map. Drag empty space to pan, wheel to zoom, select a sensor zone and choose Paint or Erase to edit its cells.':'Plan de la pièce. Faites glisser un espace vide pour déplacer la vue, utilisez la molette pour zoomer, sélectionnez une zone du capteur et choisissez Peindre ou Effacer pour modifier ses cellules.',
        'Live target positions':'Positions des cibles en direct',
        'Drag the grid to pan · wheel to zoom · click a zone to select':'Faites glisser la grille pour déplacer · molette pour zoomer · cliquez sur une zone pour la sélectionner',
        'Arrow keys nudge · Esc cancels':'Flèches pour ajuster · Échap annule',
        'Esc cancels':'Échap annule',
        'YOUR ZONES':'VOS ZONES',
        'Loading your saved zones…':'Chargement de vos zones enregistrées…',
        'Discard':'Abandonner',
        'Save zones':'Enregistrer les zones',
        'Save areas':'Enregistrer les secteurs',
        'Save all':'Tout enregistrer',
        'Saving…':'Enregistrement…',
        '{n} unsaved change':'{n} modification non enregistrée',
        '{n} unsaved changes':'{n} modifications non enregistrées',
        // Areas: the name on its button, the name inside a sentence, and the hint.
        'Ignore spot':'Endroit à ignorer',
        'ignore spot':'endroit à ignorer',
        'A spot that shows fake targets, like a fan, a curtain or a TV.':'Un endroit qui affiche de fausses cibles, comme un ventilateur, un rideau ou une TV.',
        'Doorway':'Entrée',
        'doorway':'entrée',
        'Where people walk in and out. The sensor picks people up and lets them go faster here.':"Là où les personnes entrent et sortent. Le capteur y détecte plus vite l'arrivée et le départ des personnes.",
        'Outside room':'Hors pièce',
        'outside room':'hors pièce',
        'Behind a wall, a window or in the next room. The sensor stops watching these cells.':'Derrière un mur, une fenêtre ou dans la pièce voisine. Le capteur cesse de surveiller ces cellules.',
        // What the sensor thinks a dot is: the word on the map, then what the target panel says.
        'person':'personne',
        'child':'enfant',
        'pet':'animal',
        'vacuum':'aspirateur',
        'fan':'ventilateur',
        'curtain':'rideau',
        'plant':'plante',
        'purifier':'purificateur',
        'object':'objet',
        'The sensor thinks this is a child.':"Le capteur pense qu'il s'agit d'un enfant.",
        'The sensor thinks this is a pet.':"Le capteur pense qu'il s'agit d'un animal.",
        'The sensor thinks this is a robot vacuum.':"Le capteur pense qu'il s'agit d'un robot aspirateur.",
        'The sensor thinks this is a fan.':"Le capteur pense qu'il s'agit d'un ventilateur.",
        'The sensor thinks this is a curtain.':"Le capteur pense qu'il s'agit d'un rideau.",
        'The sensor thinks this is a plant.':"Le capteur pense qu'il s'agit d'une plante.",
        'The sensor thinks this is an air purifier.':"Le capteur pense qu'il s'agit d'un purificateur d'air.",
        'The sensor thinks this is not a person.':"Le capteur pense qu'il ne s'agit pas d'une personne.",
        // Sensor settings
        'Detection':'Détection',
        'Sensitivity':'Sensibilité',
        'Low':'Faible',
        'Medium':'Moyenne',
        'High':'Élevée',
        'Empty after':'Vide après',
        'Approach distance':"Distance d'approche",
        'Far':'Longue',
        'Near':'Courte',
        'Movement events':'Événements de mouvement',
        'Any direction':'Toutes directions',
        'Left and right':'Gauche et droite',
        'Forget still dots after':'Oublier les points immobiles après',
        '0 is off. A dot that has not moved at all for this long is probably a ghost, so the sensor is told to forget it. A real person comes back. People asleep can lie this still for over an hour, so use a long time in a bedroom.':"0 = désactivé. Un point qui n'a pas du tout bougé pendant cette durée est probablement un fantôme, donc le capteur l'oublie. Une vraie personne réapparaît. Les personnes qui dorment peuvent rester immobiles plus d'une heure, utilisez donc une durée longue dans une chambre.",
        'Zones count only people':'Les zones ne comptent que les personnes',
        'Zones ignore dots the sensor marks as a pet, robot vacuum, fan, curtain, plant or air purifier.':"Les zones ignorent les points que le capteur identifie comme un animal, un robot aspirateur, un ventilateur, un rideau, une plante ou un purificateur d'air.",
        'Smart features':'Fonctions intelligentes',
        'Better person recognition':'Meilleure reconnaissance des personnes',
        'Adaptive sensitivity':'Sensibilité adaptative',
        'Find fake-target spots itself':'Détecter automatiquement les endroits à fausses cibles',
        'Find doorways itself':'Détecter automatiquement les entrées',
        'People counting':'Comptage de personnes',
        'Mounting':'Montage',
        'Mounted on':'Fixation',
        'Wall':'Mur',
        'Ceiling':'Plafond',
        'Wall position':'Position sur le mur',
        'Flat on the wall':'À plat sur le mur',
        'Left corner':'Angle gauche',
        'Right corner':'Angle droit',
        'Height':'Hauteur',
        'Swap left and right':'Inverser gauche et droite',
        'No':'Non',
        'Yes':'Oui',
        'Automatic':'Automatique',
        'Turn the map':'Pivoter le plan',
        'Sensor in a corner? Try 45 or -45 so the room looks square on the map.':'Capteur dans un angle\u00a0? Essayez 45 ou -45 pour que la pièce apparaisse droite sur le plan.',
        'Not set':'Non défini',
        // Messages and panels, in the order the card uses them
        'Give the zone a name (up to 32 characters).':'Donnez un nom à la zone (32\u00a0caractères maximum).',
        'Use valid zone dimensions.':'Utilisez des dimensions de zone valides.',
        'Width and depth must be greater than zero.':'La largeur et la profondeur doivent être supérieures à zéro.',
        'Empty delay must be 0–300 seconds.':"Le délai d'absence doit être compris entre 0 et 300\u00a0secondes.",
        'Zone rotation must be -180 to 180 degrees.':'La rotation de la zone doit être comprise entre -180 et 180\u00a0degrés.',
        'Paint at least one 0.5 m cell for the native zone.':'Peignez au moins une cellule de 0,5\u00a0m pour la zone native.',
        "This card is set to device: {wanted}, which Home Assistant doesn't have (was the sensor renamed?). Showing {found} instead. Remove device: from the card, or change it.":"Cette carte est configurée sur device: {wanted}, qui n'existe pas dans Home Assistant (le capteur a-t-il été renommé\u00a0?). Affichage de {found} à la place. Supprimez device: de la carte ou modifiez-le.",
        "This card is set to device: {wanted}, which Home Assistant doesn't have (was the sensor renamed?). Change device: to one of: {found}.":"Cette carte est configurée sur device: {wanted}, qui n'existe pas dans Home Assistant (le capteur a-t-il été renommé\u00a0?). Remplacez device: par l'un des suivants\u00a0: {found}.",
        'Save or discard your changes before switching zone types.':'Enregistrez ou abandonnez vos modifications avant de changer de type de zones.',
        'Enable native_zones in the FP400 device options in Zigbee2MQTT to use sensor zones.':"Activez native_zones dans les options de l'appareil FP400 dans Zigbee2MQTT pour utiliser les zones du capteur.",
        'No FP400 found. Install the Zigbee2MQTT converter (see the README) or set device: in the card.':'Aucun FP400 trouvé. Installez le convertisseur Zigbee2MQTT (voir le README) ou définissez device: dans la carte.',
        'Live MQTT subscription failed. Verify the Home Assistant MQTT integration, or enable the tracking entities.':"Échec de l'abonnement MQTT en direct. Vérifiez l'intégration MQTT de Home Assistant ou activez les entités de suivi.",
        'Live dots need a Home Assistant administrator account, or enable these HA entities: {names}.':'Les points en direct nécessitent un compte administrateur Home Assistant, ou activez ces entités HA\u00a0: {names}.',
        'Live MQTT is unavailable. Check the HA MQTT integration or enable these entities: {names}.':"MQTT en direct indisponible. Vérifiez l'intégration MQTT de HA ou activez ces entités\u00a0: {names}.",
        'Zone {id}':'Zone {id}',
        'Zone {id} empty delay':"Délai d'absence de la zone {id}",
        'Zone {id} was saved after all.':'La zone {id} a finalement été enregistrée.',
        'Zone {id} has an unreadable saved setting. It has not been replaced.':"La zone {id} contient un paramètre enregistré illisible. Il n'a pas été remplacé.",
        'All changes are saved.':'Toutes les modifications sont enregistrées.',
        'Native zone controls are unavailable. Enable native_zones in Zigbee2MQTT, or discard edits to return to software zones.':'Les contrôles de zones natives sont indisponibles. Activez native_zones dans Zigbee2MQTT ou abandonnez les modifications pour revenir aux zones logicielles.',
        'Size and position':'Taille et position',
        'New zone removed.':'Nouvelle zone supprimée.',
        'Use this when the settings or areas here do not match the sensor, for example after a change in the Aqara app.':"Utilisez cette option lorsque les paramètres ou les secteurs affichés ici ne correspondent pas à ceux du capteur, par exemple après une modification dans l'application Aqara.",
        '{n} zone with unsaved changes.':'{n} zone avec des modifications non enregistrées.',
        '{n} zones with unsaved changes.':'{n} zones avec des modifications non enregistrées.',
        'Asked the sensor for its current settings and areas.':'Paramètres et secteurs actuels demandés au capteur.',
        'Changes discarded.':'Modifications abandonnées.',
        'Drag to paint 0.5 m cells. Save to apply.':'Faites glisser pour peindre des cellules de 0,5\u00a0m. Enregistrez pour appliquer.',
        'Drag to erase 0.5 m cells. Save to apply.':'Faites glisser pour effacer des cellules de 0,5\u00a0m. Enregistrez pour appliquer.',
        'Wait for all eight zone controls to connect.':'Attendez que les huit contrôles de zone se connectent.',
        'All eight zones are in use. Delete a zone to make room.':'Les huit zones sont utilisées. Supprimez une zone pour faire de la place.',
        'Drag across the grid to draw a zone. Nothing changes until you save.':"Faites glisser sur la grille pour dessiner une zone. Rien ne change tant que vous n'enregistrez pas.",
        'Area controls are missing. Update the FP400 converter in Zigbee2MQTT.':'Les contrôles de secteurs sont manquants. Mettez à jour le convertisseur FP400 dans Zigbee2MQTT.',
        'Clear undone.':'Effacement annulé.',
        'Every {area} cell will be cleared when you save.':"Toutes les cellules «\u00a0{area}\u00a0» seront effacées lors de l'enregistrement.",
        'Zone marked for removal. Save to apply, or Discard to undo.':'Zone marquée pour suppression. Enregistrez pour appliquer, ou utilisez «\u00a0Abandonner\u00a0» pour annuler.',
        'Drag on the map to paint {area} cells.':'Faites glisser sur le plan pour peindre des cellules «\u00a0{area}\u00a0».',
        'Drag on the map to erase {area} cells.':'Faites glisser sur le plan pour effacer des cellules «\u00a0{area}\u00a0».',
        'On the ceiling, areas reach 5 m in front of and behind the sensor, and 4 m to each side.':"Au plafond, les secteurs s'étendent à 5\u00a0m devant et derrière le capteur, et à 4\u00a0m de chaque côté.",
        'Click a dashed shape to undo it. Nothing changes until you save.':"Cliquez sur une forme en pointillés pour l'annuler. Rien ne change tant que vous n'enregistrez pas.",
        'Areas closed.':'Secteurs fermés.',
        '{n} unsaved area edit. Save to apply, or Discard to drop it.':"{n} modification de secteur non enregistrée. Enregistrez pour appliquer, ou utilisez «\u00a0Abandonner\u00a0» pour l'écarter.",
        '{n} unsaved area edits. Save to apply, or Discard to drop them.':'{n} modifications de secteurs non enregistrées. Enregistrez pour appliquer, ou utilisez «\u00a0Abandonner\u00a0» pour les écarter.',
        'No unsaved area edits.':'Aucune modification de secteur non enregistrée.',
        'Use Delete zone to remove all its cells.':'Utilisez Supprimer la zone pour retirer toutes ses cellules.',
        'Enter a valid number.':'Saisissez un nombre valide.',
        "Keep this rectangle within the sensor's range shown on the map.":'Gardez ce rectangle dans la portée du capteur affichée sur le plan.',
        'unsaved':'non enregistrée',
        'Live dots need admin or sensors':'Points en direct\u00a0: admin ou entités requis',
        'Live · {n} target':'En direct · {n} cible',
        'Live · {n} targets':'En direct · {n} cibles',
        'Positions paused':'Positions en pause',
        'Positions unavailable':'Positions indisponibles',
        'No new positions: nobody is moving, or the sensor paused them. Zones keep their last state while the sensor still detects someone, and empty when it detects nobody.':"Aucune nouvelle position\u00a0: personne ne bouge, ou le capteur les a mises en pause. Les zones conservent leur dernier état tant que le capteur détecte quelqu'un, et se vident lorsqu'il ne détecte personne.",
        'No position reports from the sensor in the last 30 seconds. Check that the FP400 is online in Zigbee2MQTT. If this lasts, set Mounted on and Wall position in Settings.':'Aucun rapport de position du capteur depuis 30\u00a0secondes. Vérifiez que le FP400 est en ligne dans Zigbee2MQTT. Si cela persiste, configurez «\u00a0Fixation\u00a0» et «\u00a0Position sur le mur\u00a0» dans Paramètres.',
        'still':'immobile',
        'moving':'en mouvement',
        'zones ignore it':'ignoré par les zones',
        'Dot {n}':'Point {n}',
        'Home Assistant has no zone controls for the FP400 "{device}". Check that the converter is installed and that Zigbee2MQTT has restarted (see the README).':"Home Assistant n'a pas de contrôles de zone pour le FP400 «\u00a0{device}\u00a0». Vérifiez que le convertisseur est installé et que Zigbee2MQTT a redémarré (voir le README).",
        'Zigbee2MQTT or the FP400 is offline right now. Your zones are kept in Zigbee2MQTT and come back when it reconnects.':'Zigbee2MQTT ou le FP400 est hors ligne actuellement. Vos zones sont conservées dans Zigbee2MQTT et reviendront à la reconnexion.',
        'Zigbee2MQTT has not sent your saved zones yet. After a restart this can take a minute.':"Zigbee2MQTT n'a pas encore envoyé vos zones enregistrées. Après un redémarrage, cela peut prendre une minute.",
        '{n} person':'{n} personne',
        '{n} people':'{n} personnes',
        'Will be removed':'Sera supprimée',
        'Unsaved changes':'Modifications non enregistrées',
        'Write failed':"Échec de l'écriture",
        'Shape unknown':'Forme inconnue',
        'Occupied':'Occupée',
        'Empty':'Vide',
        'Waiting for sensor':'En attente du capteur',
        'Waiting for positions':'En attente des positions',
        'Your room is a blank canvas.<br>Choose <b>Draw zone</b> to add your first area.':'Votre pièce est une toile vierge.<br>Choisissez <b>Dessiner une zone</b> pour ajouter votre première zone.',
        'ZONE DETAILS':'DÉTAILS DE LA ZONE',
        'This zone will be removed when you save.':"Cette zone sera supprimée lors de l'enregistrement.",
        'Select a zone to adjust its size, position and empty delay.':"Sélectionnez une zone pour ajuster sa taille, sa position et son délai d'absence.",
        'Draw up to eight rectangles. Drag a zone to move it; drag a corner to resize it. Click a dot to see a target.':"Dessinez jusqu'à huit rectangles. Faites glisser une zone pour la déplacer\u00a0; tirez un coin pour la redimensionner. Cliquez sur un point pour voir une cible.",
        'Name':'Nom',
        'Width · m':'Largeur · m',
        'Depth · m':'Profondeur · m',
        'Centre X · m':'Centre X · m',
        'Centre Y · m':'Centre Y · m',
        'Empty delay · seconds':"Délai d'absence · secondes",
        'Wait this long after a target leaves before marking the zone empty.':"Durée d'attente après le départ d'une cible avant de marquer la zone comme vide.",
        'Delete zone':'Supprimer la zone',
        'Applies immediately to this sensor zone.':"S'applique immédiatement à cette zone du capteur.",
        'Available after this zone is saved and the sensor is ready.':'Disponible une fois cette zone enregistrée et le capteur prêt.',
        'SENSOR ZONE':'ZONE DU CAPTEUR',
        'The sensor geometry for this slot is not confirmed. Paint a replacement only if you intend to write this slot.':"La géométrie du capteur pour cet emplacement n'est pas confirmée. Peignez un remplacement uniquement si vous souhaitez écraser cet emplacement.",
        'Bed zone':'Zone de lit',
        'Newer sensor firmware (0062 and later) watches a bed more closely for someone asleep.':'Les firmwares récents du capteur (0062 et ultérieurs) surveillent un lit plus attentivement pour détecter une personne endormie.',
        '{n} cell · 0.5 m grid.':'{n} cellule · grille 0,5\u00a0m.',
        '{n} cells · 0.5 m grid.':'{n} cellules · grille 0,5\u00a0m.',
        'Paint':'Peindre',
        'Erase':'Effacer',
        'Draw a sensor zone, or select one to paint or erase 0.5 m cells. Software zones stay separate.':'Dessinez une zone du capteur ou sélectionnez-en une pour peindre ou effacer des cellules de 0,5\u00a0m. Les zones logicielles restent séparées.',
        'I confirm writing or deleting sensor zone {id}.':"Je confirme l'écriture ou la suppression de la zone du capteur {id}.",
        '{n} cell':'{n} cellule',
        '{n} cells':'{n} cellules',
        'Waiting for the sensor':'En attente du capteur',
        'Needs the newer converter':'Nécessite le nouveau convertisseur',
        'On the ceiling, areas need the newer converter. Update the FP400 converter in Zigbee2MQTT.':'Au plafond, les secteurs nécessitent le nouveau convertisseur. Mettez à jour le convertisseur FP400 dans Zigbee2MQTT.',
        'Zone {ids} is left out: {names} is turned off or missing in Home Assistant. Turn it on to use this zone.':"La zone {ids} est exclue\u00a0: l'entité {names} est désactivée ou introuvable dans Home Assistant. Activez cette entité pour utiliser la zone.",
        'Zones {ids} are left out: {names} are turned off or missing in Home Assistant. Turn them on to use these zones.':'Les zones {ids} sont exclues\u00a0: les entités {names} sont désactivées ou introuvables dans Home Assistant. Activez ces entités pour utiliser les zones.',
        'AREAS':'SECTEURS',
        'Drag on the map in 0.5 m cells. Click a dashed shape to undo it. Nothing changes until you save.':"Faites glisser sur le plan par cellules de 0,5\u00a0m. Cliquez sur une forme en pointillés pour l'annuler. Rien ne change tant que vous n'enregistrez pas.",
        'Undo clear':"Annuler l'effacement",
        'Clear all {area} cells':'Effacer toutes les cellules «\u00a0{area}\u00a0»',
        'None yet.':'Aucun pour le moment.',
        'Use <b>Areas</b> to mark fake-target spots, doorways and space outside the room.':"Utilisez <b>Secteurs</b> pour marquer les endroits à fausses cibles, les entrées et l'espace hors de la pièce.",
        'Moving right now.':'En mouvement.',
        'Still right now.':'Immobile.',
        'Zones ignore it.':"Les zones l'ignorent.",
        'TARGET':'CIBLE',
        'The sensor sees something here right now.':'Le capteur détecte quelque chose ici en ce moment.',
        'The sensor does not see this target right now.':'Le capteur ne détecte pas cette cible en ce moment.',
        'Not a person? Make the sensor forget it. If it keeps coming back in the same spot, ignore that spot.':"Ce n'est pas une personne\u00a0? Demandez au capteur de l'oublier. Si elle revient toujours au même endroit, ignorez cet endroit.",
        'Forgetting…':'Oubli en cours…',
        'Forget this target':'Oublier cette cible',
        'Ignore this spot':'Ignorer cet endroit',
        'Done':'Terminé',
        'Room empty? Press again to start':'Pièce vide\u00a0? Appuyez à nouveau pour démarrer',
        'Learn the empty room':'Apprendre la pièce vide',
        'Teaches the sensor what your empty room looks like.':'Apprend au capteur à quoi ressemble votre pièce vide.',
        'Last done {time}.':'Dernière fois\u00a0: {time}.',
        'Read settings from the sensor':'Lire les paramètres du capteur',
        'SENSOR SETTINGS':'PARAMÈTRES DU CAPTEUR',
        'Close settings':'Fermer les paramètres',
        'No settings found. Update the FP400 converter in Zigbee2MQTT.':'Aucun paramètre trouvé. Mettez à jour le convertisseur FP400 dans Zigbee2MQTT.',
        'ROOM':'PIÈCE',
        'Changes apply right away.':"Les modifications s'appliquent immédiatement.",
        'Save or discard your changes before you change how the sensor is mounted or turn the map.':'Enregistrez ou abandonnez vos modifications avant de changer la fixation du capteur ou de pivoter le plan.',
        '{label}: enter a number from {min} to {max}.':'{label}\u00a0: saisissez un nombre entre {min} et {max}.',
        'Saving {label}…':'Enregistrement de {label}…',
        'The sensor did not confirm {label}. Check it again in a moment.':"Le capteur n'a pas confirmé {label}. Vérifiez à nouveau dans un instant.",
        'Saved: {label}.':'Enregistré\u00a0: {label}.',
        'Room learning finished with code {code}.':'Apprentissage de la pièce terminé avec le code {code}.',
        'Room learning finished.':'Apprentissage de la pièce terminé.',
        'Leave the room empty, then press again. It takes about 10 seconds.':'Laissez la pièce vide, puis appuyez à nouveau. Cela prend environ 10\u00a0secondes.',
        'Learning…':'Apprentissage…',
        'Wait a moment: the sensor is still confirming how it is mounted.':'Un instant\u00a0: le capteur confirme encore sa fixation.',
        'Learning the room. Stay out for about 10 seconds.':'Apprentissage de la pièce en cours. Restez dehors pendant environ 10\u00a0secondes.',
        'No learning result from the sensor after 30 seconds. Try again with the room empty.':"Aucun résultat d'apprentissage du capteur après 30\u00a0secondes. Réessayez avec la pièce vide.",
        'Asked the sensor to forget target {n}…':"Demande d'oubli de la cible {n} envoyée au capteur…",
        'Target {n} is gone. If it comes back in the same spot, use Ignore this spot.':'La cible {n} a disparu. Si elle revient au même endroit, utilisez Ignorer cet endroit.',
        'The sensor still sees target {n}. If it is not a person, use Ignore this spot.':"Le capteur voit toujours la cible {n}. Si ce n'est pas une personne, utilisez Ignorer cet endroit.",
        'That spot is outside the sensor grid.':'Cet endroit est hors de la grille du capteur.',
        'Marked 1 × 1 m around target {n} to ignore. Save to apply, or click the dashed square to undo.':'Carré de 1\u00a0×\u00a01\u00a0m autour de la cible {n} marqué à ignorer. Enregistrez pour appliquer, ou cliquez sur le carré en pointillés pour annuler.',
        'Switch to software zones':'Passer aux zones logicielles',
        'Switch to native sensor zones':'Passer aux zones natives du capteur',
        'Enable native_zones in Zigbee2MQTT to use sensor zones':'Activez native_zones dans Zigbee2MQTT pour utiliser les zones du capteur',
        'Drag to paint sensor cells · Esc cancels':'Faites glisser pour peindre des cellules du capteur · Échap annule',
        'Drag to erase sensor cells · Esc cancels':'Faites glisser pour effacer des cellules du capteur · Échap annule',
        'Drag across the grid to draw a new zone':'Faites glisser sur la grille pour dessiner une nouvelle zone',
        'Drag to paint {area} cells · click a dashed shape to undo it':"Faites glisser pour peindre des cellules «\u00a0{area}\u00a0» · cliquez sur une forme en pointillés pour l'annuler",
        'Drag to erase {area} cells · click a dashed shape to undo it':"Faites glisser pour effacer des cellules «\u00a0{area}\u00a0» · cliquez sur une forme en pointillés pour l'annuler",
        'Choose Paint or Erase to edit sensor cells · wheel to zoom':'Choisissez Peindre ou Effacer pour modifier les cellules du capteur · molette pour zoomer',
        'Drag zone to move · corners to resize · wheel to zoom':'Faites glisser une zone pour la déplacer · coins pour redimensionner · molette pour zoomer',
        'Choose Paint or Erase to edit sensor cells, or pinch to zoom':'Choisissez Peindre ou Effacer pour modifier les cellules du capteur, ou pincez pour zoomer',
        'Drag the selected zone to move it, or pinch to zoom':'Faites glisser la zone sélectionnée pour la déplacer, ou pincez pour zoomer',
        'Drag empty space to pan · wheel to zoom · click a zone or a dot':'Faites glisser un espace vide pour déplacer · molette pour zoomer · cliquez sur une zone ou un point',
        'Zone {id} was not confirmed. Its unsaved edit is kept; check the connection and retry.':"La zone {id} n'a pas été confirmée. Sa modification non enregistrée est conservée\u00a0; vérifiez la connexion et réessayez.",
        'Wait for the sensor to confirm the zone empty delay.':"Attendez que le capteur confirme le délai d'absence de la zone.",
        'Zone {id} changed elsewhere. Discard these edits, then try again.':'La zone {id} a été modifiée ailleurs. Abandonnez ces modifications, puis réessayez.',
        'Wait for native zone {id} to connect.':'Attendez que la zone native {id} se connecte.',
        'Paint the replacement for zone {id}.':'Peignez le remplacement pour la zone {id}.',
        'Confirm writing or deleting sensor zone {id}.':"Confirmez l'écriture ou la suppression de la zone du capteur {id}.",
        "Zone {id} exceeds Home Assistant's 255-character limit. Shorten its name.":'La zone {id} dépasse la limite de 255\u00a0caractères de Home Assistant. Raccourcissez son nom.',
        'Saving zone {id} removal…':'Suppression de la zone {id}…',
        'Native zone {id} failed.':'Échec de la zone native {id}.',
        'Native zone {id} was not confirmed. Its unsaved edit is kept; check the connection and retry.':"La zone native {id} n'a pas été confirmée. Sa modification non enregistrée est conservée\u00a0; vérifiez la connexion et réessayez.",
        'Clearing every {area} cell…':'Effacement de toutes les cellules «\u00a0{area}\u00a0»…',
        'The sensor did not confirm clearing the {area} cells. Press Save to retry.':"Le capteur n'a pas confirmé l'effacement des cellules «\u00a0{area}\u00a0». Appuyez sur Enregistrer pour réessayer.",
        'Saving area edit {n} of {total}…':'Enregistrement de la modification de secteur {n} sur {total}…',
        'Area edit {n} was not confirmed by the sensor. It is still unsaved; press Save to retry.':"La modification de secteur {n} n'a pas été confirmée par le capteur. Elle n'est toujours pas enregistrée\u00a0; appuyez sur Enregistrer pour réessayer.",
        'Saved. The sensor now uses your areas.':'Enregistré. Le capteur utilise maintenant vos secteurs.',
        'Saved. Native zones are active on the sensor.':'Enregistré. Les zones natives sont actives sur le capteur.',
        'Saved. Your zones are active in Home Assistant.':'Enregistré. Vos zones sont actives dans Home Assistant.',
        '{n} saved.':'Enregistrés\u00a0: {n}.',
        'Could not save. Your edits are kept.':"Impossible d'enregistrer. Vos modifications sont conservées.",
    },
};
if(globalThis.customElements&&!customElements.get('fp400-zone-card')){
    customElements.define('fp400-zone-card',FP400ZoneCard);
    window.customCards=window.customCards||[];
    window.customCards.push({type:'fp400-zone-card',name:'Aqara FP400 Zone Card',description:'Draw presence zones, doorways and ignore spots for an Aqara FP400 on Zigbee2MQTT.',preview:false,documentationURL:'https://github.com/bobtekkk/aqara-fp400-zone-card'});
    console.info(`%c FP400-ZONE-CARD %c ${VERSION} `,'color:#09261b;background:#67e4b8;font-weight:700','color:#67e4b8;background:#101b24');
}
