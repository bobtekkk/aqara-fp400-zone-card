// Aqara FP400 (lumi.models.4447_8295) external converter for Zigbee2MQTT 2.x: software presence zones,
// interference blocks and position tracking. Builds on the community converter by jcastro (Zigbee2MQTT issue #33146).
// https://github.com/bobtekkk/aqara-fp400-zone-card (MIT License)
import {Zcl} from 'zigbee-herdsman';
import * as m from 'zigbee-herdsman-converters/lib/modernExtend';
import * as exposes from 'zigbee-herdsman-converters/lib/exposes';
import {logger} from 'zigbee-herdsman-converters/lib/logger';
import * as globalStore from 'zigbee-herdsman-converters/lib/store';
const e = exposes.presets;
const ea = exposes.access;
const NS = 'zhc:fp400';
// Vendor attributes confirmed by direct reads from this FP400.
const aqaraHumanCount = {
    cluster: 'aqaraFp400Radar',
    type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        if (msg.endpoint.ID !== 1) return;
        const count = msg.data.humanCount ?? msg.data[2];
        return typeof count === 'number' ? {human_count: count} : undefined;
    },
};
const aqaraActivityState = {
    cluster: 'aqaraFp400Location',
    type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        if (msg.endpoint.ID !== 1) return;
        const state = msg.data.activityState ?? msg.data[7];
        const values = ['unknown', 'active', 'still'];
        return Number.isInteger(state) && state >= 0 && state < values.length
            ? {activity_state: values[state]}
            : undefined;
    },
};
// Attribute IDs, ZCL types and write access discovered on this Zigbee device.
// Labels follow the FP400 protocol reference; physical effects require validation.
const configOptions = {
    installation_mode: {id: 0, type: 0x30, values: {unknown: 0, wall: 1, ceiling: 2}, description: 'Mounting mode; experimental Zigbee mapping. Unknown is read-only.'},
    side_installation: {id: 2, type: 0x30, values: {unknown: 0, wall: 1, left_corner: 2, right_corner: 3}, description: 'Wall or corner mounting; experimental Zigbee mapping. Unknown is read-only.'},
    coordinate_reverse: {id: 45, type: 0x30, values: {disabled: 0, enabled: 1, auto: 2}, description: 'Mounting direction / coordinate reversal; experimental Zigbee mapping'},
    human_count_enabled: {id: 35, type: 0x10, values: {ON: 1, OFF: 0}, description: 'Native human-count feature flag. Count reads can work while OFF; physical effect is not yet established'},
    ai_high_precision: {id: 41, type: 0x10, values: {ON: 1, OFF: 0}, description: 'AI enhanced person recognition'},
    ai_adaptive_sensitivity: {id: 42, type: 0x10, values: {ON: 1, OFF: 0}, description: 'AI adaptive detection sensitivity'},
    ai_entry_exit_recognition: {id: 43, type: 0x10, values: {ON: 1, OFF: 0}, description: 'AI entry and exit region recognition'},
    ai_interference_recognition: {id: 44, type: 0x10, values: {ON: 1, OFF: 0}, description: 'AI interference source recognition'},
    detection_direction: {id: 46, type: 0x30, values: {omnidirectional: 0, left_right: 1}, description: 'Movement detection direction'},
    proximity_distance: {id: 47, type: 0x30, values: {far: 0, medium: 1, near: 2}, description: 'Approach detection distance level; not the overall detection range'},
};
const configCluster = 'aqaraFp400Config';
const manufacturerOptions = {manufacturerCode: 0x115f};
function decodeConfig(data) {
    const result = {};
    for (const [key, option] of Object.entries(configOptions)) {
        const raw = data[key] ?? data[option.id];
        const value = Object.entries(option.values).find(([, number]) => number === Number(raw));
        if (raw !== undefined && value) result[key] = value[0];
    }
    return result;
}
const fp400ConfigReport = {
    cluster: configCluster, type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => msg.endpoint.ID === 1 ? decodeConfig(msg.data) : undefined,
};
const fp400ConfigControl = {
    key: Object.keys(configOptions),
    convertGet: async (entity, key, meta) => {
        await meta.device.getEndpoint(1).read(configCluster, [configOptions[key].id], manufacturerOptions);
    },
    convertSet: async (entity, key, value, meta) => {
        const option = configOptions[key];
        if (!Object.hasOwn(option.values, value)) throw new Error(`Invalid ${key}: ${value}`);
        const endpoint = meta.device.getEndpoint(1);
        if (['installation_mode', 'side_installation'].includes(key) && value === 'unknown') throw new Error('Unknown is a diagnostic value; choose an actual mounting mode');
        if (['installation_mode', 'side_installation'].includes(key)) await noticeLostMounting(meta.device, key);
        await endpoint.write(configCluster, {[option.id]: {value: option.values[value], type: option.type}}, manufacturerOptions);
        const readback = decodeConfig(await endpoint.read(configCluster, [configOptions[key].id], manufacturerOptions));
        if (readback[key] !== value) throw new Error(`${key} was not confirmed by the sensor`);
        await remember(meta.device, keptSetting(key), option.values[value]);
        return {state: readback};
    },
};
const fp400Learning = {
    key: ['spatial_learning'],
    convertSet: async (entity, key, value, meta) => {
        if (value !== 'start') throw new Error('spatial_learning accepts only start');
        // Acceptance is not completion. Never run automatically on configure.
        await meta.device.getEndpoint(1).command(configCluster, 'startLearning', {}, {
            ...manufacturerOptions, disableDefaultResponse: false, disableResponse: false,
        });
        return {state: {learning_state: 'accepted', learning_started_time: new Date().toISOString(), learning_result_code: null, learning_result_time: null}};
    },
};
const sensitivityValues = ['low', 'medium', 'high'];
const fp400SensitivityReport = {
    cluster: '128', type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        if (msg.endpoint.ID !== 1) return;
        const raw = msg.data[0];
        if (Number.isInteger(raw) && raw >= 0 && raw < 3) return {presence_sensitivity: sensitivityValues[raw]};
    },
};
const fp400AbsenceReport = {
    cluster: 'msOccupancySensing', type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        if (msg.endpoint.ID !== 1) return;
        const value = msg.data[3];
        if (Number.isInteger(value)) return {absence_timeout: value};
    },
};
const fp400SensitivityControl = {
    key: ['presence_sensitivity'],
    convertGet: async (entity, key, meta) => {await meta.device.getEndpoint(1).read(128, [0]);},
    convertSet: async (entity, key, value, meta) => {
        const level = sensitivityValues.indexOf(value);
        if (level < 0) throw new Error('Select low, medium or high sensitivity');
        const endpoint = meta.device.getEndpoint(1);
        await endpoint.write(128, {0: {value: level, type: 0x20}});
        const data = await endpoint.read(128, [0]);
        if (data[0] !== level) throw new Error('Sensitivity write was not confirmed');
        await remember(meta.device, keptSetting('presence_sensitivity'), level);
        return {state: {presence_sensitivity: value}};
    },
};
const fp400AbsenceControl = {
    key: ['absence_timeout'],
    convertGet: async (entity, key, meta) => {await meta.device.getEndpoint(1).read('msOccupancySensing', [3]);},
    convertSet: async (entity, key, value, meta) => {
        // The sensor reports 10 s as its minimum (attribute 4) but stores 0, which the Aqara app also allows.
        if (!Number.isInteger(value) || value < 0 || value > 300) throw new Error('Absence timeout must be 0..300 seconds');
        const endpoint = meta.device.getEndpoint(1);
        await endpoint.write('msOccupancySensing', {3: {value, type: 0x21}});
        const data = await endpoint.read('msOccupancySensing', [3]);
        if (data[3] !== value) throw new Error('Absence timeout write was not confirmed');
        await remember(meta.device, keptSetting('absence_timeout'), value);
        return {state: {absence_timeout: value}};
    },
};
// Community FP400 mapping: 20 rows of 16 half-metre cells. Attribute 20 stores
// excluded cells. Zigbee write access is confirmed; physical cutoff needs checking.
function boundaryBuffer(value) {
    if (Buffer.isBuffer(value)) return value;
    if (Array.isArray(value)) return Buffer.from(value);
    if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
    throw new Error('Invalid monitoring boundary response');
}
function decodeDepth(value) {
    const mask = boundaryBuffer(value);
    if (mask.length === 0) return 10;
    if (mask.length !== 40) return null;
    let allowedRows = 0, excluded = false;
    for (let row = 0; row < 20; row++) {
        const first = mask[row * 2], second = mask[row * 2 + 1];
        if (first === 0 && second === 0 && !excluded) allowedRows++;
        else if (first === 255 && second === 255) excluded = true;
        else return null;
    }
    return allowedRows / 2;
}
const fp400DepthReport = {
    cluster: configCluster, type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        if (msg.data[20] === undefined) return;
        try {return {detection_depth: decodeDepth(msg.data[20])};} catch {return;}
    },
};
const fp400DepthControl = {
    key: ['detection_depth'],
    convertGet: async (entity, key, meta) => {await meta.device.getEndpoint(1).read(configCluster, [20], manufacturerOptions);},
    convertSet: async (entity, key, value, meta) => {
        if (typeof value !== 'number' || value < 0.5 || value > 10 || !Number.isInteger(value * 2)) throw new Error('Forward depth must be 0.5..10 metres in 0.5 metre steps');
        const endpoint = meta.device.getEndpoint(1);
        const mask = Buffer.alloc(40, 255);
        mask.fill(0, 0, value * 4);
        await withDeviceLock(meta.device, async () => {
            const before = await endpoint.read(configCluster, [20], manufacturerOptions);
            if (decodeDepth(before[20]) === null) throw new Error('Existing custom-shaped boundary cannot be replaced by this depth control');
            await endpoint.write(configCluster, {20: {value: mask, type: 0x41}}, manufacturerOptions);
            const data = await endpoint.read(configCluster, [20], manufacturerOptions);
            if (!boundaryBuffer(data[20]).equals(mask)) throw new Error('Monitoring depth write was not confirmed');
            await remember(meta.device, keptSetting('monitoring_region'), mask);
        });
        return {state: {detection_depth: value}};
    },
};
// Mounting and region access/types confirmed by Zigbee discoverExt.
// Labels and geometry are community mappings and still need physical validation.
const installStatuses = ['level_facing_up', 'level_tilted_facing_up', 'level_reverse_tilted_facing_up',
    'side_facing_forward', 'side_reverse_facing_forward', 'top_facing_down', 'tilted_facing_down',
    'reverse_tilted_facing_down', 'invalid'];
const diagnosticAttributes = {installation_height: 4, installation_height_min: 5, installation_height_max: 6,
    installation_status: 7, installation_angle: 8, configured_zones: 16, maximum_zones: 17, learning_reporting_timeout: 22};
const regionAttributes = {entry_exit_region: 18, interference_region: 19, monitoring_region: 20};
function regionBuffer(value) {
    const mask = boundaryBuffer(value);
    if (mask.length !== 0 && mask.length !== 40) throw new Error('Unsupported region mask length');
    return mask.length === 0 ? Buffer.alloc(40) : mask;
}
// Native grid: 20 rows × 16 columns of 50 cm cells. Rows run near to far from y = y0: 0 on a wall, and -500 on
// the ceiling, where the grid is centred on the sensor (#19, measured on one sensor at 2.6 m). Columns run
// right to left: column 0 is x = 350..400 cm and x = 0 is the boundary of columns 7 and 8, as checked
// against the device's own zone assignment by github.com/RAR/ha-aqara-fp400.
export const gridStart = mounting => mounting === 'ceiling' ? -500 : 0;
export function worldToGrid(rect, y0 = 0) {
    const {x_min, x_max, y_min, y_max} = rect ?? {};
    if (![x_min, x_max, y_min, y_max].every(Number.isFinite) || x_min >= x_max || y_min >= y_max) {
        throw new Error('Rectangle needs x_min < x_max and y_min < y_max in centimetres');
    }
    const grid = {
        row_start: Math.max(0, Math.floor((y_min - y0) / 50)),
        row_end: Math.min(19, Math.ceil((y_max - y0) / 50) - 1),
        column_start: Math.max(0, 8 - Math.ceil(x_max / 50)),
        column_end: Math.min(15, 7 - Math.floor(x_min / 50)),
    };
    if (grid.row_start > grid.row_end || grid.column_start > grid.column_end) {
        throw new Error(`Rectangle is outside the sensor grid (x -400..400 cm, y ${y0}..${y0 + 1000} cm)`);
    }
    return grid;
}
// A shape drawn on a turned map arrives as corner points (cm). It covers the cells whose centre lies inside it.
// Must match polygonBits in the card (a test checks this).
export function polygonCells(points, y0 = 0) {
    if (!Array.isArray(points) || points.length < 3 || points.length > 16 ||
        !points.every(p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && Math.abs(v) <= 2000))) {
        throw new Error('points must be 3..16 [x, y] pairs in centimetres');
    }
    const bits = [];
    for (let bit = 0; bit < 320; bit++) {
        const x = 375 - (bit & 15) * 50, y = y0 + (bit >> 4) * 50 + 25;
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [xi, yi] = points[i], [xj, yj] = points[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) bits.push(bit);
    }
    if (!bits.length) throw new Error(`Shape is outside the sensor grid (x -400..400 cm, y ${y0}..${y0 + 1000} cm)`);
    return bits;
}
// Region masks and software zones are edited read-modify-write; overlapping edits would overwrite each other.
// A copy loaded in place (see the end of this file) shares the locks, so its edits also wait for the old copy's.
const copies = 'aqara-fp400-converter';
const deviceLocks = globalStore.getValue(copies, 'locks') ?? new Map();
function withDeviceLock(device, task) {
    const run = (deviceLocks.get(device.ieeeAddr) ?? Promise.resolve()).then(() => task());
    deviceLocks.set(device.ieeeAddr, run.catch(() => {}));
    return run;
}
const serializedSetting = control => ({...control, convertSet: (entity, key, value, meta) =>
    withDeviceLock(meta.device, () => control.convertSet(entity, key, value, meta))});
