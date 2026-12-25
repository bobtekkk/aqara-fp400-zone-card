# Aqara FP400 Zone Card

[![Marketplace](https://img.shields.io/badge/Marketplace-Default-41BDF5.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=bobtekkk&repository=aqara-fp400-zone-card&category=plugin)
[![Validate](https://github.com/bobtekkk/aqara-fp400-zone-card/actions/workflows/validate.yml/badge.svg)](https://github.com/bobtekkk/aqara-fp400-zone-card/actions/workflows/validate.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/bobtekkk)

Draw presence zones, doorways and "ghost" spots for the **Aqara FP400** spatial sensor on **Zigbee2MQTT**, and change its settings, straight from a Home Assistant dashboard. It aims to do everything the Aqara app does, without the app.

![The card: a live room map with two zones, two tracked targets, an ignore spot, a doorway and an outside-room area](docs/screenshot.png)

- **Up to 8 software zones.** Draw rectangles on a live map; each one becomes its own occupancy sensor in Home Assistant, named after the zone (a zone called "Desk" gives you "Desk occupancy").
- **Native sensor zones.** Enable `native_zones` in Zigbee2MQTT's device options, then switch to **Native** to paint the FP400's own detection zones as 0.5 m cells. Their occupancy and people counts come from the sensor, independently of coordinate tracking.
- **People count and movement per software zone.** Each software zone also tells you how many people are in it and whether they are moving or still, and fires enter/leave events.
- **What each dot is.** The map shows whether the sensor thinks a dot is a person, a pet, a robot vacuum or an object, and your zones can count only people.
- **Areas, like in the Aqara app.** Paint and erase the sensor's own areas: **ignore spots** (fake targets from a curtain, fan or TV), **doorways** (where people come and go) and **outside room** (behind a wall or a window).
- **Ghost targets.** Click a dot on the map to make the sensor forget it, or to turn its spot into an ignore spot.
- **Sensor settings.** Sensitivity, empty delay, approach distance, AI features, mounting and room learning, in one panel.
- **Movement events.** Enter, leave, approach, away and left/right events from the sensor, ready for automations.
- **Live map.** See tracked people move, with metre rulers. Pan, zoom and snap to a 0.5 m or 0.1 m grid.
- **Sensor in a corner?** Turn the map so the room looks square, and draw zones along its walls.
- **Sensor on the ceiling?** The map puts it in the middle, so you can draw zones all around it.
- **Safe editing.** Nothing changes until you press Save, and the card only says "Saved" once the sensor confirms it.

**No Matter or Thread hardware needed.** Everything runs over Zigbee, on the Zigbee coordinator you already use with Zigbee2MQTT. No Thread border router, no Matter controller, no Aqara hub.

> Already using the FP400 over Matter instead? See [RAR/ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400).

## How it fits together

| Part | What it does | How you install it |
|---|---|---|
| `z2m/aqara-fp400.mjs` | Zigbee2MQTT converter: runs software zones from positions, writes native zones, areas and settings, and receives sensor reports | Copy one file (the Marketplace cannot install Zigbee2MQTT converters) |
| `fp400-zone-card.js` | The dashboard editor | Marketplace |

## Requirements

- An Aqara FP400 paired to **Zigbee2MQTT 2.x** (tested with 2.14.1) through your existing Zigbee coordinator. No Thread or Matter hardware.
- Home Assistant with the MQTT integration and the Marketplace (called HACS before Home Assistant 2026.11)

## Install

### 1. Converter (Zigbee2MQTT)

1. Download [`z2m/aqara-fp400.mjs`](z2m/aqara-fp400.mjs).
2. Put it in the `external_converters` folder next to Zigbee2MQTT's `configuration.yaml` (create the folder if it does not exist).
   With the Home Assistant add-on that is the add-on's data folder, by default `/config/zigbee2mqtt/external_converters/`.
3. Restart Zigbee2MQTT.
4. Check that Home Assistant now has entities like `text.<your_fp400>_software_zone_1_config`.

Use only one FP400 converter at a time. If Zigbee2MQTT later supports the FP400 natively, this file still takes priority until you remove it.

**Updating:** replace the file with the new version and restart Zigbee2MQTT. The card tells you when a feature needs the newer converter.

### 2. Card (Marketplace)

1. In the Marketplace, search for **Aqara FP400 Zone Card** and download it, or open it directly:

   [![Open in the Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=bobtekkk&repository=aqara-fp400-zone-card&category=plugin)
2. Reload your browser.

If the Marketplace doesn't find it, add it as a custom repository first: open [**Custom repositories**](https://my.home-assistant.io/redirect/marketplace_repositories/), add `https://github.com/bobtekkk/aqara-fp400-zone-card`, type **Dashboard**.

<details>
<summary>Without the Marketplace</summary>

Copy `dist/fp400-zone-card.js` to `/config/www/`, then add `/local/fp400-zone-card.js` as a **JavaScript module** under Settings → Dashboards → ⋮ → Resources.
</details>

## Add it to a dashboard

The editor needs room, so give it a view of its own:

1. Edit your dashboard and add a view with view type **Panel (single card)**.
2. Add a card and search for **Aqara FP400 Zone Card**. It finds your FP400 by itself.

Or in YAML:

```yaml
type: custom:fp400-zone-card
device: living_room_fp400 # optional
mqtt_friendly_name: living_room_fp400 # optional topic override
```

`device` is the start of your FP400's entity IDs, the part before `_software_zone_1_config`, or its IEEE address. You only need it when you have more than one FP400. The card finds its entities by Zigbee2MQTT's fixed IDs, so renaming the sensor or its entities in Home Assistant doesn't break it; with an old `device:` name, it tells you which name to use.

## Live MQTT tracking and Recorder size

The converter still publishes all FP400 position and configuration values to the
normal Zigbee2MQTT MQTT device topic. On new Home Assistant installations, only
four **high-volume tracking entities are disabled by default**:
`targets_xy`, `tracking_last_update`, `tracking_last_frame` and `motion_last_frame`.

The low-frequency diagnostics `tracking_status`, `interference_mask_hex`,
`entry_exit_mask_hex`, `edge_mask_hex` and `learning_result_time` stay enabled.
This keeps the Areas editor usable for non-admin users and makes the saved region
masks available immediately when the card opens, without waiting for MQTT traffic.

The zone card reads live coordinates, status, area masks and learning completion
using Home Assistant's `mqtt/subscribe` WebSocket API, which **requires a Home
Assistant administrator account**. Unlike a separate browser-to-broker connection,
this reuses your authenticated HA connection and needs no broker credentials in
Lovelace. The card uses the Zigbee2MQTT discovery name from `hass.devices[device_id].name`
to find the device topic. Renaming the device *within HA* does not change that name.
No subscription to the potentially huge `zigbee2mqtt/bridge/devices` list is needed.
If Zigbee2MQTT uses an HA discovery name different from its MQTT friendly name,
set `mqtt_friendly_name` explicitly in the card YAML. The card reads Zigbee2MQTT's
MQTT base topic from the sensor's unique IDs, so a custom base topic or a second
Zigbee2MQTT instance needs no setting. Leave `mqtt_base_topic` out unless you need
to override the base topic the card found.

**Non-admin dashboard users:** Ordinary zone automations, configuration controls
and the Areas editor continue to work with their enabled HA entities. To show
live target dots, manually enable `targets_xy` and `tracking_last_update` under
**Settings > Devices & services > Entities**. The card automatically falls back to
these HA states and shows a visible message naming the missing live-position
entities instead of suggesting a mounting problem. Exclude the two re-enabled
high-frequency sensors from Recorder if you want to keep history small.

Zone occupancy, zone count, movement/activity sensors, events and configuration
controls remain enabled for use in automations. Configuration writes continue via
Home Assistant entity services, not direct MQTT publishes.

**Existing installations:** Zigbee2MQTT's discovery `enabled_by_default: false`
does not turn off entities that were enabled previously. Disable them manually,
or exclude them from Recorder. For example:

```yaml
recorder:
  exclude:
    entity_globs:
      - sensor.*_targets_xy
      - sensor.*_tracking_last_update
      - sensor.*_tracking_last_frame
      - sensor.*_motion_last_frame
```

Restart Home Assistant after changing Recorder configuration. Existing history is
not deleted when an entity is disabled; use targeted `recorder.purge_entities` to
purge old values, and `recorder.purge` with `repack: true` to reclaim disk space
on SQLite. Repacking requires spare disk space. Zigbee2MQTT's default
`advanced.cache_state: true` keeps the most recent values in its MQTT state
payload, including values that Home Assistant has not discovered as entities.

## Using it

- **Draw zone**: drag on the map, name it in the side panel, press **Save zones** in the bar that appears under the zone list.
- **Areas**: pick a type, then drag on the map. **Paint** adds 0.5 m cells, **Erase** removes them. Click a dashed shape to undo it, press **Save areas** to send everything to the sensor. **Done** (or Esc) closes the area tool and keeps your edits for **Save** or **Discard**. **Clear all** also waits for Save and can be undone.
  - **Ignore spot** (red): the sensor ignores movement there. Use it for a fan, a curtain or a TV.
  - **Doorway** (yellow): where people walk in and out; the sensor picks them up and lets them go faster.
  - **Outside room** (grey): behind a wall, a window or in the next room; the sensor stops watching those cells.
- **Dots**: a filled dot is moving, a ring is still. An amber dot with a word, like "2 · pet", is something the sensor thinks is not a person: a pet, a robot vacuum, a fan, a curtain, a plant or an air purifier. To leave those out of your zones, turn on **Zones count only people** in Settings; the card then shows them faded.
- **A dot you don't trust**: click it. **Forget this target** makes the sensor drop it (a real person comes back within seconds). **Ignore this spot** adds a 1 × 1 m ignore spot around it, for you to save.
- **Settings** (the sliders button at the top right) changes the sensor's settings. They apply right away. While zone or area edits are unsaved, **Mounted on**, **Wall position**, **Swap left and right** and **Turn the map** wait until you save or discard them, because they move the whole map.
- **Sensor in a corner?** In Settings, set **Turn the map** (try 45 or -45) until the room looks square. Zones you draw after that follow the room's walls; zones drawn before stay exactly where they were.
- **Sensor on the ceiling?** In Settings, set **Mounted on** to Ceiling. The map then reaches 6 m all around the sensor, so zones can go behind it too, for example to leave out a hallway. The sensor's own areas (ignore spots, doorways, outside room) then reach 5 m in front of and behind it, and 4 m to each side.
- Drag empty space to pan, use the mouse wheel to zoom, drag a zone to move it and its corners to resize it. Arrow keys nudge the selected zone, and Delete removes it (until you save).
- On a phone or tablet, one finger scrolls the page. Tap a zone to select it, then drag it or its corners. Pinch with two fingers to zoom and pan.
- The buttons at the bottom right of the map zoom and **Fit** the room; press Fit again to see every area. **?** shows what the colours mean.
- **Discard** throws away everything you have not saved.

### Native sensor zones

Native zones are optional: enable **native_zones** in the FP400's Zigbee2MQTT device options first, then click **Software zones** at the top left of the map (on a phone, behind the ⋯ button; it only shows once native zones are on) to switch to **Native zones**, the detection zones computed by the FP400 itself. The option is off by default, so software-only installations do not get the 40 native editor entities. Save or discard current edits before switching; switching does not copy or replace your zones.

The card opens on the zones you used last in that browser. The first time, it opens on software zones, or on native zones if those are the only ones you use.

Draw a new zone, then use **Paint / Erase** to adjust its 0.5 m cells and name it. The tool you pick stays on for more strokes until you press it again, pick another zone or press Esc. **Save zones** sends only the changed IDs. A new zone stays **Saving** while its endpoint initializes (at least 20 seconds); it is confirmed by the next poll. Once saved, change **Empty delay** in the zone details or the existing `zone_N_absence_timeout` number entity. This setting applies immediately and is separate from geometry. Each zone retains its exact bitmap, including holes and separate groups of cells. Tick **Bed zone** to save a zone as a bed: Aqara's notes say firmware 0062 and later watches a bed more closely for someone asleep (not measured yet). If the sensor lists the zone with another type, the zone shows an error saying so. Native zones have their own `native_zone_N_occupancy` and `native_zone_N_count` entities; software entities and enter/leave actions keep their existing meaning.

**Shape unknown** means the card cannot show confirmed geometry for that ID. Select it explicitly and confirm before replacing or deleting it. A free slot is used for a new zone; other sensor zones are left alone. A failed save keeps your open draft for retry and reports the failure instead of saying Saved.

The converter records successfully written masks in Zigbee2MQTT's device database. It cannot reliably import the complete zone catalogue on adapters affected by APS fragmentation, or detect geometry changed elsewhere under the same ID. Native zones are not automatically recreated if the sensor loses them. See [protocol and recovery details](docs/native-zones.md).

### Every zone becomes a sensor

When you save a software zone, Home Assistant gets a sensor named after it: a zone called **Desk** shows up as **Desk occupancy**. It turns on while someone is in that zone, so you can use it in automations and dashboards like any motion sensor. To find it, search for the zone's name under Settings → Devices & services → Entities.

| Entity | Name in Home Assistant | Meaning |
|---|---|---|
| `binary_sensor.<fp400>_software_zone_N_occupancy` | Desk occupancy | Someone is in the zone. When positions pause, it follows the sensor's own presence (see below). |
| `sensor.<fp400>_software_zone_N_count` | Desk people | How many people are in the zone. |
| `sensor.<fp400>_software_zone_N_activity` | Desk activity | `moving` or `still`; unknown when the zone is empty. Someone fidgeting in place counts as moving on sensor firmware 0060 and later. |
| `binary_sensor.<fp400>_software_zone_N_available` | Desk tracking available | The zone has a known state right now. |
| `text.<fp400>_software_zone_N_config` | Desk zone configuration | The zone rectangle as JSON (what the card edits). |

N is the zone's number, shown next to **Zone details** in the card. The entity ID never changes, so automations keep working when you rename or move a zone. A native zone's sensors are named the same way with "sensor" in the name, like **Desk sensor occupancy**.

A zone you have not named yet (it is still called **Zone 1**) keeps Home Assistant's own names, like **Software zone 1 occupancy** or **Native zone 1 occupancy**, so you can tell the two kinds apart. Deleting a zone gives those names back, and a name you typed in Home Assistant yourself always stays. The naming needs a Home Assistant admin; zones drawn by someone else are named the next time an admin opens the card.

### Events for automations

The FP400 sends these events as its `action`:

| Event | When |
|---|---|
| `software_zone_N_enter` / `software_zone_N_leave` | Someone walks into or out of zone N. |
| `enter` / `leave` | Someone enters or leaves the room. |
| `approach` / `away` | Someone comes close to the sensor or walks away (distance set by **Approach distance**). |
| `left_in`, `left_out`, `right_in`, `right_out` | Sideways movement, when **Movement events** is set to **Left and right**. |

With Zigbee2MQTT's default settings, use them as a device trigger: in the automation editor, add a trigger, choose **Device** and pick the FP400. An event joins that list the first time it happens, so walk into and out of a new zone once before you look for it. An **MQTT** trigger works from the start: topic `zigbee2mqtt/<FP400 name>/action` (your base topic and the sensor's name in Zigbee2MQTT), payload `software_zone_1_enter`.

If you turn on **Home Assistant experimental event entities** in Zigbee2MQTT's settings (`homeassistant.experimental_event_entities`), the events also arrive on an `event.<fp400>_action` entity.

## Languages

The card follows the language of your Home Assistant profile. It speaks English, Italian and French. Any other language shows in English until someone translates it.

Adding a language takes one block of text. In `dist/fp400-zone-card.js`, find `TRANSLATIONS` near the end of the file. Copy the `it` block and name the copy with Home Assistant's language code (for example `fr` or `pt-BR`). Then translate the right-hand side of each line. Keep the `{name}` parts and any `<b>` or `<br>` exactly as they are. A line you skip shows in English. `npm test` checks your lines and lists the ones still missing, and `test/preview.html?lang=fr` shows the card in your language. Then open a pull request.

The names the card gives your zone entities, like "Desk occupancy", stay in English.

## Good to know

- Positions are in centimetres from the sensor: x is left/right, y is the distance in front of it. Walk along a new zone's edges once to check it.
- Software zones are computed in Zigbee2MQTT from the sensor's position reports. They are saved in Zigbee2MQTT's device database and survive restarts.
- Areas are 0.5 m cells written to the sensor's own memory, like the Aqara app does. Their left/right orientation follows the check against the device made by [RAR/ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400). If an ignore spot does not hide a ghost, please open an issue.
- Painting **Outside room** cells replaces the converter's simple `detection_depth` setting (which cuts the room off at one distance); clear them to use it again.
- The converter re-reads the areas every 5 minutes, so the card also shows changes made elsewhere.
- Ember (EZSP) coordinators, like the Sonoff ZBDongle-E and Home Assistant SkyConnect, cut the sensor's position reports at 80 bytes when it tracks 3 or more targets ([zigbee-herdsman#1886](https://github.com/Koenkk/zigbee-herdsman/issues/1886)). The converter uses everything that arrives: with 3 targets all positions and movement values still fit; with 4 or more, a missing target is assumed to stay where it was last seen. Coordinators with Texas Instruments Z-Stack firmware have not shown this. SMLIGHT's ZeroStack firmware, which also shows up as Z-Stack in Zigbee2MQTT, may lose these long reports altogether ([#27](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/27)). Ghost targets make this happen more often, so get rid of them (see **A dot you don't trust** above).
- Sensor firmware 0060 changed how the sensor describes each dot. The converter reads the firmware version by itself, again after an update, so both old and new firmware work. Converters before 0.7.0 leave a zone's activity unknown on firmware 0060 and later.
- Everything in the settings panel is also a normal Home Assistant entity (select, number, switch, button) on the FP400 device page.
- The FP400 forgets its areas and mounting when it loses power. The converter keeps those areas, mounting values and scalar settings and puts them back when the sensor comes back; the Zigbee2MQTT log says what it put back. Native zones and their empty delay stay on the sensor through a power cut.
- The map turn is stored with the sensor (`number.<fp400>_map_rotation`), so every dashboard shows the room the same way. Each zone remembers the turn it was drawn with.

## If something looks wrong

- **The zone list is empty or says it is waiting.** Your zones are stored in Zigbee2MQTT, not in the card. The card says why it can't show them: Zigbee2MQTT or the sensor is offline, the zones haven't arrived yet after a restart, or it can't find the sensor (for example after renaming it). They come back by themselves once the cause is gone.
- **Zones flip to "unknown".** Use converter 0.4.0 or newer. The sensor sends positions while people move; when they pause, zones follow the sensor's own presence: nobody in the room empties every zone, and while someone is there, zones keep their last state. The card's badge then says **Positions paused**. Zones are only "unknown" when the sensor has sent neither, for example right after a restart or while it is offline. If the badge says **Positions unavailable** for long, set **Mounted on** and **Wall position** in Settings.
- **A dot nobody is standing on.** Click it and choose **Forget this target**; if it keeps coming back, **Ignore this spot**.
- **A zone stays occupied with nobody there.** In Settings, set **Forget still dots after** to a number of minutes (`number.<fp400>_forget_still_targets`). A dot that hasn't moved at all for that long is forgotten; a real person is picked up again. People asleep can lie that still for over an hour, so in a bedroom use a long time or leave it at 0 (off).

## Changelog

What changed in each version is in [CHANGELOG.md](CHANGELOG.md). The same notes are on the [Releases](https://github.com/bobtekkk/aqara-fp400-zone-card/releases) page, and the Marketplace shows them when an update is available.

## Development

```sh
npm ci --ignore-scripts
npm test      # unit tests
npm run e2e   # drives the card in a browser with real mouse input
```

`npm run e2e` needs Playwright's Chromium once: `npx playwright-core install chromium`. Native command encoding and report handling are covered by captured protocol vectors; see [native zones](docs/native-zones.md) for evidence and hardware validation limits. `test/preview.html` runs the card against a simulated sensor; serve the repository folder with any static web server to try it.

## Support

If this saved you an Aqara hub or a few evenings of fiddling, you can buy me a coffee:

<a href="https://buymeacoffee.com/bobtekkk"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="40"></a>

## Credits

- The converter builds on the community FP400 converter by **jcastro** in [Zigbee2MQTT issue #33146](https://github.com/Koenkk/zigbee2mqtt/issues/33146).
- Grid orientation from [RAR/ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400).
- Not affiliated with Aqara.

## License

[MIT](LICENSE)
