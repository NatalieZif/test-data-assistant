# Test page review - change list (8 Dec 2026)

Hold these and apply as ONE set of changes after the review is finished.

## 1. AC review card - use the Concept A ticket-page layout (screenshot from Natalie)
- Header line, mono: `<KEY> · Story · Ready for UAT`, with "Open in Jira ↗" on the right.
- Title = ticket summary in large bold ("Ship one deal to three schools from the same blanket order").
- Sub line: "From Jira. We found 4 acceptance criteria and checked the ones we can build data for. Uncheck anything you don't need."
- Each AC = a checkbox row: **AC1.** <AC text>, then a muted line "We'll build: **<records>**" (or "We'll add: **...**").
  - AC1: We'll build: **Opportunity, quote, order → DSO + BSO**
  - AC2: We'll build: **Site opp → 3 FSOs**, same parent BSO
  - AC3: We'll add: **1 license line** to the order  (ours has 2 license lines; wording to match the plan)
- Buildable ACs checked; flagged AC unchecked, with a yellow warning box:
  "⚠ This one is too vague for us to build data for. Which customers, and what should happen? Ask the ticket owner to add detail, or test it by hand."
- Replaces the current pill style ("AC1 · We build it" + "How:" line).
- Note: our prototype has no Salesforce step, so "Opportunity, quote, order" may need to read "Main Opportunity" for SB2-only runs. Ask Natalie.

## 2. Wording - use Stacey's design wording (Natalie to send the file)