// The FP400 forgets its areas and mounting when it loses power (a Zigbee2MQTT restart keeps them), so every
// setting written through this converter is kept with the device and put back when the sensor has lost it.
// Settings made before this existed are taken over from the sensor at the first check.
const restorable = [
    ...Object.entries(configOptions).map(([name, option]) => ({name, endpoint: 1, cluster: configCluster, attribute: option.id, type: option.type, manufacturer: true})),
    {name: 'installation_height', endpoint: 1, cluster: configCluster, attribute: 4, type: 0x21, manufacturer: true},
    {name: 'presence_sensitivity', endpoint: 1, cluster: 128, attribute: 0, type: 0x20},
    {name: 'absence_timeout', endpoint: 1, cluster: 'msOccupancySensing', attribute: 3, type: 0x21},
    ...Object.entries(regionAttributes).map(([name, attribute]) => ({name, endpoint: 1, cluster: configCluster, attribute, type: 0x41, manufacturer: true})),
];
const keptSetting = name => restorable.find(setting => setting.name === name);
const savedKey = setting => `${setting.endpoint}/${setting.cluster}/${setting.attribute}`;
const isMask = setting => setting.type === 0x41;
const emptyMask = hex => !/[^0]/.test(hex);
// Masks are kept as hex, everything else as the raw number (booleans included).
function savedValue(setting, raw) {return isMask(setting) ? regionBuffer(raw).toString('hex') : Number(raw);}
// What a wiped sensor reports: no areas, no mounting. Nothing worth taking over. zigbee-herdsman turns a 0xFF ("no
// value") reply into NaN, which JSON then keeps as null: never a setting either.
function unsetValue(setting, value) {
    return isMask(setting) ? emptyMask(value) : !Number.isFinite(value) || ['installation_mode', 'side_installation', 'installation_height'].includes(setting.name) && value === 0;
}
// Setting a kept mounting again while the sensor reads it as unknown (as the card then shows) means it lost power and its
// announcement was missed: check everything again now, or the 5-minute read would take its emptied areas for its own change.
async function noticeLostMounting(device, name) {
    const setting = keptSetting(name), kept = device.meta?.fp400Saved?.[savedKey(setting)]?.value;
    if (kept === undefined || unsetValue(setting, kept)) return;
    try {if (!unsetValue(setting, await readSetting(device, setting))) return;} catch {return;} // the write itself reports an offline sensor
    restoreChecked.delete(device.ieeeAddr);restoreProgress.delete(device.ieeeAddr);
}
async function remember(device, setting, raw) {
    device.meta ??= {};
    device.meta.fp400Saved = {...device.meta.fp400Saved, [savedKey(setting)]: {...setting, value: savedValue(setting, raw)}};
    try {await device.save?.(); persistencePending.delete(device.ieeeAddr);}
    catch (error) {
        persistencePending.add(device.ieeeAddr);restoreChecked.delete(device.ieeeAddr);
        // The sensor took the setting, so the write still succeeds; the next poll saves it again.
        updateRestoreProgress(device, {status:'pending', error:`Configuration backup: ${error.message}`, attempt:0, nextAt:Date.now()+10000});
        logger.warning(`FP400 '${device.ieeeAddr}': could not save the setting backup, trying again soon: ${error.message}`, NS);
    }
}
async function readSetting(device, setting) {
    const data = await device.getEndpoint(setting.endpoint).read(setting.cluster, [setting.attribute], setting.manufacturer ? manufacturerOptions : {});
    const raw = data?.[setting.attribute] ?? data?.[setting.name];
    if (raw === undefined) throw new Error(`${setting.name} was not returned`);
    return savedValue(setting, raw);
}
// Puts back what the sensor lost and returns its names. An area is only put back when the sensor's is empty,
// because the sensor's own recognition may have changed it since. Throws when the sensor does not answer.
export async function restoreSettings(device) {
    // Every FP400 has areas, so this read tells an offline sensor from a setting its firmware lacks.
    await device.getEndpoint(1).read(configCluster, [regionAttributes.interference_region], manufacturerOptions);
    const saved = {...device.meta?.fp400Saved}, restored = [], failed = [], unsupported = [];
    // Only explicit ZCL statuses establish unsupported firmware, never a timeout or an empty reply.
    const classify = (name, error) => {
        if ([0x86,0xc3].includes(error?.code)) {if(savedKeyKnown(name))unsupported.push(name);}
        else failed.push(`${name}: ${error?.message ?? error}`);
    };
    const savedKeyKnown = name => Object.values(saved).some(setting=>setting.name===name);
    let adopted = false;
    // Converter 0.7.4 and older could keep a 0xFF reply (as null): drop it, so it is never written and can be taken over.
    for (const [key, setting] of Object.entries(saved)) if (!isMask(setting) && unsetValue(setting, setting.value)) {delete saved[key];adopted = true;}
    for (const setting of restorable) {
        if (saved[savedKey(setting)]) continue;
        try {
            const value = await readSetting(device, setting);
            if (!unsetValue(setting, value)) {saved[savedKey(setting)] = {...setting, value};adopted = true;}
        } catch (error) {classify(setting.name,error);}
    }
    if (adopted) {
        device.meta ??= {};
        device.meta.fp400Saved = saved;
        persistencePending.add(device.ieeeAddr);
    }
    if (persistencePending.has(device.ieeeAddr)) {
        try {await device.save?.();persistencePending.delete(device.ieeeAddr);}
        catch (error) {failed.push(`Configuration backup: ${error.message}`);}
    }
    // Mounting first and areas last, in case a new mounting makes the sensor redo its areas.
    const order = setting => {const index = restorable.findIndex(known => savedKey(known) === savedKey(setting));return index < 0 ? restorable.length : index;};
    for (const setting of Object.values(saved).sort((a, b) => order(a) - order(b))) {
        try {
            const zone = /^zone_(\d+)_(?:sensitivity|absence_timeout)$/.exec(setting.name);
            if (zone && (pendingNativeZone(device, Number(zone[1])) || (await device.getEndpoint(setting.endpoint).read('aqaraFp400Radar', [1], manufacturerOptions))[1] !== Number(zone[1]))) continue;
            const current = await readSetting(device, setting);
            if (current === setting.value || (isMask(setting) && (!emptyMask(current) || emptyMask(setting.value)))) continue;
            const value = isMask(setting) ? Buffer.from(setting.value, 'hex') : setting.value;
            await device.getEndpoint(setting.endpoint).write(setting.cluster, {[setting.attribute]: {value, type: setting.type}}, setting.manufacturer ? manufacturerOptions : {});
            if (await readSetting(device, setting) !== setting.value) throw new Error('not confirmed');
            restored.push(setting.name);
        } catch (error) {classify(setting.name,error);}
    }
    if (failed.length) logger.warning(`FP400 '${device.ieeeAddr}': could not check or put back ${failed.join(', ')}`, NS);
    return {restored, failed, unsupported};
}
// Checked after a Zigbee2MQTT start, after the sensor announces itself (it does when power returns),
// when the periodic area read finds a kept area wiped, and when a kept mounting is set again on a sensor that lost it.
const restoreChecked = new Set();
const persistencePending = new Set(), restoreProgress = new Map();
const restoreState = device => {
    const progress=restoreProgress.get(device.ieeeAddr);
    return {restore_status:progress?.status??'pending',restore_error:progress?.error??''};
};
function updateRestoreProgress(device, progress) {
    restoreProgress.set(device.ieeeAddr,progress);
    softwareZoneContexts.get(device.ieeeAddr)?.publish?.(restoreState(device));
}
const fp400RestoreDiagnostics = {
    key:['restore_status','restore_error'],
    convertGet:async(entity,key,meta)=>meta.publish(restoreState(meta.device)),
};
// Monitoring cells are stored as exclusions, so a clear bit means "selected".
function regionState(key, value) {
    let set = 0;
    for (let byte of regionBuffer(value)) for (; byte; byte &= byte - 1) set++;
    return `${key === 'monitoring_region' ? 320 - set : set} cells selected`;
}
function decodeInstallation(data) {
    const state = {};
    for (const [key, id] of Object.entries(diagnosticAttributes)) {
        const raw = data[id];
        if (raw === undefined) continue;
        if (key === 'installation_status') state[key] = installStatuses[raw] ?? `unknown_${raw}`;
        else if (key === 'configured_zones') {
            if (Array.isArray(raw)) {
                state[key] = JSON.stringify(raw);
                state.configured_zone_count = raw.length;
            }
        } else if (Number.isInteger(raw)) state[key] = raw;
    }
    for (const [key, id] of Object.entries(regionAttributes)) {
        if (data[id] === undefined) continue;
        try {
            state[key] = regionState(key, data[id]);
            state[`${areaOf(id)}_mask_hex`] = regionBuffer(data[id]).toString('hex');
        } catch { /* preserve last valid region */ }
    }
    return state;
}
const fp400InstallationReport = {
    cluster: configCluster, type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => msg.endpoint.ID === 1 ? decodeInstallation(msg.data) : undefined,
};
const fp400InstallationControl = {
    key: [...Object.keys(diagnosticAttributes), 'configured_zone_count'],
    convertGet: async (entity, key, meta) => {
        await meta.device.getEndpoint(1).read(configCluster, [diagnosticAttributes[key] ?? 16], manufacturerOptions);
    },
    convertSet: async (entity, key, value, meta) => {
        if (key !== 'installation_height') throw new Error('This installation diagnostic is read-only');
        if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Enter the actual mounting height in millimetres, greater than zero');
        const endpoint = meta.device.getEndpoint(1);
        await noticeLostMounting(meta.device, 'installation_height');
        const limits = await endpoint.read(configCluster, [5, 6], manufacturerOptions);
        // Zero limits mean the device has not supplied usable bounds, not a 0 mm maximum.
        if (limits[5] > 0 && value < limits[5]) throw new Error(`Minimum mounting height is ${limits[5]} mm`);
        if (limits[6] > 0 && value > limits[6]) throw new Error(`Maximum mounting height is ${limits[6]} mm`);
        await endpoint.write(configCluster, {4: {value, type: 0x21}}, manufacturerOptions);
        const data = await endpoint.read(configCluster, [4, 5, 6, 7, 8], manufacturerOptions);
        if (data[4] !== value) throw new Error('Mounting height was not confirmed by the sensor');
        await remember(meta.device, keptSetting('installation_height'), value);
        return {state: decodeInstallation(data)};
    },
};
// Read-modify-write of one region mask under the device lock, confirmed by reading it back.
async function writeRegion(device, id, change) {
    const endpoint = device.getEndpoint(1);
    return withDeviceLock(device, async () => {
        const current = await endpoint.read(configCluster, [id], manufacturerOptions);
        const mask = change(Buffer.from(regionBuffer(current[id])));
        await endpoint.write(configCluster, {[id]: {value: mask, type: 0x41}}, manufacturerOptions);
        const readback = await endpoint.read(configCluster, [id], manufacturerOptions);
        if (!regionBuffer(readback[id]).equals(mask)) throw new Error('Region write was not confirmed by the sensor');
        await remember(device, restorable.find(setting => isMask(setting) && setting.attribute === id), mask);
        const state = decodeInstallation(readback);
        if (id === regionAttributes.monitoring_region) state.detection_depth = decodeDepth(readback[id]);
        return {state};
    });
}
function gridBits({row_start, row_end, column_start, column_end}) {
    const bits = [];
    for (let row = row_start; row <= row_end; row++) for (let col = column_start; col <= column_end; col++) bits.push(row * 16 + col);
    return bits;
}
function setCells(mask, bits, on) {
    for (const bit of bits) {
        const flag = 0x80 >> (bit % 8);
        if (on) mask[bit >> 3] |= flag;
        else mask[bit >> 3] &= ~flag;
    }
    return mask;
}
// Raw grid editor. A set bit in the monitoring region excludes that cell, so "add" clears it there.
const fp400RegionControl = {
    key: Object.keys(regionAttributes).map(key => `${key}_edit`),
    convertSet: async (entity, key, value, meta) => {
        const region = key.replace(/_edit$/, '');
        if (!value || typeof value !== 'object' || !['add', 'remove'].includes(value.operation)) {
            throw new Error('Choose add or remove and specify the rectangle bounds');
        }
        const {row_start: r0, row_end: r1, column_start: c0, column_end: c1} = value;
        if (![r0, r1, c0, c1].every(Number.isInteger) || r0 < 0 || r1 > 19 || c0 < 0 || c1 > 15 || r0 > r1 || c0 > c1) {
            throw new Error('Rows must be 0..19, columns 0..15, with start not greater than end');
        }
        const selected = value.operation === 'add';
        return writeRegion(meta.device, regionAttributes[region],
            mask => setCells(mask, gridBits({row_start: r0, row_end: r1, column_start: c0, column_end: c1}), region === 'monitoring_region' ? !selected : selected));
    },
};
// World-coordinate (cm) editors for the three native area masks. A set bit marks the cell:
// interference = ignore movement there, entry_exit = doorway, edge = outside the room (not monitored).
const areaRegions = {interference: regionAttributes.interference_region, entry_exit: regionAttributes.entry_exit_region, edge: regionAttributes.monitoring_region};
function areaOf(id) {return Object.keys(areaRegions).find(area => areaRegions[area] === id);}
const fp400RegionGet = {
    key: [...Object.keys(regionAttributes), ...Object.keys(areaRegions).map(area => `${area}_mask_hex`)],
    convertGet: async (entity, key, meta) => {
        await meta.device.getEndpoint(1).read(configCluster, [regionAttributes[key] ?? areaRegions[key.replace(/_mask_hex$/, '')]], manufacturerOptions);
    },
};
const fp400AreaControl = {
    key: Object.keys(areaRegions).flatMap(area => [`${area}_zone_add`, `${area}_zone_remove`, `${area}_clear`]),
    convertSet: async (entity, key, value, meta) => {
        const area = Object.keys(areaRegions).find(name => key.startsWith(`${name}_`));
        if (key === `${area}_clear`) {
            if (value !== 'confirm') throw new Error(`Send 'confirm' to clear every ${area} cell`);
            return writeRegion(meta.device, areaRegions[area], () => Buffer.alloc(40));
        }
        const shape = typeof value === 'string' ? JSON.parse(value) : value, y0 = gridStart(meta.state?.installation_mode);
        const bits = shape?.points ? polygonCells(shape.points, y0) : gridBits(worldToGrid(shape, y0));
        return writeRegion(meta.device, areaRegions[area], mask => setCells(mask, bits, key.endsWith('_add')));
    },
};
// One group that fails (an unsupported attribute, or a zone list an Ember coordinator cut) must not stop the others,
// so every group is read and the first failure is reported afterwards.
async function refreshFp400Configuration(endpoint) {
    let failure;
    for (const attributes of [Object.values(configOptions).map(option => option.id), [4, 5, 6, 7, 8, 22], [16, 17], [18], [19], [20]]) {
        try {await endpoint.read(configCluster, attributes, manufacturerOptions);} catch (error) {failure ??= error;}
    }
    if (failure) throw failure;
}
const fp400Refresh = {
    key: ['refresh_configuration'],
    convertSet: async (entity, key, value, meta) => {
        if (value !== 'refresh') throw new Error('Select refresh');
        let failure;
        try {await refreshFp400Configuration(meta.device.getEndpoint(1));} catch (error) {failure = error;}
        await refreshZoneSettings(meta.device);
        if (failure) throw failure;
    },
};
const fp400LearningResult = {
    cluster: configCluster, type: ['raw'],
    convert: (model, msg) => {
        if (msg.endpoint.ID !== 1) return;
        const data = msg.data;
        // Observed full ZCL frame: 1c/0c 5f 11 TSN 8b 03 00 RESULT.
        // Ignore other event IDs, truncation and unknown framing.
        if (!Buffer.isBuffer(data) || data.length !== 8 || ![0x1c, 0x0c].includes(data[0]) ||
            data.readUInt16LE(1) !== 0x115f || data[4] !== 0x8b || data.readUInt16LE(5) !== 3) return;
        return {learning_state: 'result_received', learning_result_code: data[7], learning_result_time: new Date().toISOString()};
    },
};
const fp400AdditionalExposes = [
    e.numeric('installation_height', ea.ALL).withUnit('mm').withValueMin(0).withValueMax(65535).withValueStep(1).withCategory('config')
        .withDescription('Actual mounting height in millimetres. 0 means unconfigured; enter a positive measured height. Experimental Zigbee mapping.'),
    e.numeric('installation_height_min', ea.STATE_GET).withUnit('mm').withCategory('diagnostic').withDescription('Device-reported minimum mounting height; 0 means no usable limit reported'),
    e.numeric('installation_height_max', ea.STATE_GET).withUnit('mm').withCategory('diagnostic').withDescription('Device-reported maximum mounting height; 0 means no usable limit reported'),
    e.text('installation_status', ea.STATE_GET).withCategory('diagnostic').withDescription('Orientation reported by the sensor; community enum interpretation'),
    e.numeric('installation_angle', ea.STATE_GET).withUnit('°').withCategory('diagnostic').withDescription('Reported tilt angle; community interpretation'),
    e.numeric('maximum_zones', ea.STATE_GET).withCategory('diagnostic').withDescription('Maximum number of native detection zones'),
    e.numeric('configured_zone_count', ea.STATE_GET).withCategory('diagnostic').withDescription('Number of native zone records; not a person count'),
    e.text('configured_zones', ea.STATE_GET).withCategory('diagnostic').withDescription('Native zone records for protocol investigation; zone commands are not yet implemented'),
    e.numeric('learning_reporting_timeout', ea.STATE_GET).withUnit('s').withCategory('diagnostic').withDescription('Device learning reporting timeout; not a verified calibration duration'),
    e.enum('learning_state', ea.STATE, ['accepted', 'result_received']).withCategory('diagnostic').withDescription('Accepted means only command acknowledgement; result_received means event 3 was received'),
    e.numeric('learning_result_code', ea.STATE).withCategory('diagnostic').withDescription('Raw event 3 result: 0 is consistent with success in the community reference; interpretation remains provisional'),
    e.text('learning_started_time', ea.STATE).withCategory('diagnostic').withDescription('UTC time of the last learning command accepted during this converter installation'),
    e.text('learning_result_time', ea.STATE).withCategory('diagnostic').withDescription('UTC time of the last received learning result event'),
    e.enum('refresh_configuration', ea.SET, ['refresh']).withCategory('config').withDescription('Read mounting, AI, regions and native zone configuration from the sensor'),
    ...Object.entries({
        interference: 'Interference area: the sensor ignores movement in these cells (fan, curtain, TV).',
        entry_exit: 'Entry/exit area: doorways, where the sensor creates and drops targets faster.',
        edge: 'Outside the room: the sensor does not monitor these cells (behind a wall, a window, the next room).',
    }).flatMap(([area, purpose]) => [
        e.text(`${area}_zone_add`, ea.SET).withCategory('config')
            .withDescription(`${purpose} Adds a rectangle in centimetres, e.g. {"x_min":-100,"x_max":100,"y_min":50,"y_max":250}, or a turned shape as {"points":[[x,y],...]}.`),
        e.text(`${area}_zone_remove`, ea.SET).withCategory('config')
            .withDescription(`${purpose} Removes the cells inside a rectangle or shape (same JSON).`),
        e.text(`${area}_clear`, ea.SET).withCategory('config').withDescription(`${purpose} Send 'confirm' to clear every cell.`),
        e.text(`${area}_mask_hex`, ea.STATE_GET).withCategory('diagnostic')
            .withDescription('Raw cell mask, 80 hex characters (20 rows × 16 columns). Used by the zone card to draw the cells.'),
    ]),
    ...Object.keys(regionAttributes).flatMap(key => [
        e.text(key, ea.STATE_GET).withCategory('diagnostic').withDescription('Number of selected grid cells. Monitoring cells are included; interference cells are marked as interference sources. Use the rectangle editor to change a region. Geometry is experimental.'),
        e.composite(`${key}_edit`, `${key}_edit`, ea.SET).withCategory('config')
            .withDescription('Experimental rectangle editor. Add/remove selected cells while preserving other cells. Rows 0..19 near to far; column 0 is at x = +4 m, column 15 at x = -4 m.')
            .withFeature(e.enum('operation', ea.SET, ['add', 'remove']))
            .withFeature(e.numeric('row_start', ea.SET).withValueMin(0).withValueMax(19).withValueStep(1))
            .withFeature(e.numeric('row_end', ea.SET).withValueMin(0).withValueMax(19).withValueStep(1))
            .withFeature(e.numeric('column_start', ea.SET).withValueMin(0).withValueMax(15).withValueStep(1))
            .withFeature(e.numeric('column_end', ea.SET).withValueMin(0).withValueMax(15).withValueStep(1)),
    ]),
];
// EP3..10 returned native zone IDs 1..8. Their two configuration attributes
// are readable/writable even while the native zone-definition list is empty.
const zoneSlots = Array.from({length: 8}, (_, index) => ({zone: index + 1, endpoint: index + 3}));
const zoneSettingKeys = zoneSlots.flatMap(({zone}) => [`zone_${zone}_sensitivity`, `zone_${zone}_absence_timeout`]);
const fp400ZoneSettingsReport = {
    cluster: '128', type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        const zone = reportedZoneId(msg.device, msg.endpoint.ID);
        const raw = msg.data[0];
        if (zone && !pendingNativeZone(msg.device, zone) && Number.isInteger(raw) && raw >= 0 && raw < 3) {
            return {[`zone_${zone}_sensitivity`]: sensitivityValues[raw]};
        }
    },
};
const fp400ZoneAbsenceReport = {
    cluster: 'msOccupancySensing', type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        const zone = reportedZoneId(msg.device, msg.endpoint.ID);
        const value = msg.data[3];
        if (zone && !pendingNativeZone(msg.device, zone) && Number.isInteger(value)) return {[`zone_${zone}_absence_timeout`]: value};
    },
};
function pendingNativeZone(device, id) {
    const record = device.meta?.fp400NativeZones?.[id];
    return record?.status === 'pending' || record?.settleUntil > Date.now();
}
async function zoneSettingEndpoint(device, id) {
    if (pendingNativeZone(device, id)) throw new Error('Native zone is initializing; wait until ready before changing its settings');
    const endpoints = await readNativeZoneMap(device);
    const endpoint = device.getEndpoint(endpoints.get(id) ?? id + 2);
    // Empty slots remain configurable on this firmware, but only for their actual ZoneID.
    if ((await endpoint.read('aqaraFp400Radar', [1], manufacturerOptions))[1] !== id) throw new Error('Native zone ID does not match this endpoint');
    return endpoint;
}
async function writeZoneSetting(device, id, endpoint, key, value) {
    const sensitivity = key.endsWith('_sensitivity');
    const encoded = sensitivity ? sensitivityValues.indexOf(value) : value;
    if (sensitivity ? encoded < 0 : (!Number.isInteger(value) || value < 0 || value > 300)) {
        throw new Error(sensitivity ? 'Select low, medium or high sensitivity' : 'Zone absence timeout must be 0..300 seconds');
    }
    if (!sensitivity) {
        const bounds = (await endpoint.read('msOccupancySensing', [4]))[4];
        const minimum = bounds?.[0]?.elmVal, maximum = bounds?.[1]?.elmVal;
        if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum > maximum) throw new Error('Sensor did not return usable zone timeout bounds');
        // The sensor stores 0 although it reports a minimum of 10 s.
        if (value > maximum) throw new Error(`Zone timeout must be 0..${maximum} seconds`);
    }
    const cluster = sensitivity ? 128 : 'msOccupancySensing', attribute = sensitivity ? 0 : 3;
    await endpoint.write(cluster, {[attribute]: {value: encoded, type: sensitivity ? 0x20 : 0x21}});
    if ((await endpoint.read(cluster, [attribute]))[attribute] !== encoded) throw new Error('Zone setting was not confirmed by the sensor');
    // A zone may move to another endpoint after removal/recreation.
    for (const [savedId, setting] of Object.entries(device.meta.fp400Saved ?? {})) if (setting.name === key) delete device.meta.fp400Saved[savedId];
    await remember(device, {name: key, endpoint: endpoint.ID, cluster, attribute, type: sensitivity ? 0x20 : 0x21}, encoded);
    return {[key]: value};
}
const fp400ZoneSettingsControl = {
    key: zoneSettingKeys,
    convertGet: async (entity, key, meta) => withDeviceLock(meta.device, async () => {
        const endpoint = await zoneSettingEndpoint(meta.device, Number(key.split('_')[1]));
        await endpoint.read(key.endsWith('_sensitivity') ? 128 : 'msOccupancySensing', [key.endsWith('_sensitivity') ? 0 : 3]);
    }),
    // toZigbee wraps this in serializedSetting, which takes the device lock.
    convertSet: async (entity, key, value, meta) => {
        const id = Number(key.split('_')[1]);
        const endpoint = await zoneSettingEndpoint(meta.device, id);
        return {state: await writeZoneSetting(meta.device, id, endpoint, key, value)};
    },
};
const fp400CapacityReport = {
    cluster: 'aqaraFp400Location', type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        const value = msg.data[0];
        if (msg.endpoint.ID === 1 && Number.isInteger(value)) return {maximum_detection_targets: value};
    },
};
const fp400CapacityGet = {
    key: ['maximum_detection_targets'],
    convertGet: async (entity, key, meta) => {
        await meta.device.getEndpoint(1).read('aqaraFp400Location', [0], manufacturerOptions);
    },
};
async function refreshZoneSettings(device) {
    for (const {endpoint} of zoneSlots) {
        for (const [cluster, attributes] of [[128, [0]], ['msOccupancySensing', [3]]]) {
            try {await device.getEndpoint(endpoint).read(cluster, attributes);} catch { /* preserve other zone readings */ }
        }
    }
    try {await device.getEndpoint(1).read('aqaraFp400Location', [0], manufacturerOptions);} catch {}
}
const fp400ZoneExposes = [
    ...zoneSlots.flatMap(({zone}) => [
        e.enum(`zone_${zone}_sensitivity`, ea.ALL, sensitivityValues).withCategory('config')
            .withDescription(`Sensitivity of native zone slot ${zone}. Does not create its detection area. Zigbee access confirmed; physical independence pending validation.`),
        e.numeric(`zone_${zone}_absence_timeout`, ea.ALL).withUnit('s').withValueMin(0).withValueMax(300).withValueStep(1).withCategory('config')
            .withDescription(`Absence confirmation time of native zone slot ${zone}. Does not create its detection area; readback confirms writes.`),
    ]),
    e.numeric('maximum_detection_targets', ea.STATE_GET).withCategory('diagnostic')
        .withDescription('Device-reported tracking capacity; not the current people count'),
];

