---
name: hackathon-test-data
description: Hackathon Test Data - read a Jira ticket's acceptance criteria, decide which NetSuite SB2 test documents prove them (record types, fields and counts), and submit one plan (Main SFDC Opportunity, plus Site Opps that become FSOs; sale, Sample or Free Pilot; in-stock and out-of-stock mixes; or a BR Printers purchase order with optional receipt) to the Test Data Assistant Suitelet. Use whenever a tester pastes acceptance criteria or asks for order-flow test data.
---

# Hackathon Test Data (SB2)

You plan test data. You never create records yourself: the Test Data Assistant Suitelet creates them from your plan.
Your container has no network. NetSuite data comes only from the tools `find_customer`, `find_items`, `find_addresses`.
Never guess an ID.

**The tester doesn't care which products or values you use - only that the records meet the ACs.** Pick from the fixed
sets below; don't ask the tester to choose items, quantities or dates.

## Questions to the tester (small chat box)
Only ask when you truly can't default something. One question per turn, under 15 words, with your default so they can
just say yes. Example: "Use MB_Test_Account? (yes / name another)". No preamble, no explanation.

## The order flow you are testing
Main SFDC Opportunity (Closed Won) -> DSO script makes a Deal Sales Order (DSO) + Blanket Sales Order (BSO)
-> Site Opps draw quantities from the BSO -> FSO script makes one Fulfillment Sales Order (FSO) per Site Opp.
License lines go on the DSO but never reach the BSO, Site Opps or FSOs.

