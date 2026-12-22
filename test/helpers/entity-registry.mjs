// A fake Home Assistant entity registry for the card's naming. `names` maps an entity ID to the name it was given
// (null: Home Assistant's own, "Software zone 1 occupancy"). Since 2026.11 Home Assistant puts the device's name in
// front of every entity name; before that a given name was the whole friendly name (deviceInFront: false).
// Unique IDs are Zigbee2MQTT's: <ieee>_<object_id>_<MQTT base topic>, where a switch's object_id is switch_<key>.
export function entityRegistry(hass, names, {deviceInFront = true, device = 'FP400', ieee = '0x54ef440000000001', baseTopic = 'zigbee2mqtt'} = {}) {
    const entries = {}, updates = [];
    const key = id => id.slice(id.indexOf('.') + 1).replace(/^.*?_(?=(software|native)_zone_)/, '');
    const own = id => {const t = key(id).replaceAll('_', ' '); return t[0].toUpperCase() + t.slice(1);};
    const show = id => {
        const e = entries[id];
        hass.states[id] = {state: 'unknown', ...hass.states[id], attributes: {...hass.states[id]?.attributes,
            friendly_name: e.name && !deviceInFront ? e.name : `${device} ${e.name ?? e.original_name}`}};
    };
    for (const [id, name] of Object.entries(names)) {
        entries[id] = {entity_id: id, unique_id: `${ieee}_${id.startsWith('switch.') ? 'switch_' : ''}${key(id)}_${baseTopic}`, platform: 'mqtt', name, original_name: own(id), device_class: null, original_device_class: null};
        show(id);
    }
    hass.callWS = async ({type, entity_ids, entity_id, ...change}) => {
        if (type === 'config/entity_registry/get_entries') return Object.fromEntries(entity_ids.map(id => [id, entries[id] ? {...entries[id]} : null]));
        if (type !== 'config/entity_registry/update' || !entries[entity_id]) throw new Error(`Unexpected ${type} for ${entity_id}`);
        updates.push({entity_id, ...change});
        Object.assign(entries[entity_id], change);
        show(entity_id);
    };
    return {entries, updates, friendly: id => hass.states[id].attributes.friendly_name};
}