// Native geometry is acknowledged by the sensor; software rectangles remain independent.
const nativeContexts = new Map();
function nativeContext(device) {
    let context = nativeContexts.get(device.ieeeAddr);
    if (!context) {context = {endpoints: null, readings: {}, error: '', dirty: true, enabled: false}; nativeContexts.set(device.ieeeAddr, context);}
    return context;
}
function reportedZoneId(device, endpoint) {
    const map = nativeContext(device).endpoints;
    const mapped = [...(map ?? [])].find(([, ep]) => ep === endpoint)?.[0];
    const slot = zoneSlots.find(slot => slot.endpoint === endpoint)?.zone;
    const id = mapped ?? (map?.has(slot) ? undefined : slot);
    return id >= 1 && id <= 8 ? id : undefined;
}
function nativeRequest(meta) {
    if (meta.options?.native_zones !== true) throw new Error('Enable the native_zones device option first');
    const context = nativeContext(meta.device);
    context.enabled = true; context.publish = meta.publish;
    return context;
}
// Zone types from Aqara's ZoneTypeEnum. Firmware 0062 watches a bed zone more closely for someone asleep (its Matter
// twin's notes; not confirmed on Zigbee). Every other zone is written as "other".
const zoneTypes = {other: 0, bed: 0x36};
export function parseNativeZone(value) {
    if (typeof value === 'string' && value.length > 255) throw new Error('Native zone JSON must fit 255 characters');
    const input = value === 'clear' ? {clear: true} : typeof value === 'string' ? JSON.parse(value) : value;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Native zone must be a JSON object or clear');
    if (Object.hasOwn(input, 'absence_timeout')) throw new Error('Use the separate zone_N_absence_timeout number setting; native zone JSON contains only name and mask_hex');
    if (input.overwrite !== undefined && input.overwrite !== true) throw new Error('overwrite must be true when explicitly replacing an unmanaged zone');
    if (input.clear === true && Object.keys(input).some(key => !['clear', 'overwrite'].includes(key))) throw new Error('Clear cannot include zone geometry');
    if (input.clear === true) return {config: null, overwrite: input.overwrite === true};
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 32) throw new Error('Zone name must be 1..32 characters and not blank');
    if (typeof input.mask_hex !== 'string' || !/^[0-9a-f]{80}$/i.test(input.mask_hex) || !/[^0]/.test(input.mask_hex)) throw new Error('Native mask must contain 80 hex characters and at least one selected cell');
    if (input.type !== undefined && input.type !== 'bed') throw new Error('Native zone type must be bed, or left out for an ordinary zone');
    const config = {name: input.name, mask_hex: input.mask_hex.toLowerCase(), ...(input.type === 'bed' ? {type: 'bed'} : {})};
    if (JSON.stringify({...config, ...(input.overwrite ? {overwrite: true} : {})}).length > 255) throw new Error('Native zone JSON must fit 255 characters');
    return {config, overwrite: input.overwrite === true};
}
export async function readNativeZoneMap(device) {
    const context = nativeContext(device);
    try {
        const raw = (await device.getEndpoint(1).read('aqaraFp400Radar', [0], manufacturerOptions))[0];
        if (!Array.isArray(raw) || raw.some(ep => !Number.isInteger(ep) || ep < 3 || ep > 240) || new Set(raw).size !== raw.length) throw new Error('Sensor did not return a complete native endpoint list');
        const endpoints = new Map();
        for (const endpoint of raw) {
            const id = (await device.getEndpoint(endpoint).read('aqaraFp400Radar', [1], manufacturerOptions))[1];
            if (!Number.isInteger(id) || id < 0 || id > 255 || endpoints.has(id)) throw new Error('Sensor returned an invalid or ambiguous native zone ID');
            endpoints.set(id, endpoint);
        }
        for (const id of Object.keys(context.readings)) if (context.endpoints?.get(Number(id)) !== endpoints.get(Number(id))) delete context.readings[id];
        context.endpoints = endpoints; context.error = ''; context.dirty = false;
        return endpoints;
    } catch (error) {
        // Failed reads do not invalidate the last complete map or its telemetry.
        context.error = error.message; context.dirty = true;
        throw error;
    }
}
export function nativeZoneState(device) {
    const context = nativeContext(device), state = {};
    if (!context.enabled) return state;
    for (let id = 1; id <= 8; id++) {
        const key = `native_zone_${id}`, record = device.meta?.fp400NativeZones?.[id];
        const known = context.endpoints !== null, exists = context.endpoints?.has(id);
        const confirmed = record?.status === 'ready' && known && exists === (record.config !== null);
        const config = record?.config ? {name: record.config.name, mask_hex: record.config.mask_hex, ...(record.config.type ? {type: record.config.type} : {})} : null;
        state[`${key}_config`] = confirmed ? config === null ? 'clear' : JSON.stringify(config) : known && !exists && !record ? 'clear' : 'unmanaged';
        state[`${key}_status`] = record?.status === 'pending' ? 'pending' : record?.status === 'error' || (!known && context.error) ? 'error' : 'ready';
        state[`${key}_error`] = (record?.error || (!known && context.error) || '').slice(0, 255);
        state[`${key}_occupancy`] = known && exists ? context.readings[id]?.occupancy ?? null : null;
        state[`${key}_count`] = known && exists ? context.readings[id]?.count ?? null : null;
    }
    return state;
}
const fp400NativeReport = {
    cluster: 'msOccupancySensing', type: ['attributeReport', 'readResponse'],
    convert: (model, msg, publish, options) => {
        const context = nativeContext(msg.device);
        context.enabled = options?.native_zones === true;
        if (!context.enabled) return;
        context.publish = publish;
        const id = [...(context.endpoints ?? [])].find(([, endpoint]) => endpoint === msg.endpoint.ID)?.[0];
        if (id === undefined || id < 1 || id > 8) return;
        const readings = context.readings[id] ??= {};
        const count = msg.data.humanCount ?? msg.data[2];
        if (msg.cluster === 'msOccupancySensing' && Number.isInteger(msg.data.occupancy)) readings.occupancy = (msg.data.occupancy & 1) !== 0;
        else if (['aqaraFp400Radar', '64523'].includes(String(msg.cluster)) && Number.isInteger(count)) readings.count = count;
        else return;
        return nativeZoneState(msg.device);
    },
};
async function readNativeReadings(device, endpoints) {
    const context = nativeContext(device);
    for (const [id, endpoint] of endpoints) {
        if (id < 1 || id > 8) continue;
        for (const [cluster, attribute, key] of [['msOccupancySensing', 'occupancy', 'occupancy'], ['aqaraFp400Radar', 'humanCount', 'count']]) {
            try {
                const raw = (await device.getEndpoint(endpoint).read(cluster, [attribute], key === 'count' ? manufacturerOptions : {}))[attribute];
                if (Number.isInteger(raw)) (context.readings[id] ??= {})[key] = key === 'occupancy' ? (raw & 1) !== 0 : raw;
            } catch { /* an unavailable reading is not zero */ }
        }
    }
}
async function publishNative(device, extra = {}) {
    const context = nativeContext(device);
    if (!context.enabled || context.stopped) return;
    if (context.publish) await context.publish({...nativeZoneState(device), ...extra});
    // onEvent has no publish callback; a read response takes the normal heartbeat path.
    else try {await device.getEndpoint(1).read('aqaraFp400Radar', ['humanCount'], manufacturerOptions);} catch {}
}
async function nativeFailure(device, id, error) {
    const record = device.meta.fp400NativeZones[id];
    record.status = 'error'; record.error = error.message;
    try {await device.save();} catch { /* the persisted pending record remains uncertain after restart */ }
}
async function finishNativeZone(device, id, endpoints) {
    const context = nativeContext(device), record = device.meta.fp400NativeZones[id];
    const endpoint = endpoints.get(id), extra = {};
    if (record.config) {
        if (endpoint === undefined) throw new Error('Native zone has no endpoint after the command');
        // Firmware that does not know a zone type can keep the zone as an ordinary one. With two zones or more the list
        // no longer fits the 80 bytes an Ember coordinator passes on (zigbee-herdsman#1886); then the type stays unchecked.
        if (record.config.type) {
            let zones;
            try {zones = (await device.getEndpoint(1).read(configCluster, [16], manufacturerOptions))[16];} catch {/* unchecked */}
            const type = nativeZoneType(zones, id);
            if (type !== undefined && type !== zoneTypes[record.config.type]) throw new Error(`The sensor kept this zone, but not as a ${record.config.type} zone. Its firmware may not support that.`);
        }
        const key = `zone_${id}_absence_timeout`;
        const saved = Object.values(device.meta.fp400Saved ?? {}).find(setting => setting.name === key);
        if (record.settleUntil !== undefined && saved) Object.assign(extra, await writeZoneSetting(device, id, device.getEndpoint(endpoint), key, saved.value));
        else {
            const value = (await device.getEndpoint(endpoint).read('msOccupancySensing', [3]))[3];
            if (!Number.isInteger(value)) throw new Error('Native zone timeout was not returned');
            extra[key] = value;
        }
    } else {
        if (endpoint !== undefined) throw new Error('Native zone still exists after removal');
        // A later zone with this ID may belong to another controller, so neither of its settings is put back onto it.
        for (const [key, setting] of Object.entries(device.meta.fp400Saved ?? {})) {
            if ([`zone_${id}_absence_timeout`, `zone_${id}_sensitivity`].includes(setting.name)) delete device.meta.fp400Saved[key];
        }
    }
    const coordinator = context.coordinator ?? device.getEndpoint(1).binds.find(bind => bind.cluster.ID === 0x0406)?.target;
    if (!coordinator) throw new Error('Reconfigure the device to create its coordinator binding');
    await configureNativeReporting(device, coordinator, endpoints);
    await readNativeReadings(device, endpoints);
    if (context.stopped) throw new Error('Native zone confirmation was interrupted');
    const {settleUntil, ...confirmed} = record;
    device.meta.fp400NativeZones[id] = {...confirmed, status: 'ready'};
    await device.save();
    return extra;
}
const fp400NativeControl = {
    key: Array.from({length: 8}, (_, i) => `native_zone_${i + 1}_config`),
    convertGet: async (entity, key, meta) => {
        nativeRequest(meta);
        try {await withDeviceLock(meta.device, async () => {const endpoints = await readNativeZoneMap(meta.device); await readNativeReadings(meta.device, endpoints);});}
        finally {meta.publish(nativeZoneState(meta.device));}
    },
    convertSet: async (entity, key, value, meta) => {
        const context = nativeRequest(meta);
        const id = Number(key.split('_')[2]), {config, overwrite} = parseNativeZone(value), device = meta.device;
        return withDeviceLock(device, async () => {
            const previous = device.meta.fp400NativeZones?.[id];
            let append = false, changed = false;
            try {
                const endpoints = await readNativeZoneMap(device), endpoint = endpoints.get(id);
                if (endpoint !== undefined && (!previous || previous.config === null) && !overwrite) throw new Error('Native zone already exists outside this card; confirm overwrite first');
                append = config !== null && endpoint === undefined;
                if (append) {
                    const maximum = (await device.getEndpoint(1).read(configCluster, [17], manufacturerOptions))[17];
                    if (!Number.isInteger(maximum) || maximum < 1 || endpoints.size >= maximum) throw new Error('Native zone capacity is unavailable or full');
                }
                const record = {config, status: 'pending', error: '', ...(config && previous?.settleUntil ? {settleUntil: previous.settleUntil} : {})};
                device.meta.fp400NativeZones = {...device.meta.fp400NativeZones, [id]: record}; changed = true;
                await device.save();
                delete context.readings[id];
                meta.publish(nativeZoneState(device));
                if (config || endpoint !== undefined) {
                    const command = config ? append ? 'appendZone' : 'updateZone' : 'removeZone';
                    const args = config ? {zone: [{elmType: 0x20, elmVal: id}, {elmType: 0x30, elmVal: zoneTypes[config.type ?? 'other']},
                        {elmType: 0x41, elmVal: Buffer.from(config.mask_hex, 'hex')}, {elmType: 0x10, elmVal: 1}]} : {zoneId: id};
                    const result = await device.getEndpoint(1).command(configCluster, command, args, {...manufacturerOptions, disableDefaultResponse: false, disableResponse: false});
                    if (result?.errorCode !== 0) throw new Error(`Native ${command} was not acknowledged: ${JSON.stringify(result)}`);
                }
                if (context.stopped) throw new Error('Native zone save was interrupted');
                // shortcut: a new endpoint reset its timeout about 10 s after append on the observed FP400.
                // There is no documented ready event; wait at least 20 s using the existing 10 s poll.
                if (append) {record.settleUntil = Date.now() + 20000; await device.save();}
                let after = await readNativeZoneMap(device);
                // The sensor can still list a removed zone for a moment after acknowledging the removal.
                for (let wait = 0; !config && after.has(id) && wait < 10; wait++) {
                    await new Promise(resolve => setTimeout(resolve, 500));
                    after = await readNativeZoneMap(device);
                }
                if (context.stopped) throw new Error('Native zone save was interrupted');
                if (record.settleUntil > Date.now()) return {state: nativeZoneState(device)};
                const extra = await finishNativeZone(device, id, after);
                return {state: {...nativeZoneState(device), ...extra}};
            } catch (error) {
                if (changed) {
                    if (append) device.meta.fp400NativeZones[id].settleUntil = Date.now() + 20000;
                    await nativeFailure(device, id, error);
                }
                if (!context.stopped) meta.publish({...nativeZoneState(device), [`native_zone_${id}_status`]: 'error', [`native_zone_${id}_error`]: error.message.slice(0, 255)});
                throw error;
            }
        });
    },
};
async function maintainNativeZones(device, refresh = false) {
    const context = nativeContext(device);
    if (!context.enabled) return;
    await withDeviceLock(device, async () => {
        let endpoints, changed = false, extra = {};
        if (refresh || context.dirty) {
            try {endpoints = await readNativeZoneMap(device); await readNativeReadings(device, endpoints); changed = true;} catch { /* retry failed maps on the next 10 s poll */ }
        }
        for (const [id, record] of Object.entries(device.meta.fp400NativeZones ?? {})) {
            if (record.status !== 'pending' || record.settleUntil === undefined || record.settleUntil > Date.now()) continue;
            try {
                endpoints ??= await readNativeZoneMap(device);
                if (context.stopped) return;
                Object.assign(extra, await finishNativeZone(device, Number(id), endpoints));
            } catch (error) {await nativeFailure(device, id, error);}
            changed = true;
        }
        if (changed && !context.stopped) await publishNative(device, extra);
    });
}
const nativeZoneExposes = Array.from({length: 8}, (_, i) => {
    const key = `native_zone_${i + 1}`;
    return [e.text(`${key}_config`, ea.ALL).withCategory('config').withDescription('Sensor zone JSON: name and mask_hex (80 hex characters), and type "bed" for a bed (firmware 0062 and later). clear removes it. Use overwrite:true to replace an unmanaged ID. Timeout uses the separate zone number setting.'),
        e.enum(`${key}_status`, ea.STATE, ['ready', 'pending', 'error']).withCategory('diagnostic'),
        e.text(`${key}_error`, ea.STATE).withCategory('diagnostic'),
        e.binary(`${key}_occupancy`, ea.STATE, true, false).withDescription('Presence reported by this native sensor zone; independent of software zones'),
        e.numeric(`${key}_count`, ea.STATE).withDescription('People reported by this native sensor zone')];
}).flat();
const fp400NativeLifecycle = {
    isModernExtend: true,
    onEvent: [async event => {
        if (!['start', 'deviceAnnounce', 'deviceOptionsChanged'].includes(event.type)) return;
        const {device, options} = event.data, context = nativeContext(device);
        context.enabled = options.native_zones === true;
        if (event.type === 'deviceOptionsChanged') {
            if (event.data.from.native_zones === event.data.to.native_zones) return;
            event.data.deviceExposesChanged();
        }
        await withDeviceLock(device, async () => {
            if (event.type !== 'deviceOptionsChanged' || !context.enabled) {
                for (const [id, record] of Object.entries(device.meta.fp400NativeZones ?? {})) {
                    if (record.status === 'pending') await nativeFailure(device, id, new Error('Native zone confirmation was interrupted; retry to confirm geometry'));
                }
            }
            context.dirty = true;
        });
        await maintainNativeZones(device, true);
    }],
};
// Captured Aqara 8A records carry the same scalar values as Report Attributes.
export function decodeAttributeSync(cluster, data) {
    if (!Buffer.isBuffer(data) || data.length < 5 || ![0x0c, 0x1c].includes(data[0]) || data.readUInt16LE(1) !== 0x115f || data[4] !== 0x8a) return;
    const fields = {msOccupancySensing: {0: [0x18, 1, 'occupancy'], 3: [0x21, 2, '3']},
        msIlluminanceMeasurement: {0: [0x21, 2, 'measuredValue']},
        aqaraFp400Radar: {2: [0x21, 2, 'humanCount']}, aqaraFp400Location: {7: [0x30, 1, 'activityState']}};
    const names = {'1030': 'msOccupancySensing', '1024': 'msIlluminanceMeasurement', '64523': 'aqaraFp400Radar', '64524': 'aqaraFp400Location'};
    const schema = fields[names[cluster] ?? cluster], values = {};
    if (!schema || data.length === 5) return;
    for (let offset = 5; offset < data.length;) {
        if (offset + 3 > data.length) return;
        const id = data.readUInt16LE(offset), field = schema[id];
        if (!field || data[offset + 2] !== field[0] || offset + 3 + field[1] > data.length) return;
        values[field[2]] = values[id] = field[1] === 1 ? data[offset + 3] : data.readUInt16LE(offset + 3);
        offset += 3 + field[1];
    }
    return values;
}
const attributeSyncConverters = ['msOccupancySensing', 'msIlluminanceMeasurement', 'aqaraFp400Radar', 'aqaraFp400Location', 64523, 64524].map(cluster => ({
    cluster, type: ['raw'],
    convert: async (model, msg, publish, options, meta) => {
        const data = decodeAttributeSync(cluster, msg.data);
        if (!data) return;
        const report = {...msg, cluster: ({64523: 'aqaraFp400Radar', 64524: 'aqaraFp400Location'})[msg.cluster] ?? msg.cluster, type: 'attributeReport', data, meta: {...msg.meta, zclTransactionSequenceNumber: msg.data[3]}};
        const state = {};
        for (const converter of model.fromZigbee) {
            if (String(converter.cluster) === String(report.cluster) && converter.type.includes('attributeReport')) Object.assign(state, await converter.convert(model, report, publish, options, meta));
        }
        return state;
    },
}));

