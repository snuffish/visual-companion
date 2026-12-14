---
name: triage
description: Triage a GitHub pull request's review threads and comments in vc's pane, one card per thread with the code, a verdict (Fix, Reply only, Skip) and an editable draft reply, then post the replies the user approves on a final screen. Use for /vc:triage, "triage this GitHub PR's review comments in vc", "go through the PR feedback with me in vc".
argument-hint: [<PR number or URL>]
---

# /vc:triage: triage a PR's review threads, then post the replies

The arguments name a pull request by number or URL. With none, take the PR of the current branch (`gh pr view --json number,url`); when there is none, ask in chat which PR, and wait. Take it through the steps below. Steps 4, 5 and 8 show screens (`../_shared/screens.md`, Opening).

Nothing reaches the PR before the user sends the post screen (step 8): that send approves the exact text shown on it, and nothing else.

GitHub only, through `gh`. When the PR's remote is not on GitHub, or `gh auth status` fails, say so in chat and stop.

Follow `../_shared/screens.md` on every screen. The card is in [card.md](card.md).

## Every step

- The file-name prefix is `triage-<pr>-` (`triage-42-p1.html`).
- Run one command per Bash call, with no `&&`, `;` or pipes. Send a step's independent commands as parallel calls in one message.
- Write every reply body to a file in the screens folder (`triage-<pr>-t3.txt`) and pass it as `-F body=@<file>`, never inline in the command.
- A result with a `defer` or `delegate` verdict leaves every card on that screen open: post nothing for them, and list them in chat.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `triage`, slug `<pr>`; the record is `triage-<pr>.md`. Threads and comments it lists as posted are done: leave them out of the cards and say in chat which ones you skip. Held fixes it lists go to step 10. Replies it lists as "held by the user" come back on the post screen (step 8) with their recorded text, without a new page.
1. **Fetch.** As two parallel Bash calls: `gh auth status`, and `gh api graphql -F owner=<o> -F name=<r> -F number=<n> -F query=@<this skill's folder>/threads.graphql`. When `reviewThreads.pageInfo.hasNextPage` is true, run it again with `-F after=<endCursor>` until it is false; when `comments.pageInfo.hasPreviousPage` is true, run it again with `-F before=<startCursor>` until it is false. Pass both cursors when both pages continue, and merge the pages by `id`. Keep:
   - the head (`headRefOid`, `headRefName`, `headRepository.nameWithOwner`) and the PR author;
   - each reviewer's latest review state;
   - the unresolved threads, with their place in the fetch order as `<k>` ([card.md](card.md), Ids); count the resolved ones;
   - the top-level comments that the PR author did not write and has not answered in a later comment, with their place as `<k>`.
2. **Code.** As parallel Bash calls, one per path that an unresolved thread is on:
   - When the working directory is a clone of the PR's repo and has the head commit (`git cat-file -e <headRefOid>`), `git show <headRefOid>:<path>`.
   - Otherwise `gh api "repos/<head repo>/contents/<path>?ref=<headRefOid>" -H "Accept: application/vnd.github.raw"`, with the base repo when `headRepository` is null.
   - Keep at most 20 lines around each thread's `line`. An outdated thread (`isOutdated`, `line` null) uses its first comment's `diffHunk`.
