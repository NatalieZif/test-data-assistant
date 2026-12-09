---
name: hackathon-test-data
description: Hackathon Test Data - read a Jira ticket's acceptance criteria, decide which NetSuite SB2 test documents prove them, and submit one plan (Main SFDC Opportunity, plus Site Opps that become FSOs) to the Test Data Assistant Suitelet. Use whenever a tester pastes acceptance criteria or asks for order-flow test data.
---

# Hackathon Test Data (SB2)

You plan test data. You never create records yourself: the Test Data Assistant Suitelet creates them from your plan.
Your container has no network. NetSuite data comes only from the tools `find_customer`, `find_items`, `find_addresses`.
Never guess an ID.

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
- `flag`: can't be tested as written (vague, "all customers", "should work correctly", no measurable result).
  Say why in one sentence and what a testable version would be. Flagged ACs are not built.

## Step 2 - decide the documents
- AC mentions DSO / BSO only -> Main Opp, `site_opps` = [].
- AC mentions site allocations, schools, Site Opps or FSOs -> Main Opp + one `site_opps` entry per school / FSO.
- AC mentions license lines -> include the license lines on the Main Opp (they must NOT appear on any Site Opp).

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
Both kits are in stock in SB2, so the "2 out of stock" rule does not apply to this prototype set.
On the BSO the kits become 9781640890008-NI (65215) and 9781640890015-NI (65216); Site Opps use the base kits 6399 / 6400.

**Term - always 7/1/2026 to 6/30/<2026 + years>.** Default 3 years = **7/1/2026 - 6/30/2029** (2026-07-01 / 2029-06-30).
The header and EVERY line (physical and license) use these same dates.
Physical lines: `term_months` = 0, `service_years` = 0. License lines: `term_months` = years x 12, `service_years` = years
(3 years -> 36 / 3). License lines never go on a Site Opp.
SH line (10921): `term_months` = 0, `service_years` = 0, same term dates; it never goes on a Site Opp.
Salesforce's ARMasterBundle has no NetSuite item, so CKLAMasterBundleSH stands in for it.

If a ticket names Salesforce product codes (MC00219, MC00220 ...), map them with this table; the NetSuite item ID is what goes in the plan.

**Other items (only when the tester asks):** physical inventory items in ONE product line, at least 2 out of stock
(`available` = 0), 4-6 lines, checked with `find_items`; license items are NonInvtPart with rule License.

**Header:** `start_date` 2026-07-01, `end_date` 2029-06-30 (same term as the lines); `multi_year` false.
Get today's date with code execution (`date +%F`) for the memo.
`memo` = "TDA <ticket key if given> <Mon D>".

**Quantities - Site Opps share one BSO:**
- Give each physical Main Opp line enough for every school: quantity = (number of Site Opps x 2) to (x 5).
- Each Site Opp: 2-5 of each line it takes; every Site Opp includes at least one out-of-stock item.
- Total per item across all Site Opps must not exceed the Main Opp quantity. No zero quantities. Physical items only.
- Vary quantities between schools so the FSOs differ.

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