// FC0C event 0: the target list. Records follow Aqara's TargetLocationInfo struct (matter-js/matterjs-server#1298):
// id, x, y, three fields that firmware 0060 changed, target type, posture and native zone. Up to 0051 the three are the
// cell (row << 8 | col), the activity (1 moving, 2 still) and a fall flag. From 0060 they are the number of points that
// move (above 0: the target moves, even in place), the points that only breathe, and a tracker diagnostic.
// Ember coordinators pass on only the first 80 bytes (zigbee-herdsman#1886), which cuts reports with 3 or more targets.
// Returns every target whose position and movement arrived, and how many the sensor reported.
// Anything that does not parse throws: an unreadable report never becomes an empty room.
const targetTypes = ['person', 'not_person', 'fan', 'pet', 'curtain', 'plant', 'vacuum', 'air_purifier', 'child'];
const postures = ['walk', 'sit', 'stand', 'lie', 'fall', 'suspected_fall'];
export function decodeTrackingFrame(data, firmware) {
    if (!Buffer.isBuffer(data) || data.length < 7 || ![0x0c, 0x1c].includes(data[0]) ||
        data.readUInt16LE(1) !== 0x115f || data[4] !== 0x8b || data.readUInt16LE(5) !== 0) return undefined;
    if (data.length < 10 || data[7] !== 0x4c) throw new Error('Unsupported tracking array');
    const reported = data.readUInt16LE(8);
    if (reported > 10 || data.length > 10 + 25 * reported) throw new Error('Invalid tracking frame');
    const byId = new Map();
    let duplicates = 0;
    const tags = [[0,9],[1,0],[2,0x20],[4,0x29],[7,0x29],[10,0x29],[13,0x29],[16,0x21],[19,0x30],[21,0x30],[23,0x20]];
    for (let index = 0; index < reported; index++) {
        const r = data.subarray(10 + index * 25, 35 + index * 25);
        if (r.length < 16) break; // cut off before this target's movement
        if (tags.some(([offset, tag]) => offset < r.length && r[offset] !== tag)) throw new Error('Invalid tracking record');
        // Firmware 0063 can repeat a target id in one otherwise valid frame; keep the fuller copy rather than rejecting the frame.
        const prev = byId.get(r[3]);
        if (prev) {duplicates++; if (r.length >= prev.length) byId.set(r[3], r);}
        else byId.set(r[3], r);
    }
    const records = [...byId.values()];
    // The version can be from before an update; a diagnostic above 1 cannot be a fall flag, so it shows the new layout.
    const points = firmware >= 60 || records.some(r => r.length >= 19 && r.readUInt16LE(17) > 1);
    const targets = records.map(r => {
        const t = {id:r[3], x:r.readInt16LE(5), y:r.readInt16LE(8)}, a = r.readInt16LE(11), b = r.readInt16LE(14);
        if (points) Object.assign(t, {moving_points:a, micro_points:b, moving:a > 0}, r.length >= 19 ? {tracking_state:r.readUInt16LE(17)} : {});
        else Object.assign(t, {cell:a, activity:b}, b === 1 || b === 2 ? {moving:b === 1} : {}, r.length >= 19 ? {fall:r.readUInt16LE(17)} : {});
        if (r.length >= 21 && targetTypes[r[20]]) t.type = targetTypes[r[20]];
        if (r.length >= 23 && postures[r[22]]) t.posture = postures[r[22]];
        if (r.length === 25) t.zone = r[24];
        return t;
    });
    return {targets, reported: reported - duplicates};
}
// Software zones use the observed x/y coordinates (approximately centimetres).
// Geometry must be checked in the room. They never write native zone records.
export function parseSoftwareZone(value) {
    if (value === 'clear' || value === null || value === '') return null;
    if (typeof value === 'string') value = JSON.parse(value);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Zone must be an object or clear');
    const zone = {name:value.name ?? 'Zone', x_min:value.x_min, x_max:value.x_max,
        y_min:value.y_min, y_max:value.y_max, absence_timeout:value.absence_timeout ?? 3};
    if (typeof zone.name !== 'string' || !zone.name.trim() || zone.name.length > 32) throw new Error('Zone name must be 1..32 characters and not blank');
    for (const k of ['x_min','x_max','y_min','y_max']) {
        if (!Number.isFinite(zone[k]) || Math.abs(zone[k]) > 2000) throw new Error('Zone bounds must be between -2000 and 2000');
    }
    if (zone.x_min >= zone.x_max || zone.y_min >= zone.y_max) throw new Error('Zone minimum must be smaller than maximum');
    if (!Number.isInteger(zone.absence_timeout) || zone.absence_timeout < 0 || zone.absence_timeout > 300) throw new Error('Zone absence timeout must be 0..300 seconds');
    // A zone drawn on a turned map keeps that turn: its rectangle is in a frame rotated by `rotation` degrees.
    const rotation = value.rotation ?? 0;
    if (!Number.isFinite(rotation) || Math.abs(rotation) > 180) throw new Error('Zone rotation must be -180..180 degrees');
    if (rotation) zone.rotation = rotation;
    return zone;
}
// Is a target inside a zone? Turned zones look at the target from their own frame.
export function inZone(t, z) {
    let {x, y} = t;
    if (z.rotation) {
        const a = -z.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        [x, y] = [x * c - y * s, x * s + y * c];
    }
    return x >= z.x_min && x < z.x_max && y >= z.y_min && y < z.y_max;
}
// A target whose position stays within this many centimetres has not moved. Real dots either sit on exactly
// the same spot or jump by more: on a real FP400, 5, 10 and 15 cm found the same still spans.
const STILL_RADIUS=10;
// What the people_only option leaves out of the zones: everything the sensor says is not a person.
const notPeople=new Set(['not_person','fan','pet','curtain','plant','vacuum','air_purifier']);
const movingOf=targets=>({moving:targets.some(t=>t.moving===true),still:targets.length>0 && targets.every(t=>t.moving===false)});
export class SoftwareZoneTracker {
    constructor(zones = {}) {this.zones=zones;this.lastAt=null;this.outsideSince={};this.occupied={};this.inside={};this.lastSeen=new Map();this.still=new Map();this.awaiting=new Set();this.invalid=false;this.partial=false;this.presence=undefined;this.peopleOnly=false;}
    ignores(t) {return this.peopleOnly && notPeople.has(t.type);}
    // Returns the targets that entered or left each zone with this frame. When the report was cut short
    // (reported > targets.length), targets missing from it are assumed to stay where they were last seen;
    // if even that cannot account for every target, no zone counts down to empty (a running countdown stops).
    // Marks each target with the type it had in the frame before when its record was cut before the type (a target
    // not in that frame may be someone new with a reused id), and with ignored when the zones leave it out.
    accept(targets, now, reported = targets.length) {
        const previous=this.lastAt;this.lastAt=now;this.invalid=false;
        for (const t of targets) {
            const before=this.lastSeen.get(t.id), type=t.type ?? (before?.at===previous ? before.type : undefined);
            if (type) t.type=type;
            if (this.ignores(t)) t.ignored=true;
        }
        const decoded=new Set(targets.map(t=>t.id)),missing=reported-targets.length;
        this.partial=missing>0;
        const carried=missing>0?[...this.lastSeen.values()].filter(t=>!decoded.has(t.id)).sort((a,b)=>b.at-a.at).slice(0,missing):[];
        const unaccounted=missing>carried.length;
        if (missing<=0) this.lastSeen.clear(); // a complete report is the whole truth
        for (const t of targets) this.lastSeen.set(t.id,{...t,at:now});
        // Where and since when each target has stayed put. Only a target whose position arrived can be still: one a cut
        // report lost may be walking (on Ember the 4th target is lost from every report), so its time starts again.
        for (const t of targets) {
            const spot=this.still.get(t.id);
            if (Number.isInteger(t.id) && (!spot || Math.hypot(t.x-spot.x,t.y-spot.y)>STILL_RADIUS)) this.still.set(t.id,{x:t.x,y:t.y,since:now});
        }
        for (const id of this.still.keys()) if (!decoded.has(id)) this.still.delete(id);
        const all=[...targets,...carried].filter(t=>!this.ignores(t)),events=[];
        for (const [id,z] of Object.entries(this.zones)) {
            const inside=all.filter(t=>inZone(t,z));
            if (inside.length) {this.occupied[id]=true;delete this.outsideSince[id];}
            else if (unaccounted) delete this.outsideSince[id];
            else if (this.outsideSince[id]===undefined) this.outsideSince[id]=now;
            const ids=new Set(inside.map(t=>t.id)), before=this.inside[id];
            if (before && !this.awaiting.has(Number(id))) {
                for (const t of ids) if (!before.ids.has(t)) events.push({zone:Number(id),type:'enter'});
                for (const t of before.ids) if (!ids.has(t)) events.push({zone:Number(id),type:'leave'});
            }
            this.inside[id]={ids,...movingOf(inside)};
        }
        this.awaiting.clear();
        return events;
    }
    // An edited zone waits for a fresh frame: positions from before the edit must not confirm it.
    reset(id) {delete this.outsideSince[id];delete this.occupied[id];delete this.inside[id];this.awaiting.add(Number(id));}
    // The sensor's own room presence (endpoint 1). Positions pause when nobody moves, and on some units the stream
    // only runs while someone does, so presence fills the gap: an empty room empties every zone (with leave events);
    // while someone is there, zones keep what the last positions showed.
    setPresence(occupied, now) {
        this.presence={occupied,at:now};
        if (occupied) return [];
        const events=[];
        for (const [id,inside] of Object.entries(this.inside)) for (const t of inside.ids) events.push({zone:Number(id),type:'leave'});
        for (const id of Object.keys(this.zones)) {this.occupied[id]=false;this.inside[id]={ids:new Set(),moving:false,still:false};delete this.outsideSince[id];}
        this.lastSeen.clear();this.still.clear();
        return events;
    }
    // Targets that have not moved for ms. Usually ghosts, but people asleep can lie this still for over an hour.
    stillFor(ms, now) {return [...this.still].filter(([,spot])=>now-spot.since>=ms).map(([id])=>id);}
    // Count a still target's time from now again, e.g. when the sensor could not be told to forget it.
    restartStill(id, now) {const spot=this.still.get(id);if (spot) spot.since=now;}
    // The sensor was told to forget a target. With fresh positions the next report shows whether it went; while
    // positions are paused nothing else would let its zones empty, so it leaves them now (a real person comes back).
    forget(id, now) {
        this.still.delete(id);this.lastSeen.delete(id);
        if (this.lastAt!==null && now-this.lastAt<30000) return [];
        const events=[];
        for (const [zone,inside] of Object.entries(this.inside)) {
            if (!inside.ids.has(id)) continue;
            const ids=new Set([...inside.ids].filter(other=>other!==id)), left=[...ids].map(other=>this.lastSeen.get(other)).filter(Boolean);
            this.inside[zone]={ids,...movingOf(left)};
            if (!ids.size && this.outsideSince[zone]===undefined) this.outsideSince[zone]=now;
            events.push({zone:Number(zone),type:'leave'});
        }
        return events;
    }
    state(now) {
        const fresh=this.lastAt!==null && now-this.lastAt<30000;
        const emptyRoom=!fresh && this.presence?.occupied===false, held=!fresh && this.presence?.occupied===true && this.lastAt!==null;
        const usable=fresh ? !this.invalid : emptyRoom || held;
        const result={tracking_status:fresh?(this.invalid?'invalid':this.partial?'partial':'valid'):emptyRoom || held?'held':'stale'};
        for (let id=1;id<=8;id++) {
            const z=this.zones[id], prefix=`software_zone_${id}`;
            // Known once a report has shown someone in the zone or let it start counting down to empty, or when the room is empty.
            const known=Boolean(z) && usable && (emptyRoom || (!this.awaiting.has(id) && (this.occupied[id]!==undefined || this.outsideSince[id]!==undefined)));
            if (known && this.outsideSince[id]!==undefined && now-this.outsideSince[id]>=z.absence_timeout*1000) this.occupied[id]=false;
            const inside=emptyRoom ? undefined : this.inside[id], count=inside?.ids.size ?? 0;
            result[`${prefix}_config`]=z?JSON.stringify(z):'clear';
            result[`${prefix}_available`]=known;
            result[`${prefix}_occupancy`]=known ? !emptyRoom && Boolean(this.occupied[id]) : null;
            result[`${prefix}_count`]=known ? count : null;
            // Moving if anyone moves, still only if everyone is reported still; a target without either stays unknown.
            result[`${prefix}_activity`]=known && count ? (inside.moving ? 'moving' : inside.still ? 'still' : null) : null;
        }
        return result;
    }
}
const softwareZoneContexts=new Map();
let retired=false; // a newer copy of this converter has loaded
function softwareContext(device, publish) {
    let context=softwareZoneContexts.get(device.ieeeAddr);
    if (!context) {
        context={tracker:new SoftwareZoneTracker(device.meta.fp400SoftwareZones ?? {}),publish,lastState:''};
        context.tracker.peopleOnly=device.meta.fp400PeopleOnly===true;
        // Publishes only changes that happen with time (absence timeouts, staleness).
        if (!retired) context.timer=setInterval(()=>{
            const state=context.tracker.state(Date.now()), encoded=JSON.stringify(state);
            if (encoded!==context.lastState) {context.lastState=encoded;context.publish?.(state);}
        },1000).unref();
        softwareZoneContexts.set(device.ieeeAddr,context);
    }
    if (publish) context.publish=publish;
    return context;
}
// Tracker state for a converter to return; recorded so the timer does not publish it a second time.
function zoneState(context) {
    const state=context.tracker.state(Date.now());context.lastState=JSON.stringify(state);return state;
}
// Every 10 s: put back settings the sensor lost (when due) and keep the position stream alive while zones exist.
// The sensor never reports its area masks on its own, so read them at start and every 5 minutes; the card then
// also shows changes made elsewhere (e.g. AI recognition).
const regionsReadAt=new Map();
// The firmware decides how positions are read (decodeTrackingFrame). The version from the pairing can be from before
// an update, so read it at start and again after the sensor restarts (an update ends with one).
const firmwareVersions=new Map();
export async function fp400Poll(device) {
    await maintainNativeZones(device);
    // Room presence is only reported when it changes, so read it once for the zones to start from.
    if (softwareZoneContexts.get(device.ieeeAddr)?.tracker.presence===undefined) {
        try {await device.getEndpoint(1).read('msOccupancySensing', ['occupancy']);} catch {/* the next poll tries again */}
    }
    if (!firmwareVersions.has(device.ieeeAddr)) {
        try {
            const version=(await device.getEndpoint(1).read('genBasic', ['appVersion'])).appVersion;
            firmwareVersions.set(device.ieeeAddr, Number.isInteger(version) ? version : undefined);
        } catch(error) {if ([0x86,0xc3].includes(error?.code)) firmwareVersions.set(device.ieeeAddr, undefined);} // else the next poll tries again
    }
    if (!restoreChecked.has(device.ieeeAddr) && Date.now()>=(restoreProgress.get(device.ieeeAddr)?.nextAt??0)) {
        let result;
        try {
            result = await withDeviceLock(device, () => restoreSettings(device));
        } catch(error) {result={restored:[],failed:[error.message??String(error)],unsupported:[]};}
        const {restored,failed,unsupported}=result,attempt=(restoreProgress.get(device.ieeeAddr)?.attempt??0)+1;
        if (!failed.length) restoreChecked.add(device.ieeeAddr);
        updateRestoreProgress(device, {status:failed.length?'pending':unsupported.length?'error':'complete',
            error:[...failed,...unsupported.map(name=>`${name}: unsupported by this firmware`)].join('; '),attempt,
            nextAt:Date.now()+[10000,30000,60000,300000][Math.min(attempt-1,3)]});
        if (restored.length) logger.info(`FP400 '${device.ieeeAddr}' lost settings (usually a power cut); put back: ${restored.join(', ')}`, NS);
    }
    await forgetStillTargets(device);
    // A refused position request must not stop the area read below, which also finds a missed power cut.
    let failure;
    if (Object.keys(device.meta.fp400SoftwareZones ?? {}).length || device.meta.fp400ForgetStill) await keepTracking(device).catch(error=>{failure=error;});
    if (Date.now()-(regionsReadAt.get(device.ieeeAddr) ?? 0) >= 300000) {
        await withDeviceLock(device, async () => {
            const wiped = [], saved = device.meta.fp400Saved ?? {};
            let intact = false;
            for (const [name, id] of Object.entries(regionAttributes)) {
                const data = await device.getEndpoint(1).read(configCluster, [id], manufacturerOptions);
                if (data?.[id] === undefined || emptyMask(saved[`1/${configCluster}/${id}`]?.value ?? '')) continue;
                if (!emptyMask(regionBuffer(data[id]).toString('hex'))) intact = true; else wiped.push(name);
            }
            if (!wiped.length) return;
            // A power cut wipes every area and the mounting (unsetValue), a partial one only some of them. Once the settings are
            // checked, a kept area that reads empty was emptied by the sensor's own recognition if every kept mounting still reads
            // as kept and another kept area or a kept mounting is still set: follow it.
            let lost = !restoreChecked.has(device.ieeeAddr);
            for (const name of ['installation_mode', 'side_installation', 'installation_height']) {
                const setting = keptSetting(name), kept = saved[savedKey(setting)]?.value;
                if (lost || kept === undefined || unsetValue(setting, kept)) continue;
                if (await readSetting(device, setting) === kept) intact = true; else lost = true;
            }
            // Something kept is gone, nothing shows the rest survived, or it is still being put back: the sensor lost power
            // without its announcement reaching us.
            if (lost || !intact) {restoreChecked.delete(device.ieeeAddr);restoreProgress.delete(device.ieeeAddr);return;}
            for (const name of wiped) await remember(device, keptSetting(name), Buffer.alloc(40));
            logger.info(`FP400 '${device.ieeeAddr}' emptied ${wiped.join(' and ')} itself; the kept copy is empty now too`, NS);
        });
        regionsReadAt.set(device.ieeeAddr, Date.now());
    }
    if (failure) throw failure;
}
// Opt-in: tell the sensor to forget targets that have not moved for the minutes chosen in forget_still_targets.
async function forgetStillTargets(device) {
    const minutes=device.meta.fp400ForgetStill, context=softwareZoneContexts.get(device.ieeeAddr);
    if (!minutes || !context) return;
    for (const id of context.tracker.stillFor(minutes*60000, Date.now())) {
        try {await removeTarget(device, id);}
        catch (error) {
            logger.warning(`FP400 '${device.ieeeAddr}' could not forget target ${id}, which has not moved for ${minutes} min: ${error.message}`, NS);
            context.tracker.restartStill(id, Date.now());
            continue;
        }
        logger.info(`FP400 '${device.ieeeAddr}' forgot target ${id}: it had not moved for ${minutes} min`, NS);
        const events=context.tracker.forget(id, Date.now());
        if (events.length) {
            context.publish?.(zoneState(context));
            for (const ev of events) context.publish?.({action:`software_zone_${ev.zone}_${ev.type}`});
        }
    }
}
async function subscribeTracking(device, seconds=120) {
    const result=await device.getEndpoint(1).command('aqaraFp400Location','subscribeLocationData',{timeout:seconds},
        {...manufacturerOptions,disableDefaultResponse:false,disableResponse:false});
    if (result?.statusCode!==0) throw new Error(`Tracking subscription not acknowledged: ${JSON.stringify(result)}`);
}
// The poll renews the position stream every 10 s; a failed renewal used to show only in the debug log. Say once
// when renewals start failing (positions stop within 2 minutes and zones then follow room presence) and when
// they work again, so a frozen zone can be traced in the normal log.
const trackingFailing=new Set();
async function keepTracking(device) {
    try {await subscribeTracking(device);}
    catch(error) {
        if (!trackingFailing.has(device.ieeeAddr)) logger.warning(`FP400 '${device.ieeeAddr}' did not accept the request for positions, retrying every 10 s: ${error.message}`, NS);
        trackingFailing.add(device.ieeeAddr);
        throw error;
    }
    if (trackingFailing.delete(device.ieeeAddr)) logger.info(`FP400 '${device.ieeeAddr}' accepts the request for positions again`, NS);
}
const softwareZoneControl={
    key:Array.from({length:8},(_,i)=>`software_zone_${i+1}_config`),
    convertGet:async(entity,key,meta)=>{meta.publish(zoneState(softwareContext(meta.device,meta.publish)));},
    convertSet:async(entity,key,value,meta)=>{
        const zone=parseSoftwareZone(value), id=Number(key.split('_')[2]);
        return withDeviceLock(meta.device, async()=>{
            const zones={...meta.device.meta.fp400SoftwareZones};
            if (zone) zones[id]=zone;else delete zones[id];
            const previous=meta.device.meta.fp400SoftwareZones;
            meta.device.meta.fp400SoftwareZones=zones;
            try {await meta.device.save();} catch(error) {meta.device.meta.fp400SoftwareZones=previous;throw error;}
            const context=softwareContext(meta.device,meta.publish);
            context.tracker.zones=zones;context.tracker.reset(id);
            // The zone lives only in Zigbee2MQTT, so a sensor that does not take the position request must not fail
            // (or hold up) the save: keepTracking logs it once and the 10 s poll asks again.
            if (Object.keys(zones).length) keepTracking(meta.device).catch(()=>{});
            return {state:zoneState(context)};
        });
    },
};
// Also creates the tracker after a restart, so zones report unknown rather than a cached state.
const softwareZoneHeartbeat={
    cluster:'aqaraFp400Radar',type:['attributeReport','readResponse'],
    convert:(model,msg,publish,options)=>{
        if(msg.endpoint.ID!==1)return;
        const native = nativeContext(msg.device); native.enabled = options?.native_zones === true; native.publish = publish;
        return {...nativeZoneState(msg.device), ...zoneState(softwareContext(msg.device,publish)), map_rotation:msg.device.meta.fp400MapRotation ?? 0,
            forget_still_targets:msg.device.meta.fp400ForgetStill ?? 0, people_only:msg.device.meta.fp400PeopleOnly ? 'ON' : 'OFF'};
    },
};
// Endpoint 1 occupancy is the sensor's own room presence; the zones use it when positions pause.
const fp400RoomPresence={
    cluster:'msOccupancySensing',type:['attributeReport','readResponse'],
    convert:(model,msg,publish)=>{
        if(msg.endpoint.ID!==1 || msg.data.occupancy===undefined)return;
        const context=softwareContext(msg.device,publish);
        const events=context.tracker.setPresence((msg.data.occupancy & 1)===1,Date.now());
        if(events.length)setImmediate(()=>{for(const ev of events)publish?.({action:`software_zone_${ev.zone}_${ev.type}`});});
        return zoneState(context);
    },
};
// Only the card uses this: it turns its map so a room seen from a corner looks square. Zones keep their own rotation.
const fp400MapRotation={
    key:['map_rotation'],
    convertGet:async(entity,key,meta)=>{meta.publish({map_rotation:meta.device.meta.fp400MapRotation ?? 0});},
    convertSet:async(entity,key,value,meta)=>{
        const rotation=Number(value);
        if(!Number.isFinite(rotation) || Math.abs(rotation)>180) throw new Error('Map rotation must be -180..180 degrees');
        const previous=meta.device.meta.fp400MapRotation;
        meta.device.meta.fp400MapRotation=rotation;
        try {await meta.device.save();} catch(error) {meta.device.meta.fp400MapRotation=previous;throw error;}
        return {state:{map_rotation:rotation}};
    },
};
// Kept in Zigbee2MQTT, not on the sensor: minutes after which a target that has not moved is forgotten (0: off).
const fp400ForgetStill={
    key:['forget_still_targets'],
    convertGet:async(entity,key,meta)=>{meta.publish({forget_still_targets:meta.device.meta.fp400ForgetStill ?? 0});},
    convertSet:async(entity,key,value,meta)=>{
        const minutes=Number(value);
        if(String(value).trim()==='' || !Number.isInteger(minutes) || minutes<0 || minutes>240) throw new Error('forget_still_targets must be 0..240 minutes (0 turns it off)');
        const previous=meta.device.meta.fp400ForgetStill;
        meta.device.meta.fp400ForgetStill=minutes;
        try {await meta.device.save();} catch(error) {meta.device.meta.fp400ForgetStill=previous;throw error;}
        return {state:{forget_still_targets:minutes}};
    },
};
// Kept in Zigbee2MQTT, not on the sensor: software zones count only the targets that may be people.
const fp400PeopleOnly={
    key:['people_only'],
    convertGet:async(entity,key,meta)=>{meta.publish({people_only:meta.device.meta.fp400PeopleOnly ? 'ON' : 'OFF'});},
    convertSet:async(entity,key,value,meta)=>{
        if(!['ON','OFF'].includes(value)) throw new Error('people_only must be ON or OFF');
        const previous=meta.device.meta.fp400PeopleOnly;
        meta.device.meta.fp400PeopleOnly=value==='ON';
        try {await meta.device.save();} catch(error) {meta.device.meta.fp400PeopleOnly=previous;throw error;}
        softwareContext(meta.device,meta.publish).tracker.peopleOnly=value==='ON';
        return {state:{people_only:value}};
    },
};
const softwareZoneExposes=Array.from({length:8},(_,i)=>{
    const key=`software_zone_${i+1}`;
    return [e.text(`${key}_config`,ea.ALL).withCategory('config').withDescription('Software rectangle JSON: name, x_min/x_max/y_min/y_max in observed coordinate units (approximately cm), absence_timeout in seconds; clear removes it'),
        e.binary(`${key}_occupancy`,ea.STATE,true,false).withDescription('Presence inside this software zone; unknown when positions are stale or incomplete'),
        e.binary(`${key}_available`,ea.STATE,true,false).withCategory('diagnostic').withDescription('Zone is configured and complete position data is fresh'),
        e.numeric(`${key}_count`,ea.STATE).withDescription('People in this software zone right now; unknown when positions are stale'),
        e.enum(`${key}_activity`,ea.STATE,['moving','still']).withDescription('Moving if anyone in this software zone is moving, still if everyone is still; unknown when the zone is empty or the sensor sends an unknown value')];
}).flat();

