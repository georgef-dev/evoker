-------------------------------- MODULE Told --------------------------------
\* What an agent is told while it works: `tell_work`, `hears` and `end` in src/store, and the hook and the
\* tools that call `hears` between two steps. A turn can be cut off, by a power cut or a runtime that
\* breaks, and the agent may then have lost what it heard in it.
\*
\* The rule: work is done only when a turn that came to its end took in all it was told.
EXTENDS Naturals

CONSTANTS
  Words,          \* what there is to tell
  SettleLooks,    \* `settle` looks for words that nobody heard before it calls work done
  CutOffForgets   \* what a turn heard counts as unheard again when it is cut off

VARIABLES
  state,   \* "waiting", "working", "done", "stopped"
  told,    \* the words told so far
  heard,   \* those marked as heard, as the table has it
  mind     \* those the agent really has in mind

vars == <<state, told, heard, mind>>

Init == state = "waiting" /\ told = {} /\ heard = {} /\ mind = {}

\* Work that is done or stopped takes no more words: the one who tells is refused.
Tell(w) ==
  /\ w \notin told /\ state \in {"waiting", "working"}
  /\ told' = told \cup {w}
  /\ UNCHANGED <<state, heard, mind>>

\* The turn begins with all that nobody heard. An agent that begins anew gets all of it, which is no worse.
Begin ==
  /\ state = "waiting" /\ state' = "working"
  /\ mind' = mind \cup (told \ heard) /\ heard' = told
  /\ UNCHANGED told

\* Between two steps.
Hears ==
  /\ state = "working" /\ told # heard
  /\ mind' = mind \cup (told \ heard) /\ heard' = told
  /\ UNCHANGED <<state, told>>

\* In one lock, so that nothing is told between the look and the end.
Ends ==
  /\ state = "working"
  /\ state' = IF SettleLooks /\ told # heard THEN "waiting" ELSE "done"
  /\ UNCHANGED <<told, heard, mind>>

\* Any part of what it heard may be gone. Which words it heard in earlier turns is left out: all may be gone,
\* and all are told again, which is more than the code has to do.
CutOff ==
  /\ state = "working" /\ state' = "waiting"
  /\ \E left \in SUBSET mind : mind' = left
  /\ heard' = IF CutOffForgets THEN {} ELSE heard
  /\ UNCHANGED told

Stop == state \in {"waiting", "working"} /\ state' = "stopped" /\ UNCHANGED <<told, heard, mind>>

Next == Begin \/ Hears \/ Ends \/ CutOff \/ Stop \/ \E w \in Words : Tell(w)

DoneMeansHeard == state = "done" => told \subseteq mind
=============================================================================
