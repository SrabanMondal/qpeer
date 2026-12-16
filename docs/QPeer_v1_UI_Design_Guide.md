# QPeer v1: UI Design Guide

*Rewritten 2026-12-01. This replaces the "Token board" system (LED board, brass, Doto/Archivo), which the owner rejected. The source of truth is the set of approved mockups in `.orch/mockups/` (gitignored; renders beside each file):*

| Mockup | Approved | Covers |
|---|---|---|
| `flow-b.html` → `r-flow-b/` | 2026-12-01 | Customer ticket: far, near, paused, called, done, 30/40 people, dark |
| `map.html` → `r-map/` | 2026-12-01 | Search-first Home, typing, results (map + list), nothing open, offline, dark |
| `new-queue.html` → `r-nq/` | 2026-12-01 ("this is what we call user experience") | New queue: 3 steps, error, ready |
| `console-calm.html` → `r-calm/` | 2026-12-01 | Staff console: busy, just called, paused, ⋮ menu, dark |
| `console.html` → `r-console/` | for its rejoin sheet, close dialog and start-of-day screens only | |

When a screen has no mockup, build it from the rules below and mock it first if it is new.

---

## 1. How QPeer should feel

Every screen starts from **the moment**: who arrives, their state of mind, the question they bring, and how the screen should leave them. The hero answers that question.

| Screen | Archetype | The question | Should leave them feeling |
|---|---|---|---|
| Ticket (customer) | Waiting and tracking | "When is my turn, can I step out?" | Certain and free to go |
| Home / search | Search first, then results | "Where can I go now, and how long?" | "I found it in seconds" |
| Business page / join | Commerce-light | "Is it worth going? How do I get a place?" | Clear choice, no surprise costs |
| Console (staff) | Plain utility at speed | "Who's with me, who's next?" | In control, one tap to move on |
| New queue / settings (owner) | Guided setup | "What do I actually need to decide?" | "That was quick, and I can change it later" |
| Insights (owner) | Clear money | "How did we do, what should I change?" | Calm control |

**Rules that came from the owner's reviews (keep them):**
- **Only what the person needs.** No number or line that does not answer their question ("people behind you" was cut). Fewer things to read beats more things explained.
- **One primary action per state**, named by its result ("Call #7", "Create queue", "Open queue now", "Pay ₹40"). Merge actions that do the same job (Call next = Served).
- **Rare actions go in ⋮** (Skip, urgent case, rejoin by number, close for the day). Give each control the weight its frequency deserves.
- **One question per screen** in setup flows, with "Step n of 3", choices (chips, steppers, segmented buttons) instead of typing, and smart defaults from the business category.
- **Show the consequence** of a choice in words ("With 10 people in line, the last one waits about 1 h 20 min") and money in plain numbers ("You keep ₹14 per booking").
- **Pictures only where a person already knows the metaphor.** The line of people seen in depth works; abstract progress bars, dot tracks and LED boards did not.
- **Art only at moments** (called, done; paused optional): never decoration on utility screens.
- **The UI changes with the queue's state, not the clock.** No time-of-day theming.

Rejected, do not bring back: the LED token board, Doto/Archivo, brass buttons, bowling-pin figures, the dot progress track, a flat icon row, a "behind you" count, a map as the first screen.

---

## 2. Tokens

### Colour (light / dark)

Black, white and grey carry the app. Colour has one meaning each.

