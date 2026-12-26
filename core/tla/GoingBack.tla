------------------------------ MODULE GoingBack ------------------------------
\* Going back to a backup, when the power may go off at any moment: `restore`, `swap`, `undo` and
\* `after_a_crash` in src/backup.rs. Files are moved one at a time.
\*
\* The rule: when Evoker opens its database, everything is from before, or everything is from the backup.
EXTENDS Naturals, Sequences

CONSTANTS
  Notes,       \* a note says that it is under way, and is acted on when Evoker begins
  BesideFirst  \* `swap` moves what SQLite keeps beside the database before the database itself

Files == {"repositories", "db", "wal"}
Order == IF BesideFirst THEN <<"repositories", "wal", "db">> ELSE <<"repositories", "db", "wal">>

VARIABLES
  data, new, old,  \* what is in each folder: "before", "backup" or "none"
  note,            \* the file `going-back`
  todo,            \* the moves that are left of `swap` or of `undo`
  doing,           \* "ready", "swap", "off", "undo", "open"
  had              \* what was beside the database before, which may hold the newest of it

vars == <<data, new, old, note, todo, doing, had>>

\* Beside the old database there may still be something. The backup never has it.
Init ==
  /\ \E wal \in {"none", "before"} : data = [f \in Files |-> IF f = "wal" THEN wal ELSE "before"]
  /\ new = [f \in Files |-> IF f = "wal" THEN "none" ELSE "backup"]
  /\ old = [f \in Files |-> "none"]
  /\ note = FALSE /\ todo = <<>> /\ doing = "ready" /\ had = data["wal"]

Both(f) == << <<f, "out">>, <<f, "in">> >>
Swap ==
  /\ doing = "ready"
  /\ note' = Notes /\ doing' = "swap"
  /\ todo' = Both(Order[1]) \o Both(Order[2]) \o Both(Order[3])
  /\ UNCHANGED <<data, new, old>>

\* One move of `swap`: out of the way, or into place. What is not there is left out.
Move ==
  /\ doing = "swap" /\ todo # <<>>
  /\ LET f == Head(todo)[1] IN
       IF Head(todo)[2] = "out"
       THEN /\ old' = [old EXCEPT ![f] = IF data[f] = "none" THEN @ ELSE data[f]]
            /\ data' = [data EXCEPT ![f] = "none"] /\ UNCHANGED new
       ELSE /\ data' = [data EXCEPT ![f] = IF new[f] = "none" THEN @ ELSE new[f]]
            /\ new' = [new EXCEPT ![f] = "none"] /\ UNCHANGED old
  /\ todo' = Tail(todo) /\ UNCHANGED <<note, doing>>

\* The new database is opened, writes beside itself, and then the note goes.
Write ==
  /\ doing = "swap" /\ todo = <<>> /\ note = Notes /\ data["wal"] = "none"
  /\ data' = [data EXCEPT !["wal"] = "backup"]
  /\ UNCHANGED <<new, old, note, todo, doing>>
Done ==
  /\ doing = "swap" /\ todo = <<>>
  /\ note' = FALSE /\ doing' = "open" /\ UNCHANGED <<data, new, old, todo>>

Crash == doing \in {"swap", "undo"} /\ doing' = "off" /\ todo' = <<>> /\ UNCHANGED <<data, new, old, note>>

\* What `undo` plans, from what it finds.
Back(f) == IF old[f] = "none" THEN <<>> ELSE << <<f, "away">>, <<f, "back">> >>
Start ==
  /\ doing = "off"
  /\ IF note
     THEN /\ doing' = "undo"
          /\ todo' = (IF old["db"] # "none" THEN << <<"wal", "away">> >> ELSE <<>>)
                     \o Back("db") \o Back("wal") \o Back("repositories")
     ELSE doing' = "open" /\ UNCHANGED todo
  /\ UNCHANGED <<data, new, old, note>>

Undo ==
  /\ doing = "undo" /\ todo # <<>>
  /\ LET f == Head(todo)[1] IN
       IF Head(todo)[2] = "away"
       THEN data' = [data EXCEPT ![f] = "none"] /\ UNCHANGED old
       ELSE data' = [data EXCEPT ![f] = old[f]] /\ old' = [old EXCEPT ![f] = "none"]
  /\ todo' = Tail(todo) /\ UNCHANGED <<new, note, doing>>
Undone ==
  /\ doing = "undo" /\ todo = <<>>
  /\ note' = FALSE /\ doing' = "open" /\ UNCHANGED <<data, new, old, todo>>

Next == (Swap \/ Move \/ Write \/ Done \/ Crash \/ Start \/ Undo \/ Undone) /\ UNCHANGED had

\* The database is there, and nothing of the other one is beside it. What was beside the old one is not lost.
AllOrNothing ==
  doing = "open" =>
    /\ data["db"] # "none" /\ data["repositories"] = data["db"]
    /\ data["wal"] \in {"none", data["db"]}
    /\ data["db"] = "before" => data["wal"] = had
=============================================================================
