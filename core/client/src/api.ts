// How the screens reach Evoker: the API everyone uses, and `own` for what only a person may do.
import { useEffect, useState } from "preact/hooks";

const headers = { "content-type": "application/json", "x-evoker": "1" };

export class SignedOut extends Error {}

export async function post(path: string, body: unknown, more?: RequestInit): Promise<Response> {
  const answer = await fetch(path, { method: "POST", headers, body: JSON.stringify(body), ...more });
  if (answer.status === 401) throw new SignedOut("Sign in first");
  return answer;
}

export async function ask<T>(query: string, variables?: object): Promise<T> {
  const answer = await post("/graphql", { query, variables });
  const { data, errors } = await answer.json();
  if (errors?.length && !data) throw new Error(errors[0].message);
  return data;
}

/** Asks in the name of an add-on, with no more than it may. */
export async function askAs(addOn: string, query: string, variables?: object, place?: string): Promise<unknown> {
  const answer = await post("/graphql", { query, variables }, { headers: { ...headers, "x-evoker-add-on": addOn, ...(place && { "x-evoker-place": place }) } });
  const { data, errors, error } = await answer.json();
  if (errors?.length || error) throw new Error(errors?.[0].message ?? error);
  // Whoever else shows this sees it at once.
  if (/^\s*mutation/.test(query)) changed();
  return data;
}

/** Does something only a signed-in person may. */
export async function own(what: { do: string } & Record<string, unknown>): Promise<void> {
  const answer = await post("/own", what);
  if (!answer.ok) throw new Error((await answer.json().catch(() => ({}))).error ?? "That did not work");
}

const listeners = new Set<() => void>();
export function onChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
let soon: number | undefined;
/** Everything on the screen is read again. */
export function changed() {
  clearTimeout(soon);
  soon = window.setTimeout(() => listeners.forEach((listener) => listener()), 80);
}

/** Listens for as long as the page is open, and starts again when the line breaks. */
export async function listen(onLine: (there: boolean) => void) {
  for (;;) {
    try {
      const answer = await post("/graphql", { query: "subscription { events { id } }" }, {
        headers: { ...headers, accept: "text/event-stream" },
      });
      onLine(true);
      changed();
      const reader = answer.body!.getReader();
      const text = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (text.decode(value, { stream: true }).includes("event:")) changed();
      }
    } catch (error) {
      if (error instanceof SignedOut) return;
    }
    onLine(false);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

/** What a query answers, kept as it is now. */
export function useAsk<T>(query: string): T | undefined {
  const [data, setData] = useState<T>();
  useEffect(() => {
    let here = true;
    const read = () => void ask<T>(query).then((next) => here && setData(next), () => undefined);
    read();
    listeners.add(read);
    return () => {
      here = false;
      listeners.delete(read);
    };
  }, [query]);
  return data;
}

export interface AddOn {
  name: string; title: string; on: boolean; why: string | null; base: string; wants: string[];
  startsWork: boolean; dayCents: number | null; spentDayCents: number;
  keys: { name: string; title: string; site: string; help: string; given: boolean }[];
  cards: { name: string; title: string; page: string; size: [number, number] | null; replaces?: string; many: boolean; was?: string[] }[];
  pages: { path: string; title: string; page: string; replaces?: string; thread?: string }[];
}
interface Window { used: number; until: number }
export interface Me {
  /** What keeps new work from starting: a full disk, what was spent in a day, or what is left of the account. */
  waits: "disk" | "day" | "allowance" | null;
  /** The room on the computer, in bytes. */
  disk: { free: number; all: number } | null;
  /** The account whose limit keeps every agent from going on, and until when. */
  paused: { by: string; until: number } | null;
  settings: Record<string, number | string | null>;
  appsMay: Record<string, boolean>;
  spent: { day: number; week: number };
  devices: { id: string; name: string | null; seenAt: number | null; here: boolean; kinds: string[] | null }[];
  /** What of an add-on stands in for screens of the core. */
  /** Whether formal checks are put off. */
  modelsLater: boolean;
  screens: Record<string, string>;
  /** How the person can sign in, beside a link. */
  ways: { person: number; password: boolean; passkeys: { id: string; title: string; origin: string; madeAt: number }[] } | null;
  pushKey: string;
  github: "token" | "computer" | null;
  /** A newer version than this one, and whether Evoker can get it by itself. */
  newer: string | null; updates: boolean;
  version: string; addOns: AddOn[]; name: string; theme: string;
  /** The cards of the first screen, and of each page the person made, for each kind of device. */
  canvases: Record<string, Record<string, unknown>>;
  pages: { id: string; title: string }[];
  /** The order of the pages, as `page:…` and `add-on:…`. */
  menu: string[] }
export interface Connector {
  id: number; name: string; runtime: string; service: string | null; url: string | null; token: boolean;
  problem: string | null; efforts: string[]; allowance: { hours: Window | null; week: Window | null } | null;
}
export interface Connectors { all: Connector[]; services: { name: string; title: string }[] }
/** What offers models, kept as it is now. */
export function useConnectors(): Connectors | undefined {
  const [data, setData] = useState<Connectors>();
  useEffect(() => {
    let here = true;
    const read = () => void fetch("/connectors", { headers }).then(async (answer) => {
      const next = await answer.json();
      if (here && answer.ok) setData(next);
    }, () => undefined);
    read();
    listeners.add(read);
    return () => {
      here = false;
      listeners.delete(read);
    };
  }, []);
  return data;
}
export async function me(): Promise<Me> {
  const answer = await fetch("/me", { headers });
  if (answer.status === 401) throw new SignedOut("Sign in first");
  const read: Me = await answer.json();
  // Evoker began again as another version: these screens are of the old one.
  if (version && version !== read.version) location.reload();
  version = read.version;
  return read;
}
let version: string | undefined;

/** Keeps a file for the next message, and gives its id. */
export async function addFile(file: File, name: string): Promise<string> {
  const answer = await fetch(`/files?name=${encodeURIComponent(name)}`, { method: "POST", headers: { ...headers, "content-type": "application/octet-stream" }, body: file });
  const made = await answer.json().catch(() => ({}));
  if (!answer.ok) throw new Error(made.error ?? "It was not sent");
  return made.id;
}

export interface Backup { id: string; at: number; why: "asked" | "file" | "time" | "update" | "addOn" | "goingBack"; bytes: number }
export async function backups(): Promise<{ all: Backup[]; failed: string | null; room: number }> {
  const answer = await fetch("/backups", { headers });
  if (!answer.ok) throw new Error("That did not work");
  return answer.json();
}
export async function addBackup(file: File) {
  const answer = await fetch("/backups", { method: "POST", headers: { ...headers, "content-type": "application/gzip" }, body: file });
  if (!answer.ok) throw new Error((await answer.json().catch(() => ({}))).error ?? "That did not work");
}

/** A link that signs another device in, once. */
export async function invite(): Promise<{ link: string; picture: string }> {
  const answer = await post("/invite", {});
  const made = await answer.json();
  if (!answer.ok) throw new Error(made.error);
  return made;
}
