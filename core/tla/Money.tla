------------------------------- MODULE Money -------------------------------
\* What work may cost: `left`, `spent` and `settle` in src/store/work.rs, `reached`, `answered` and `choose` in
\* src/store/limits.rs, and `take` in src/engine.rs. What an agent does is paid step by step, and Evoker hears of a
\* step when it is over. So a limit can be passed by the step that runs, and by no more: one for each agent at work.
\*
\* The rules: what is spent never goes above the limit by more than one step of each that was at work. The person is
\* asked once for all that stands still, and nothing stands still for want of money without a question.
EXTENDS Naturals, FiniteSets

CONSTANTS
  Parts,        \* pieces of work that draw from one limit
  Limit,        \* of all together
  Raised,       \* what the person may set it to, on the page or in their answer
  Step,         \* the most one step costs
  AtOnce,       \* how many work at a time
  LooksFirst,   \* a turn that has nothing left does not take a step
  WakesAll      \* what the person answers lets all go on, and not only the one that asked

VARIABLES
  state,   \* of each part: "waiting", "working", "done", "asking", and "spent": it ended for money, which is not settled
  spent,   \* of all together
  most,    \* the limit now
  asked    \* the parts that have an open question

vars == <<state, spent, most, asked>>

Init == state = [p \in Parts |-> "waiting"] /\ spent = 0 /\ most = Limit /\ asked = {}

Working == {p \in Parts : state[p] = "working"}

\* `begin`, and `take` before it starts the agent.
Begin(p) ==
  /\ state[p] = "waiting" /\ Cardinality(Working) < AtOnce
  /\ state' = [state EXCEPT ![p] = IF LooksFirst /\ spent >= most THEN "spent" ELSE "working"]
  /\ UNCHANGED <<spent, most, asked>>

\* One step is over. `spent` counts it, and says whether there may be another.
Works(p, cost) ==
  /\ state[p] = "working"
  /\ spent' = spent + cost
  /\ state' = [state EXCEPT ![p] = IF spent' >= most THEN "spent" ELSE "working"]
  /\ UNCHANGED <<most, asked>>

\* `reached`. The person may have given more since the turn ended.
Settles(p) ==
  /\ state[p] = "spent"
  /\ IF spent < most
     THEN state' = [state EXCEPT ![p] = "waiting"] /\ UNCHANGED asked
     ELSE /\ state' = [state EXCEPT ![p] = "asking"]
          /\ asked' = IF asked = {} THEN {p} ELSE asked
  /\ UNCHANGED <<spent, most>>

Ends(p) == state[p] = "working" /\ state' = [state EXCEPT ![p] = "done"] /\ UNCHANGED <<spent, most, asked>>

\* `choose`, from an answer or a page: more than there was, and enough to go on.
Raises(to) ==
  /\ to > most /\ to > spent
  /\ most' = to
  /\ state' = [p \in Parts |-> IF state[p] = "asking" /\ (WakesAll \/ p \in asked) THEN "waiting" ELSE state[p]]
  /\ asked' = {}
  /\ UNCHANGED spent

\* Evoker ended. What a step cost that nobody heard of is lost, so it is not in here.
Crash ==
  /\ state' = [p \in Parts |-> IF state[p] \in {"working", "spent"} THEN "waiting" ELSE state[p]]
  /\ UNCHANGED <<spent, most, asked>>

Next ==
  \/ Crash
  \/ \E to \in Raised : Raises(to)
  \/ \E p \in Parts : Begin(p) \/ Settles(p) \/ Ends(p) \/ \E cost \in 1..Step : Works(p, cost)

NeverMuchMore == spent <= most + AtOnce * Step
AskedOnce == Cardinality(asked) <= 1
NoneForgotten == (\E p \in Parts : state[p] = "asking") => asked # {}
=============================================================================
