// Converter fixes from the 2026-12-22 audit. Each test fails on converter 0.7.4.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareDefinition} from 'zigbee-herdsman-converters';
import {logger} from 'zigbee-herdsman-converters/lib/logger';
import definition, {fp400Poll, restoreSettings, parseSoftwareZone, SoftwareZoneTracker} from '../z2m/aqara-fp400.mjs';
import {fp400Sensor} from './helpers/fp400-sensor.mjs';

const model = prepareDefinition({...definition});
const control = key => definition.toZigbee.find(c => c.key.includes(key));
const set = (device, key, value, extra = {}) => control(key).convertSet(null, key, value, {device, publish() {}, ...extra});
const stop = device => definition.onEvent({type: 'stop', data: {ieeeAddr: device.ieeeAddr}});
const tick = () => new Promise(resolve => setImmediate(resolve));
const writes = device => device.calls.filter(call => typeof call === 'string' && call.startsWith('write/'));
const minute = 60000;
const desk = parseSoftwareZone({name: 'Desk', x_min: -140, x_max: 60, y_min: 8, y_max: 158, absence_timeout: 3});
const ghost = {x_min: -250, x_max: -150, y_min: 100, y_max: 200};
function logs(t) {
    const lines = [];
    t.mock.method(logger, 'warning', message => lines.push(['warning', message]));
    t.mock.method(logger, 'info', message => lines.push(['info', message]));
    return lines;
}
// Position records in the firmware 0060 layout; an Ember coordinator passes on only the first 80 bytes.
function record({id, x, y}) {
    const r = Buffer.from('0900200029000029000029000029000021000030003000200000'.slice(0, 50), 'hex');
    r[3] = id; r.writeInt16LE(x, 5); r.writeInt16LE(y, 8); r.writeInt16LE(5, 11); r.writeInt16LE(0, 14); r.writeUInt16LE(2, 17); r[20] = 0; r[22] = 0;
    return r;
}
const frame = (targets, cut = false) => {
    const data = Buffer.concat([Buffer.from([0x1c, 0x5f, 0x11, 0x01, 0x8b, 0x00, 0x00, 0x4c, targets.length, 0]), ...targets.map(record)]);
    return cut ? data.subarray(0, 80) : data;
};
const positions = definition => definition.fromZigbee.find(c => c.cluster === 'aqaraFp400Location' && c.type.includes('raw'));

test('G1: a software zone is saved, renamed and deleted even when the sensor does not take the position request', async (t) => {
    const lines = logs(t);
    let saves = 0, answer = async () => ({statusCode: 0x8b});
    const device = {ieeeAddr: 'audit-g1', meta: {}, save: async () => {saves++;},
        getEndpoint: () => ({read: async (cluster, [id]) => ({[id]: [18, 19, 20].includes(id) ? Buffer.alloc(40) : 0}), command: (...args) => answer(...args)})};
    await set(device, 'software_zone_1_config', desk);
    answer = async () => {throw new Error('Timeout');};
    await set(device, 'software_zone_2_config', {...desk, name: 'Bed'});
    await set(device, 'software_zone_1_config', {...desk, name: 'Office'});
    await set(device, 'software_zone_2_config', 'clear');
    // A request that never comes back does not hold up the save either.
    answer = () => new Promise(() => {});
    const result = await set(device, 'software_zone_1_config', {...desk, name: 'Office', absence_timeout: 10});
    await tick();
    assert.equal(saves, 5);
    assert.deepEqual(device.meta.fp400SoftwareZones, {1: {...desk, name: 'Office', absence_timeout: 10}});
    assert.equal(result.state.software_zone_1_config, JSON.stringify({...desk, name: 'Office', absence_timeout: 10}));
    // Logged once, like the poll does, which then keeps asking every 10 s.
    answer = async () => ({statusCode: 0x8b});
    await assert.rejects(() => fp400Poll(device), /not acknowledged/);
    answer = async () => ({statusCode: 0});
    await fp400Poll(device);
    const said = lines.filter(([, message]) => /request for positions/.test(message));
    assert.deepEqual(said.map(([level]) => level), ['warning', 'info']);
    assert.match(said[0][1], /audit-g1.*retrying every 10 s/);
    await stop(device);
});

