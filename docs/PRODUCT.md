# QPeer: the product

*The one current description of QPeer: what it is, what works today and what comes next. Updated 2026-12-11. It follows the owner's product vision of 2026-12-11 (NOTES.md, Decisions) and the live pilot. Use it for the site, decks, the college pitch and the hero video. The older product docs are listed in `docs/archive/INVENTORY.md`.*

Every feature below carries one of four labels:

| Label | Meaning |
|---|---|
| **Live** | In the pilot app today (production, Jammu). |
| **Built (demo)** | Built and running on the demo server. Not in the pilot. |
| **Designed** | Planned in detail and agreed. No code yet. |
| **Coming** | Part of the vision. Not designed in detail yet. |

---

## 1. QPeer in one line

> **Maps tell you where. QPeer tells you how long.**

QPeer shows the live wait at clinics, labs, banks, offices and salons near you, so you can pick where to go and when. You join the line from your phone, wait wherever you like, and the app tells you when to come back. The place gets a calmer counter, a record of its busy hours and, after the pilot, new income from people who value their time.

---

## 2. The problem, from both sides

**The person waiting**

- You learn how long the line is only when you get there. At a hospital OPD that can mean a token at 9 and a seat until 12.
- You can't step out for tea or sit in the car, in case they call your number.
- The bank branch down the road may have no line at all. There is no way to know.
- A crowded waiting room is hardest on old people, sick people and parents with small children.
- At a passport office, or a lab at 8 a.m., nobody can tell you when your turn will come.

**The business**

- The floor fills up. Staff spend the morning answering "How long?" at the desk and on the phone.
- People give up and leave, and nobody learns when or why.
- Packed at 11, empty at 3. Nothing tells people to come at 3.
- Busy hours, real service times and walk-outs are guesses. There is no data.

Both sides lose to the same thing: nobody can see the wait.

---

## 3. How it works today

The pilot is live in Jammu, small on purpose, with a few known places.

**What "live" means exactly**

- **Android only.** The app is an APK, installed from the link on qpeer.pages.dev/pilot. It is not on the Play Store yet.
- **Google sign-in only.** A customer can join a walk-in line as a guest. A business must sign in.
- **Payments are off in the pilot.** The app shows no prices and no paid options.
- **Admin approval.** A new business appears on Home and the map only after the QPeer team approves it.

### The customer

1. **Find.** Home asks "Where do you want to go?" and lists the shortest waits near you now. You can search by name or kind of place. Results show on a map and in a list, each with its live wait ("No wait", "about 25–35 min") and its rating.
2. **Join.** Tap Join on the place's page, or scan the QR code at the counter. The phone's location is checked once (by default, within 150 m of the place) and is not stored. So today you join when you are there. Joining from home is the paid reservation, which is off in the pilot.
3. **Wait anywhere.** The live ticket shows your number, the people before you, a wait range and a "Free until" time. You can step out. The ticket updates by itself.
4. **Get called.** Alerts tell you to head back (about 15 minutes before your expected turn), that you're next, and that you're called, with the counter. If you miss your turn, you get a few minutes of grace with a countdown, then one "I'm here" rejoin.
5. **Rate.** When you are served, the app asks "How was your visit?" with stars for the visit, then for the service. Only people who were served can rate, once per visit.

Someone without a smartphone is not left out. Staff add them to the same line and hand over a slip with a number and a 4-letter code. If they get the app later, they scan the QR and type the code to take over the ticket.

### The business

1. **Set up.** Sign in with Google, add the place, drop its pin and create a queue in three steps. Print the queue's QR code.
2. **Approval.** The QPeer team checks the place on the admin page. Until then it is hidden from Home and the map, but joins through its QR already work.
3. **Run the line.** The console shows who is next and one big button: "Call #8". Rare actions (Skip, Urgent case, Add a person, Close for the day) sit in the ⋮ menu. Pause stops the line, and waiting people see it.
4. **Insights.** People served and average wait per day and per week, busy hours, who came and who didn't, who gave up waiting, counter use (share of open time spent serving, and the hours open with nobody served), and ratings split by regular and priority customers. With a crowd camera: people here on average and at most, the fullest hours, how many of them wait in QPeer, and an estimate of people a day. The owner can write one public note that shows under the ratings.

---

## 4. The full journey (vision)

**Coming.** The owner's vision is a journey that runs by itself and starts with your voice. Most of it is not built yet. Here it is as one story.

> Asha's son has a fever. She opens QPeer and says, in Hindi, "Find a child doctor nearby" **(1)**. The app suggests three clinics, weighing their ratings against their waits **(2)**. One 2 km away has a short line and good ratings, so the app offers "Walk in now". For a busier clinic she trusts, it offers "Reserve" **(3)**. She picks one. QPeer works out from the distance when she must leave and sets an alarm: "Leave by 10:20" **(4)**. At the clinic, when her ticket goes live, the app asks her to turn on Bluetooth **(5)**. A small box in the doctor's room hears her phone and marks her as arrived. She does not queue at the desk **(6)**. When the patient before her is about a fifth of the way through an average visit, the box calls her. She has the rest of that visit to walk to the door, so walking time and small delays are absorbed **(7)**. When she walks in, the box marks the earlier patient as served. That patient gets the rating prompt, and the box calls the next person **(8)**.

