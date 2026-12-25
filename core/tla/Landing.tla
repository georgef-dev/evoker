------------------------------ MODULE Landing ------------------------------
\* How a change gets in, as src/store/held.rs and src/landing.rs do it: its agent submits versions
\* on a line of its own, reviews look at one of them, and it is taken in or sent back. Whoever set
\* the rule can send it back at any time, also while a review runs.
\*
\* The rule: what goes in was let pass by a review, as it is.
EXTENDS Naturals

CONSTANTS
  MaxVersion,   \* where the search stops
  CountsRounds, \* a review counts only for the round it was started in
  PinsVersion   \* the version that is reviewed goes in, and not the newest one by then

VARIABLES
  state,        \* of the work: "working", "review", "land", "done"
  version,      \* the newest one submitted
  round,        \* `rounds`
  reviews,      \* what runs or ended: the version it saw, its round, and what came out
  passed,       \* the versions a review let pass
  in,           \* what went in. 0 is nothing yet
  tip,          \* `tip`: the version that is looked at
  seen,         \* what `step` read of the reviews and has not acted on yet, and in which round
  taking        \* the version `land` is taking in. 0 is none

vars == <<state, version, round, reviews, passed, in, tip, seen, taking>>

Nothing == [result |-> "nothing", round |-> 0]

Init ==
  /\ state = "working" /\ version = 0 /\ round = 0
  /\ reviews = {} /\ passed = {} /\ in = 0 /\ tip = 0
  /\ seen = Nothing /\ taking = 0

\* The tool `submit`. Only a turn of its agent can.
Submit ==
  /\ state = "working" /\ version < MaxVersion
  /\ version' = version + 1
  /\ UNCHANGED <<state, round, reviews, passed, in, tip, seen, taking>>

\* The agent's turn ends, and `Store::review` starts a review of the newest version.
Finish ==
  /\ state = "working" /\ version > 0
  /\ state' = "review" /\ tip' = version
  /\ reviews' = reviews \cup {[of |-> version, round |-> round, result |-> "open"]}
  /\ UNCHANGED <<version, round, passed, in, seen, taking>>

\* The tool `judge`. A review that was started long ago may do it late.
Judge(r, result) ==
  /\ r.result = "open"
  /\ reviews' = (reviews \ {r}) \cup {[r EXCEPT !.result = result]}
  /\ passed' = IF result = "yes" THEN passed \cup {r.of} ELSE passed
  /\ UNCHANGED <<state, version, round, in, tip, seen, taking>>

\* `step` in landing.rs reads the reviews, and lets go of the store before it acts.
Counts(r) == r.result # "open" /\ (CountsRounds => r.round = round)
Read ==
  /\ state = "review" /\ seen = Nothing
  /\ \E r \in reviews : Counts(r) /\ seen' = [result |-> r.result, round |-> round]
  /\ UNCHANGED <<state, version, round, reviews, passed, in, tip, taking>>

\* `Store::passed` and `Store::send_back`.
Act ==
  /\ seen # Nothing
  /\ seen' = Nothing
  /\ IF state = "review" /\ (CountsRounds => seen.round = round)
     THEN IF seen.result = "yes"
          THEN state' = "land" /\ UNCHANGED round
          ELSE state' = "working" /\ round' = round + 1
     ELSE UNCHANGED <<state, round>>
  /\ UNCHANGED <<version, reviews, passed, in, tip, taking>>

\* The mutation `sendBack`.
SendBack ==
  /\ state \in {"review", "land"} /\ round < MaxVersion
  /\ state' = "working" /\ round' = round + 1
  /\ UNCHANGED <<version, reviews, passed, in, tip, seen, taking>>

\* `land` takes a while, and the work may be sent back meanwhile.
Begin ==
  /\ state = "land" /\ taking = 0
  /\ taking' = tip
  /\ UNCHANGED <<state, version, round, reviews, passed, in, tip, seen>>

End ==
  /\ taking # 0
  /\ taking' = 0
  /\ in' = IF PinsVersion THEN taking ELSE version
  /\ state' = IF state = "land" THEN "done" ELSE state
  /\ UNCHANGED <<version, round, reviews, passed, tip, seen>>

Next ==
  \/ Submit \/ Finish \/ Read \/ Act \/ SendBack \/ Begin \/ End
  \/ \E r \in reviews, result \in {"yes", "no"} : Judge(r, result)

OnlyWhatPassed == in = 0 \/ in \in passed
Bounded == round <= MaxVersion
=============================================================================
