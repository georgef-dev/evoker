# Making a formal model

A formal model is a small description of a rule in TLA+, and Evoker's computer looks at every order in
which things can happen. It finds the one unlucky order that tests miss. It costs time and money, so it is
for few things.

## When it is worth it

All three must be so:

- A mistake would be dear: money, lost data, somebody let in who should not be.
- The danger is in the order of things: several at once, a crash halfway, a message that comes twice or late.
- The rule can be said in one sentence, such as "what is spent never goes above the limit".

Not for screens, words, a simple app, or what one test shows. When the person asks for one, make it.

## How to go about it

1. Say the rule in one sentence, and what must never happen.
2. Write three files in the folder `tla` of the repository. The name has letters and digits only.
   - `tla/Door.tla`: the model. Keep to what matters for the rule. Say in a comment which function each
     step stands for.
   - `tla/Door.cfg`: small constants (2 or 3 of everything), and the rules as `INVARIANT` or `PROPERTY`.
   - `tla/Door.broken.cfg`: the same, but with other `CONSTANTS`, so that a protection is left out. A rule
     must then fail. A model that cannot fail says nothing.
3. Call the tool `check_model` with the name and the rule in plain words. Evoker runs the search itself. If
   the rules hold, and fail with the protection left out, it notes the proof. Otherwise you get what it
   found: the steps that lead to the mistake.
4. Build what the model says. When the code and the model part ways, the proof is worth nothing: name the
   places in the code, and test the unlucky order there as well.

## An example

```
---- MODULE Door ----
EXTENDS Naturals
CONSTANTS Max, Locks
VARIABLE inside
Init == inside = 0
\* enter() in door.js: looks and goes in at once, unless Locks is left out.
Enter == inside < Max /\ inside' = inside + 1
Push  == ~Locks /\ inside' = Max + 1
Leave == inside > 0 /\ inside' = inside - 1
Next  == Enter \/ Push \/ Leave
NotTooFull == inside <= Max
====
```

```
INIT Init
NEXT Next
CONSTANTS
  Max = 3
  Locks = TRUE
INVARIANT NotTooFull
CHECK_DEADLOCK FALSE
```

`Door.broken.cfg` is the same with `Locks = FALSE`.

A search may take five minutes. If it takes longer, make the constants smaller. `TLCSet` is not allowed,
and only the standard modules are there.
