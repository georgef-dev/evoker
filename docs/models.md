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

**Models go beside the building, not before it.** Do not plan them as a stage or an objective of their own that the rest waits
for, unless the person asked for that. Whoever builds the part with the rule makes its model, in the same work. One or two
in a project are usual, and most have none.

The person can put formal checks off. `check_model` then says so: write no models, build and test as usual, and say with
`prove` that the rule was not checked. What is in `tla` stays there and is checked later.

## How to go about it

1. Say the rule in one sentence, and what must never happen.
2. Write three files in the folder `tla` of the repository. The name has letters and digits only.
   - `tla/Door.tla`: the model. Keep to what matters for the rule. Say in a comment which function each
     step stands for.
   - `tla/Door.cfg`: the smallest constants with which the rule can still break, and the rules as `INVARIANT` or `PROPERTY`.
   - `tla/Door.broken.cfg`: the same, but with other `CONSTANTS`, so that a protection is left out. A rule
     must then fail. A model that cannot fail says nothing.
   - If the rule has to hold for other sizes or choices too, one more file for each: see "More than one setup".
3. Call the tool `check_model` with the name and the rule in plain words. Evoker runs the search itself. If
   the rules hold, and fail with the protection left out, it notes the proof. Otherwise you get what it
   found: the steps that lead to the mistake.
   **Do not wait for a search.** If it is not over after some seconds you get to go on, and are told what came out
   as soon as it is there. Build meanwhile, and finish your work also when it still runs.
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

## More than one setup

When the same rule must hold with other constants too, give the model another setup and never copy the module:
`tla/Door.<setup>.cfg`, such as `tla/Door.oneseat.cfg` with `Max = 1`. It is `Door.cfg` with other `CONSTANTS` and
nothing else changed, and its name has letters and digits only. Every rule must hold in each. `Door.broken.cfg`
stays one for all of them.

`check_model` checks them together, and searches only those that are new or changed. There can be 8 beside the main one.
Take one only for a case that can break the rule in a way of its own: with and without reminders, one person or two.
The same case with larger numbers is no other case. A mode that takes other steps can be a constant too, such as
`Reminders = TRUE`, and one model then speaks of both.

## Keep it small

Nearly every mistake shows with two of a thing. Each one more, and each variable more, makes the search many
times longer: a good model has some thousands of states and is checked in seconds.

- Begin with one or two of everything. Take more only when the rule cannot break with fewer, such as a mistake
  that needs three at once. Say in a comment why.
- Leave out what the rule does not speak of. A rule about sending twice needs no prices.
- Rather two small models for two rules than one large for both. Another case of the same rule is another setup, not a copy.
- Small also means that less is looked at. Say with `prove` what sizes were checked, and what was left out.

- Do not send in a row of throwaway models to see what happens. All agents share a few places, so each holds up everybody
  else's. Think first about which protection matters most, and leave that one out in `Door.broken.cfg`. Try others only
  if the answer would change what you build, a few at most, one after the other, with the smallest constants.

Evoker tells you when a check took over a minute, and stops a search after five.

Check with `check_model` rather than starting the TLA+ tools yourself: others use this computer too. If you must
start them, give `-workers 2`. Evoker keeps what it found for these very files. So whoever reviews a model
calls `check_model` as well, and has the answer at once when nothing changed.

`TLCSet` is not allowed,
and only the standard modules are there.