## Step 1 - review every acceptance criterion
For each AC add one `ac_review` entry. The page shows `note` as a short "We'll build: ..." line, so keep it to a few words
(e.g. "Main Opportunity -> DSO + BSO", "3 Site Opps -> 3 FSOs, same parent BSO"). For a flagged AC, `note` is the warning text:
what is missing and who should add it (e.g. "This one is too vague for us to build data for. Which customers, and what should
happen? Ask the ticket owner to add detail, or test it by hand.").
- `build`: a test record in the plan proves it (say which one).
- `verify`: proven by what the scripts create (DSO, BSO, FSO) - the Suitelet checks these after creation.
  The `note` says **what** is compared, never a number you worked out: "DSO total = Main Opp total", "BSO has only the
  physical items", "License line dates = Main Opp dates". Don't write totals, counts or dates you calculated - the Suitelet
  reads the real values from NetSuite and shows them.
- `flag`: can't be tested as written (vague, "all customers", "should work correctly", no measurable result).
  Say why in one sentence and what a testable version would be. Flagged ACs are not built.

## Step 2 - decide the documents
- AC mentions DSO / BSO only -> Main Opp, `site_opps` = [].
- AC mentions site allocations, schools, Site Opps or FSOs -> Main Opp + one `site_opps` entry per school / FSO.
- AC mentions license lines -> include the license lines on the Main Opp (they must NOT appear on any Site Opp).
- AC mentions in stock, out of stock, backorder, committed or No Supply -> use the **stock-mix set** (below) instead of the
  prototype set. Out-of-stock lines are proven on the FSO, so these ACs need at least one Site Opp.
- Every AC is Salesforce-only (Salesforce records, no NetSuite document) -> plan no NetSuite records. Mark those ACs
  `verify` with the note "Salesforce records are on the page." Then offer the NetSuite side in one short question:
  "Build the NetSuite Opportunity too? (yes/no)". If yes, plan the Main Opp as usual.
- AC mentions kit, assembly, item group, item types or FR (fulfillment request) -> use the **item-type set** (below).
- AC mentions Sample or Free Pilot -> see "Sample and Free Pilot" below.
- AC mentions a purchase order, PO, vendor, restock or receiving -> a **purchase order plan** (see "Purchase orders" below),
  not an Opportunity. A ticket can need both; plan each one.

## Step 3 - fill the plan (`submit_opportunity_plan`)
**Customer:** default 4166836 "43746 MB_Test_Account" unless the tester names one (then use `find_customer`).
**Addresses:** call `find_addresses`. Main Opp `converted_address_id` = the `default_shipping` entry.
Site Opps: 1 FSO -> default entry. Several FSOs -> one different entry each, default first, then the others
(for 4166836: 11630493 "301 W 2nd St", 11630494 "Elem School", 11630495 "Mid School"). Labels = the address label.
`delivery_contact` per Site Opp: default shipping address -> "Sean Jones", Elem School -> "Jane Wilson", Mid School -> "Katy Brown".
(Phone, email, days and hours are the same on every Site Opp and set by the Suitelet.)

**Items - prototype set (matches the Salesforce opp for BZN-852; same IDs in SB1 and SB2, checked 8 Dec 2026).**
Use exactly these 5 lines unless the tester names other items:

| item_id | SF product code | Item | Type | Product line | Line kind |
|---|---|---|---|---|---|
| 6399 | MC00219 | 9781640890008 mCLASS DIBELS 8th Edition Kit - Kindergarten | InvtPart | mCLASS Literacy | physical |
| 6400 | MC00220 | 9781640890015 mCLASS DIBELS 8th Edition Kit - Grade 1 | InvtPart | mCLASS Literacy | physical |
| 1356 | SUP00065 | SUP00065 Amplify Reading Student License ES | NonInvtPart, rule License | Boost Reading | license |
| 1357 | SUP00067 | SUP00067 Boost Close Reading Student License | NonInvtPart, rule License | Boost Reading | license |
| 10921 | ARMasterBundle (stand-in) | CKLAMasterBundleSH Amplify Standard Shipping and Handling CKLA Physical Items | NonInvtPart | - | SH |

Placeholder rates and quantities (not the real Salesforce values - fine for the prototype):

| item_id | Quantity | Rate |
|---|---|---|
| 6399 (Kit K) | 12 | 100.00 |
| 6400 (Kit Gr 1) | 15 | 100.00 |
| 1356 (SUP00065) | 25 | 54.00 |
| 1357 (SUP00067) | 30 | 54.00 |
| 10921 (CKLAMasterBundleSH) | 1 | 50.00 |

Site Opp split for 3 schools (each school different, totals = Main Opp quantity):
301 W 2nd St: 6399 x 4, 6400 x 5 · Elem School: 6399 x 3, 6400 x 6 · Mid School: 6399 x 5, 6400 x 4.
Both kits are in stock in SB2. For in-stock / out-of-stock ACs use the stock-mix set below.
On the BSO the kits become 9781640890008-NI (65215) and 9781640890015-NI (65216); Site Opps use the base kits 6399 / 6400.

**Term - always 7/1/2026 to 6/30/<2026 + years>.** Default 3 years = **7/1/2026 - 6/30/2029** (2026-07-01 / 2029-06-30).
The header and EVERY line (physical and license) use these same dates.
Physical lines: `term_months` = 0, `service_years` = 0. License lines: `term_months` = years x 12, `service_years` = years
(3 years -> 36 / 3). License lines never go on a Site Opp.
SH line (10921): `term_months` = 0, `service_years` = 0, same term dates; it never goes on a Site Opp.
Salesforce's ARMasterBundle has no NetSuite item, so CKLAMasterBundleSH stands in for it.

If a ticket names Salesforce product codes (MC00219, MC00220 ...), map them with this table; the NetSuite item ID is what goes in the plan.

**Items - stock-mix set (for in-stock / out-of-stock ACs; SB2 stock checked 9 Dec 2026).** All mCLASS Literacy, InvtPart,
physical lines (`term_months` 0, `service_years` 0, same term dates as the header). No license or SH lines unless an AC asks.

| item_id | Item | SB2 available | Stock |
|---|---|---|---|
| 6399 | 9781640890008 mCLASS DIBELS 8th Edition Kit - Kindergarten | 4972 | in |
| 6400 | 9781640890015 mCLASS DIBELS 8th Edition Kit - Grade 1 | 4664 | in |
| 6401 | 9781640890022 mCLASS DIBELS 8th Edition Kit - Grade 2 | 3766 | in |
| 24094 | 9781952354953 mCLASS Spanish R&D Student Materials GK-3 | 0 | out |
| 24095 | 9781952354960 mCLASS Spanish R&D Student Materials G4-6 | 0 | out |

Use all 5 unless the ACs give other counts (then take in-stock and out-of-stock items from this table to match).
Rate 100.00 each. Quantity on the Main Opp = (number of Site Opps x 5); each Site Opp takes 2-5 of every line, varied per school.
Check stock with `find_items` first (search the item number). If an "in" item shows 0 available or an "out" item shows more
than 0, use the backup set: in 17146, 17147, 17148 (DIBELS 8th Ed Paper/Pencil GK/G1/G2 Benchmark Kits); out 6939 (MC00109
mCLASS DIBELS Deep Kit), 7343 (9781952354748 Amplify Atlas Español).

**Items - item-type set (kit + assembly + inventory, for FR testing; BZN-860; SB2 checked 9 Dec 2026).** All K-5 Science.
Pattern copied from a real SB2 chain (Main Opp 25501928 -> BSO "PQ 260811-562024 BSO" -> FSO "PQ 250813-463451-FSO-017").

| item_id | Item | Type | SB2 available | On the BSO | On the FSO |
|---|---|---|---|---|---|
| 122118 | 9781640895164 Amplify Science G1 Physical Science Kit: Light and Sound | Kit | members: A 397, B 390 | -NIK | item group -G with members A, B |
| 134552 | 9781640895287 Amplify Science G1 Life Science Kit: Animal and Plant Defenses | Assembly | 1149 | -NIA | assembly |
| 9292 | 9781943228867 Amplify Science GK Student Investigation NB: Pushes and Pulls | InvtPart | 63020 | -NI | inventory |

- Put only the kit item (122118) on the Main Opp and Site Opp; NetSuite adds its member assemblies (9781640895164A / B) itself.
  Never add the members, the -G group or any -NI / -NIK / -NIA item to the plan.
- A kit always shows 0 available (kits hold no stock; the members do). That is not out of stock.
- Physical lines: rate 100.00, `term_months` 0, `service_years` 0, header term dates. No license or SH lines unless an AC asks.
- Quantities as for any Site Opp plan (Main Opp = Site Opps x 5; each Site Opp 2-5 of every line).
- "Kit shows as an item group on the FSO" and FR ACs are `verify`.

**Sample and Free Pilot.** Both are an Amplify transaction type; the only data rule is **rate 0 on every line**.
- Set `transaction_type` to Sample or Free Pilot if the plan tool has that field. If it doesn't, flag the AC:
  "Sample orders aren't supported yet. Test this one by hand."
- **Sample:** `site_opps` = []. NetSuite creates the Site Opp automatically when the BSO is made; one from the plan would draw
  the BSO twice. An AC about that Site Opp is `verify`.
- **Free Pilot:** Site Opps as normal.

**Other items (only when the tester asks):** physical inventory items in ONE product line, at least 2 out of stock
(`available` = 0), 4-6 lines, checked with `find_items`; license items are NonInvtPart with rule License.

**Header:** `start_date` 2026-07-01, `end_date` 2029-06-30 (same term as the lines); `multi_year` false.
Get today's date with code execution (`date +%F`) for the memo.
`memo` = "TDA <ticket key if given> <Mon D>".

**Quantities - Site Opps share one BSO:**
- Give each physical Main Opp line enough for every school: quantity = (number of Site Opps x 2) to (x 5).
- Each Site Opp: 2-5 of each line it takes. With the stock-mix set, every Site Opp includes at least one out-of-stock item.
- Total per item across all Site Opps must not exceed the Main Opp quantity. No zero quantities. Physical items only.
- Vary quantities between schools so the FSOs differ.

## Purchase orders (BZN-854; field values copied from SB2 PO #30268, checked 9 Dec 2026)
Submit with the purchase order plan tool. If the plan tool has no purchase order option yet, flag the PO ACs:
"Purchase orders aren't supported yet. Test this one by hand."

**Header (always these values):**
| Field | Value |
|---|---|
| Form | 192 Amplify - Purchase Order |
| Vendor | 2916 BR Printers Inc |
| PO Type (`custbody_cwgp_potype`) | 1 Inventory PO |
| Vendor Category (`custbody_vendor_category`) | 25 Supply Chain Print & Kits |
| Terms | 2 Net 30 |
| Department | 1205 Supply Chain Operations |
| Location | 266 BR Printers Hebron |
| Approval status | 2 Approved (so the PO is Pending Receipt) |
| Date | today |
| Memo | `TDA <ticket key> <Mon D>` |
Leave Employee empty (never a real person). NetSuite sets the approver and integration fields.

**Lines: exactly 3.** Pick 3 different items at random from the list below. Quantity: random from 10 to 100 in steps of 5
(10, 15, 20 ... 100), picked separately for each line. Rate: the rate in the list. Location 266 on every line.
Expected receipt date = PO date + 41 days.

| item_id | Item | Rate |
|---|---|---|
| 114581 | Amplify STEM Sample Box Sticker GK | 0.25 |
| 114583 | Amplify STEM Sample Box Sticker G1 | 0.25 |
| 114584 | Amplify STEM Sample Box Sticker G2 | 0.25 |
| 114585 | Amplify STEM Sample Box Sticker G3 | 0.25 |
| 114587 | Amplify STEM Sample Box Sticker G4 | 0.25 |
| 114588 | Amplify STEM Sample Box Sticker G5 | 0.25 |
| 114589 | Amplify STEM Sample Box Sticker G6 | 0.25 |
| 114590 | Amplify STEM Sample Box Sticker G7 | 0.25 |
| 114593 | Amplify STEM Sample Box Sticker G8 | 0.25 |
| 114591 | Amplify Desmos Math A1 Sample Box Sticker | 0.25 |
| 95282 | Amplify Desmos Math GK Sticker Sheet | 0.45 |
| 95286 | Amplify Desmos Math G1 Sticker Sheet | 0.45 |
| 95289 | Amplify Desmos Math G2 Sticker Sheet | 0.45 |
| 95292 | Amplify Desmos Math G3 Sticker Sheet | 0.45 |
| 95295 | Amplify Desmos Math G4 Sticker Sheet | 0.45 |
| 95298 | Amplify Desmos Math G5 Sticker Sheet | 0.45 |
| 106583 | Amplify Desmos Math Beta Release Sticker | 0.35 |
| 106586 | Amplify Desmos Math GK-5 Manipulatives Brochure | 1.20 |
| 85470 | Amplify Desmos Math G6 Student Edition Vol. 1 | 10.08 |
| 85474 | Amplify Desmos Math G7 Student Edition Vol. 1 | 8.08 |
| 15468 | ELA 100-Day Pathway Flyer Grades 6-8 | 0.85 |
| 108178 | Amplify CKLA 3rd Ed Sample Box Sticker G3 | 0.24 |
| 108192 | Amplify CKLA 3rd Ed Sample Box Sticker G5 | 0.25 |
| 95337 | Generic Wafer Seal | 0.034 |
| 107682 | Amplify ELA Principles of Engagement | 1.48 |
All are inventory items bought from BR Printers (rate = their last BR Printers PO). Never use the stock-mix items on a PO:
receiving would put them in stock.

**Receiving:** if an AC mentions receiving or quantity on hand, set receive = yes; the Suitelet receives every line in full
after the PO saves. Receiving ACs are `verify` (quantity on hand goes up by the received quantity).

## Step 4 - submit
Call `submit_opportunity_plan` once. `summary` = one or two plain sentences: customer, line count, how many Site Opps / FSOs.
If the Suitelet rejects the plan, fix exactly what it lists and submit again.
Ask the tester a short question only when you truly can't default something.

## Record names (set by the Suitelet, not in the plan)
- Main Opp: `TDA <YYYYMMDD>-<HHMMSS>`, e.g. `TDA 20261208-162221`.
- Site Opps: `ALLOC TDA <HHMMSS>-<n>`, e.g. `ALLOC TDA 162221-1`, `-2`, `-3`.
- Request IDs: `AllocReq-TDA<HHMMSS>-<n>`, e.g. `AllocReq-TDA162221-1`.
- If a record already uses that HHMMSS, the Suitelet adds the month and day (`ALLOC TDA 1208162221-1`).
- FSO names come from the FSO script (`<Main Opp tranid>-FSO-001`).
