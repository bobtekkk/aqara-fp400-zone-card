# Changelog

All notable changes to this project are listed here, newest first.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

To update, get the new card through the Marketplace and copy the new `z2m/aqara-fp400.mjs` into Zigbee2MQTT, then restart Zigbee2MQTT.

## [Unreleased]

## [0.9.1] - 2026-12-25

Only the card changed. The converter is the one from 0.9.0 with a new version number, so you can skip copying it.

### Added

- **The card speaks French.** A Home Assistant profile set to French now gets the whole card in French. Thanks to [@Adrien40](https://github.com/Adrien40) for the translation ([#35](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/35)).

### Changed

- **The README says Marketplace**, the name Home Assistant uses since 2026.11, and its install button opens the card in the Marketplace.

### Fixed

- **On a small phone the map buttons stay inside the map.** When their words don't fit, as with French on most phones or any language on a very small one, **Areas** and then **Draw zone** show only their icon.

## [0.9.0] - 2026-12-24

Only the card changed. The converter is the one from 0.8.0 with a new version number, so you can skip copying it.

### Changed

- **A new look.** The map now fills the card, with its tools floating on it: zone type, **Draw zone** and **Areas** at the top left, zoom, **Fit** and a map key (**?**) at the bottom right. The side panel lists your zones and shows a zone's details only when you pick it. The save bar only appears when something is unsaved, and says how many changes are waiting.
- **The card follows your Home Assistant theme.** Background, text, lines and the accent colour come from your theme, so the card fits in with light and dark themes. Without a theme it keeps its dark teal look.
- **Easier to read.** Bigger text, real icons, zone names on coloured tags that show how many people are inside, and labels and handles that keep their size at any zoom. Ignore spots are a soft hatch instead of bright red lines.
- **Fit and the first view frame the room**, not every ignore spot around it. Press **Fit** again to see all areas.
- **Areas:** the button that closed the tool is now **Done**, and it keeps your painted cells until you **Save** or **Discard**, like every other way out of the tool, including Esc. Before, Cancel areas and Esc threw them away.
- **Sensor zones:** **Paint** and **Erase** stay on for more strokes, like in Areas.
- **In a panel view the card fills the whole page**, instead of stopping at 1440 px with empty bands on both sides.
- **A narrow card gets the phone layout**: in a dashboard column under about 760 px the map sits above the zone list instead of being squeezed beside it.
- **The zone type switch only shows when the sensor has native zones** (native_zones on in Zigbee2MQTT), so it no longer takes the first spot as a button that does nothing.
- **The zone list and Settings are the same width**, so the map no longer shrinks when Settings opens.
- **Calmer map:** the ignore-spot hatch is softer, and the sensor's view on the map matches where it really sees people.

### Fixed

- **Phones and tablets:** one finger scrolls the page past the map instead of moving a zone. Tap a zone to select it, then drag it. Two fingers pinch to zoom and pan.
- **The keyboard keeps working.** After a click in the zone list, the zone details, the areas panel or Settings, Tab, Esc and the arrow keys work again. **Delete** removes the selected zone (until you save).
- **A click with a small wobble no longer moves a zone.**
- **Zoom and Fit work while a save is running**, and the zoom buttons turn off at their limits.
- **After a failed area save you stay in Areas**, so you can still undo or retry.
- **"Saved" is no longer shown in green while other edits are still unsaved.**
- **Mounted on, Wall position, Swap left and right and Turn the map wait while edits are unsaved**, because they move the whole map.
- **Learn the empty room:** a double-click no longer skips the safety question, the button says **Learning…** while it runs, and a result code other than 0 shows as a problem. **Read settings from the sensor** asks once per click.
- **The Live badge explains itself on touch screens:** tap it to see why positions are paused or missing.
- **New zones are named in your language** ("Zona 3" in Italian).
- **When Zigbee2MQTT is down, the card says so at once**, instead of loading for 15 seconds and then showing "0 / 8".
- **No stray scrollbars:** the card no longer makes the page a little taller than the window, and picking a zone no longer adds a sideways scrollbar to the side panel.
- **The save bar sits right under the zone details** on tall screens, not in the far corner.
- **The mouse wheel no longer changes a number in Settings by accident:** it scrolls the panel. Arrow and spinner steps are sent as one value once you stop.
- **Wheel and touchpad zoom follow how far you scroll**, so a touchpad flick no longer jumps to full zoom.
- **People sitting still stay on the map** as faded dots while the sensor pauses its position reports, as long as their zone is still occupied.
- **Fit shows the far wall** even when the live dots arrive after the map was drawn. On a phone the map is as tall as the room, and pressing Fit again no longer moves the button.
- **Phones:** the zoom buttons step aside on touch screens (pinch instead), so they no longer cover a zone corner. The Live note no longer covers Home Assistant's top bar, notes and menus close when you tap elsewhere, and in Areas the tools come first.
- **Esc** closes Settings, then lets go of the picked zone. Save and Discard from the keyboard keep the focus in the card.
- **Draw zone** no longer shows resize handles on the picked zone that would draw instead. An empty room shows one Draw zone button, not two.
- **Themes:** on a light theme moving and still dots look different, see-through themes get solid notes and menus, and themes with newer colour formats are read correctly.
- **Turned maps** (90, 180 or 270 degrees): zone name tags sit inside their zones.
- **Italian:** the zone status shows in full, and a zone row keeps its height while people come and go.
- **The card no longer disappears** in pop-ups or layouts that size cards by their content.

## [0.8.0] - 2026-12-22

Both the card and the converter changed, so update both.

### Added

- **The card speaks your language.** It follows the language of your Home Assistant profile. Italian is the first translation, and any line nobody has translated yet shows in English. Adding a language is one block of text; see [Languages](README.md#languages). Thanks to [@Adrien40](https://github.com/Adrien40) for the idea and for offering French ([#31](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/31)).

### Fixed

The card:

- **The card opens the sensor you named.** With `device: office`, a sensor called `office_desk` could be shown and changed instead, when it was paired first. The card now looks for an exact match first.
- **Custom MQTT base topics and two Zigbee2MQTT instances work.** The card expected the base topic `zigbee2mqtt`. It now finds the FP400 on any base topic, and gets live dots from that sensor's own topic, so a card never mixes up sensors from two Zigbee2MQTT instances. `mqtt_base_topic` is now only needed to override this.
- **Renamed switch entities are found again.** That covers the switches in Settings, **Zones count only people** and the **Bed zone** box.
- **A zone configuration turned off in Home Assistant no longer stops the card.** The card leaves that zone out and says which entity is off. Turning off zone 1's configuration no longer makes the card say there is no FP400.
- **Ceiling sensors with a converter older than 0.7:** **Areas** now says it needs the newer converter, instead of writing cells 5 m away from where they were drawn.
- **Live dots no longer need the browser's clock to match the clock of the Zigbee2MQTT machine.**
- **Esc in a Settings field no longer throws away your unsaved area edits.**
- **Smaller editing fixes.** Resizing a zone that lies outside the map no longer makes it vanish. A save that Zigbee2MQTT confirms late no longer turns your next edit into a false "changed elsewhere". A zone outside the map can be renamed again. Area edits that a mounting change pushed off the grid are reported at Save, instead of a false "Saved". A broken or huge live MQTT message no longer breaks the card.

The converter:

- **Software zones can be saved while the sensor doesn't answer the request for positions.** Saving, renaming or deleting a zone failed until the sensor answered, although the zone is only stored in Zigbee2MQTT. Now the zone is saved straight away, and the converter keeps asking for positions every 10 s.
- **Forget still dots no longer forgets people who are walking.** On Ember coordinators the sensor's report is cut after 3 targets, and a 4th person who never appeared in it was counted as standing still. After being forgotten, zones could stay occupied.
- **The 5-minute power-cut check keeps running while the sensor refuses positions.**
- **Read settings from the sensor reads everything, even when one part fails,** and then reports the failure.
- **A "no value" reply from the sensor is no longer kept and written back as 0.** A copy saved by 0.7.4 is dropped.
- **Removing a sensor zone also forgets its saved sensitivity,** so a later zone with the same number keeps its own.
- **Saving the converter in Zigbee2MQTT's converter editor no longer leaves the old copy running** in the background.

### Changed

- **README:** how to use zone events with Zigbee2MQTT's default settings, and the card example no longer sets `mqtt_base_topic`.

## [0.7.4] - 2026-12-15

Only the card changed. The converter is the one from 0.7.3 with a new version number, so you can skip copying it.

### Added

- **The card opens on the zones you used last.** It used to start on software zones every time. Now your browser remembers whether you were on software or native zones. The first time, the card opens on native zones if those are the only ones you use. Thanks to [@OB73-gif](https://github.com/OB73-gif) for the idea ([#29](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/29)).

### Fixed

- **Entity names follow your zones again on Home Assistant 2026.11 and later.** Since 2026.11, Home Assistant puts the sensor's own name in front of every entity name, and the card no longer recognised the names it had given. Renaming a zone left the old name on its entities, deleting one left its name behind, and the fix for duplicate names in 0.7.3 did nothing. The card now compares the plain names in Home Assistant's entity registry. Names that got stuck are put right the next time an admin opens the card; names you typed yourself stay.
- **Zones you have not named keep Home Assistant's own names.** A software zone and a sensor zone that are both still called "Zone 1" now show up as "Software zone 1 occupancy" and "Native zone 1 occupancy". The card used to call both "Zone 1 occupancy". Entity IDs do not change. Thanks to [@satmandu](https://github.com/satmandu) for not letting go of it ([#25](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/25)).

## [0.7.3] - 2026-12-08

### Fixed

- **Sensor zones and software zones no longer get the same entity names.** For admins, the card names a zone's entities after the zone. A new sensor zone and a new software zone are both called "Zone 1", so both got "Zone 1 occupancy" and you could only tell them apart by their order. Sensor-zone entities are now called "Zone 1 sensor occupancy", "Zone 1 sensor people" and "Zone 1 sensor zone configuration" (with your zone's name in place of "Zone 1"). Names the card gave before are updated the next time an admin opens the card in **Native** mode; names you typed yourself are never changed. Thanks to [@satmandu](https://github.com/satmandu) for reporting it in [#25](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/25).

### Changed

- **The Zigbee2MQTT log now says when the sensor does not accept the request for positions.** Every 10 s the converter asks the sensor to keep sending positions. When that failed, it only showed in the debug log, and zones froze ("held") without a visible reason. Now the log shows one warning when it starts failing and one line when it works again. This helps with [#27](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/27).

## [0.7.2] - 2026-12-01

### Fixed

- **No more duplicate "Occupancy" sensors.** The converter used to add a bare "Occupancy" sensor for every sensor-zone endpoint, on top of the named `native_zone_N_occupancy` ones. With native zones on, each zone then showed up twice. Those bare copies are gone; the room's own occupancy sensor is unchanged, and the zones still report exactly as before. Thanks to [@satmandu](https://github.com/satmandu) for reporting it in [#25](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/25). If Home Assistant still lists the old spare "Occupancy" entities as unavailable, delete them from the device page.

## [0.7.1] - 2026-12-01

### Fixed

- **Zones no longer blink to "unknown" on sensor firmware 0063.** Now and then the sensor sends the same person twice in a single position message. The converter used to throw the whole message away, so every zone went unknown for a moment and could trip an automation. It now ignores the repeat and keeps the message. Thanks to [@niceazis](https://github.com/niceazis) for the detailed report and fix in [#24](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/24).

## [0.7.0] - 2026-11-24

### Fixed

- **Moving or still on sensor firmware 0060 and later:** a zone's activity (`sensor.<fp400>_software_zone_N_activity`) works again; on newer firmware it stayed unknown almost all the time. Firmware 0060 changed what the sensor sends for each dot. Up to 0051 it said "moving" or "still"; from 0060 it sends how many of the dot's radar points move, and 0 means the person only breathes. The converter now reads the sensor's firmware version, again after an update, and understands both. On newer firmware someone fidgeting or waving in place counts as moving, and someone sitting or lying quietly as still. The meaning of the new fields comes from Aqara's notes in [matter-js/matterjs-server#1298](https://github.com/matter-js/matterjs-server/pull/1298).

### Added

- **What each dot is.** The sensor says whether a dot is a person, a child, a pet, a robot vacuum, a fan, a curtain, a plant or an air purifier. The card colours dots that are not people amber and labels them, for example "2 · pet", and says it when you click the dot. So far our test sensor has only ever said "person", so tell us how it does with your pets and vacuums.
- **Zones count only people** in ⚙ Settings (`switch.<fp400>_people_only`, off by default): software zones leave out dots the sensor marks as a pet, robot vacuum, fan, curtain, plant, air purifier or other object. People, children and dots of unknown type still count. The card shows the left-out dots faded.
- **Moving or still on the map:** a still dot is drawn as a ring, a moving one filled, and clicking a dot says which.
- **Bed zones** for native sensor zones: tick **Bed zone** on a sensor zone. Aqara's notes say firmware 0062 and later watches a bed more closely for someone asleep; that has not been measured yet. The converter checks that the sensor kept the zone as a bed where it can read the sensor's zone list, and on firmware 0063 it does.

### Changed

- Each dot in `tracking_targets` (in the MQTT state, not a Home Assistant entity) now carries `moving`, `type` and, when the sensor sends one, `posture`, plus the raw fields under names that match the firmware: `cell`, `activity` and `fall` up to 0051, `moving_points`, `micro_points` and `tracking_state` from 0060. The old `posture`, `zone` and `in_zone` were misnamed and are gone: `zone` is now the native zone the dot is in. `targets_xy` is unchanged.

## [0.6.4] - 2026-11-18

### Fixed

- **Sensor on the ceiling:** ignore spots, doorways and outside-room areas are drawn and painted where the sensor uses them. On the ceiling the sensor's area grid is centred on it, from 5 m behind to 5 m ahead, so these areas can go behind it too. They used to be drawn 5 m too far ahead, and since 0.6.3 some were not drawn at all. Thanks to [@markomartinec7-stack](https://github.com/markomartinec7-stack) for measuring it ([#19](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/19)).

## [0.6.3] - 2026-11-08

### Added

- **Sensor on the ceiling:** with **Mounted on** set to Ceiling in ⚙ Settings, the map puts the sensor in the middle and reaches 6 m all around it, so zones can go behind it too, for example to leave out a hallway the sensor can see. **Fit** keeps the sensor in the middle. The sensor's own areas still only reach the side its arrow points to. Thanks to [@mattrhurst](https://github.com/mattrhurst) ([#16](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/16)).

## [0.6.2] - 2026-11-06

### Changed

- The people count reaches Home Assistant as soon as it changes, instead of up to 30 s later. The converter now sends the sensor the same setup message Aqara's hub sends when pairing, after which the sensor reports the count by itself. Zigbee2MQTT sends it once when you update to this version, and again whenever the sensor is paired or interviewed. Thanks to [@makleso6](https://github.com/makleso6) ([#17](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/17)).

## [0.6.1] - 2026-11-03

### Changed

- Zigbee2MQTT's device page shows the converter's release version (v0.6.1; it said v0.0.2), so you can see which one is loaded. Zigbee2MQTT now sets the sensor up again once after each update, which takes a few seconds ([#4](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/4)). Thanks to [@satmandu](https://github.com/satmandu).

## [0.6.0] - 2026-11-02

### Added

- **Native zones**, the sensor's own detection zones (optional). Turn on `native_zones` in the FP400's Zigbee2MQTT device options, then switch the card to **Native zones** and paint them in 0.5 m cells. The sensor works out who is in them itself, so they don't depend on position reports, which Ember coordinators cut short when there are 3 or more targets. Each one gets an occupancy sensor, a people count and its own empty delay, and they stay on the sensor through a power cut. Off by default, so nothing changes unless you turn it on. Thanks to [@makleso6](https://github.com/makleso6) ([#9](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/9)).
- `restore_status` and `restore_error` (off by default) show whether the settings a sensor lost were put back.

### Fixed

- Settings in ⚙ Settings save again after Home Assistant renamed the sensor's entities ([#10](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/10)).
- **Learn the empty room** no longer says it finished as soon as it starts. It now waits for the sensor's answer ([#11](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/11)).
- A zone could empty while a target that dropped out of a cut report might still be in it. Its countdown now stops until every target is accounted for ([#12](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/12)).
- Reports from the sensor's zone endpoints no longer overwrite the room's people count, activity and settings ([#13](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/13)).
- If putting back lost settings only partly works, the converter tries again after 10 s, 30 s, 1 min and 5 min, and a setting you change meanwhile can't be overwritten by it ([#14](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/14)).
- While Zigbee2MQTT was offline, the card told users without admin rights to turn on entities that were already on.

Thanks to [@Mattieug](https://github.com/Mattieug) for #10 to #15.

### Changed

- Much less history in Home Assistant. The four busiest tracking entities (`targets_xy`, `tracking_last_update`, `tracking_last_frame`, `motion_last_frame`) are now off by default on new installs, and the card gets its live dots straight from MQTT instead. That needs a Home Assistant admin user; for anyone else the card names the two entities to turn on. Sensors you already have keep their entities, and the README shows how to keep them out of the history. Thanks to [@monosoul](https://github.com/monosoul) ([#7](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/7)).

## [0.5.0] - 2026-10-29

### Added

- **Forget still dots after** (⚙ Settings, `forget_still_targets`): the sensor is told to forget a target whose dot hasn't moved at all for the minutes you choose, usually a ghost that keeps a zone occupied ([#4](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/4)). A real person is picked up again. It's off (0) until you set it. People asleep can lie that still for over an hour, so use a long time in a bedroom. Thanks to [@satmandu](https://github.com/satmandu) for the idea.
- Firmware updates through Zigbee2MQTT. When Aqara's newer FP400 firmware is in Zigbee2MQTT's update list (0060 is, from September), Zigbee2MQTT shows it as an update you can install from Home Assistant or the **OTA** page. The update takes a while over Zigbee, and the sensor restarts at the end. Thanks to [@lutyjj](https://github.com/lutyjj) ([#8](https://github.com/bobtekkk/aqara-fp400-zone-card/pull/8)).

### Fixed

- Areas and settings survive a power cut. The FP400 forgets its ignore spots, doorways, outside-room areas and mounting (wall or ceiling, wall position, height) when it loses power; a Zigbee2MQTT restart doesn't affect them. The converter now keeps every setting you save with the sensor and puts back whatever the sensor lost when it comes back. Settings made with an older version are taken over from the sensor the first time Zigbee2MQTT starts with this one. An area the sensor changed itself (for example with **Find fake-target spots itself**) is left alone; only an empty one is filled in again. A sensor that already lost them before you update has nothing to take over: after updating, check ⚙ Settings, and if **Mounted on** says unknown, set your mounting and areas once more.
- A native zone's own timeout (`zone_N_absence_timeout`) can be set to 0 seconds, like the room's since 0.4.1.

### Changed

- The sensor can only send updates on its own for five things. The converter used four of them on built-in zone slots that are empty unless you drew zones in the Aqara app. Now they go to room presence, the zones the sensor really has, and then the light level, so on most sensors the light level updates as soon as it changes instead of once a minute. The converter only asks about the rest, once a minute, and checks the light level first. Zigbee2MQTT sets this up once by itself the first time it starts with this version.

## [0.4.1] - 2026-10-05

### Fixed

- The sensor's own **Empty after** time (`absence_timeout`) can now be set to 0 seconds ([#3](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/3)). The sensor reports 10 s as its minimum but stores 0, and the Aqara app allows it too. Thanks to [@satmandu](https://github.com/satmandu) for the report.

## [0.4.0] - 2026-10-04

### Fixed

- Zones no longer flip to "unknown" whenever positions pause ([#2](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/2)). Some sensors only send positions while someone moves. Now, when positions pause, zones follow the sensor's own presence: an empty room empties every zone (with leave events), and while someone is there, zones keep their last state. They are only "unknown" when the sensor has sent neither. `tracking_status` then shows `held`, and the card says **Positions paused**.
- The card finds its entities even after Home Assistant renamed them, for example when you rename the sensor in Home Assistant and let it update entity IDs ([#2](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/2)). It now looks them up by Zigbee2MQTT's fixed unique IDs.
- A movement value other than 1 (moving) or 2 (still) — one sensor sent 11 — now leaves the zone's activity unknown instead of reporting "still". Thanks to [@vize69](https://github.com/vize69) for the report, the analysis and the regression tests.

### Changed

- `tracking_status` has two new values: `partial` (the coordinator cut the last report, so missing targets are kept where they were last seen) and `held` (no new positions; zones follow the sensor's own presence).

## [0.3.0] - 2026-10-02

### Added

- **Turn the map** for a sensor mounted in a corner ([#1](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/1)). Set it in ⚙ Settings (try 45 or -45) and the room looks square on the map. Zones drawn after that follow the room's walls, and areas painted on the turned map cover the cells under the shape. The turn is stored with the sensor, so every dashboard agrees.
- Converter: zones accept a `rotation`, area controls accept a turned shape as `{"points": [[x, y], ...]}`, and the new `map_rotation` setting.

### Changed

- Adding the card from the card picker no longer writes `device:` into its settings. The card finds the FP400 itself, so renaming the sensor later can't break it ([#2](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/2)).

### Fixed

- Zones no longer look deleted while they can't be shown ([#2](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/2)). Instead of an empty room, the card says why: Zigbee2MQTT or the sensor is offline, the zones haven't arrived yet, or the converter is missing.
- A card still set to a sensor's old name now uses the only FP400 in Home Assistant and says which name to put in `device:` ([#2](https://github.com/bobtekkk/aqara-fp400-zone-card/issues/2)).
- When positions are missing, hovering the **Positions unavailable** badge explains what to check.

## [0.2.1] - 2026-10-02

### Fixed

- Zones no longer turn "unknown" when the sensor tracks 3 or more targets on an Ember coordinator (Sonoff ZBDongle-E, SkyConnect). Those coordinators cut the position report at 80 bytes ([zigbee-herdsman#1886](https://github.com/Koenkk/zigbee-herdsman/issues/1886)); the converter now uses every position that arrives. With 3 targets nothing is lost. With 4 or more, a target missing from the report is assumed to stay where it was last seen.
- `target_count` now shows how many targets the sensor reported, even when the report was cut.

## [0.2.0] - 2026-10-01

### Added

- **Areas** tool with three kinds of area, stored on the sensor like the Aqara app does:
  - **Ignore spot**: fake targets from a fan, a curtain or a TV.
  - **Doorway**: where people come and go.
  - **Outside room**: behind a wall or a window.
- Areas can be painted and erased. **Clear all** works per area type and can be undone. The map shows what Save will change.
- Click a target dot to make the sensor forget it (**Forget this target**), or to turn its spot into an ignore spot (**Ignore this spot**).
- **Settings** panel: sensitivity, empty delay, approach distance, movement events, AI features, mounting, room learning, and re-reading settings from the sensor. Each change waits for the sensor to confirm it.
- Each zone has a people count and a moving/still sensor (`software_zone_N_count`, `software_zone_N_activity`). The zone list shows them.
- Events for automations: `software_zone_N_enter` and `software_zone_N_leave`, and the sensor's own `enter`, `leave`, `approach`, `away`, `left_in`, `left_out`, `right_in` and `right_out`.
- Converter: `entry_exit_*` and `edge_*` area controls next to the `interference_*` ones, and `remove_target`.
- Converter: reads the area masks at start and every 5 minutes, so the card also shows changes made elsewhere.

### Changed

- **Block area** is now **Areas**, and **Save blocks** is now **Save areas**.
- Zone sensors named by the card ("Desk occupancy") now include the new count and activity sensors ("Desk people", "Desk activity"). Zones saved earlier get these names when the card loads.
- The card no longer renames a zone sensor that you renamed by hand.
- Deleting a zone gives its sensors their default names back.
- Live zone status updates in place, so clicks on the zone list are never lost while data streams in.

## [0.1.0] - 2026-10-01

### Added

- First public release.
- Dashboard card: draw up to 8 presence zones on a live map with rulers, pan, zoom and grid snap. Each zone becomes its own occupancy sensor, named after the zone. Nothing changes until you press Save.
- Interference blocks, written to the sensor's own interference area.
- Zigbee2MQTT converter (`z2m/aqara-fp400.mjs`): software zones, interference blocks, position tracking and the sensor's settings.

[Unreleased]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.9.1...HEAD
[0.9.1]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.7.4...v0.8.0
[0.7.4]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.6.4...v0.7.0
[0.6.4]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/bobtekkk/aqara-fp400-zone-card/releases/tag/v0.1.0