| Token | Light | Dark | Meaning / use |
|---|---|---|---|
| `surface` | `#FFFFFF` | `#0F1011` | Screen background |
| `surfaceLow` | `#F3F4F5` | `#1B1D1F` | Soft panels, preview boxes, map land |
| `surfaceHigh` | `#E8EAEC` | `#26292C` | Icon circles, pressed rows, nav indicator |
| `onSurface` | `#111315` | `#ECEDEE` | Text, icons |
| `muted` | `#5C6166` | `#A3A8AE` | Secondary text (≥ 4.5:1 on surface) |
| `outline` | `#D5D8DC` | `#33373B` | Dividers, outlined buttons and chips |
| `action` / `onAction` | `#111315` / `#FFFFFF` | `#ECEDEE` / `#0F1011` | The one primary button per state ("ink pill"); selected chips (inverted) |
| `you` / `onYou` | `#0A7D4F` / `#FFFFFF` | `#4FC48D` / `#00210F` | **Only** "you", "your turn", "done", "go" (Resume, Open queue, Open queue now) |
| `youSoft` | `#E3F3EB` | `#12301F` | Near-the-front panels (consequence panels are `surfaceLow`: green is only you/done/go) |
| `youDeep` | `#06573A` | `#2B8A5C` | Head of the green "you" figure |
| `paused` / `pausedSoft` | `#8A5300` / `#FFF1DA` | `#F2B544` / `#33240A` | Paused, missed-turn alert rows |
| `error` / `errorSoft` | `#B3261E` / `#FCE8E6` | `#FF9C8F` / `#3B1512` | Leave, Didn't come, Close for the day, field errors |
| `figure` | `#B4B9BF` | `#5A6067` | People before you in the line |
| `hair` | `#80868D` | `#3A3F44` | Hair, caps, dupattas on line figures |
| `inverse` / `onInverse` | `#2B2E31` / `#F1F2F3` | `#E3E4E5` / `#1A1C1E` | Snackbar; its action text `#7EDBA8` (light) / `#0A6B44` (dark) |
| called flood (dark only) | — | `#0C2E20` | Background under the called illustration in dark |

Contrast: every text pair ≥ 4.5:1 (3:1 for 24 sp+ bold). Colour never carries meaning alone: paused has a pause icon and words, errors have an icon and words.

### Type

One face: **Mukta** (Google Fonts; supports Devanagari for a later Hindi UI), weights **400 / 600 / 800**, bundled with expo-font. Tabular figures for every number.

| Role | Size / line | Weight | Use |
|---|---|---|---|
| `hero` | 44 / 48 (34–38 when the words are long) | 800 | The answer: "11:22–11:42 AM", "2 people before you", "Your place is kept" |
| `heroNumber` | 72–88 | 800 | "Counter 2" (called), "#6" (console) |
| `question` | 30 / 36 | 800 | Setup questions ("What is this queue for?") |
| `title` | 20–22 / 26 | 600 | App bar titles, names in rows |
| `body` | 16 / 22 | 400 / 600 | Everything people read |
| `small` | 14 / 19 | 400 | Captions, row sublines |
| `overline` | 13 / 16, +14% tracking, capitals | 600 | "YOUR TURN, LIKELY", "WITH YOU NOW", "NEXT UP", "STEP 1 OF 3" |

**Times:** 12-hour, and **AM/PM sits beside the number at about 55% size, weight 600, same colour** ("11:22–11:42 <small>AM</small>"). A range that crosses noon labels both ends ("11:50 AM–12:10 PM"). Units sit beside values at 50–60% size ("8 min", "₹20").

Text scales with the phone's setting; never disable font scaling. Heroes may cap at 1.3× to stay on one or two lines.

### Shape, spacing, depth

- Radius: buttons and chips **full pill**; option cards and panels **20**; fields and alert rows **12–16**; sheets over art/maps **24** top corners.
- Spacing: 4 dp base. Side margin **20** (16 on lists and the console). Gaps 8–12 inside a group, 24–32 between sections.
- Depth: flat. Outlines and soft panels, no card shadows. Shadows only on things that float (map pins, menus, snackbar, the recenter button).
- Targets ≥ 48 dp; primary buttons 56 dp (console Call: 72 dp).

### Icons

Material Symbols (expo-symbols), **rounded, filled** for small solid glyphs as in the mockups; the selected tab uses a pill indicator (`surfaceHigh`). Icon-only controls always have an accessibility label.

### Motion

