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
For each AC add one `ac_review` entry:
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
Use exactly these 4 lines unless the tester names other items:

| item_id | Item | Type | Product line | Line kind |
|---|---|---|---|---|
| 6399 | 9781640890008 mCLASS DIBELS 8th Edition Kit - Kindergarten | InvtPart | mCLASS Literacy | physical |
| 6400 | 9781640890015 mCLASS DIBELS 8th Edition Kit - Grade 1 | InvtPart | mCLASS Literacy | physical |
| 1356 | SUP00065 Amplify Reading Student License ES | NonInvtPart, rule License | Boost Reading | license |
| 1357 | SUP00067 Boost Close Reading Student License | NonInvtPart, rule License | Boost Reading | license |

Rates: RATES_TBD (from the Salesforce opp).
Both kits are in stock in SB2, so the "2 out of stock" rule does not apply to this prototype set.
On the BSO the kits become 9781640890008-NI (65215) and 9781640890015-NI (65216); Site Opps use the base kits 6399 / 6400.

Physical lines: `term_months` = 0, `service_years` = 0, line dates = the first fiscal year (7/1 - 6/30).
License lines: dates = the full term, 7/1/<FY start> - 6/30/<FY start + years>; `term_months` = years x 12,
`service_years` = years (default 3 -> 36 / 3). License lines never go on a Site Opp.

**Other items (only when the tester asks):** physical inventory items in ONE product line, at least 2 out of stock
(`available` = 0), 4-6 lines, checked with `find_items`; license items are NonInvtPart with rule License.

**Header:** `start_date` 7/1/<current FY start>, `end_date` 6/30/<FY start + 3>; `multi_year` false.
The fiscal year starts 7/1: before July, FY start = last year. Get today's date with code execution (`date +%F`).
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
