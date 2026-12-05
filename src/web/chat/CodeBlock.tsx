import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Markdown } from "@tanstack/markdown/react";
import { isValidElement, useRef, useState, type AnchorHTMLAttributes, type HTMLAttributes } from "react";
import { Kbd } from "../chrome/Hotkeys";
import { AppDialog } from "../ui/AppDialog";

/** Links open outside the app, never in place of it. */
export function ExternalLink(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} target="_blank" rel="noreferrer noopener" />;
}

const MARKDOWN_LANGS = new Set(["md", "markdown", "mdx"]);

/** The fence's language, from the `language-<lang>` class the renderer puts on the inner <code>. */
function fenceLang(children: unknown): string | null {
  if (!isValidElement<{ className?: string }>(children)) return null;
  return /\blanguage-(\S+)/.exec(children.props.className ?? "")?.[1]?.toLowerCase() ?? null;
}

/** A code block with Preview and Copy buttons in its corner. */
export function CodeBlock(props: HTMLAttributes<HTMLPreElement>) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  /** The text last previewed; kept after close so the dialog can run its close and return focus. */
  const [preview, setPreview] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const lang = fenceLang(props.children);
  const text = () => ref.current?.textContent ?? "";
  const copy = () => {
    void navigator.clipboard?.writeText(text()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="code-block">
      <pre ref={ref} {...props} />
      <div className="code-actions">
        <button type="button" onClick={() => {
            setPreview(text());
            setOpen(true);
          }}>
          Preview
        </button>
        <button type="button" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <CodePreview text={preview ?? ""} lang={lang} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

/** YAML frontmatter at the top of a Markdown file, split from its body. */
function splitFrontmatter(text: string): { frontmatter: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return m ? { frontmatter: m[1], body: text.slice(m[0].length) } : { frontmatter: null, body: text };
}

type Mode = "preview" | "code";

/**
 * The block in a large modal. Markdown (a `md` fence, or one with no language) can switch between
 * rendered Preview and raw Code; other languages show Code only.
 */
export function CodePreview({ text, lang, open = true, onClose }: { text: string; lang: string | null; open?: boolean; onClose: () => void }) {
  const renderable = lang === null || MARKDOWN_LANGS.has(lang);
  const initialMode: Mode = lang !== null && renderable ? "preview" : "code";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [copied, setCopied] = useState(false);
  // CodeBlock keeps this mounted between opens: each open starts on the default tab, not "Copied".
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setMode(initialMode);
      setCopied(false);
    }
  }
  const copy = () => void navigator.clipboard?.writeText(text).then(() => setCopied(true));
  const { frontmatter, body } = splitFrontmatter(text);
  const code = <pre className="code-preview-src">{text}</pre>;
  const rendered = (
    <div className="md">
      {frontmatter !== null && <pre className="code-preview-front">{frontmatter}</pre>}
      <Markdown frontmatter={false} headingIds={false} components={{ a: ExternalLink }}>
        {body}
      </Markdown>
    </div>
  );
  const bar = (
    <div className="code-preview-bar">
      <span className="code-preview-lang">{lang ?? "text"}</span>
      {renderable && (
        <TabsList className="seg" aria-label="View">
          <TabsTab value="preview">Preview</TabsTab>
          <TabsTab value="code">Code</TabsTab>
        </TabsList>
      )}
      <button type="button" className="btn-ghost" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
      <button type="button" className="btn-ghost" onClick={onClose} autoFocus>
        Close
        <Kbd hotkey="Escape" />
      </button>
    </div>
  );
  return (
    <AppDialog scope="code-preview" label="File preview" open={open} onOpenChange={(next) => !next && onClose()} className="code-preview">
      {renderable ? (
        <Tabs className="code-preview-tabs" value={mode} onValueChange={(next) => next && setMode(next as Mode)}>
          {bar}
          <div className="code-preview-body">
            <TabsPanel value="preview">{rendered}</TabsPanel>
            <TabsPanel value="code">{code}</TabsPanel>
          </div>
        </Tabs>
      ) : (
        <>
          {bar}
          <div className="code-preview-body">{code}</div>
        </>
      )}
    </AppDialog>
  );
}
