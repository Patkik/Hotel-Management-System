# Philippine Hotel Management System: Aligned Demo Video & Voiceover Script

- **Video File:** `demo/hms-demo-video.mp4`
- **Technical Specs:** `1920x1080` (16:9) · `30 fps` · H.264 (`yuv420p`, `+faststart`) · 48 kHz Stereo AAC (`192 kbps`, `mean -21.1 dB`, `max -1.6 dB`) · **`06:44.0`** (`404.02s`) synced to the uploaded ElevenLabs voiceover track
- **Coverage:** All **23 distinct pages** aligned beat-for-beat to the voiceover (Guest Welcome & Booking → PayMongo Settlement & Guest Portal → Staff Login & Front Desk Command Center → Holds, Guest CRM, Group Blocks & Concierge → Café & F&B, Events & Spa → Housekeeping & Stockroom → Dedicated `/fnb` & `/hk` Staff Portals → Channels & Revenue Management → Room Categories & Floor-Plan Editor → Settings & Muster + Night Audit Close)

---

## Standard Demo Program Order (Research-Grounded)

This walkthrough follows an empirical software-walkthrough and instructional-video progression synthesized from peer-reviewed literature (`literature-search-openalex`):

1. **Concrete Entry → Operational Flow → Dedicated Staff Portals → Governance & Midnight Close:** Opens on the public welcome and booking flow, traces real PayMongo API v2 settlement and guest stay self-service straight into Front Desk and every hotel department, highlights uncluttered role-specific frontline portals (`/fnb`, `/hk`), and closes on repeatable revenue math, self-serve room and floor-plan setup, emergency muster readiness, and Night Audit day lock (*Light, Burgess & Duguay, 2016*, `https://doi.org/10.1177/1461444816675438`).
2. **Task-Oriented Segmenting & Signaling:** Eleven continuous acts with animated cursor rings and beat-synced cuts let viewers follow every guest action straight to the hotel's books without split attention (*van der Meij & van der Meij, 2013*, `https://openalex.org/W2096464448`; *Mayer & Moreno, 2003*, `https://doi.org/10.1207/s15326985ep3801_6`).
3. **Audio-Locked Visual Pacing (~140 WPM):** Every route switch, modal preview, theme toggle, receipt layout toggle, and tab change is frame-aligned to the spoken narration cues (*Guo, Kim & Rubin, 2014*, `https://doi.org/10.1145/2556325.2566239`; *Brame, 2016*, `https://doi.org/10.1187/cbe.16-03-0125`).

---

## Audio-Synced Scene-by-Scene Timeline (All 23 Pages · `06:44`)