const fp400Tracking = {
    cluster: 'aqaraFp400Location', type: ['raw'],
    convert: (model, msg, publish) => {
        if (msg.endpoint.ID !== 1) return;
        try {
            const decoded = decodeTrackingFrame(msg.data, firmwareVersions.get(msg.device.ieeeAddr) ?? msg.device.applicationVersion);
            if (!decoded) return;
            const {targets, reported} = decoded;
            const context=softwareContext(msg.device,publish);
            const events=context.tracker.accept(targets,Date.now(),reported);
            // After this frame's state is published, so automations see the new counts.
            if (events.length) setImmediate(() => {for (const ev of events) publish?.({action:`software_zone_${ev.zone}_${ev.type}`});});
            return {...zoneState(context), tracking_last_frame:msg.data.toString('hex').slice(0, 240),
                tracking_last_update:new Date().toISOString(), target_count:reported,
                targets_xy:targets.map(t => `${t.id}:${t.x}:${t.y}`).join(';') || 'none',
                tracking_targets:targets};
        } catch {
            const context=softwareContext(msg.device,publish);context.tracker.invalid=true;
            return {...zoneState(context), tracking_last_frame:msg.data.toString('hex').slice(0, 240)};
        }
    },
};
// FC0B event 0: whole-room movement, one enum8 in the Matter MotionDetected order.
const motionEvents = ['enter', 'leave', 'left_in', 'right_out', 'right_in', 'left_out', 'approach', 'away'];
export function decodeMotionEvent(data) {
    if (!Buffer.isBuffer(data) || data.length < 8 || ![0x0c, 0x1c].includes(data[0]) ||
        data.readUInt16LE(1) !== 0x115f || data[4] !== 0x8b || data.readUInt16LE(5) !== 0) return undefined;
    // Accept the value with or without a ZCL type tag (enum8 0x30 / uint8 0x20) in front of it.
    const value = data.length >= 9 && [0x30, 0x20].includes(data[7]) ? data[8] : data[7];
    return motionEvents[value];
}
const fp400Motion = {
    cluster: 'aqaraFp400Radar', type: ['raw'],
    convert: (model, msg) => {
        if (!Buffer.isBuffer(msg.data) || msg.data[4] !== 0x8b) return;
        const action = decodeMotionEvent(msg.data);
        return {motion_last_frame: msg.data.toString('hex').slice(0, 80), ...(action && msg.endpoint.ID === 1 ? {action} : {})};
    },
};
// FC0C command 1: the sensor drops one track, e.g. a ghost. A real person is simply picked up again.
async function removeTarget(device, targetId) {
    const result = await device.getEndpoint(1).command('aqaraFp400Location', 'removeDetectionTarget', {targetId},
        {...manufacturerOptions, disableDefaultResponse: false, disableResponse: false});
    if (result?.statusCode !== 0) throw new Error(`The sensor did not accept removing target ${targetId}: ${JSON.stringify(result)}`);
}
const fp400RemoveTarget = {
    key: ['remove_target'],
    convertSet: async (entity, key, value, meta) => {
        const targetId = Number(value);
        if (String(value).trim() === '' || !Number.isInteger(targetId) || targetId < 0 || targetId > 255) {
            throw new Error('remove_target needs a target id from targets_xy (0..255)');
        }
        await removeTarget(meta.device, targetId);
        return {state: {}};
    },
};
const fp400TrackingExposes = [
    e.action([...motionEvents, ...Array.from({length: 8}, (_, i) => [`software_zone_${i + 1}_enter`, `software_zone_${i + 1}_leave`]).flat()])
        .withDescription('Movement events from the sensor (enter, leave, approach, away, and left/right in/out in left_right mode) and software zone enter/leave'),
    e.numeric('map_rotation', ea.ALL).withUnit('°').withValueMin(-180).withValueMax(180).withValueStep(1).withCategory('config')
        .withDescription('How far the zone card turns its map, so a room seen from a corner looks square. Zones keep their own rotation.'),
    e.text('remove_target', ea.SET).withCategory('config')
        .withDescription('Make the sensor forget one tracked target by its id from targets_xy, for example a ghost. Real people are detected again.'),
    e.numeric('forget_still_targets', ea.ALL).withUnit('min').withValueMin(0).withValueMax(240).withValueStep(1).withCategory('config')
        .withDescription('Make the sensor forget a target whose position has not changed for this many minutes, usually a ghost that keeps a zone occupied. A real person is picked up again. People asleep can lie this still for over an hour. 0 turns it off.'),
    e.binary('people_only', ea.ALL, 'ON', 'OFF').withCategory('config')
        .withDescription('Software zones leave out targets the sensor marks as a pet, robot vacuum, fan, curtain, plant, air purifier or other object. People and children still count, and so does a target of unknown type.'),
    e.text('motion_last_frame', ea.STATE).withCategory('diagnostic').withHomeAssistant({enabledByDefault:false}).withDescription('Latest raw FC0B movement event, hex'),
    e.enum('tracking_status', ea.STATE, ['valid','partial','held','invalid','stale']).withCategory('diagnostic')
        .withDescription('valid: fresh positions. partial: the coordinator cut the last report, missing targets kept where last seen. held: no new positions; zones follow the sensor\'s own presence. invalid: unreadable report. stale: no positions and no presence'),
    e.text('tracking_last_frame', ea.STATE).withCategory('diagnostic').withHomeAssistant({enabledByDefault:false}).withDescription('Latest FC0C position event, hex (first 120 bytes)'),
    e.text('tracking_last_update', ea.STATE).withCategory('diagnostic').withHomeAssistant({enabledByDefault:false}).withDescription('Time of last complete position report'),
    e.numeric('target_count', ea.STATE).withDescription('Number of tracking records; may include retained tracks or animals'),
    e.text('targets_xy', ea.STATE).withHomeAssistant({enabledByDefault:false}).withDescription('id:x:y positions in raw device units; units/orientation need room calibration'),
];
// FC0A attribute 16 lists the sensor's native zones as [id, type, cells, approach] structs; null when unreadable.
// Aqara names the last member zoneProximityDetectionEnable; zones are always written with it on.
const structValue = item => typeof item === 'object' && item !== null ? item.elmVal : item;
export function nativeZoneIds(value) {
    if (!Array.isArray(value)) return null;
    const ids = value.map(record => structValue(Array.isArray(record) ? record[0] : record));
    return ids.every(Number.isInteger) ? ids : null;
}
// The type the sensor keeps for one native zone, or undefined.
export function nativeZoneType(value, id) {
    const record = Array.isArray(value) ? value.find(item => Array.isArray(item) && structValue(item[0]) === id) : undefined;
    return record ? structValue(record[1]) : undefined;
}
// The FP400's reporting table holds five entries. Room presence takes the first (m.occupancy on endpoint 1), then
// the native zones the sensor actually has, then the light sensor. Whatever gets no entry is polled.
async function configureNativeReporting(device, coordinatorEndpoint, endpoints) {
    const context = nativeContext(device);
    context.coordinator = coordinatorEndpoint;
    if (endpoints === undefined) {
        try {endpoints = await readNativeZoneMap(device);} catch {endpoints = null;}
    }
    const zones = endpoints ? [...endpoints.keys()] : null;
    const occupancy = max => [{attribute: 'occupancy', minimumReportInterval: 0, maximumReportInterval: max, reportableChange: 0}];
    // Converter 0.4 and older reported endpoints 3-6. A maximum interval of 0xFFFF stops a report and frees its entry.
    const unused = endpoints ? zoneSlots.filter(({endpoint}) => ![...endpoints.values()].includes(endpoint)) : [];
    for (const {endpoint} of unused) {
        try {await device.getEndpoint(endpoint).configureReporting('msOccupancySensing', occupancy(0xffff));} catch {}
    }
    const reported = [];
    const report = async (id, cluster, items) => {
        try {
            const endpoint = device.getEndpoint(id);
            await endpoint.bind(cluster, coordinatorEndpoint);
            await endpoint.configureReporting(cluster, items);
            reported.push(id);
        } catch { /* table full (INSUFFICIENT_SPACE): polled instead */ }
    };
    for (const endpoint of endpoints ? endpoints.values() : zoneSlots.map(slot => slot.endpoint)) {
        await report(endpoint, 'msOccupancySensing', occupancy(3600));
        try {await device.getEndpoint(endpoint).bind('aqaraFp400Radar', coordinatorEndpoint);} catch { /* count remains readable */ }
    }
    await report(2, 'msIlluminanceMeasurement', [{attribute: 'measuredValue', minimumReportInterval: 10, maximumReportInterval: 3600, reportableChange: 5}]);
    device.meta.fp400Reporting = {reported, zones};
    device.save();
}
// Match the M3 pairing initialization observed before unsolicited installation and count reports.
const initializeReports = device => device.getEndpoint(1).write(0xfcc0, {0x00a0: {value: 1, type: 0x20}}, {...manufacturerOptions, disableDefaultResponse: false});
export const fp400ReportingSlots = {
    isModernExtend: true,
    configure: [(device, coordinatorEndpoint) => withDeviceLock(device, async () => {
        // Sensors paired before the interview write existed get it here, on the update that brings it.
        try {await initializeReports(device);} catch { /* counts stay polled */ }
        await configureNativeReporting(device, coordinatorEndpoint);
        await publishNative(device);
    })],
};
// Zone endpoints without a report entry; before the converter shared out the entries, 3-6 had them.
function polledZoneEndpoints(device) {
    const reporting = device.meta?.fp400Reporting;
    if (!reporting) return [7, 8, 9, 10];
    const endpoints = nativeContext(device).endpoints;
    if (endpoints) return [...endpoints.values()].filter(endpoint => !reporting.reported.includes(endpoint));
    return zoneSlots.filter(({zone, endpoint}) => !reporting.reported.includes(endpoint) && (!reporting.zones || reporting.zones.includes(zone)))
        .map(({endpoint}) => endpoint);
}
export async function fp400UnreportedPoll(device) {
    // The light is read even when reported, and first, so slow or missing zone endpoints can't hold it up.
    let failure;
    try {await device.getEndpoint(2).read('msIlluminanceMeasurement', ['measuredValue']);} catch (error) {failure = error;}
    await withDeviceLock(device, async () => {
        const context = nativeContext(device);
        const endpoints = context.enabled ? context.endpoints : null;
        // An unused or temporarily unavailable zone must not block the others.
        for (const id of polledZoneEndpoints(device)) {
            try {await device.getEndpoint(id).read('msOccupancySensing', ['occupancy']);} catch {}
        }
        for (const endpoint of endpoints?.values() ?? []) {
            try {await device.getEndpoint(endpoint).read('aqaraFp400Radar', ['humanCount'], manufacturerOptions);} catch { /* preserve other readings */ }
        }
    });
    if (failure) throw failure;
}
async function fp400PeoplePoll(device) {
    const endpoint = device.getEndpoint(1);
    for (const [cluster, attribute] of [['aqaraFp400Radar', 'humanCount'], ['aqaraFp400Location', 'activityState']]) {
        try {await endpoint.read(cluster, [attribute], manufacturerOptions);} catch {}
    }
}
// Zigbee2MQTT's converter editor and API load a saved converter as a new copy of this file but stop nothing: zhc keeps
// running each poll the old copy started, and no new 'start' reaches the new copy. So every poll runs the newest copy's
// code, and an older copy stops its own timers once a newer one has loaded (end of this file).
const polls = {fp400Poll, fp400UnreportedPoll, fp400PeoplePoll};
const newestPoll = name => device => (globalStore.getValue(copies, 'polls')?.[name] ?? polls[name])(device);

