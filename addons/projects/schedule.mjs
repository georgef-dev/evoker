// When a schedule comes round next, in the time zone the person set it in.

const wall = (ms, zone) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  }).formatToParts(ms);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
};

// The moment at which clocks in the zone show this. `shown` is that reading, written as if it were UTC.
const moment = (shown, zone) => {
  let at = shown;
  for (let i = 0; i < 2; i++) at += shown - wall(at, zone);
  return at;
};

export function next({ every, time, day, zone }, after) {
  const [hour, minute] = (time || "09:00").split(":").map(Number);
  zone ||= "UTC";
  if (every === "hour") {
    for (let at = Math.floor(after / 60000) * 60000 + 60000; ; at += 60000)
      if (new Date(wall(at, zone)).getUTCMinutes() === minute) return at;
  }
  const today = new Date(wall(after, zone));
  for (let i = 0; i <= 62; i++) {
    const shown = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i, hour, minute));
    if (every === "week" && shown.getUTCDay() !== (day ?? 1)) continue;
    if (every === "month" && shown.getUTCDate() !== (day ?? 1)) continue;
    const at = moment(shown.getTime(), zone);
    if (at > after) return at;
  }
  throw new Error(`no next time for ${every} ${time} ${day}`);
}