Material standard springs, quiet. Moments that move: the line's people step forward when someone is served; the called screen arrives (art fades up, "Counter 2" settles); the snackbar. Reduced motion: instant swaps.

---

## 3. Components

| Component | Look and behaviour |
|---|---|
| **Ink pill** (primary) | `action` fill, `onAction` text 17/600, height 56, full radius; one per state, in the pinned bottom bar; disabled at 38% opacity with the reason shown next to the cause (never a silent disabled button) |
| Green pill | `you` fill: only for "go/done" actions (Resume calling, Open queue, Open queue now, Directions on the called screen) |
| Outlined pill | 1.5 dp `outline`, `onSurface` text (Directions while waiting, Pause, QR code) |
| Text link | Underlined 600 text, 48 dp tall ("See all", "Edit", "Rejoin by number"); red for "Didn't come", "Leave queue" |
| Chips | 40 dp pills with an outline; **selected = inverted** (`action` fill + check icon). Used for suggestions, presets, sort |
| Segmented | Row of equal cells inside one outline; selected cell inverted (counters 1–5+) |
| Stepper | `surfaceLow` panel, 56 dp round −/+ buttons, big value with unit ("8 min") |
| Option card | 20 radius outline (ink outline when on): 40 dp icon circle, title + one line, a switch (or "Always on" text); details row under a divider (price field + "You keep ₹14") |
| Field | Outlined 12 radius, label on the border, counter on the right; error: red 2 dp border + icon line under it with the way out |
| Step header | 3 segment bars + "STEP n OF 3" overline + the question |
| Summary rows | Icon, bold value + plain words, "Edit" link; 56 dp rows with hairlines |
| Alert row | `pausedSoft` panel, icon, one sentence, one action ("#4 Rahul Verma missed the turn · Rejoin"); only when something needs attention |
| Snackbar | `inverse` panel above the pinned bar, one line + one action (Undo, 30 s) |
| Pinned bottom bar | The state's primary action, with one muted line above it that says what the tap does ("#6 will count as served") |
| Search field | 64 dp, 2 dp ink outline, full radius, search icon, placeholder "A clinic, a salon, or a name" |
| Category tile | `surfaceLow` 20 radius tile: icon, name, "N open now"; the "Scan a QR" tile is outlined |
| Result row | Name, "0.8 km · Trikuta Nagar", "Open · 3 waiting · about 15 min", Join (outlined; ink when its pin is selected); paused/closed rows sort last, no Join |
| Map pin | White pill with shadow in both themes: "~15 min" (no unlabelled count), "No wait", "Paused" (with icon), "Closed" (muted). **Selected = inverted** (ink pill) and its row gets an outline |
| **The line (customer signature)** | See §4.1 |
| Ticket stub | Dashed outline box: "TICKET #22", "CHECK CODE M4T9" letter-spaced, "Show at the counter" |
| Art moment | Full-bleed illustration (top 40–45%) with a sheet over it (24 radius) or the called flood colour below. Art lives in the app bundle, one flat editorial style (Kaggle Z-Image set in `.orch/mockups/art/`, to be finalised) |
| Menu (⋮) | M3 menu, 48 dp items named by result; destructive item last, red, after a divider |
| Dialogs | Only for things that cannot be undone (Close for the day, Leave queue with a paid ticket). The dialog lists what will happen in numbers before it happens |

---

## 4. Screens