| Act | Timecode | Duration | Pages Introduced | Synced Visual Beats |
| :--- | :--- | :--- | :--- | :--- |
| **1** | `00:00 – 00:26` | 25.5s | `/` | Welcome hero (`00:00`), Light/Dark toggle (`00:11`), Official receipt & PAID stamp replay (`00:17`), Search dates click (`00:23`) |
| **2** | `00:26 – 01:05` | 40.0s | `/book` | Category-only storefront & rate plans (`00:26`), Guest details & direct promo code (`00:50`), 50% QR Ph deposit (`00:58`), Confirmation code & PayMongo click (`01:02`) |
| **3** | `01:05 – 01:32` | 26.1s | `/dev/paymongo-simulator/[sessionId]` → `/stay/[token]` | PayMongo confirm + Official Receipt A4 (`01:12`) & 80mm thermal (`01:15`), Private `/stay/[token]` ledger, room service, concierge & spa (`01:18`) |
| **4** | `01:32 – 02:26` | 54.0s | `/login` → `/admin/front-desk` | Role sign-in & quick switcher (`01:32`), Multi-floor map + Dark mode (`01:42`), Room URL drawer (`01:49`), 14-day tape chart (`01:59`), Check-In Desk (`02:10`), A4 Registration Card (`02:15`), Physical keys (`02:18`), `Ctrl+K` search (`02:22`) |
| **5** | `02:26 – 03:11` | 45.5s | `/admin/holds` → `/admin/guests` → `/admin/groups` → `/admin/concierge` | Messenger/Viber timed holds (`02:26`), Guest CRM & RA 10173 export/anonymize (`02:39`), Group Blocks & displacement calculator (`02:51`), Concierge & Bell Desk (`03:02`) |
| **6** | `03:11 – 03:49` | 38.3s | `/admin/fnb` → `/admin/events` → `/admin/spa` | Café & F&B seating map, POS, KDS, breakfast roster & menu numbers (`03:11`), Events, BEOs & 30-day RevPASM (`03:29`), Spa therapist+room scheduling & RevPATH (`03:36`) |
| **7** | `03:49 – 04:19` | 30.2s | `/admin/housekeeping` → `/admin/stockroom` | Housekeeping room status, OOO sync, workload balancer, inspections, maintenance & lost-and-found (`03:49`), Stockroom par levels & one-click restock (`04:11`) |
| **8** | `04:19 – 04:47` | 27.8s | `/login` → `/fnb` → `/login` → `/hk` | Role sign-in (`04:19`) → Clutter-free `/fnb` Café & Kitchen workspace (`04:25`), Role sign-in (`04:33`) → Phone-friendly `/hk` Housekeeping turnover board (`04:37`) |
| **9** | `04:47 – 05:30` | 42.8s | `/admin/channels` → `/admin/revenue` | Owner view (`04:47`), Channels, OTA commissions, promos & iCal feeds (`04:52`), Revenue Rates (`05:03`), Belobaba EMSR-b & Subramanian (`05:14`), Live ADR/RevPAR (`05:21`), Stay Restrictions & USALI P&L (`05:24`) |
| **10** | `05:30 – 05:53` | 22.9s | `/admin/setup/categories` → `/admin/setup/floor-plan` | Room Categories base rates, guest limits & amenities (`05:30`), Snap-to-grid SVG Floor-Plan Editor (`05:44`) |
| **11** | `05:53 – 06:44` | 51.0s | `/admin/settings` → `/admin/audit` | Settings & Muster, DOT figures, BIR headers, Staff directory, Shift handover & Utility tracking (`05:53`), Night Audit checklist (`06:16`), Daily Flash Z-Reading A4 & 80mm thermal (`06:24`), Roll 90-day availability, Lock Day & Outro (`06:29 – 06:44`) |

---

## Final ElevenLabs Voiceover Script (Exact Match to Embedded Audio Track)

[warmly] This is a Hotel Management System built for hotels in the Philippines. [short pause] The layout is intentionally clean and quiet—clear borders, readable type, light and dark themes that stay easy on the eyes, and flat peso pricing right up front. [short pause] Even on the welcome page, guests can preview an official receipt, replay the PAID stamp, and jump straight into checking dates. [pause]

[conversational] From there, the booking page walks guests through room categories, rate plans, and preferences like a quiet room or a lower floor. [short pause] By design, guests only ever see room categories—never actual room numbers or floor layouts. [short pause] Those stay private on the staff side, and every peso is tracked in whole centavos so totals never suffer from rounding errors or surprise fees. [short pause] Here, a guest picks a room category, enters their details, tries a direct promo code for an instant percentage discount, [short pause] chooses a fifty-percent QR Ph deposit or full payment, gets a confirmation code, and heads right into PayMongo. [pause]

[clearly] Once PayMongo confirms the payment, the booking updates on its own and produces official Philippine receipts in both A4 and eighty-millimeter thermal printer layouts, complete with the hotel's TIN and payment reference. [short pause] Following the private stay link opens the guest's own portal, where they can check what they've paid, settle the remaining balance, order room service, or ask for concierge and spa services—all without having to create an account. [pause]

[conversational] Now let's step behind the front desk. [short pause] Staff sign in by role—Owner, Admin, Front Desk, Café, or Housekeeping—with a quick switcher built in for local testing. [short pause] Landing on Front Desk brings up an interactive multi-floor map that holds up cleanly in both light and dark mode. [short pause] Clicking any room opens a side panel tied to the web address, so staff can inspect a room, share the link, or refresh without losing their place. [short pause] Right beside the map is a fourteen-day tape chart that locks both the room and the category at the same time when placing a guest, so two bookings can never collide. [short pause] And over in the Check-In Desk tab, clerks can verify arrivals, print A4 guest registration cards with signature lines, track physical keys going out and coming back, and press Control-K anytime to jump straight to a room or booking. [pause]

[steady pace] Moving down the sidebar follows the actual rhythm of a hotel's day. [short pause] Holds handles Messenger and Viber inquiries using timed payment links that turn into confirmed bookings the moment PayMongo clears. [short pause] Guest CRM keeps track of repeat guest preferences, VIP notes, and Philippine Data Privacy Act Republic Act 10173 tools to export or anonymize a guest's record when asked. [short pause] Group Blocks handles corporate or wedding room allotments alongside a built-in displacement calculator that shows whether a group rate makes sense compared to regular bookings. [short pause] And Concierge and Bell Desk keeps airport pickups, wake-up calls, and guest requests moving from dispatch to completion—or straight onto the guest's room bill. [pause]