| # | Step | Status | What exists today |
|---|---|---|---|
| 1 | Speak to the app (Hindi or English) | **Coming** | Typed search on Home (Live). |
| 2 | Recommend places by rating against wait | **Coming** | Shortest waits near you, sorting by wait, distance or name, and a rating on every row (Live). |
| 3 | Offer "Walk in now" or "Reserve" from the wait | **Coming** | Walk-in join (Live). Reserve from home and Priority Pass (Built (demo), off in the pilot). |
| 4 | Leave-by time from the distance, with an alarm and a notification | **Coming** | A "Free until" time and a head-back alert (Live). The leave-home-by formula exists in shared code, but the app does not show it. |
| 5 | Ask for Bluetooth when the ticket goes live | **Designed** | BLE check-in plan, confirmed 2026-12-10. Needs a new APK. |
| 6 | The box (ESP32) in the room detects arrival | **Designed** | Same plan: a receiver at the counter or cabin door, about ₹400–800. Today the staff tap does this. |
| 7 | Early call at about 20% of the average service time | **Coming** | Nothing yet. |
| 8 | Next person enters → earlier person served → rating → next call | **Designed** (automatic served and next), **Coming** (the "next person enters" trigger) | Today staff tap Call. The rating ask is in the app (Live), not a push notification. |

**Notes on the plan**

- **Voice concierge:** speech in Hindi and English, plus an AI model that can use the QPeer API (search, waits, join). It costs money per use, so its costs come first.
- **Bluetooth check-in:** the phone sends out an ID that changes every few minutes, and only the server knows which ticket it belongs to. The box reports only "arrived" or "left". The permission is "Nearby devices", with no location. Anyone who says no scans a counter QR, or staff tap as today.
- **Why the next arrival marks "served":** people stand just outside the door, so a fading signal alone is unreliable. The 20% can later adapt to each queue's usual lateness.
- **Automatic is a per-queue switch.** The staff tap stays.

**Beside the journey: the crowd counter. Built (demo).** A camera at the place counts the people in the room every 2 seconds, on the device, and sends only the number. Frames are never sent or kept. The server turns the count into a wait. The app shows the longer of the two waits, the line's and the crowd's, with a level: Quiet (under 10 min), Busy (10–30) or Packed (over 30). It runs for four demo places near Residency Road on the demo server, not in the pilot. Its purpose is to check the app's line against what is really in the room, including people who never used the app.

---

## 5. What makes QPeer different

- **Live waits on a map.** Today's line as it moves, not last month's average or a "usually busy" bar. You pick the shortest wait, not the nearest door.
- **Estimates that learn.** Each queue learns its own pace from the time between calls, blended with its own last 4 weeks. Time with nobody at the counter is not counted. The wait is shown as a range ("about 25–35 min") that should hold about 8 times in 10, never as a fake exact minute.
- **Automatic by default, manual by exception.** Today the app already does the numbering, alerts, grace time and rejoin rules, so staff never argue about the order. The plan moves arrival and "served" to the box. Staff step in only for the exception.
- **Privacy by design.** Your location is checked once at join and never stored or logged. A load test searched 7.8 MB of server logs for 300 join points and found none. Guests join without an account. The camera counts and nothing else.
- **No special hardware to start.** A printed QR and a phone. The box and the camera are optional, later.
- **Ratings from real visits.** Only people who were served can rate. Regular and priority customers are shown apart, so unfairness can't hide in an average.

---

## 6. Who it's for

- **Customers:** anyone who has lost a morning to a waiting room. The free walk-in line is for everyone. Paid options suit people who can't spare the time: working people, parents with a sick child, someone booking for an elderly parent.
- **People without a smartphone:** staff add them to the same line, with a slip.
- **Businesses:** places with walk-in lines and long waits. Clinics and hospital OPDs, diagnostic labs, bank branches, government offices, salons and service centres.
- **The pilot city:** Jammu. One city covered well before the next one opens.

---

## 7. Business model

**Built, and switched off in the pilot.** The walk-in line is always free. Two paid options give the business new income from the counter and staff it already has.

- **Reserve from home.** A small fee holds a place in today's line from anywhere. The place is fixed when the payment is confirmed, behind everyone already waiting, so nobody is overtaken. A share of each hour's places is kept for walk-ins. The fee works as a deposit: it is kept only if the person never arrives. It is refunded if they cancel in time, or if the business closes or cancels.
- **Priority Pass.** Off by default. The business turns it on and sets the price and a ratio, for example 1 in 3: two regular turns, then one pass holder. The app enforces the ratio, and staff can't pick a pass holder by hand. The pass counts from check-in at the place. Someone already waiting can upgrade ("Skip ahead") when it saves at least 5 minutes. Urgent cases always go first and are never sold.
- **Who gets the money.** Each fee is split between the business and QPeer and written to a ledger. The site says most of every fee stays with the business. The actual fees and split are **not decided yet**. Paying the business share into its bank account (Razorpay Route, with KYC) is the next build step.