### 4.1 Customer ticket (`flow-b`)
- **Far:** overline "YOUR TURN, LIKELY", hero time range with AM/PM, "about 40–60 min from now". Then **the line**: "15 people before you" + green "↑ Moved up 6 since you joined at 10:34" in the picture's top-left, the line drawn in depth from where you stand (you big and green on a floor spot at the front-left, each person before you drawn once with varied clothes/caps/buns and no faces, shrinking toward a doorway with the person being seen; "Now 6" by the door). The doorway comes closer as the count drops. Then "Free until 11:12 AM" row (go out, we'll alert you), the ticket stub, and Directions (outlined) + Leave queue (red text).
- **Near (≤ 3 before you):** overline "ALMOST YOUR TURN" in green, hero "2 people before you", "likely 11:36–11:42 AM"; the doorway is close and large; "Stay near the counter / We'll alert you the moment you're called" in a `youSoft` panel.
- **Paused:** chip "Paused since 10:44 AM", hero "Your place is kept", the line with an amber closed door and pause mark, "We'll tell you when it restarts". No time estimate while paused.
- **Called:** the open-door art on top, then "IT'S YOUR TURN / Counter 2 / Go now and show #22 · M4T9", a draining "Come within 4:12 left" bar, "If you're late, you can rejoin once with I'm here", Directions (inverted) + Leave queue.
- **Done:** the open-lane art, "DONE · 11:48 AM / You've been seen / You waited 1 h 14 min with ticket #22", one ink "Back to home".
- **Done + rate (Step 6, `.orch/mockups/step6/step6.html`):** while the visit can be rated (3 days), the art shrinks to ~33% and the sheet asks "How was your visit to <place>?" with five 52 dp ink stars (experience); after the first tap "And the service?" appears. Pinned bar: a quiet "Skip" link and the ink "Submit" (dimmed with "Tap a star…" above it until both rows have stars). Each tap gives a short vibration; stars read "3 of 5 stars". After Submit: one `surfaceLow` note "Thanks for rating your visit", then "Back to home". Stars are ink, never green or amber.
- **Missed, booked pass, skip ahead, offline:** same structure; missed shows the line greyed with an "I'm here" ink pill; the skip-ahead offer is one row "Be seen about 20 min sooner · Move to the priority lane, keep #22 · Pay ₹40" (hidden under a 5 min saving); offline keeps the last state with "Saved at 10:38 AM".
- **Hands-free check-in (Bluetooth, only where the counter has a receiver):** from ≤ 3 before you, and on the called flood. Something missing: one `surfaceLow` row, one sentence, one link ("Allow", "Turn on Bluetooth", "Open settings", "Turn on again"). All fine: one muted line "Hands-free check-in is on. Just walk to the counter." Never asked on opening; never above the number or the code to show.
- Data: the phone stores how many were before you at join (for "Moved up N"); everything else is in `TokenView`.

