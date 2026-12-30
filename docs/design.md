# Making a screen people like

For whatever you build that a person looks at: an app, a page, a report. It is a way to work, not a look. An add-on
for Evoker has a look already, which the guide without `about` describes.

What the person asked for or approved comes first, then what the repository says about its design (`DESIGN.md`, its tokens, the
screens it has), and only then this. A small change to a screen that is there needs only "Keep what is there" and
"Look at it".

## Before you write code

Decide these, in a line each. Do not ask the person about them, unless the answer changes what is built.

1. **Who uses it, where, and what for.** One thing they come to do. It gets the strongest place on the screen.
2. **Its character,** in words that rule something out: "calm and exact, like a good ledger", not "clean and modern".
3. **What is seen first, second and third.** Size, contrast, place and space make that so.
4. **One thing to remember it by,** taken from what it is about: its main object, its state, what changes. It says
   something true. Everything else is quiet.

If you are asked for ways it could look, make each a different idea, not another colour of the same one, with the
person's real content, wide and on a phone, and say which you would take. If you were given a mock, build that one, and compare the two at the same size when you are done.

## Keep what is there

- Before you change a screen, list what a person can do on it: also shortcuts, what they can arrange, and what they
  can answer in place. All of it still works after, unless they asked for it to go.
- What they saved, such as settings and layouts, stays valid.
- Use the parts and tokens the product has. Add to them before you make a second kind of the same thing.

## A system first

- Name colours by what they do: page, surface, raised, text, soft text, line, accent, attention, danger, done. Both
  light and dark, unless the product is one of them on purpose. Text has a contrast of 4.5 to 1, large text 3 to 1.
- Strong colour is for the one main action, what is chosen, and how things stand. One colour means "you are needed",
  and it is gone when nobody is.
- One family of type, with few sizes that are clearly apart. Text to read is 16 px or more, and so is every field, or
  an iPhone zooms in on it. Numbers that are compared have the same width and stand in line.
- One scale of space, one of corners, one kind of icon. Space groups things before lines do, and lines before boxes.
  No boxes in boxes.
- Every part has all its states: pointed at, focused, pressed, off, loading, empty, wrong, and too long.

## What it says

- Words of the person's task, not of the database. Short. A button says what it does: "Send the invoice", not "Submit".
- An error says what happened and what to do now. An empty screen says what will be here, and has the first step.
- Show only what is known. "2 of 5" is counted. If the whole is not known, show no percentage. Headline, picture and
  list come from the same facts, and never disagree, not while loading either.
- What a picture or a colour says is also there in words.
- Try it with names, sums and dates as they really are: none, one, many, a very long one, one that went wrong. Never
  show made-up things as if they were real, in what you hand in.

## Movement

- It explains what changed or where something went. 150 to 250 ms is enough. Nothing moves away from under a finger.
- Without movement for who asked their device for that (`prefers-reduced-motion`).

## On a phone

- It is a screen of its own, not the wide one made narrow. Put things in another order, fold what matters less, and
  turn a wide table into a list.
- Whatever is pressed is 44 px or more, and works without pointing at it first. Nothing scrolls sideways.
- What stays in place never covers what scrolls. Let the middle scroll between a top and a foot, rather than float
  them over the page, and mind the room a phone keeps for itself (`100dvh`, `env(safe-area-inset-bottom)`).

## What gives a machine away

Leave these out unless the character you chose asks for them:

- a purple gradient, glass, glowing shapes; a large slogan over three cards with an icon each
- a row of equal tiles with numbers nobody asked for; charts for show
- everything in a card, every label in capitals, every corner round, a shadow under everything
- emoji for icons; a second accent colour; words like "seamless" and "powerful"

If a screen looks weak, change order, size, space and contrast. Do not add decoration.

## Look at it

You are not done until you saw it. If the repository says how it starts, the tool `open_app` gives its address.

1. Take pictures with a browser at 1440, 820 and 390 px wide, light and dark, with real content and with none. **Open
   the pictures and look at them.** If there is no browser where you work, say so in what you did not check.
2. Use it as the person will: press, type, go back, load it again, use only the keyboard. A picture does not show that
   something works.
3. Name the three worst things you see, and mend them. Look for: what draws the eye without a reason, edges that
   almost line up, text that is cut off, two things of equal weight side by side, and room that is only left over.
4. Look again. Stop when what matters is seen first and the rest is a matter of taste.

Attach the pictures of a new or changed screen with `attach`, wide and phone, so that the person sees them without
opening it. A mock in HTML is one file with all of it inside, so that it opens with one press, also on a
phone: attach it and give its link. Say with `prove` at which sizes you looked, and what you did not try.

## For whoever comes next

With the first screen of a product, write `DESIGN.md` at the top of its repository, in half a page: its character,
the thing to remember it by, where the tokens and parts are, and what the person said they like or do not. When they
say more, add it. It rules over this guide.
