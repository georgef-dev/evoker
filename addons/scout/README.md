# Scout

An add-on for [Evoker](https://github.com/georgef-dev/evoker) that shows the main steps of what agents are working on:
which are done, which one is being done now, and which are left.

## Which work shows steps

| Work | What it shows |
| --- | --- |
| Started by the lead with `scout_start` | The steps its agent handed in, as the agent moves them on. The home shows them too, on the line of this work |
| An objective of the add-on Projects | Its features, in the order the lead planned them. One is done when its work is |
| All other work | What is known: time, cost, parts, reviews, checks, files. It says that there are no steps |

Evoker gives the abilities of an add-on only to the lead in the chat and to work which that add-on started. So the agents
of other work have no way to tell their steps. Nothing is guessed: what no agent said, and no record shows, is not shown.

To have every new piece of work show its steps, put this in Evoker under Settings, "What your agents should always know":

> Lead: when I ask for something in the chat, start it with scout_start, so that I can follow its steps.

## `scout_start` beside Evoker's own `start_work`

- The answer comes into the chat and to your devices, as with `start_work`.
- It cannot pass on files the person gave. For that the lead uses `start_work`.
- Work can only be carried on by what started it: `scout_start` for its own, `start_work` for the rest.
- `tell_work` does not reach it. `scout_tell` does.

## What is where

- `steps.mjs`: the rules for steps. `program.mjs`: the abilities, and telling the chat how work ended.
- `plans.js`: what is known of each piece of work, for the pages. `ui.js` and `markdown.js` come from Projects.
- To call it something else, change `title` in `evoker.json` and `TITLE` in `plans.js`. Leave `name` as it is: Evoker
  knows the add-on by it, and with another name it would be a second add-on without what is stored. The tools, such as
  `scout_start`, have it in front.

## Trying it

```sh
node try/check.mjs                                            # the rules, and the program in a throwaway Evoker
node try/scene.mjs pictures/                                  # the screens, with made-up work, without Projects
PROJECTS=/path/to/projects node try/scene.mjs pictures/ 8181  # and with it
```
