------------------------------- MODULE Money -------------------------------
\* What work may cost: `left`, `spent`, `settle` and `delegate` in src/store/work.rs, and `take` in
\* src/engine.rs. What an agent does is paid step by step, and Evoker hears of a step when it is over.
\* So a limit can be passed by the step that runs, and by no more: one for each agent at work.
\*
\* The rule: what is spent never goes above the limit by more than one step of each that was at work.
EXTENDS Naturals, FiniteSets

CONSTANTS
  Parts,        \* parts of one piece of work, all under its limit
  Limit,        \* of the whole
  Step,         \* the most one step costs
  AtOnce,       \* how many work at a time
  LooksFirst    \* a turn that has nothing left does not take a step

VARIABLES
  state,   \* of each part: "waiting", "working", "done", "asking"
  spent,   \* of all together
  most     \* `limit_cents` of the whole. A yes of the person that raises it is left out here

vars == <<state, spent, most>>

Init == state = [p \in Parts |-> "waiting"] /\ spent = 0 /\ most = Limit

Working == {p \in Parts : state[p] = "working"}

\* `begin`, and `take` before it starts the agent.
Begin(p) ==
  /\ state[p] = "waiting" /\ Cardinality(Working) < AtOnce
  /\ state' = [state EXCEPT ![p] = IF LooksFirst /\ spent >= most THEN "asking" ELSE "working"]
  /\ UNCHANGED <<spent, most>>

\* One step is over. `spent` counts it, and says whether there may be another.
Works(p, cost) ==
  /\ state[p] = "working"
  /\ spent' = spent + cost
  /\ state' = [state EXCEPT ![p] = IF spent' >= most THEN "asking" ELSE "working"]
  /\ UNCHANGED most

Ends(p) == state[p] = "working" /\ state' = [state EXCEPT ![p] = "done"] /\ UNCHANGED <<spent, most>>

\* Evoker ended. What a step cost that nobody heard of is lost, so it is not in here.
Crash ==
  /\ state' = [p \in Parts |-> IF state[p] = "working" THEN "waiting" ELSE state[p]]
  /\ UNCHANGED <<spent, most>>

Next ==
  \/ Crash
  \/ \E p \in Parts : Begin(p) \/ Ends(p) \/ \E cost \in 1..Step : Works(p, cost)

NeverMuchMore == spent <= most + AtOnce * Step
=============================================================================
