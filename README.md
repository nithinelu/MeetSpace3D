# MeetSpace 3D

*(formerly Collab Room Planner)*

Desktop app for planning meeting rooms: room size, seats and table, then a Cisco / Logitech / MAXHUB / Huawei / Neat /
Shure device (Huawei IdeaHub ES3 / ES2 / ES2 Plus / S2 / B3 included), with camera coverage, mic pickup and minimum display size per seat, in 2D or 3D. Two devices can be compared side by side.

## Download (Windows exe)
[Releases](https://github.com/nithinelu/MeetSpace3D/releases/latest) has `MeetSpace3D.exe`: one file, no Python or install
needed (Windows 10/11 with WebView2). It is unsigned, so SmartScreen may ask: More info → Run anyway. The exe has every
feature except the startup vendor product check, which is only in the Python app.

## Run (Python)
- Start Menu or Desktop shortcut **MeetSpace 3D**, or double-click `MeetSpace 3D.bat`.
- First time on a new PC: run `setup.bat` (installs `pywebview` + `openpyxl` and adds the shortcuts).

## Features
- **Room types**: Boardroom, Classroom (desks for two, centre aisle) and Auditorium (theatre rows, max 7 seats either
  side of the aisle), each with a presenter at a lectern for classroom/auditorium. Presets for each. Cisco codecs
  (Room Kit EQ / EQX / **Pro G2**) switch to Ceiling Microphone Pro in classrooms and auditoriums.
- **Audio system** per device: ceiling speakers (Shure MXN5W-C, Cisco Ceiling Speaker Pro, passive ceiling speaker)
  with a count (0 = automatic from coverage), ceiling mics (Cisco Ceiling Mic Pro, Shure MXA920, Sennheiser TeamConnect
  Ceiling 2 / Medium) and an external DSP (Auto, Shure P300 / IntelliMix Room, Biamp TesiraFORTÉ X 400, QSC Core Nano).
  Speakers show as S1, S2… in 2D/3D with coverage rings; they feed the BOQ (mounts, DSP, amp, PoE ports) and cable schedule.
- **Microphones** per device: built-in only, built-in + table mics as needed (auto), table/desk mics with a set count
  (e.g. Cisco Table Microphone Pro), or ceiling mics (Cisco Ceiling Microphone Pro, Shure MXA925, Sennheiser TCC 2 / M / M Plus).
- **PoE power budget** (Installation section, per option): every PoE peripheral with its standard, class and typical watts;
  the endpoint's own PoE ports and budget (Codec EQ 4 × PoE++ / 90 W, Codec Pro G2 8 ports / 120 W, Room Bar Pro
  Navigator + 2 × 802.3af, Board Pro G3 Navigator port); distribution Auto (endpoint ports first, rest on the switch),
  All on PoE switch, or Manual per peripheral (endpoint port / switch / PoE+ injector) with warnings for wrong PoE class,
  double-booked ports and over-budget hosts. Recommends the PoE switch size; cables and BOQ follow the split.
- **Mounting & cabling** panel: display bottom height, video bar above/below, wall/corner camera heights, side-camera
  distance; equipment location, cable route (ceiling / floor / wall trunking), floor box, uplink, slack and service loops.
- **Installation section**: mounting checks (camera tilt, front-row viewing angle, 6× rule, ceiling clearance, sightlines)
  and a cable schedule (every run, cable type, length incl. slack). CAT6 boxes, connectors, HDMI lengths, HDBaseT,
  containment and floor box go straight into the BOQ; the Excel export adds an "Install A/B" sheet per option.
- **Extra cameras** per device (up to 4): Cisco Room Vision PTZ / Quad Camera, Logitech Sight, Neat Center, or a generic
  PTZ for MAXHUB/Huawei, placed on a side/rear wall, front corner or the table. Each gets a "C2 view" etc. in 3D.
- **Cisco cross-view** (Room Kit EQ / EQX / Pro G2): Off / Cross-view (2 × Room Vision PTZ, one per side wall) /
  Dual cross-view (4 × PTZ, front + rear half of each side wall, for long tables). **Extended Speaker View** adds a PTZ
  above the screen for close-ups of far seats (its C-view shows the zoomed shot). The
  "face-on across table" pill counts seats some camera sees face-on when people turn to talk across the table.
- **3D view** per device: drag to orbit, right-drag to pan, scroll to zoom. Views: Perspective, Top, Side, and
  **Camera view** (the room seen through the device lens at its HFOV). "Link the two 3D views" moves A and B together.
- People are coloured by coverage (green covered, amber marginal, red not covered). The blue fan is the camera at seated
  eye height; the orange floor discs are mic pickup (solid = planning radius, dashed = rated).
- **Export BOQ to Excel** (Ctrl+E): one `BOQ A/B` sheet per option (S/N, Item, Description, Qty, which the BOQ Costing
  Tool reads as a plain hardware BOQ), plus a Summary sheet with room data, coverage and the 3D snapshots.
- **Save / Open** projects as `.room.json` (Ctrl+S / Ctrl+O). Edited HFOV / reach / mic values are saved with the project.
- **Export to Video Room Calculator** (button under each BOQ, or "VRC file…" in the 3D toolbar): saves the option as a
  `.vrc.json` for collabexperience.com — room size, Cisco endpoint / displays, table or desks, chairs, presenter,
  Navigator, mics, ceiling speakers and Room Vision PTZ with their Cross-View / Extended Speaker View roles.
  Non-Cisco devices export as "Unknown Video Device" / "Unknown Camera".