### 4.2 Home and search (`map.html`)
- **Customer start screen** (replaces the map): optional ticket banner ("#22 · Dr. Mehta's Clinic · 15 before you · Likely 11:22–11:42 AM", opens the ticket), the question "Where do you want to go?", the search field, category tiles with "N open now" (Clinic, Lab, Salon, Service centre, Bank, Government office, Other places) + Scan a QR, then "Shortest waits near you now" (2–3 rows).
- **Typing:** suggestions grouped as kinds of place (with open counts), places by name (with their wait), recent searches.
- **Results:** search bar with back and clear, map on the top ~35–40% with pins, sort chips (Shortest wait default, Nearest, Open now), "6 salons within 25 km · 4 open now", result rows.
- **Nothing open / offline:** say only what the data knows; offer "Show all anyway" and other open kinds; offline keeps the list with "These waits are from 10:38 AM", Join disabled with the reason.
- Search runs on the phone over the 25 km list (names, areas, queue names, category words such as barber → salon). A server `q=` comes later.
- **Ratings (Step 6):** a skipped rating comes back as a dismissible "Rate your visit to <place>" card at the top of Home (five 48 dp stars; a star opens the ticket's Done screen with it set) and as "Rate your visit" on the past ticket in Tickets, for 3 days. Shortest-waits rows and result rows add one number to the place line ("Salon · 0.6 km · 4.2★", regular customers' experience) only from 5 ratings; nothing before (no "New").
- **Business page ratings (Step 6):** a `surfaceLow` panel "RATINGS · LAST 90 DAYS" under the queue (no "Last 4 weeks" averages card since 2026-12-06: the live queue line is the page's only wait answer): a small table with Visit and Service columns, one row per lane that has 5 ratings ("Regular customers", "Priority customers"; "Customers" with no Priority Pass), "from 38 visits" under each, and "Priority lane on · 1 in N" when passes are sold. Then the business's one note, when it has one: "Note from <business> · 3 Dec" (small, muted) + the text (owner decision 2026-12-06, instead of replies). Insights shows the same panel, what is still hidden, the newest ratings and "Note on your page": the owner gets "Edit note" ("Write a note" with none) opening a sheet with a multiline field, its counter and Save (empty removes it); staff see the note read-only.
- **Claim a slip (EXT-01, Step 6):** Tickets → "Have a slip from the counter?" (and the join screen) → scan the queue QR → "Put your ticket on this phone": one field "Code on your slip" (4 letters, auto-caps, no autocorrect), ink "Put ticket on this phone"; errors under the field ("No ticket has that code. Check the slip. 4 tries left.").

### 4.3 New queue (`new-queue.html`)
Step 1 name (category suggestion chips, customer preview), Step 2 time per person (presets + stepper, counters segmented, the "last one waits about …" line), Step 3 how people join (walk-in always on with radius; reserve from home with price and "you keep"; Priority Pass off by default), then "OPD is ready" with summary rows and **Open queue now**. Rare rules (grace, rejoin, late window, validity, caps) are named with their defaults in one "Fair-play rules" row and edited on the settings screen, which uses the same option cards and plain-word summaries.

### 4.4 Staff console (`console-calm.html`)
App bar: queue name, "Counter 2 ▾", a labelled Pause/Resume, scan, ⋮. Body: "WITH YOU NOW" #6 + name + "called 10:39 AM" + red "Didn't come"; an alert row only when someone missed; "NEXT UP" 3 rows + "15 waiting · joining now waits about 1 h 10 min · See all". Pinned: "#6 will count as served" + the 72 dp ink **Call #7** (names the next person from the server; "Call P3 · Priority Pass" when a pass is due). ⋮: Skip for now, Add a person, Add an urgent case · N left, Rejoin a ticket by number, Switch counter, Show queue QR code, Close for the day. Paused: alert row explaining pause, green "Resume calling". Closed: "OPD is closed", what carries over, green "Open queue".

### 4.5 Other screens
Business, Insights, Profile, sign-in, pay, payments: plain utility in the same tokens. Rows with current values, one ink pill at most, errors under fields, snackbars for success, no dialogs for routine things. Mock any screen whose structure changes before building it.

---

## 5. Navigation

- **Customer tabs:** **Home** (search-first), **Queue** (my tickets; a green dot when a ticket is active), **Profile**.
- **Business tabs:** **Queue** (console), **Business**, **Insights**, **Profile**.
- System Back always works; setup flows close with ✕ on step 1 and the ready screen, Back elsewhere.

## 6. Words

Short, plain, from the person's side. "People before you", not "ahead"/"position". "Didn't come", not "No-show". "Urgent case", not "Priority/triage" (staff insertion). Buttons name the result. Errors say what happened and the way out. Money in ₹ with the share the owner keeps. Times 12-hour with small AM/PM.

## 7. Deliberate differences from the original reference images (`docs/design/`)

| Reference shows | QPeer v1 does | Why |
|---|---|---|
| A map as the home screen | **Search first**; the map shows results | People did not know what to look for on a map (owner, 2026-12-01) |
| Teal/blue accents, number in a circle | Black/white/grey, green only for "you/go" | Clear meaning per colour; the category's rut avoided |
| "BLE Proximity: ON" | "Walk-in check: GPS · 150 m", shown only in settings and the closed console | GPS replaced BLE |
| £ amounts | ₹ (paise internally) | India |
| Earnings "Walk-ins / QPeer users" | "Reservations / Priority Pass" and the owner's share | QPeer only knows money that went through it |
| Photo in the place card | Category icon | Photos come after v1 |
| One star rating | Two ratings split by lane (Step 6); one number (regular customers' visit) on rows | Verified ratings; shows whether priority is fair |
