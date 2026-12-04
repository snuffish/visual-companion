import { useHotkey } from "@tanstack/react-hotkeys";
import { Markdown } from "@tanstack/markdown/react";
import { isValidElement, useRef, useState, type AnchorHTMLAttributes, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { Kbd, OverlayScope } from "../chrome/Hotkeys";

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
  const [preview, setPreview] = useState<string | null>(null);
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
        <button type="button" onClick={() => setPreview(text())}>
          Preview
        </button>
        <button type="button" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {preview !== null &&
        createPortal(
          <OverlayScope scope="code-preview">
            <CodePreview text={preview} lang={lang} onClose={() => setPreview(null)} />
          </OverlayScope>,
          document.body,
        )}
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
export function CodePreview({ text, lang, onClose }: { text: string; lang: string | null; onClose: () => void }) {
  const renderable = lang === null || MARKDOWN_LANGS.has(lang);
  const [mode, setMode] = useState<Mode>(lang !== null && renderable ? "preview" : "code");
  const [copied, setCopied] = useState(false);
  useHotkey("Escape", onClose);
  const copy = () => void navigator.clipboard?.writeText(text).then(() => setCopied(true));
  const { frontmatter, body } = splitFrontmatter(text);
  return (
    <div className="shade" role="dialog" aria-modal="true" aria-label="File preview" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog code-preview">
        <div className="code-preview-bar">
          <span className="code-preview-lang">{lang ?? "text"}</span>
          {renderable && (
            <div className="seg" role="tablist" aria-label="View">
              {(["preview", "code"] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
                  {m === "preview" ? "Preview" : "Code"}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="btn-ghost" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" className="btn-ghost" onClick={onClose} autoFocus>
            Close
            <Kbd hotkey="Escape" />
          </button>
        </div>
        <div className="code-preview-body">
          {mode === "code" ? (
            <pre className="code-preview-src">{text}</pre>
          ) : (
            <div className="md">
              {frontmatter !== null && <pre className="code-preview-front">{frontmatter}</pre>}
              <Markdown frontmatter={false} headingIds={false} components={{ a: ExternalLink }}>
                {body}
              </Markdown>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