export default {
    zigbeeModel: ['lumi.models.4447_8295'],
    model: 'FP400',
    vendor: 'Aqara',
    ota: true,
    description: 'Spatial multi-sensor (presence, illuminance and people count)',
    // The release version, shown on the device page. Zigbee2MQTT runs configure again once when it changes.
    version: '0.7.4',
    // Numeric-name copies catch reports that arrive before the custom clusters are registered.
    fromZigbee: [softwareZoneHeartbeat, {...softwareZoneHeartbeat,cluster:"64523"}, fp400RoomPresence, fp400Tracking, fp400Motion,
        fp400ZoneSettingsReport, fp400ZoneAbsenceReport,
        fp400CapacityReport, {...fp400CapacityReport, cluster: '64524'},
        fp400InstallationReport, {...fp400InstallationReport, cluster: '64522'},
        fp400LearningResult,
        fp400SensitivityReport, fp400AbsenceReport,
        fp400DepthReport, {...fp400DepthReport, cluster: '64522'},
        fp400ConfigReport, {...fp400ConfigReport, cluster: '64522'},
        aqaraHumanCount,
        {...aqaraHumanCount, cluster: '64523'},
        aqaraActivityState,
        {...aqaraActivityState, cluster: '64524'},
        fp400NativeReport, {...fp400NativeReport, cluster: 'aqaraFp400Radar'}, {...fp400NativeReport, cluster: '64523'},
        ...attributeSyncConverters,
    ],
    toZigbee: [fp400NativeControl, softwareZoneControl, fp400MapRotation, fp400ForgetStill, fp400PeopleOnly, fp400RemoveTarget, serializedSetting(fp400ZoneSettingsControl), fp400CapacityGet, fp400RestoreDiagnostics,
        ...fp400InstallationControl.key.map(key => ({...serializedSetting(fp400InstallationControl), key: [key]})),
        ...fp400RegionControl.key.map(key => ({...fp400RegionControl, key: [key]})),
        ...fp400RegionGet.key.map(key => ({...fp400RegionGet, key: [key]})),
        ...fp400AreaControl.key.map(key => ({...fp400AreaControl, key: [key]})), fp400Refresh, ...Object.keys(configOptions).map((key) => ({...serializedSetting(fp400ConfigControl), key: [key]})), fp400Learning, serializedSetting(fp400SensitivityControl), serializedSetting(fp400AbsenceControl), fp400DepthControl],
    options: [e.binary('native_zones', ea.SET, true, false).withDescription('Enable native sensor zone editing and telemetry (default: false)')],
    exposes: (device, options = {}) => [...(options.native_zones === true ? nativeZoneExposes : []), ...softwareZoneExposes, ...fp400TrackingExposes,
        e.enum('restore_status',ea.STATE_GET,['pending','complete','error']).withCategory('diagnostic').withHomeAssistant({enabledByDefault:false})
            .withDescription('Configuration recovery: pending retries temporary failures; error identifies saved settings unsupported by the firmware'),
        e.text('restore_error',ea.STATE_GET).withCategory('diagnostic').withHomeAssistant({enabledByDefault:false}).withDescription('Settings or persistent backup that could not be confirmed'),
        ...fp400ZoneExposes,
        ...fp400AdditionalExposes,
        e.numeric('detection_depth', ea.ALL).withUnit('m').withValueMin(0.5).withValueMax(10).withValueStep(0.5).withCategory('config')
            .withDescription('Forward monitoring depth across the full width, for front-facing mounting. Approximate 0.5 m grid; check the physical cutoff. 10 m clears this depth restriction.'),
        e.enum('presence_sensitivity', ea.ALL, sensitivityValues).withCategory('config')
            .withDescription('Manual presence sensitivity. AI adaptive sensitivity is a separate setting.'),
        e.numeric('absence_timeout', ea.ALL).withUnit('s').withValueMin(0).withValueMax(300).withValueStep(1).withCategory('config')
            .withDescription('Delay after the last detection before reporting no presence'),
        e.enum('spatial_learning', ea.SET, ['start']).withCategory('config')
            .withDescription('Start AI space learning only with the room empty and the sensor in its final position. Result code and event receipt time are reported; the result meaning is provisional.'),
        ...Object.entries(configOptions).map(([key, option]) =>
            (option.type === 0x10 ? e.binary(key, ea.ALL, 'ON', 'OFF') : e.enum(key, ea.ALL, Object.keys(option.values)))
                .withCategory('config').withDescription(option.description)),
        e.numeric('human_count', ea.STATE).withValueMin(0).withValueMax(10)
            .withDescription('People detected by the radar; read every 30 seconds'),
        e.enum('activity_state', ea.STATE, ['unknown', 'active', 'still'])
            .withDescription('Radar activity state; read every 30 seconds'),
    ],
    // Tracking (re)starts from the 10 s poll below: on 'start' this hook runs before the custom clusters exist.
    onEvent: async(event)=>{
        if (event.type === 'deviceInterview' && event.data.status === 'successful') await initializeReports(event.data.device);
        // The sensor announces itself when power returns, with its areas and mounting forgotten.
        if(event.type==='deviceAnnounce') {restoreChecked.delete(event.data.device.ieeeAddr);restoreProgress.delete(event.data.device.ieeeAddr);firmwareVersions.delete(event.data.device.ieeeAddr);}
        if(event.type==='stop') {
            const context=softwareZoneContexts.get(event.data.ieeeAddr);
            if(context)clearInterval(context.timer);
            softwareZoneContexts.delete(event.data.ieeeAddr);
            deviceLocks.delete(event.data.ieeeAddr);
            regionsReadAt.delete(event.data.ieeeAddr);
            restoreChecked.delete(event.data.ieeeAddr);
            const native = nativeContexts.get(event.data.ieeeAddr);
            if (native) {native.stopped = true; native.publish = undefined;}
            nativeContexts.delete(event.data.ieeeAddr);
            restoreProgress.delete(event.data.ieeeAddr);persistencePending.delete(event.data.ieeeAddr);firmwareVersions.delete(event.data.ieeeAddr);
        }
    },
    extend: [
        m.deviceAddCustomCluster(configCluster, {
            name: configCluster, ID: 64522, manufacturerCode: 0x115f,
            attributes: Object.fromEntries(Object.entries(configOptions).map(([key, option]) =>
                [key, {ID: option.id, name: key, type: option.type, write: true}])),
            commands: {startLearning: {ID: 3, name: 'startLearning', parameters: []},
                appendZone: {ID: 4, name: 'appendZone', response: 5, parameters: [{name: 'zone', type: Zcl.DataType.STRUCT}]},
                updateZone: {ID: 6, name: 'updateZone', response: 7, parameters: [{name: 'zone', type: Zcl.DataType.STRUCT}]},
                removeZone: {ID: 8, name: 'removeZone', response: 9, parameters: [{name: 'zoneId', type: Zcl.DataType.UINT8}]}},
            commandsResponse: Object.fromEntries([['appendZoneResponse', 5], ['updateZoneResponse', 7], ['removeZoneResponse', 9]].map(([name, ID]) =>
                [name, {ID, name, parameters: [{name: 'errorCode', type: Zcl.DataType.ENUM8}]}])),
        }),
        m.deviceAddCustomCluster('aqaraFp400Radar', {
            name: 'aqaraFp400Radar',
            ID: 64523,
            manufacturerCode: 0x115f,
            attributes: {humanCount: {ID: 2, name: 'humanCount', type: 0x21}},
            commands: {},
            commandsResponse: {},
        }),
        m.deviceAddCustomCluster('aqaraFp400Location', {
            name: 'aqaraFp400Location',
            ID: 64524,
            manufacturerCode: 0x115f,
            attributes: {activityState: {ID: 7, name: 'activityState', type: 0x30}},
            commands: {subscribeLocationData:{ID:0,name:'subscribeLocationData',parameters:[{name:'timeout',type:0x21}]},
                removeDetectionTarget:{ID:1,name:'removeDetectionTarget',parameters:[{name:'targetId',type:0x20}]}},
            commandsResponse: {},
        }),
        fp400NativeLifecycle,
        m.poll({key:'fp400_tracking_subscription',defaultIntervalSeconds:10,poll:newestPoll('fp400Poll')}),
        m.deviceEndpoints({
            multiEndpointSkip: [...nativeZoneExposes.map(expose => expose.property), ...zoneSettingKeys, 'maximum_detection_targets', ...Object.keys(configOptions), ...fp400AdditionalExposes.map(expose => expose.property), 'spatial_learning', 'detection_depth', 'presence_sensitivity', 'absence_timeout'],
            endpoints: Object.fromEntries(Array.from({length: 10}, (_, i) => [String(i + 1), i + 1])),
        }),
        m.occupancy({endpointNames: ['1']}),
        // Zone endpoints 3-10 are not exposed as bare "Occupancy" sensors: native_zone_N_occupancy
        // already reports each zone, and the raw per-endpoint copies only duplicated it (#25). The
        // sensor's reports on those endpoints are still bound, configured and decoded for the native
        // zones by fp400ReportingSlots and fp400NativeReport.
        m.identify(),
        m.illuminance({endpointNames: ['2'], reporting: false}),
        fp400ReportingSlots,
        m.poll({key: 'fp400_unreported_attributes', defaultIntervalSeconds: 60, poll: newestPoll('fp400UnreportedPoll')}),
        m.poll({key: 'fp400_people_attributes', defaultIntervalSeconds: 30, poll: newestPoll('fp400PeoplePoll')}),
    ],
    configure: async (device) => {
        await refreshZoneSettings(device);
        const endpoint = device.getEndpoint(1);
        for (const [cluster, attrs, options] of [[128, [0, 1, 2], {}], ['msOccupancySensing', [3, 4], {}], [configCluster, [20], manufacturerOptions]]) {
            try {await endpoint.read(cluster, attrs, options);} catch {}
        }
        try {
            await refreshFp400Configuration(endpoint);
        } catch {
            // Preserve basic detection on firmware without these settings.
        }
        for (const [cluster, attribute] of [['aqaraFp400Radar', 'humanCount'], ['aqaraFp400Location', 'activityState']]) {
            try {await endpoint.read(cluster, [attribute], manufacturerOptions);} catch {}
        }
        for (const id of [7, 8, 9, 10]) {
            try {await device.getEndpoint(id).read('msOccupancySensing', ['occupancy']);} catch {}
        }
    },
};
// Only once this copy has built its definition: hand the polls over and stop the older copy's zone timers.
globalStore.getValue(copies, 'retire')?.();
globalStore.putValue(copies, 'locks', deviceLocks);
globalStore.putValue(copies, 'polls', polls);
globalStore.putValue(copies, 'retire', () => {retired = true; for (const context of softwareZoneContexts.values()) clearInterval(context.timer);});
