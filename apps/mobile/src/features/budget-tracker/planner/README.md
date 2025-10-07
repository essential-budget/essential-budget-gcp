# Planner

## Item Events

Item events are instances of an items schedule.

They are calculated in-memory from an item and schedule, and a change if it exists.

A change is created when a user edits and item event by editing it with the ItemEventEditModal, or dragging it to a different position in the planner grid, or marking it as paid in the planner.

Here is an example of a change object stored in PostgreSQL:

Example from `changes` table in PostgreSQL database:

```
id: "DCXAIG0snjBMJUimXN3p"
budgetId "dsSwXVyPvt6QO4nwbbWW"
itemId: "gkhPAlWOPYyciRN242T5"
nm: "Paycheck"
amt: 1000
pay: "2025-07-12T07:00:00.000Z"
act: "FN3cjIUk69vBO321AWjQ"
cat: "YDBm8neSo9jfLDeENMoE"
pos: 84
sort: 100
```

The pos is the pos of this item event in all the events generated from the item and all of its schedules. In other words, if an item has a monthly schedule and a one-time schedule, in that order, it will generate in-memory events for each month, plus the one-time event. The pos (position) of these events represents it's position in the generated events, starting at 0 and incremented by 1 for each subsequent event.

The sort value of an item event is its position in relation to the events from all items and schedules, and is determined after sorting all events by due date and other fields.

When item events are calculated, if a change exists with the same itemId and pos, then any field values in the change override those same field values of the in-memory item event. So when that item event renders in the planner grid, it will be sorted according the the final sort value. (The sort in the change overrides the default sort.)

When an item event is selected in the planner and edited in the ItemEventEditModal, if a field value that is saved has the same value as the item's corresponding field value, then that field and value are simply removed from the change completely. There is no need to store the field value if it is not actually a change from the item.

### Item Event Statuses

An Item Event can have 3 statuses:

### Scheduled

This is the default status.

User help text:

```
Scheduled: A payment still needs to be made on the scheduled due date (or after the due date if it's a late payment).
```

### Paid/Spent

This status can be set with the checkmark PlannerToolbar button, or by selecting "Paid/Spent" in the ItemEventEditModal and saving it.

This updates the change with `sts: "P"`.

A user can remove this status and go back to the default Scheduled status by selecting "Scheduled" in the ItemEventEditModal and saving it.

User help text:

```
Paid/Spent: A payment was made (or money was spent) but the amount has not yet been deducted from your actual account balance.

When saved, this event will show a checkmark in the Paid column of the Planner, and the amount will continue to be included in the budget calculations.
```

### Resolved

This status can be set with the checkmarkCircle PlannerToolbar button, or by selecting "Resolved" in the ItemEventEditModal and saving it.

When an item event is resolved, multiple PostgreSQL database actions will take place as part of a single API transaction:

1. The balance of the associated account will be updated by adding (income) or subtracting (expense) the amt of the item event.
2. The item event will be copied to a history record in the PostgreSQL `history` table.
3. The pos value of the item event will be added to the `res` array in the item. This tells the item event calculator to skip the item event when generating the data for the planner grid.
4. The change record (if found with the same itemId and pos) will be deleted from the PostgreSQL `changes` table. It is no longer needed.

User help text:

```
Resolved: The amount for this item has been added or subtracted to/from your actual account balance.

When saved, this event will be removed from the Planner so it is no longer included in the budget calculations, and then added to your history report.

* The amount will also be added or subtracted to/from your account balance in the accounts tab.
```

### Deleting an item event

When a user selects an item event in the planner grid, then clicks the delete toolbar button, multiple PostgreSQL database actions will take place as part of a single API transaction:

1. The pos value of the item event will be added to the `del` array in the item. This tells the item event calculator to skip the item event when generating the data for the planner grid.
2. The change record (if found with the same itemId and pos) will be deleted from the PostgreSQL `changes` table. It is no longer needed.

Note that deleted item events are _NOT_ copied to history.

## Example Item Object

Example item object with resolved item events (pos saved in res array), and deleted item events (pos saved in del array):

id: "BvbT96XKBt8NK4Ly5SGt"
act: "BhjDGrBBI7F1HtmfUJjr"
bgt: "dsSwXVyPvt6QO4nwbbWW"
cat: "7KZ0hU1U5jUY5b0wMxbE"
nm: "Claude Pro"
res: [2, 3]
del: [0, 1]
sch: schedule details are ommitted for brevity
order: 30
