# Official add-ons

One folder each, with an `evoker.json` at its top. An add-on uses nothing of `core/` but the
[API](../docs/api.md), so each can move to a repository of its own.

| Folder | What it is |
| --- | --- |
| `talk` | A chat with days, search, and work where it was asked for. Can stand in for the chat |
| `board` | Work in lanes: now, next, finished. Can stand in for the list of work |
| `today` | A calm first page: what waits, what goes on, what was finished. Can stand in for the home |
| `projects` | Projects with objectives: a lead works out the features, agents build them, within your limits. Built by Evoker itself |

`evoker offer addons/talk` offers one to the person, who says yes or no in Evoker. The same again offers a
newer version. `kit.js` and `kit.css` are the same file in the first three, so that each stands alone.
