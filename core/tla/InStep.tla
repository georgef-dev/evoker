------------------------------- MODULE InStep -------------------------------
\* A repository that is here and elsewhere, such as on GitHub: `sync_locked`, `push_main` and `land` in
\* src/landing.rs. Others change it there at any time. Here every
\* change goes there right away. A version is the set of changes in it.
\*
\* The rule: a change that went in, here or there, is never lost.
EXTENDS Naturals, FiniteSets

CONSTANTS
  Changes,      \* all there ever are
  Alone,        \* whoever changes the repository here holds its lock until it is noted what is there
  Remembers     \* what was there last time (`refs/there/main`) tells whether something changed here

VARIABLES
  here,     \* the main version here
  there,    \* the one elsewhere
  noted,    \* `refs/there/main`: what is there, as far as is known here
  gone,     \* every change that ever went in
  doing,    \* what is under way here: "nothing", "fetched", "pushing", "pushed"
  before    \* what was noted before it fetched

vars == <<here, there, noted, gone, doing, before>>

Init == here = {} /\ there = {} /\ noted = {} /\ gone = {} /\ doing = "nothing" /\ before = {}

New == Changes \ gone

\* Work goes in here: `move_main` in `land`.
Land(c) ==
  /\ c \in New /\ (Alone => doing = "nothing")
  /\ here' = here \cup {c} /\ gone' = gone \cup {c}
  /\ UNCHANGED <<there, noted, doing, before>>

\* Somebody pushes there.
Elsewhere(c) ==
  /\ c \in New
  /\ there' = there \cup {c} /\ gone' = gone \cup {c}
  /\ UNCHANGED <<here, noted, doing, before>>

Fetch ==
  /\ doing = "nothing"
  /\ before' = noted /\ noted' = there /\ doing' = "fetched"
  /\ UNCHANGED <<here, there, gone>>

\* Nothing was changed here since: it is as it is there. Otherwise the two are put together.
TakeIn ==
  /\ doing = "fetched"
  /\ here' = IF Remembers /\ here # before THEN here \cup noted ELSE noted
  /\ doing' = "pushing"
  /\ UNCHANGED <<there, noted, gone, before>>

\* Elsewhere takes only what has all that is there. If not, it is tried again later.
Push ==
  /\ doing = "pushing"
  /\ IF there \subseteq here
     THEN there' = here /\ doing' = "pushed"
     ELSE doing' = "nothing" /\ UNCHANGED there
  /\ UNCHANGED <<here, noted, gone, before>>

\* `note_there` notes the main version as it is by then.
Note ==
  /\ doing = "pushed"
  /\ noted' = here /\ doing' = "nothing"
  /\ UNCHANGED <<here, there, gone, before>>

\* Evoker ends, between any two of these.
Crash == doing # "nothing" /\ doing' = "nothing" /\ UNCHANGED <<here, there, noted, gone, before>>

Next == Fetch \/ TakeIn \/ Push \/ Note \/ Crash \/ \E c \in Changes : Land(c) \/ Elsewhere(c)

NothingIsLost == gone \subseteq here \cup there
=============================================================================
