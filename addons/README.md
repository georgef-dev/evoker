# Official add-ons

One folder each, with an `evoker.json` at its top. An add-on uses nothing of `core/` but the
[API](../docs/api.md), so each can move to a repository of its own.

| Folder | What it is |
| --- | --- |
| `talk` | A chat with days, search, and work where it was asked for. Can stand in for the chat |
| `board` | All work in lanes: now, next, finished |
| `today` | A card with what was finished, and a calm first page that can stand in for the home |
| `numbers` | Pulse: charts of money, time, reviews and waiting, on as many cards as the person likes. Was called In numbers |
| `scout` | The main steps of work the lead starts through it, as its agent tells them |
| `looseends` | What finished reports leave open, in one list by project. An agent reads them, within a limit for each day |
| `projects` | Projects with objectives: each has a lead that stays and works out the features, agents build and check them, within your limits. All of them know what you decided. Built by Evoker itself |

`community.json` lists the add-ons of others, as [the website](https://evoker.run/add-ons.html) shows them.
`site/community.mjs` writes it.

`evoker add talk` gets one from here, and `evoker add who/what` one from anywhere on GitHub. From a folder,
`evoker offer addons/talk` offers one to the person, who says yes or no in Evoker. The same again offers a
newer version. `kit.js` and `kit.css` are the same file in `talk`, `board` and `today`, so that each stands alone. What they share with Evoker's
own screens they load from it, as [the guide](../docs/add-ons.md#parts-of-evokers-own-screens) says.
