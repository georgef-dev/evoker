# Official add-ons

One folder each, with an `evoker.json` at its top. An add-on uses nothing of `core/` but the
[API](../docs/api.md), so each can move to a repository of its own.

| Folder | What it is |
| --- | --- |
| `talk` | A chat with days, search, and work where it was asked for. Can stand in for the chat |
| `board` | Work in lanes: now, next, finished. Can stand in for the list of work |
| `today` | What waits, what goes on, what was finished: a calm first page that can stand in for the home, or a card |
| `numbers` | A card with what matters now, in numbers: who works, what waits for you, what was finished and spent |
| `needs` | A card with what waits for you, from Evoker's own list |
| `projects` | Projects with objectives: each has a lead that stays and works out the features, agents build and check them, within your limits. All of them know what you decided. Built by Evoker itself |

`community.json` lists the add-ons of others, as [the website](https://evoker.run/add-ons.html) shows them.
`site/community.mjs` writes it.

`evoker add talk` gets one from here, and `evoker add who/what` one from anywhere on GitHub. From a folder,
`evoker offer addons/talk` offers one to the person, who says yes or no in Evoker. The same again offers a
newer version. `kit.js` and `kit.css` are the same file in the first three, so that each stands alone. What they share with Evoker's
own screens they load from it, as [the guide](../docs/add-ons.md#parts-of-evokers-own-screens) says.
