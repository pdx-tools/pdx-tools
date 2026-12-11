---
title: Optimize Dev Push Institution
---

# Optimize Dev Push Institution

Are you jealous that an institution spawned halfway around the world and you need to dev push the institution in order to embrace it, but are not sure how much it will cost or what province to do it in? PDX Tools has you covered.

PDX Tools will show when to exploit development and expand infrastructure so you spend the least amount of mana to push an institution.

If you haven't already, load up [PDX Tools](/) with the save file of your choice.

Once loaded, dive into the Country Breakdown:

[![The Country Breakdown location](country-breakdown.png)](country-breakdown.png)
*The Country Breakdown location*

Navigate to the institution module, where we can see how many institutions the selected country has embraced. In the example we'll be working with, the Mamluks have yet to embrace the Renaissance.

[![Institution module](sample.png)](sample.png)

Using the province of Ghazzah as an example, PDX Tools has calculated that the cheapest way to push the institution here is the following sequence:

- Enact the Encourage Development edict
- Dev from 8 to 15
- Expand infrastructure
- Dev from 15 to 20
- Exploit at 20
- Dev from 19 to 23

The final cost will be 933 mana. This mana cost includes the cost to expand infrastructure.

States are assumed to enact Encourage Development when it saves mana, unless they enacted another edict in the past year. To plan without it, uncheck the edict above the table.

## Check the dev cost

The dev cost is what it costs to develop the province once, and PDX Tools reads the modifiers behind it from the save. Select the dev cost to see them. They should match the tooltip of the develop button in game.

When the save doesn't tell if a modifier applies, the dev cost is a range and the modifier is in italics.

## Correct the dev cost

If the game disagrees, select the dev cost and add an adjustment with the difference. For example, if PDX Tools missed a -10% modifier, enter -10.

[![Adjusting the dev cost of Ghazzah](adjustment.png)](adjustment.png)
*Adjusting the dev cost of Ghazzah*

An adjustment also settles a range: enter the sum of the modifiers in italics that apply and any that PDX Tools missed, or 0 if there are none.

If all provinces are off by the same amount, enter it once as the country-wide dev cost adjustment above the table.

## Check the expand infrastructure cost

PDX Tools calculates this from the save too. Select it above the table to see the modifiers. If the game disagrees, select "Use your own cost" and enter the game's.
