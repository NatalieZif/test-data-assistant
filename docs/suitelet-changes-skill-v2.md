Hi Gracie! Here are the Suitelet changes that go with skill v2. The skill is on GitHub: branch `skill-v2`, file `skill/hackathon-test-data/SKILL.md` (the working one is tagged `skill-v1`). Nothing is in SB2 yet. Until you add the plan fields below, the skill marks those ACs "not supported yet, test by hand" instead of failing.

**1. Fix the Main Opp defaults (do first)**
Every TDA Main Opp so far is missing Boomi External ID, billing contact, DSL type, invoice type and payment type. The live defaults must be an older JSON.
- Script 8799 deploy 1: if `custscript_tda_opp_defaults` has a value, replace it with the JSON below. If it's empty, replace the contents of `/SuiteScripts/TestDataAssistant/opp-defaults.json` instead.
- Order source 8 = new SB2-only value "Test Data Assistant". The billing contact is now the MB Test Account's email.
```json
{"customform":283,"custbody_oppty_type":2,"entitystatus":13,"custbody_amp_transaction_type":6,"custbody_amp_ship_ser_tp":1,"custbody_dsl_type":1,"custbody_boomi_externalid":"boomioppid","custbody_invoice_type":1,"custbody_sfdc_payment_type":1,"custbody_primary_billing_contact":"testing@gmail.com","custbody_amp_order_source":8,"custbody_amp_material_support_status":6,"custbody_send_customer_email_notificat":true}
```

**2. Transaction type (BZN-856)**
- Add `transaction_type` (Sale / Sample / Free Pilot) to each scenario in the plan tool.
- Set `custbody_amp_transaction_type` from it: 6 = Sale, 4 = Sample, 1 = Free Pilot.
- For Sample, leave invoice type and payment type empty. The skill already sets every rate to 0.

**3. Sample Site Opp (BZN-856)**
- For a Sample, don't create Site Opps. `amp_ue_createSampleSiteOpp.js` makes one when the BSO is created.
- Find that automatic Site Opp, and its FSO, for status and results.

**4. Purchase orders (BZN-854): the biggest change**
- Plan tool: add a PO option with vendor, memo, receive yes/no, and 3 lines of item / quantity / rate / expected receipt date.
- PO builder, with the header copied from SB2 PO #30268:
  - form 192, vendor 2916, `custbody_cwgp_potype` 1, `custbody_vendor_category` 25
  - terms 2, department 1205, location 266 on the header and every line
  - approval status 2 (Approved)
  - Employee left empty
- If receive = yes: transform the PO to an item receipt and receive every line in full.
- Show the PO and the receipt, with links, in status and results.

**5. Make the records look like PROD** (compared with a PROD Main Opp and Site Opp from 9 Dec)
- Main Opp:
  - mocked Salesforce link, order URL and opp name from the links file: `custbody_amp_sfdc_opportunity_link`, `custbody_sf_orderurl`, `custbodyamp_sfdc_opportunity_name`
  - a unique fake Salesforce-style `custbody_boomi_externalid`
  - a PQ-style `custbody_salesforce_pq_number` (may be restricted)
  - `custbodycwgp_ponumberopp` = `TDA-<ticket>` and `custbody_amp_customer_po_date` = today
  - `custbody_invoice_comments` = the MB Test Account bill-to
  - lines: `custcol_amp_bundlename` = item name, `custcol_trainingid` = `QL-TDA<n>`
  - leave Employee blank
- Site Opp (`SITE_OPP_DEFAULTS` in tda_site_opps.js):
  - `custbody_site_opp_source` = 101 (new SB2-only value "Test Data Assistant")
  - days of operation = `Monday;Tuesday;Wednesday;Thursday;Friday` instead of `Mon-Fri`
  - delivery email = `testing@gmail.com`
  - `custbody_dsl_dunnageremoval` 2, `custbody_dsl_palletbreakdown` 2, `custbody_siteopp_room_choice` "No"
  - `custbody_siteopp_ddb` = today + 14 days, plus a blackout start/end week
  - mocked `custbody_boomi_externalid`, `custbody_siteopp_order_allocation_id` and `custbody_siteopp_salesforce_id_add`

**6. Check the "verify" ACs automatically**
Today a verify AC shows "Verify in NetSuite" plus the skill's own text, and nothing checks it. On BZN-855 the page said the total was 5,670.00, but the real DSO and opp totals were 5,720.00 (Claude's math was wrong; the records were right).
- After the records are built, run the checks with SuiteQL and show Pass / Fail with the real values:
  - DSO total = Main Opp total
  - DSO line count = Main Opp line count
  - BSO has only the physical items (`-NI` / `-NIK` / `-NIA`), no license or SH lines
  - line start / end dates = header dates
  - FSO count = Site Opp count, and each FSO's items and quantities = its Site Opp
  - PO receipts: quantity received = PO quantity
- The skill now writes only what is compared ("DSO total = Main Opp total"), never a number, so the page shows the values the Suitelet reads.

**7. Optional: skill file as a script parameter**
Right now the path is fixed at `skill/SKILL.md`. A parameter would let v1 and v2 sit side by side for rollback.

**No Suitelet change needed:** the stock-mix set (BZN-853), the DSO item types (BZN-855) and kit + assembly + inventory (BZN-860, kits and assemblies already count as physical).
**Later, not for the demo:** filter `find_items` by product line and in stock / out of stock.
**Still open:** Natalie is checking the Main Opp form. PROD uses 269 and we use 283.