test('converter-input-1: while the sensor refuses positions, the 5-minute area read still finds a missed power cut', async (t) => {
    let now = 1e12;
    t.mock.method(Date, 'now', () => now);
    const device = fp400Sensor('audit-input-1');
    device.getEndpoint(1).command = async (cluster, command) => ({statusCode: command === 'subscribeLocationData' ? 0x86 : 0});
    device.meta.fp400SoftwareZones = {1: desk};
    await set(device, 'installation_mode', 'wall');
    await set(device, 'interference_zone_add', ghost);
    const kept = device.get(1, 'aqaraFp400Config', 19);
    await assert.rejects(() => fp400Poll(device), /not acknowledged/, 'the refusal is still reported');
    device.powerCut(); // and its announcement never reaches Zigbee2MQTT
    for (let i = 0; i < 32; i++) {now += 10000; await fp400Poll(device).catch(() => {});}
    assert.equal(device.get(1, 'aqaraFp400Config', 0), 1, 'mounting put back');
    assert.deepEqual(device.get(1, 'aqaraFp400Config', 19), kept, 'area put back');
    await stop(device);
});

test('converter-input-2: Read settings reads every group and the zone settings when one group fails, and still reports it', async () => {
    const device = fp400Sensor('audit-input-2');
    device.put(1, 'aqaraFp400Config', 17, 8);
    device.fail('read', '1/aqaraFp400Config/16', 99, new Error('The value of "offset" is out of range'));
    await assert.rejects(() => set(device, 'refresh_configuration', 'refresh'), /offset/);
    let reads = device.calls.filter(call => typeof call === 'string');
    for (const id of [18, 19, 20]) assert.ok(reads.includes(`read/1/aqaraFp400Config/${id}`), `area ${id}`);
    for (let endpoint = 3; endpoint <= 10; endpoint++) assert.ok(reads.includes(`read/${endpoint}/128/0`), `zone slot on endpoint ${endpoint}`);
    device.calls.length = 0;
    await definition.configure(device);
    reads = device.calls.filter(call => typeof call === 'string');
    for (const id of [18, 19]) assert.ok(reads.includes(`read/1/aqaraFp400Config/${id}`), `configure reads area ${id}`);
});

test('converter-input-3: a 0xFF reply (NaN) is never taken over, kept or written; a kept null from 0.7.4 is dropped', async () => {
    const device = fp400Sensor('audit-input-3'), key = '1/aqaraFp400Config/47';
    let persisted;
    device.save = async () => {persisted = JSON.parse(JSON.stringify(device.meta));};
    device.put(1, 'aqaraFp400Config', 47, NaN);
    let result = await restoreSettings(device);
    assert.deepEqual([result.failed, writes(device)], [[], []]);
    assert.equal(device.meta.fp400Saved[key], undefined);
    device.meta = persisted;
    device.meta.fp400Saved[key] = {name: 'proximity_distance', endpoint: 1, cluster: 'aqaraFp400Config', attribute: 47, type: 0x30, manufacturer: true, value: null};
    device.put(1, 'aqaraFp400Config', 47, 2); device.calls.length = 0;
    result = await restoreSettings(device);
    assert.deepEqual([result.failed, writes(device)], [[], []]);
    assert.equal(device.get(1, 'aqaraFp400Config', 47), 2);
    assert.equal(persisted.fp400Saved[key].value, 2, 'the real value is taken over instead');
});

test('converter-state-1: a target an Ember coordinator cuts out of every report never counts as still', () => {
    const tracker = new SoftwareZoneTracker({});
    tracker.accept([{id: 1, x: 0, y: 100}, {id: 4, x: 0, y: 300}], 0);
    for (let i = 1; i <= 12; i++) tracker.accept([{id: 1, x: i * 20, y: 100}], i * minute, 2);
    assert.deepEqual(tracker.stillFor(10 * minute, 12 * minute), []);
});

