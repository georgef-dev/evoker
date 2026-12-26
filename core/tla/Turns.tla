------------------------------- MODULE Turns -------------------------------
\* Who works where, and what still runs: `due`, `begin`, `end`, `answer`, `stop` and `delegate` in
\* src/store/work.rs, and the engine around them. Its agent sees a little later that work was stopped.
\*
\* The rules: never two agents in one folder; whoever is stopped sets nothing new going; and what the
\* person answered is heard before the work is done.
EXTENDS Naturals

CONSTANTS
  Ids,          \* the work there can be. 1 is what the person starts
  FolderIsFree, \* `due` waits until the agent before has left the folder
  StopIsStop,   \* `delegate` refuses for work that was stopped
  HearsAnswers  \* `settle` looks for answers that came during the turn

VARIABLES
  state,    \* "none", "waiting", "working", "asking", "done", "stopped"
  home,     \* whose folder it has: its own, or that of the work it carries on
  partOf,   \* 0 is none
  runs,     \* the work whose agent is in its folder now, with `turns.ended_at` empty
  asked,    \* "no", "open", "answered": its question
  heard,    \* whether a turn began after the answer
  late      \* work that was set going by an agent whose own work was stopped before

vars == <<state, home, partOf, runs, asked, heard, late>>

Open == {"waiting", "working", "asking"}

Init ==
  /\ state = [i \in Ids |-> IF i = 1 THEN "waiting" ELSE "none"]
  /\ home = [i \in Ids |-> i] /\ partOf = [i \in Ids |-> 0]
  /\ runs = {} /\ late = {}
  /\ asked = [i \in Ids |-> "no"] /\ heard = [i \in Ids |-> FALSE]

New(i) == state[i] = "none" /\ \A j \in Ids : j < i => state[j] # "none"

\* `due` and `begin`, together in one lock.
Begin(i) ==
  /\ state[i] = "waiting"
  /\ \A j \in Ids : j < i /\ home[j] = home[i] => state[j] \notin Open
  /\ FolderIsFree => \A j \in runs : home[j] # home[i]
  /\ i \notin runs
  /\ state' = [state EXCEPT ![i] = "working"]
  /\ runs' = runs \cup {i}
  /\ heard' = [heard EXCEPT ![i] = asked[i] = "answered"]
  /\ UNCHANGED <<home, partOf, asked, late>>

\* The tool `ask`, once is enough here.
Ask(i) ==
  /\ i \in runs /\ asked[i] = "no" /\ (StopIsStop => state[i] \in Open)
  /\ asked' = [asked EXCEPT ![i] = "open"]
  /\ UNCHANGED <<state, home, partOf, runs, heard, late>>

\* `answer`, whenever the person likes, also while the agent still works.
Answer(i) ==
  /\ asked[i] = "open"
  /\ asked' = [asked EXCEPT ![i] = "answered"]
  /\ state' = [state EXCEPT ![i] = IF @ = "asking" THEN "waiting" ELSE @]
  /\ UNCHANGED <<home, partOf, runs, heard, late>>

\* The turn is over, and `settle` sees what comes of it.
End(i) ==
  /\ i \in runs
  /\ runs' = runs \ {i}
  /\ state' = [state EXCEPT ![i] =
       IF @ # "working" THEN @
       ELSE IF asked[i] = "open" THEN "asking"
       ELSE IF HearsAnswers /\ asked[i] = "answered" /\ ~heard[i] THEN "waiting"
       ELSE IF \E j \in Ids : partOf[j] = i /\ state[j] \in Open THEN "waiting"
       ELSE "done"]
  /\ UNCHANGED <<home, partOf, asked, heard, late>>

\* The person stops it. Its parts stop with it.
Below(i) == {i} \cup {j \in Ids : partOf[j] = i} \cup {j \in Ids : partOf[j] # 0 /\ partOf[partOf[j]] = i}
Stop(i) ==
  /\ state[i] \in Open
  /\ state' = [j \in Ids |-> IF j \in Below(i) /\ state[j] \in Open THEN "stopped" ELSE state[j]]
  /\ UNCHANGED <<home, partOf, runs, asked, heard, late>>

\* `delegate` from the work of an agent: a part.
Part(i, from) ==
  /\ New(i) /\ from \in runs /\ (StopIsStop => state[from] \in Open)
  /\ state' = [state EXCEPT ![i] = "waiting"]
  /\ partOf' = [partOf EXCEPT ![i] = from]
  /\ late' = IF state[from] = "stopped" THEN late \cup {i} ELSE late
  /\ UNCHANGED <<home, runs, asked, heard>>

\* `delegate` from the chat, to carry on something.
CarryOn(i, before) ==
  /\ New(i) /\ state[before] # "none" /\ partOf[before] = 0
  /\ state' = [state EXCEPT ![i] = "waiting"]
  /\ home' = [home EXCEPT ![i] = home[before]]
  /\ UNCHANGED <<partOf, runs, asked, heard, late>>

\* Evoker ends in any way, and with it what runs. `recover` lets it begin anew.
Crash ==
  /\ runs # {}
  /\ runs' = {}
  /\ state' = [i \in Ids |-> IF state[i] = "working" THEN "waiting" ELSE state[i]]
  /\ UNCHANGED <<home, partOf, asked, heard, late>>

Next ==
  \/ Crash
  \/ \E i \in Ids : Begin(i) \/ Ask(i) \/ Answer(i) \/ End(i) \/ Stop(i)
  \/ \E i, j \in Ids : Part(i, j) \/ CarryOn(i, j)

OneInAFolder == \A i, j \in runs : home[i] = home[j] => i = j
NothingAfterStop == late = {}
EveryAnswerIsHeard == \A i \in Ids : state[i] = "done" /\ asked[i] = "answered" => heard[i]
=============================================================================
