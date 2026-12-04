# Triage card markup

The card a triage page shows per review thread (`t<k>`) and per top-level PR comment (`c<k>`). `/vc:triage` writes its pages with it; another skill that shows PR threads in vc can point here instead of defining its own.

Screens are static fragments: no scripts, no `onclick` (vc's app prompt, section Markup). Escape `<`, `>` and `&` in every quoted body and code line.

## Ids

- `<k>` is the item's place in the PR's own order, from 1: review threads in the order the fetch returns them (resolved ones included), top-level comments likewise. It never changes between versions of a page (`-v2`), so picks and comments carried over land on the same card.
- Card: `id="t<k>"` or `id="c<k>"`. Code line: `id="t<k>-L<n>"`, `<n>` the line number in the file at the PR head (or in the diff hunk, for an outdated thread).
- Choices: `t<k>-fix`, `t<k>-reply`, `t<k>-skip`; a comment card has `c<k>-reply` and `c<k>-skip`. vc returns the picks of a page as one flat list, so every value names its card.
- Reply field: `<textarea name="t<k>-text">` or `name="c<k>-text"`.

A comment the user drops on a code line comes back with the selector `#t<k>-L<n>`; on any other part of a card, a selector that starts with `#t<k>` or `#c<k>`.

## Thread card

```html
<section class="wf-card" id="t3">
  <div class="wf-head">
    <a href="<first comment url>">src/server/hub.ts:42</a>
    <span class="wf-who">reviewer-login</span>
    <span class="wf-tag">Bug</span>
    <span class="wf-tag">Still true at head</span>
    <span class="wf-tag wf-block">Blocking</span>
  </div>
  <blockquote class="wf-quote"><b>reviewer-login:</b> first comment …</blockquote>
  <blockquote class="wf-quote"><b>author-login:</b> later comment …</blockquote>
  <pre class="wf-code"><span id="t3-L40">40  const a = 1;</span><span id="t3-L41">41  …</span><span id="t3-L42" class="wf-hit">42  the line the thread is on</span></pre>
  <p class="wf-rec"><b>Recommendation:</b> what to do and why, in one or two sentences.</p>
  <div class="options">
    <div class="option" data-choice="t3-fix"><div class="letter">F</div><div class="content"><h3>Fix <span class="recommended">Recommended</span></h3><p>Change the code; the reply waits until the fix is at the PR head.</p></div></div>
    <div class="option" data-choice="t3-reply"><div class="letter">R</div><div class="content"><h3>Reply only</h3><p>Answer without a code change.</p></div></div>
    <div class="option" data-choice="t3-skip"><div class="letter">S</div><div class="content"><h3>Skip</h3><p>No reply; the thread stays open.</p></div></div>
  </div>
  <label class="wf-reply">Reply (max 2000 characters)
    <textarea name="t3-text" rows="4">The draft reply, at most 1200 characters.</textarea>
  </label>
</section>
```

- Tags: the category (Bug, Question, Style, Nit, Design, Praise), the state at head (Still true at head, Fixed at head, Outdated) and Blocking when the reviewer asked for changes or the comment says it blocks.
- Show the last comments of the thread, oldest first, at most five; say how many more there are.
- Code: at most 20 lines around the thread's line, one `<span>` per line with nothing between the spans (they are blocks; a newline between them would show as a blank line), the thread's own line or lines (`startLine` to `line`) marked `wf-hit`. An outdated thread shows its first comment's `diffHunk` instead, its lines numbered from the hunk header, and the tag Outdated.
- Mark the recommended choice's title with `<span class="recommended">Recommended</span>`, exactly one per card.
- The draft is at most 1200 characters: vc rejects a whole page send when one field passes 2000 (`src/server/session/caps.ts`, `CAPS.value`).

## Comment card

A top-level PR comment: the same card without the code block and without **Fix**, since there is no line to change and no thread to resolve.

```html
<section class="wf-card" id="c2">
  <div class="wf-head">
    <a href="<comment url>">PR comment</a>
    <span class="wf-who">commenter-login</span>
    <span class="wf-tag">Question</span>
  </div>
  <blockquote class="wf-quote"><b>commenter-login:</b> the comment …</blockquote>
  <p class="wf-rec"><b>Recommendation:</b> …</p>
  <div class="options">
    <div class="option" data-choice="c2-reply"><div class="letter">R</div><div class="content"><h3>Reply <span class="recommended">Recommended</span></h3><p>Post an answer on the PR.</p></div></div>
    <div class="option" data-choice="c2-skip"><div class="letter">S</div><div class="content"><h3>Skip</h3><p>No reply.</p></div></div>
  </div>
  <label class="wf-reply">Reply (max 2000 characters)
    <textarea name="c2-text" rows="4">The draft reply.</textarea>
  </label>
</section>
```

## Page

- At most 15 cards per page: 15 choice groups and 15 fields stay under vc's 50 entries per list (`CAPS.entries`).
- Order: Blocking threads first, then the other threads by file path and line, then comment cards.
- Top of each page: the recommendation block (section Every option screen carries a recommendation), naming the cards you would fix, and one line: "Pick per card, edit the reply, comment on a code line to change the reply."
- Styles: your own classes start with `wf-`. Colour every `wf-` element with the frame's tokens (`src/runtime/frame.css`, `:root`): `.wf-card` gets `background: var(--bg-secondary)`, `color: var(--text-primary)` and `var(--border)`, tags `var(--bg-tertiary)`. Add no `prefers-color-scheme` rule: the frame has one light theme, so a dark card puts inherited light text on vc's white `.option` boxes. Give `.wf-card` a border and padding; `.wf-code` a monospace font, `white-space: pre` and horizontal scroll, and `.wf-code span{display:block}`; `.wf-hit` a highlight; `.wf-reply textarea` full width. Put a card's options side by side: `.wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}` (two columns on a comment card), or each card is three option rows tall.