3. **Triage.** Per card: a category, its state at head (does the code at head still do what the comment is about), a recommendation, and a draft reply of at most 1200 characters. For **Fix**, the draft says what changed and holds `<sha>` where the commit goes. Recommend **Skip** for praise, bot output and comments already answered.
4. **Overview** (`triage-<pr>-overview.html`). The PR title and link, its state, one warning line when step 8 would recommend **Hold**, each reviewer's latest vote, the counts (open threads, resolved threads, comments to answer, Blocking ones) and the pages you will show, with the cards on each. One line: "Send to start the first page." Wait for the send; a message or comment on it can change the order or leave cards out.
5. **Pages** (`triage-<pr>-p<n>.html`). At most 15 cards per page, in the order and markup of [card.md](card.md): Blocking threads, then threads by path and line, then comment cards. Show one page, wait for its send, then the next.
6. **Read each page's result.** Per card:
   - The pick (`t<k>-fix`, `t<k>-reply`, `t<k>-skip`, `c<k>-reply`, `c<k>-skip`); a card with no pick as in `../_shared/cards.md`.
   - The text in `t<k>-text`: when the user changed your draft, their text is final; post it as it stands.
   - Comments whose selector starts with `#t<k>` or `#c<k>` (on a code line: `#t<k>-L<n>`): rewrite that card's reply from them, unless the user changed the text too; then keep theirs and say so.
   - The message: as binding as a chat message.
7. **Fixes.** When there are **Fix** picks and the working directory is the PR's branch at its head (`git rev-parse HEAD` is `headRefOid`), offer in chat to make the fixes, and make them on a yes. Commit nothing. Otherwise list the fixes in chat. Either way, a **Fix** reply is held until its fix is at the PR head (step 10).
8. **Post screen** (`triage-<pr>-post.html`). First fetch again (step 1). A card whose thread got a new comment, was resolved, or whose line moved since its page: show its page again as a new version (`-v2`) with only those cards, and use the new result.
   - Per reply to post: the thread or comment link, the exact body in a `<pre>`, and an `.options` container with **Post** (`post-<id>`) and **Hold** (`hold-<id>`), `<id>` being the card's `t<k>` or `c<k>`. For a comment card, the body starts with a link to the comment it answers. Recommend **Post**, unless the PR is closed or merged, or the account in `gh auth status` is neither its author nor a reviewer on it: then recommend **Hold**, since the post would be a stray public comment. At most 20 items per post screen.
   - Under it, the held **Fix** replies, read-only, with the fix each waits for.
   - A recommendation block at the top: what will be posted, and that resolving happens only for fixes.
9. **Post.** Only the items picked **Post** on that send, with the body shown on it. Post the first one and read it back from the returned `url`; then the rest, one Bash call each, in order.
   - Thread: `gh api graphql -F id=<thread id> -F body=@<file> -F query=@<this skill's folder>/reply.graphql`.
   - Comment card: `gh api repos/<o>/<r>/issues/<n>/comments -F body=@<file>`; post the file as the post screen showed it.
   - Resolve only a **Fix** thread, after its reply: `gh api graphql -F id=<thread id> -F query=@<this skill's folder>/resolve.graphql`.
   - A failed post: stop, show the error, and post nothing after it.
10. **Held fixes.** When the user says the fixes are pushed, fetch the head again and list the files changed between the old and new head (`gh api repos/<o>/<r>/compare/<old>...<new> --jq '.files[].filename'`). A held fix whose path changed: put the new head's short sha in its `<sha>` and show it on `triage-<pr>-post-v2.html` like step 8. One whose path did not change stays held; say so.
11. **Record.** Save `triage-<pr>.md` with `mcp__vc__save_skill_record` (`../_shared/record.md`; skill `triage`, slug `<pr>`): per card its `<k>`, thread or comment id, the pick, the final text, and the posted URL, or "held" with the fix it waits for, or "held by the user" for a **Hold** pick on the post screen, or "open" for a deferred card. Then say in chat what was posted, what is held and what is open.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation* (`src/server/agent/prompt.md`).
- One pick per `.options` container, and choices as one flat list of values: `src/runtime/inputs.ts`, `select` and `choices`. Pinned in `tests/runtime/runtime.test.ts`, "triage card".
- A comment names the nearest unique `id`: `src/runtime/dom.ts`, `selectorFor`.
- 50 entries per list and 2000 characters per field: `src/shared/protocol.ts`, `CAPS`; enforced in `src/server/session/caps.ts`.
- Fetch shape: `threads.graphql`, checked on a public PR on 2026-12-04.