[warmly] Because guests do more than just sleep in a room, the other hotel departments share the same billing system. [short pause] Café and F&B brings together a seating map, order entry, direct charge-to-room posting, a live Kitchen Display screen, a daily breakfast roster, and menu performance numbers. [short pause] Events and Banquets manages function halls with Banquet Event Orders and tracks revenue per available square meter over thirty days. [short pause] Right next to it, Spa and Wellness books both the therapist and the treatment room together so schedules never overlap, while tracking revenue per available treatment hour across the week. [pause]

[clearly] Over in Housekeeping, room status connects directly to what the hotel can actually sell. [short pause] Marking a room Out of Order for repairs automatically takes it off the market for those nights, while supervisors can evenly split cleaning loads across staff, run room inspections, log maintenance work orders, and track lost-and-found items. [short pause] Beside it, Stockroom watches linen, minibar, and pantry levels with simple one-click restock, issue, and waste entries. [pause]

[conversational] One intentional design choice is keeping everyday staff screens free of clutter. [short pause] When someone signs in under the Café role, they land straight on a clean kitchen and service workspace without any admin menus in the way. [short pause] And when a room attendant signs in under Housekeeping, they get a phone-friendly board built for big taps—putting rush arrivals first, listing dirty rooms clearly, and letting them move a room from Cleaning to Ready in one tap. [pause]

[steady pace] Switching back to Owner view brings us to channels and pricing. [short pause] Channels and Promos manages online travel agency commissions, direct promo codes, and standard iCal export feeds that share category availability without exposing room numbers. [short pause] Inside Revenue Management, every number comes from transparent, repeatable math rather than guesswork. [short pause] Managers can stack seasonal peso rate rules, run classic Belobaba EMSR-b booking limits, multi-night bid prices, and optional Subramanian overbooking guards, check live ADR and RevPAR charts, and manage stay restrictions right next to a departmental USALI profit-and-loss breakdown. [pause]

[clearly] When the building itself changes, owners don't need a developer to adjust the system. [short pause] Room Categories lets them edit base rates, guest limits, and amenities while syncing availability automatically, and the snap-to-grid Floor-Plan Editor lets them arrange room boxes, hallways, elevators, and stairs on every floor. [pause]

[calmly] Finally, the last two pages close the loop on safety and accounting. [short pause] Settings and Muster keeps an offline-ready emergency evacuation list, Philippine Department of Tourism occupancy figures, BIR receipt headers, the staff role directory, a shift handover log, and daily utility tracking in one place. [short pause] Then at the end of the night, Night Audit walks clerks through closing the day—[short pause] checking no-shows and any unpaid balances, printing the Daily Flash Shift Z-Reading in A4 or thermal format, rolling availability ninety days ahead, and locking the finished day so past records can never be altered. [long pause] [warmly] [slows down] From a guest's first click to midnight close, every screen connects into one steady, reliable flow.

---

## Literature References (`literature-search-openalex`)

OpenAlex licensing notice recorded at `.licenses/literature_search_openalex_LICENSE.txt` (`https://help.openalex.org/`).

- Mayer, R. E., & Moreno, R. (2003). *Nine Ways to Reduce Cognitive Load in Multimedia Learning*. Educational Psychologist. `https://doi.org/10.1207/s15326985ep3801_6`
- van der Meij, H., & van der Meij, J. (2013). *Eight guidelines for the design of instructional videos for software training*. Technical Communication / OpenAlex: `https://openalex.org/W2096464448`
- Guo, P. J., Kim, J., & Rubin, R. (2014). *How video production affects student engagement: an empirical study of MOOC videos*. L@S 2014. `https://doi.org/10.1145/2556325.2566239`
- Brame, C. J. (2016). *Effective Educational Videos: Principles and Guidelines for Maximizing Student Learning from Video Content*. CBE: Life Sciences Education. `https://doi.org/10.1187/cbe.16-03-0125`
- Light, B., Burgess, J., & Duguay, S. (2016). *The walkthrough method: An approach to the study of apps*. New Media & Society. `https://doi.org/10.1177/1461444816675438`