- **Import VRC…** (Ctrl+I): opens a Video Room Calculator `.vrc.json` as the "Imported (VRC)" room type, keeping its
  exact geometry: room size, chairs/presenter, tables (any angle), columns/doors, the Cisco endpoint's position and angle,
  displays (size, height, dual), Room Vision PTZ with Cross-View / Extended Speaker View roles, table/ceiling mics and
  ceiling speakers. It loads into option A; option B can be compared on the same room. Re-export round-trips the layout.
- **Floor plan…**: open a PDF floor plan and get a first-cut design for every meeting room on it.
  - Rooms are found from their names in the PDF's text (default words: meeting, conference, board, huddle, training,
    VC, MR-01 …; editable). From each name the drawing is flood-filled out to the walls; door swings seal doorways,
    and an open doorway is closed by thickening the walls step by step. Labels written on a table, rotated labels and
    names split into single letters are handled. Seats ("8 pax", "12 seats") and areas ("24.0 m²") are read from the label.
  - Scale: from the room areas on the plan, a "1:100" note, the Scale box, or **Measure** (click two points, type the
    real distance).
  - Scanned plans (no text layer): **Add room** and click inside each room, or **Draw room**; then Measure.
  - Review table: tick rooms, rename, fix width/length/seats, pick the device (auto: the smallest device of the chosen
    vendor that covers the seats and the room length), ↻ moves the display to the other wall, Open loads the room into
    the planner. ⚠ marks outlines or seat counts to check.
  - **Save VRC files + floor summary…** writes one `.vrc.json` per room (open each in the Video Room Calculator) and
    `<plan> - floor summary.csv`: every room's size, seats, device, display, coverage and notes, a combined BOQ and a
    BOQ per room. In the browser version this is one zip download.
  - **Done**: tick it for each room you have worked on; the room turns green on the plan. **Save marked plan (PDF)…** writes
    `<plan> - marked rooms.pdf`: the floor plan with done rooms in green and the rest of the ticked rooms as "To do", then
    a list of rooms with size, seats, device and status. The pages are images, so their text can't be searched.
  - Rooms, sizes and Done marks of the last 10 plans are remembered: open the same PDF again to carry on. They stay in the
    app's settings and are not written into saved room projects.
- **Vendor product check** (every start, in the background): each product's official page (Cisco/Webex, Logitech, Neat,
  MAXHUB, Huawei, Shure, Sennheiser, Biamp, QSC) is opened in a hidden browser window and checked: still listed, now
  showing a newer model (e.g. G2 → G3), end-of-sale wording, or page gone. The header badge shows progress and the
  result; click it for the full table with links. Flagged devices get a ⚠ in the device list and a note on the card.
  Results: `%APPDATA%\MeetSpace 3D\catalog_check.json`. Page list: `web/productcheck.js` (`PAGES`).
- **Layout**: sticky section bar (Room · Mounting & cabling · Devices & coverage · Installation & power · BOQ) that
  highlights where you are; device cards with vendor badges and coverage tiles (progress rings for fully covered,
  camera, audio, face-on, speakers, plus minimum display size).
- **Theme picker** (header): Corporate Blue (default), Ocean Night, Warm Sand, Grey-Green, Graphite Dark, or Follow Windows.
  Saved per PC (not inside project files); the 3D view switches its light/dark finishes with the theme.
- **Colours**: camera blue, extra cameras purple, mic pickup magenta, speakers cyan, display + 6× viewing zone brown,
  CAT6 grey dotted, HDMI dark dashed. Green / amber / red are kept for seat coverage only.
- **Room finishes (3D/2D)**: wood-slat acoustic feature wall behind the display, skirting and cornice, carpet floor;
  side & rear walls White or Wood (Mounting & cabling → Wall finish); white walls get framed acoustic panels at the rear.
- **Save image…** writes a 1600×900 PNG of the 3D view.

## Website
The web version (landing page + this planner in a browser) is built from the separate `MeetSpace3D-Web` folder next
to this one: `py build_site.py` there reads `web/` from here. See its README.

## Files
- `planner_app.py`: pywebview window and file dialogs. `boq_export.py`: Excel writer. `catalog_check.py`: startup product check.
- `web/`: UI (`app.js` = catalog, layout, analysis, 2D, BOQ; `view3d.js` = three.js scene; `floorplan.js` = floor plan
  import). three.js r160 and pdf.js 6.5 are bundled in `web/vendor`, so no internet is needed.
- Last session state: `%APPDATA%\MeetSpace 3D\state.json`.
- `rust/` (on GitHub): source of the Windows exe (Rust + Tauri 2). Build: `cd rust\src-tauri`, `cargo build --release`.

## License
GPL-3.0 (GNU General Public License, version 3), see [LICENSE](LICENSE). © 2026 Nithin Eluvathingal. Versions up to
v1.1.0 were released under the MIT License. Bundled three.js (MIT) and pdf.js (Apache 2.0) keep their own licenses, see
[third-party-notices.txt](web/third-party-notices.txt).
