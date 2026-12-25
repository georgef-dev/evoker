# Contributing

Thank you for wanting to. The easiest way in is an **add-on**: it lives in a repository of your own and needs nothing
from us. Start with [your first one](https://evoker.run/api/first-add-on.html), then
[put it on the list](https://evoker.run/add-ons.html#yours) for others to find.

For a change to Evoker itself:

- **Say it first.** Open an issue before anything large. The core stays small: what an add-on can do, an add-on does.
- **Set up** with `nix develop`. It has everything, and a hook that keeps secrets out of commits.
- **Before you send it,** in `core/`: `cargo fmt`, `cargo clippy --all-targets` and `cargo test`.
- **Screens** follow [Designing a page](docs/add-ons.md#designing-a-page). Show how it looks, on a phone too.
- **What a person notices** goes under "Next" in [CHANGELOG.md](CHANGELOG.md), a fix under its "Fixes".
- **Words** are plain and short, in the screens and in the code.
- **The API** is described in full on the website: `cd site && node build.mjs --schema ../core/target/release/evoker`
  stops when something is missing.
- **What always holds** ([docs/core.md](docs/core.md#what-always-holds)) is not up for a trade. A change near it needs a
  test that breaks without it.

Changes written with agents are welcome. You answer for them, so read them first.