test('converter-state-1: with 4 people walking on Ember nobody is forgotten, and a zone someone left still empties', async (t) => {
    let now = 1e12;
    t.mock.method(Date, 'now', () => now);
    const sofa = parseSoftwareZone({name: 'Sofa', x_min: -50, x_max: 50, y_min: 50, y_max: 150, absence_timeout: 3});
    const forgotten = [];
    const device = {ieeeAddr: 'audit-state-1', meta: {fp400SoftwareZones: {1: sofa}, fp400ForgetStill: 10}, save: async () => {},
        getEndpoint: () => ({read: async (cluster, [id]) => ({[id]: [18, 19, 20].includes(id) ? Buffer.alloc(40) : 0}),
            command: async (cluster, command, payload) => {if (command === 'removeDetectionTarget') forgotten.push(payload.targetId); return {statusCode: 0};}})};
    let last;
    const report = targets => {last = positions(definition).convert({}, {endpoint: {ID: 1}, data: frame(targets, true), device}, () => {});};
    report([{id: 1, x: 0, y: 100}, {id: 2, x: 200, y: 200}, {id: 4, x: -200, y: 300}]);
    // Person 3 comes in and is listed before 4, so 4's record is cut from every report while everyone walks.
    for (let s = 1; s <= 11 * 60; s++) {
        now += 1000;
        report([{id: 1, x: (s % 2) * 30, y: 100}, {id: 2, x: 200, y: 200 + s % 50}, {id: 3, x: -300 + s % 50, y: 400}, {id: 4, x: -200 + s % 50, y: 300}]);
        if (s % 60 === 0) await fp400Poll(device);
    }
    assert.deepEqual(forgotten, []);
    for (let s = 1; s <= 30; s++) {now += 1000; report([{id: 1, x: 300, y: 600}, {id: 2, x: 200, y: 250}, {id: 3, x: -300, y: 400}, {id: 4, x: -150, y: 300}]);}
    assert.equal(last.software_zone_1_occupancy, false);
    await stop(device);
});

// A native-zone sensor like the one in native-zones.test.mjs, whose zone slots keep their sensitivity.
let sequence = 0;
function nativeSensor(entries) {
    const zones = new Map(entries), endpoints = new Map(), sensitivity = new Map();
    const device = {ieeeAddr: `audit-native-${++sequence}`, meta: {}, zones, sensitivity, save() {},
        getEndpoint(ID) {
            if (!endpoints.has(ID)) endpoints.set(ID, {ID, binds: [{cluster: {ID: 0x0406}, target: {ID: 1}}], timeout: 10,
                bind: async () => {}, configureReporting: async () => {},
                read: async (cluster, [attr]) => {
                    if (cluster === 'aqaraFp400Radar' && attr === 0) return {0: [...zones.values()]};
                    if (cluster === 'aqaraFp400Radar' && attr === 1) return {1: [...zones].find(([, ep]) => ep === ID)?.[0]};
                    if (cluster === 'aqaraFp400Config' && attr === 17) return {17: 8};
                    if (cluster === 'aqaraFp400Config' && [18, 19, 20].includes(attr)) return {[attr]: Buffer.alloc(40)};
                    if (cluster === 'msOccupancySensing' && attr === 3) return {3: endpoints.get(ID).timeout};
                    if (cluster === 'msOccupancySensing' && attr === 4) return {4: [{elmVal: 10}, {elmVal: 300}]};
                    if (cluster === 128 && attr === 0) return {0: sensitivity.get(ID) ?? 1};
                    return {[attr]: 0};
                },
                write: async (cluster, data) => {
                    if (cluster === 128) sensitivity.set(ID, data[0].value);
                    if (cluster === 'msOccupancySensing') endpoints.get(ID).timeout = data[3].value;
                },
                command: async (cluster, name, args) => {
                    const id = args.zone?.[0].elmVal ?? args.zoneId;
                    if (name === 'removeZone') zones.delete(id); else if (!zones.has(id)) zones.set(id, 7);
                    return {errorCode: 0};
                },
            });
            return endpoints.get(ID);
        },
    };
    return device;
}

test('converter-state-3: removing a native zone forgets its sensitivity too, so a later zone with that ID keeps its own', async () => {
    const device = nativeSensor([[1, 7]]), meta = {device, options: {native_zones: true}, publish() {}};
    const native = value => model.toZigbee.find(c => c.key.includes('native_zone_1_config')).convertSet(null, 'native_zone_1_config', value, meta);
    await native({name: 'Bed', mask_hex: '00000000000001000100010000000000000000000000000000000000000000000000000000000000', overwrite: true});
    await model.toZigbee.find(c => c.key.includes('zone_1_sensitivity')).convertSet(null, 'zone_1_sensitivity', 'high', meta);
    assert.equal(device.sensitivity.get(7), 2);
    await native('clear');
    assert.ok(!Object.values(device.meta.fp400Saved).some(setting => setting.name.startsWith('zone_1_')));
    // Another controller makes a new zone 1 on the same endpoint; the sensor gives it medium.
    device.zones.set(1, 7); device.sensitivity.set(7, 1);
    const result = await restoreSettings(device);
    assert.ok(!result.restored.includes('zone_1_sensitivity'));
    assert.equal(device.sensitivity.get(7), 1);
    await model.onEvent({type: 'stop', data: {ieeeAddr: device.ieeeAddr}});
});