Today payments run only in Razorpay test mode on the demo server.

---

## 8. What QPeer is not

- **Not a booking or appointment app.** There are no time slots. A reservation is a place in today's live line.
- **Not surveillance.** No location history, no faces, no video kept. The camera only counts. The Bluetooth ID changes every few minutes and means nothing outside QPeer's server.
- **Not a replacement for staff judgement.** Staff decide urgent cases, and QPeer never makes a medical decision. Staff can always tap. Automatic calling is a switch the business controls.

---

## 9. Principles

- **Honest about waits.** Show a range, say "about", and say where a number comes from ("estimated from crowd"). Never show a feature as working before it does. In media, label it "Coming".
- **Privacy first.** Collect the least we need. Check location and drop it. Count people and keep no frames.
- **Works when the network doesn't.** Offline never blocks. The app shows the last saved ticket and says how old it is. The ticket is signed, so staff can check it at the counter without internet. Paper slips work for anyone.
- **Staff stay in control.** One big button for the common case. Rare actions one step away. A manual way around every automatic step.

---

## 10. Voice and look

**Tone.** Calm, specific and short. Say what happens, from the person's side, with real numbers and real places. No hype.

**Words to use**

- "about 25–35 min", "No wait", "Free until 11:40"
- "people before you" (not "ahead" or "position")
- "Didn't come" (not "no-show"), "Urgent case" (not "triage")
- Buttons named by their result: "Call #8", "Join", "Create queue"
- Money in ₹, with the share the business keeps

**Words to avoid:** revolutionary, seamless, effortless, game-changing, smart, AI-powered, unlock, empower, next-gen, "never wait again", exact times promised as facts, partner names or numbers that are not real and agreed, incident numbers.

**Look** (from `apps/site/assets/site.css` and the UI design guide)

- **Headlines:** Fraunces 500 or 600, the soft serif. Headlines only.
- **Body and app text:** Mukta 400, 600 or 800, with tabular figures.
- **Black, white and grey carry everything.** Ink `#111315`, white `#ffffff`, soft panel `#f3f4f5`, muted text `#5c6166`, lines `#d5d8dc`.
- **Green `#0a7d4f` means only "you", "done" or "go".**
- **Clay `#a8532c`** marks the business side in the site's two-sides layout. Green marks "for you".
- **Cream `#f6f1e7`** for warm backgrounds. Dark scenes use `#0f1011` with text `#ecedee`. Amber `#f2b544` only for "paused".
- **Art:** the site's warm illustrations of real streets and counters, art only at moments. No LED token boards, progress dots or stock photos of crowds.

**Name.** QPeer. "WaitMap" was discussed and parked.

---

## 11. Hero video outline

20–30 seconds, no voice-over needed. The first part shows what works today, with real screens from the pilot app. A clear "Coming next" card then separates the vision. This is an outline only; the storyboard comes later.

| # | Time | On-screen text | Visual | Status |
|---|---|---|---|---|
| 1 | 0:00–0:02 | Maps tell you where. | A plain street map, pins with no times on them. | Framing |
| 2 | 0:02–0:05 | QPeer tells you how long. | Home on the phone: "Shortest waits near you now" (`screen-x2`). Pins fill in with "~14 min" and "No wait". | Live |
| 3 | 0:05–0:09 | Scan at the counter. Wait anywhere. | A phone scans the printed QR on a clinic counter. The ticket opens with "Free until 11:40". The person sits in a café nearby. | Live |
| 4 | 0:09–0:12 | One tap calls the next person. | Staff console: "Call #8" (`screen-w5`, then `screen-x9`). The customer's phone shows "Called · Counter 2". | Live |
| 5 | 0:12–0:13.5 | Coming next | A plain title card in Fraunces on cream. | Label |
| 6 | 0:13.5–0:17 | "Find me a child doctor nearby." | A mother speaks to the phone. Three clinics appear, ranked by rating and wait, with "Walk in now" and "Reserve". | Coming (Reserve: Built (demo)) |
| 7 | 0:17–0:19.5 | Leave by 10:20. Alarm set. | An alarm notification with the distance to the clinic. | Coming |
| 8 | 0:19.5–0:22.5 | The box knows you've arrived. | A Bluetooth prompt on the phone. A small box by the doctor's door lights up as she walks in. | Designed |
| 9 | 0:22.5–0:25.5 | Called early. No crowd at the door. | The next patient walks to the door while the visit inside finishes. | Coming |
| 10 | 0:25.5–0:29 | Rate it. QPeer, live in Jammu. | The earlier patient's phone shows "How was your visit?" with stars. Then the QPeer logo. | Rating ask: Live. Automatic trigger: Coming |

**Notes for production**

- Scenes 2–4 use real app screens. The site already has `screen-x2`, `screen-w5`, `screen-x9`, `screen-s8` (rating) and `screen-s19` (ratings on a business page). The live ticket and "Called" screens still need fresh captures from the phone.
- Scene 3 is honest only as shown: in the pilot you join at the place, then step out. Don't show joining from home in the live part.
- Keep the "Coming next" card on screen long enough to read. Nothing after it may look like the current app without that label.
