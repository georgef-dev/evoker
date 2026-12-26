// All text from people and agents goes through here. It is parsed into tokens, and the tokens
// become elements. Nothing is ever turned into an HTML string, so raw HTML shows as text.
import { marked, type Token, type Tokens } from "marked";
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";

/** The address, if it may be linked to: a full `http`, `https` or `mailto` one. */
export function safeUrl(href: string | undefined | null): string | null {
  if (!href) return null;
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
}

// A map, so that a name such as "constructor" finds nothing.
const named = new Map(Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" }));

/** The common character references. Others show as written. */
function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return named.get(name) ?? whole;
    const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Whether there is nothing to see: only spaces and characters that are not drawn. */
const blank = (text: string) => !/[^\s\p{Cc}\p{Default_Ignorable_Code_Point}]/u.test(text);

/**
 * Whether what was rendered shows anything. A link, heading or header that does not has no name.
 * It looks at the result, not the Markdown, so that the two cannot disagree.
 */
function visible(node: ComponentChildren): boolean {
  if (Array.isArray(node)) return node.some(visible);
  if (node === null || node === undefined || typeof node === "boolean") return false;
  if (typeof node !== "object" || !("props" in node)) return !blank(String(node));
  const props = node.props as { children?: ComponentChildren; "aria-label"?: string };
  return Boolean(props["aria-label"]) || visible(props.children);
}

interface Context {
  /** The level of the page heading this text sits under. */
  under: number;
  /** The depths of the Markdown headings that are open, so that no level is skipped. */
  open: number[];
  inLink: boolean;
  /** How many elements deep. */
  depth: number;
}

function render(tokens: Token[] | undefined, context: Context): ComponentChildren {
  // Deeper than anyone writes, and deep enough to overflow the stack: show the rest as written.
  if (context.depth >= 30) return tokens?.map((token) => token.raw).join("");
  context.depth += 1;
  const elements = tokens?.map((token) => element(token as Tokens.Generic, context));
  context.depth -= 1;
  return elements;
}

function element(token: Tokens.Generic, context: Context): ComponentChildren {
  const inner = () => render(token.tokens, context);
  switch (token.type) {
    case "space":
      return null;
    case "def":
      // Markdown hides these. Showing them always means nothing someone wrote can go missing.
      return <p class="raw">{token.raw.trimEnd()}</p>;
    case "paragraph":
      return <p>{inner()}</p>;
    case "text":
      if (token.tokens) return inner();
      return decode(token.text);
    case "escape":
      return token.text;
    case "strong":
      return <strong>{inner()}</strong>;
    case "em":
      return <em>{inner()}</em>;
    case "del":
      return <del>{inner()}</del>;
    case "br":
      return <br />;
    case "hr":
      return <hr />;
    case "codespan":
      return <code>{token.text}</code>;
    case "code":
      return (
        <>
          {/* Usually the name of a language, but it is what someone wrote, so it shows. */}
          {token.lang && <p class="meta">{token.lang}</p>}
          {/* Focusable, so that a keyboard can scroll it. */}
          <pre tabIndex={0} role="group" aria-label="Code">
            <code>{token.text}</code>
          </pre>
        </>
      );
    case "blockquote":
      return <blockquote>{inner()}</blockquote>;
    case "heading": {
      const content = inner();
      if (!visible(content)) return null;
      while (context.open.length && context.open.at(-1)! >= token.depth) context.open.pop();
      context.open.push(token.depth);
      const Heading = `h${Math.min(6, context.under + context.open.length)}` as "h2" | "h3" | "h4" | "h5" | "h6";
      return <Heading>{content}</Heading>;
    }
    case "list": {
      const items = (token as Tokens.List).items.map((item) => <li>{render(item.tokens, context)}</li>);
      return token.ordered ? <ol start={Number(token.start)}>{items}</ol> : <ul>{items}</ul>;
    }
    case "checkbox":
      return <span class={token.checked ? "check done" : "check"} role="img" aria-label={token.checked ? "Done:" : "Not done:"} />;
    case "table": {
      const table = token as Tokens.Table;
      // A row with more cells than the header would lose some, so show the table as written.
      const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).length;
      if (table.raw.trimEnd().split("\n").slice(2).some((line) => cells(line) > table.header.length)) {
        return <p class="raw">{table.raw.trimEnd()}</p>;
      }
      const cell = (header: boolean, { tokens, align }: Tokens.TableCell) => {
        const content = render(tokens, context);
        const Cell = header && visible(content) ? "th" : "td";
        return <Cell style={align ? { textAlign: align } : undefined}>{content}</Cell>;
      };
      return (
        <div class="table" tabIndex={0} role="group" aria-label="Table">
          <table>
            <thead>
              <tr>{table.header.map((head) => cell(true, head))}</tr>
            </thead>
            <tbody>
              {table.rows.map((row) => <tr>{row.map((data) => cell(false, data))}</tr>)}
            </tbody>
          </table>
        </div>
      );
    }
    case "link":
    case "image": {
      // An image is never loaded. It becomes a link to itself, named by its description.
      const content = render(token.tokens, { ...context, inLink: true });
      // Inside a link there is no second link: just the words.
      if (context.inLink) return content;
      const written = decode(token.href);
      // What work attached is Evoker's own to show.
      const href = /^\/artifacts\/\d+$/.test(written) ? written : safeUrl(written);
      if (!href) return token.type === "image" ? token.raw : <>{content} ({token.href})</>;
      // With nothing to show for it, the address is the name.
      return (
        <a href={href} title={token.title ? decode(token.title) : undefined} target={href.startsWith("/") ? "_blank" : undefined} rel="noreferrer">
          {visible(content) ? content : href}
        </a>
      );
    }
    case "html":
      return token.block ? <p class="raw">{token.text.trimEnd()}</p> : token.text;
    default:
      return token.raw;
  }
}

interface Props {
  text: string;
  /** The level of the heading above this text, so that headings in it come below. */
  under?: number;
  /** For one line: no paragraphs or other blocks. */
  inline?: boolean;
}

export function Markdown({ text, under = 1, inline = false }: Props) {
  const tokens = useMemo(() => {
    try {
      return inline ? marked.Lexer.lexInline(text) : marked.lexer(text);
    } catch {
      return null; // Too deeply nested, say. Show it as written.
    }
  }, [text, inline]);
  const content = tokens ? render(tokens, { under, open: [], inLink: false, depth: 0 }) : text;
  return inline ? <span class="markdown">{content}</span> : <div class="markdown">{content}</div>;
}
