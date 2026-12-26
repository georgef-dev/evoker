# Opening what was built

A person opens what is in a repository with one press, and tries a change before it goes in. Evoker starts it
in the sandbox, shows it, and ends it a while after nobody looks. It is for a look, not for keeping something
running for others.

## Say how it starts

Put `evoker.run.json` at the top of the repository:

```json
{
  "prepare": "npm ci && npm run build",
  "start": "npm start"
}
```

| Name | What it is |
| --- | --- |
| `start` | The command that starts it |
| `folder` | Instead of `start`, for something that is only pages: the folder they are in, such as `dist` |
| `prepare` | What to run first, whenever the version is another one. Leave it out if there is nothing |
| `uses` | What it needs of the person's. There is only `["claude"]`, their sign-in to Claude Code. They are asked before it gets it |

Without the file, Evoker takes `npm start` where a `package.json` has it, and a lone `index.html` as pages.

## What it must do

- Listen at the port in `PORT`, on `127.0.0.1`. It gets another one each time.
- Answer within 90 seconds of `start`. What takes longer belongs in `prepare`.
- Run in the foreground, and end when it is ended.
- Keep its data in its own folder, in files that git ignores. They stay from one version to the next. A change
  that is tried gets a copy of them, so what is done there touches nothing the person has.
- Work with an empty folder of data: make what is missing.

## What is different from the internet

- Only who is signed in to Evoker gets to it. The app does not see that sign-in, and has its own as always.
- To the app, everybody comes from this computer: its address is `localhost` with its port, whatever name Evoker has
  outside. So it may turn away other names, but a link to itself in full would be wrong for a phone.
- It is in a frame on Evoker's page, or in a tab of its own. Evoker takes away the rules against frames.
- Its address has another port for each app. Never write an address down in the app: use paths, such as `/basket`.

## Try it yourself

In a sandbox of Evoker, the tool `open_app` starts it as the person would and says where it is. Look at it with a
browser, on a wide screen and on a phone's. If it does not start, the tool says why and what it said last.
