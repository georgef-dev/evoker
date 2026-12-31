// Copies of everything Evoker keeps, and the way back to one.
import { useEffect, useRef, useState } from "preact/hooks";
import { addBackup, type Backup, backups, type Me, own } from "./api";
import { Group, Row, useKeep } from "./fields";
import { Do } from "./parts";

const why: Record<Backup["why"], string> = {
  asked: "You made it",
  file: "From a file",
  time: "Made on time",
  update: "Before an update of Evoker",
  addOn: "Before an add-on was let in",
  goingBack: "Before you went back",
};
export const size = (bytes: number) => (bytes < 1e6 ? "less than 1 MB" : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
const time = (at: number) => new Date(at * 1000).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const FEW = 5;
/** What can be chosen, and what is set now when that is something else. */
const choices = (now: unknown, all: [string, string][], words: (now: unknown) => string = String) =>
  (all.some(([value]) => value === String(now)) ? all : [[String(now), words(now)] as const, ...all]).map(([value, words]) => <option key={value} value={value}>{words}</option>);

export function Backups({ me, renew }: { me: Me; renew: () => Promise<void> }) {
  const [there, setThere] = useState<Awaited<ReturnType<typeof backups>>>();
  const [more, setMore] = useState(false);
  const [at, setAt] = useState<{ id: string; what: "back" | "remove" }>();
  const [said, keep] = useKeep();
  const file = useRef<HTMLInputElement>(null);
  const read = () => backups().then(setThere);
  // What was made meanwhile, by an add-on that was let in or by time, shows as well.
  useEffect(() => void read().catch(() => undefined), [me]);
  const put = (name: string, value: string) => void keep(own({ do: "set", name, value }).then(renew));
  const all = there?.all ?? [];
  return (
    <Group title="Backups" about="All of Evoker as it was at one time: the chat, all work, what you made, add-ons and what they store, and these settings.">
      {there?.failed && <div class="item"><p class="wrong">The last one was not made: {there.failed}</p></div>}
      <Row title="Make one by itself">
        <select aria-label="Make a backup by itself" value={String(me.settings["backup.hours"])} onChange={(event) => put("backup.hours", event.currentTarget.value)}>
          {[["6", "Every 6 hours"], ["12", "Every 12 hours"], ["24", "Every day"], ["168", "Every week"], ["0", "Never"]].map(([hours, words]) => <option key={hours} value={hours}>{words}</option>)}
        </select>
      </Row>
      <Row title="Keep the newest" about="Older ones go when the next is made. Those you made or added yourself stay until you remove them.">
        <select aria-label="How many of the newest to keep" value={String(me.settings["backup.newest"])} onChange={(event) => put("backup.newest", event.currentTarget.value)}>
          {choices(me.settings["backup.newest"], [["5", "5"], ["10", "10"], ["20", "20"], ["50", "50"]])}
        </select>
      </Row>
      <Row title="And one of each week" about="So you can go back further than the newest.">
        <select aria-label="How long to keep one of each week" value={String(me.settings["backup.weeks"])} onChange={(event) => put("backup.weeks", event.currentTarget.value)}>
          {choices(me.settings["backup.weeks"], [["0", "No"], ["5", "For 5 weeks"], ["13", "For 3 months"], ["52", "For a year"]], (weeks) => `For ${weeks} weeks`)}
        </select>
      </Row>
      <Row title="Before an add-on is let in" about="When you install one, update it or switch it on.">
        <label class="switch"><input type="checkbox" role="switch" aria-label="Before an add-on is let in" checked={me.settings["backup.addOns"] !== 0}
          onChange={(event) => put("backup.addOns", event.currentTarget.checked ? "1" : "0")} /><span /></label>
      </Row>
      <p class="said-line">{said}</p>
      {(more ? all : all.slice(0, FEW)).map((one) => (
        <div class="backup" key={one.id}>
          <Row title={time(one.at)} about={`${why[one.why]} · ${size(one.bytes)}`}>
            <button type="button" class="button" onClick={() => setAt({ id: one.id, what: "back" })}>Go back to it</button>
          </Row>
          <p class="backup-more">
            <a class="text-control" href={`/backups/${one.id}`} download>Download</a>
            <button type="button" class="text-control" onClick={() => setAt({ id: one.id, what: "remove" })}>Remove</button>
          </p>
          {at?.id === one.id && (
            <div class="need-box">
              {at.what === "back" ? <>
                <p>Everything becomes as it was on {time(one.at)}. What came after goes away, and agents that work now are stopped.</p>
                <p class="meta">How it is now is kept as a backup first, so you can come back.</p>
              </> : <p>Remove this backup? It cannot be brought back.</p>}
              <div class="buttons">
                {at.what === "back"
                  ? <Do solid what={() => own({ do: "goBack", id: one.id }).then(() => location.reload())}>Go back</Do>
                  : <Do solid what={() => own({ do: "removeBackup", id: one.id }).then(() => { setAt(undefined); return read(); })}>Remove it</Do>}
                <button type="button" class="button" onClick={() => setAt(undefined)}>Leave it</button>
              </div>
            </div>
          )}
        </div>
      ))}
      {!more && all.length > FEW && <div class="item"><button type="button" class="text-control" onClick={() => setMore(true)}>Show all {all.length}</button></div>}
      <div class="item tall">
        {!!all.length && <p>{all.length === 1 ? "It takes" : "Together they take"} {size(there!.room)}.</p>}
        <div class="item-end">
          <Do what={() => own({ do: "makeBackup" }).then(read)}>Make one now</Do>
          <Do what={async () => {
            const chosen = await new Promise<File | undefined>((done) => {
              const input = file.current!;
              input.value = "";
              input.onchange = () => done(input.files?.[0]);
              input.oncancel = () => done(undefined);
              input.click();
            });
            if (chosen) await addBackup(chosen).then(read);
          }}>Add one from a file</Do>
          <input ref={file} type="file" accept=".gz,.tgz,application/gzip" hidden aria-label="A backup as a file" />
        </div>
        <p class="meta">They are on the same disk as Evoker. Download one now and then to keep it elsewhere. It holds your keys, so keep it safe.</p>
      </div>
    </Group>
  );
}