test('G2: an area the sensor empties itself stays empty, while a real missed power cut is still put back', async (t) => {
    let now = 1e12;
    t.mock.method(Date, 'now', () => now);
    const lines = logs(t);
    const device = fp400Sensor('audit-g2');
    await fp400Poll(device);
    await set(device, 'installation_mode', 'wall');
    await set(device, 'interference_zone_add', ghost);
    device.put(1, 'aqaraFp400Config', 19, Buffer.alloc(40)); // e.g. the fan its recognition had found is gone
    device.calls.length = 0;
    for (let i = 0; i < 32; i++) {now += 10000; await fp400Poll(device);}
    assert.deepEqual(writes(device), []);
    assert.ok(device.get(1, 'aqaraFp400Config', 19).every(byte => byte === 0));
    assert.match(device.meta.fp400Saved['1/aqaraFp400Config/19'].value, /^0{80}$/, 'the kept copy follows the sensor');
    assert.ok(lines.some(([, message]) => /audit-g2' emptied interference_region itself/.test(message)));
    assert.ok(!lines.some(([, message]) => /lost settings/.test(message)));

    // Another area that is still set also shows the sensor kept its settings, even without a mounting.
    const other = fp400Sensor('audit-g2-areas');
    await fp400Poll(other);
    await set(other, 'interference_zone_add', ghost);
    await set(other, 'entry_exit_zone_add', {x_min: 300, x_max: 400, y_min: 0, y_max: 50});
    other.put(1, 'aqaraFp400Config', 19, Buffer.alloc(40));
    other.calls.length = 0;
    for (let i = 0; i < 32; i++) {now += 10000; await fp400Poll(other);}
    assert.deepEqual(writes(other), []);

    // A real power cut wipes the mounting too: the area comes back.
    await set(device, 'interference_zone_add', ghost);
    const kept = device.get(1, 'aqaraFp400Config', 19);
    device.powerCut();
    for (let i = 0; i < 32; i++) {now += 10000; await fp400Poll(device);}
    assert.equal(device.get(1, 'aqaraFp400Config', 0), 1);
    assert.deepEqual(device.get(1, 'aqaraFp400Config', 19), kept);
    await stop(device); await stop(other);
});

test('G2 review: an emptied area is only followed while every kept mounting still reads as kept', async (t) => {
    let now = 1e12;
    t.mock.method(Date, 'now', () => now);
    const lines = logs(t);
    const mounted = async name => {
        const device = fp400Sensor(name);
        await fp400Poll(device);
        await set(device, 'installation_mode', 'wall');
        await set(device, 'side_installation', 'left_corner');
        await set(device, 'installation_height', 1700);
        await set(device, 'interference_zone_add', ghost);
        return [device, device.get(1, 'aqaraFp400Config', 19)];
    };
    const polls = async device => {for (let i = 0; i < 32; i++) {now += 10000; await fp400Poll(device);}};

    // A partial wipe keeps the mode but loses the corner and height with the area: all of it comes back.
    const [partial, keptPartial] = await mounted('audit-g2-partial');
    partial.put(1, 'aqaraFp400Config', 2, 0); partial.put(1, 'aqaraFp400Config', 4, 0); partial.put(1, 'aqaraFp400Config', 19, Buffer.alloc(40));
    await polls(partial);
    assert.deepEqual([partial.get(1, 'aqaraFp400Config', 0), partial.get(1, 'aqaraFp400Config', 2), partial.get(1, 'aqaraFp400Config', 4)], [1, 2, 1700]);
    assert.deepEqual(partial.get(1, 'aqaraFp400Config', 19), keptPartial, 'area put back');

    // A firmware that starts from a mounting other than unknown after a power cut.
    const [factory, keptFactory] = await mounted('audit-g2-factory');
    factory.powerCut(); factory.put(1, 'aqaraFp400Config', 0, 1); factory.put(1, 'aqaraFp400Config', 2, 1);
    await polls(factory);
    assert.equal(factory.get(1, 'aqaraFp400Config', 2), 2);
    assert.deepEqual(factory.get(1, 'aqaraFp400Config', 19), keptFactory, 'area put back');

    // A missed power cut, then the whole kept mounting is set again (the card showed unknown) before the 5-minute area read.
    const remounted = [];
    for (const [name, mounting] of [['mode', [['installation_mode', 'wall']]], ['height', [['installation_height', 1700]]]]) {
        const device = fp400Sensor(`audit-g2-remount-${name}`);
        await fp400Poll(device);
        for (const [key, value] of mounting) await set(device, key, value);
        await set(device, 'interference_zone_add', ghost);
        const kept = device.get(1, 'aqaraFp400Config', 19);
        now += minute; await fp400Poll(device);
        device.powerCut();
        now += minute; await fp400Poll(device);
        for (const [key, value] of mounting) await set(device, key, value);
        await polls(device);
        assert.deepEqual(device.get(1, 'aqaraFp400Config', 19), kept, `area put back after ${name} was set again`);
        remounted.push(device);
    }
    assert.ok(!lines.some(([, message]) => /emptied/.test(message)));

    // Setting a mounting the sensor still knows changes nothing else: an area its recognition empties stays empty.
    const [own] = await mounted('audit-g2-own');
    await set(own, 'installation_mode', 'ceiling');
    own.put(1, 'aqaraFp400Config', 19, Buffer.alloc(40));
    own.calls.length = 0;
    await polls(own);
    assert.deepEqual(writes(own), []);
    assert.match(own.meta.fp400Saved['1/aqaraFp400Config/19'].value, /^0{80}$/);
    assert.ok(lines.some(([, message]) => /audit-g2-own' emptied interference_region itself/.test(message)));
    for (const device of [partial, factory, ...remounted, own]) await stop(device);
});

// Last: it loads a second copy of the converter, which retires the copy the other tests use.
test('converter-state-4: a converter reloaded in place hands its polls to the new copy, and the old copy stops', async (t) => {
    t.mock.timers.enable({apis: ['setTimeout', 'setInterval', 'Date'], now: 1e12});
    const first = prepareDefinition({...definition});
    const sensor = ieeeAddr => {
        const device = {ieeeAddr, meta: {fp400SoftwareZones: {1: desk}, fp400ForgetStill: 10}, forgotten: [], subscriptions: 0, save: async () => {}, addCustomCluster() {},
            getEndpoint: () => ({read: async (cluster, [id]) => ({[id]: [18, 19, 20].includes(id) ? Buffer.alloc(40) : 0}),
                command: async (cluster, command, payload) => {
                    if (command === 'removeDetectionTarget') device.forgotten.push(payload.targetId);
                    if (command === 'subscribeLocationData') device.subscriptions++;
                    return {statusCode: 0};
                }})};
        return device;
    };
    const devices = [sensor('audit-reload-1'), sensor('audit-reload-2')], published = [];
    for (const device of devices) await first.onEvent({type: 'start', data: {device, options: {}, state: {}, deviceExposesChanged() {}}});
    // Someone walks at each desk; Zigbee2MQTT hands the frames to whichever copy the device's definition is now.
    const walk = (copy, publish, s) => {for (const device of devices) positions(copy).convert(copy, {endpoint: {ID: 1}, data: frame([{id: 2, x: (s % 2) * 30, y: 100}]), device}, publish);};
    for (let s = 0; s < 20; s++) {walk(first, p => published.push(p), s); t.mock.timers.tick(1000); await tick();}
    assert.ok(devices.every(device => device.subscriptions > 0), 'polling before the reload');
    const {default: reloaded} = await import('../z2m/aqara-fp400.mjs?reload');
    const second = prepareDefinition({...reloaded});
    published.length = 0;
    for (const device of devices) device.subscriptions = 0;
    for (let s = 0; s < 11 * 60; s++) {walk(second, () => {}, s); t.mock.timers.tick(1000); await tick();}
    assert.deepEqual(devices.map(device => device.forgotten), [[], []], 'nobody walking is forgotten');
    assert.deepEqual(published, [], 'the old copy publishes no stale zone state');
    assert.ok(devices.every(device => device.subscriptions >= 60), 'the new copy keeps the positions coming every 10 s');
    for (const device of devices) await second.onEvent({type: 'stop', data: {ieeeAddr: device.ieeeAddr}});
});
