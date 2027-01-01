// Where the person is: all charts, one chart, the chart of a card, or the setup of a card.
const page = () => {
  const [, first = "", slot = "", place = "0"] = evoker.path.split("/");
  if (first === "setup") return setup(slot);
  if (first !== "view") return charts(first);
  let done = false;
  cards.watch((rows) => {
    if (done) return;
    done = true;
    // The chart that was pressed, with what it is set to. The card's title is its own when it holds only one.
    const { title, items } = cards.of(rows, slot);
    const item = items[Number(place)];
    charts(item?.chart, item && { ...item, title: items.length === 1 ? title : "" });
  }, (error) => document.body.append(make("p", "wrong", error.message)));
};
page();
