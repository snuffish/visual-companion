# Writing a vc skill

A `/vc:` skill is a folder under `src/plugin/skills/` with a `SKILL.md`. Most of what every skill needs (how screens open and are named, how a run resumes, how a mixed pick is handled, item cards, the record it leaves) is written once in `src/plugin/skills/_shared/`. A new skill points to those parts and writes only its own steps. [`/vc:debug`](skills.md#vcdebug) is built this way; read its `SKILL.md` next to this page.

## The parts

Each part is a short Markdown file the skill names by its relative path, such as `../_shared/screens.md`. Claude reads it when the skill tells it to; nothing loads it into sessions that do not use the skill. `_shared/` has no `SKILL.md`, so Claude Code does not list it as a command.

| Part | Covers | The skill names |
| --- | --- | --- |
| `screens.md` | The opening (ask when there is no argument, one screen per step, wait for Send), file names, ids, one decision per screen, the how-to above the recommendation, `defer` and `delegate` | Its file-name prefix and what `<slug>` names |
| `resume.md` | What to read before the first screen: `decisions.md`, the skill's record, `why` on the files it touches; skip what is decided | Its skill and slug, and the files for `why` |
| `mix.md` | A result with a `mix`: build it, or show the combined version first | The screen the combined version replaces |
| `graph.md` | An area's files and the imports between them (codegraph or `rg`), drawn as lanes and boxes with ids `l-…` and `n-…`, at most 25 boxes | Its area and what each box shows besides the path |
| `cards.md` | One card per item for verdicts on a list: ids `<p><k>`, values `<p><k>-<verdict>`, a note field, at most 15 cards per page, no pick takes the recommendation | Its prefix `<p>` and its verdicts |
| `record.md` | The note it saves at the end, with `save_skill_record` | Its slug and what the record holds besides the sections |

A skill keeps its own frontmatter, its own steps and a Sources list. Where its rule differs from a part (`/vc:triage`'s reply field is `t<k>-text`, not a note field), it says so next to the pointer.

## The record tools

Two tools of vc's MCP server, allowed without an approval card:

- `mcp__vc__save_skill_record({skill, slug, markdown})` writes `<skill>-<slug>.md` beside `decisions.md` in the session folder and adds a `skill-record` line to `results.jsonl`. A later save for the same skill and slug replaces the file. `skill` and `slug` are 1 to 40 of `a-z`, `0-9` and `-`; the Markdown is at most 64 KB. The tool takes names, never a path, so it writes only into the session folder.
- `mcp__vc__read_skill_record({skill, slug})` returns the latest record for that pair from this session or a session it continues (`vc --continue`, **Resume session**, a fork from **History**), or `{found: false}`.

Records show up under **Records** in `decisions.md`, after the screens in the export, and under **Skill records in this session** in History's Decisions tab. They are session notes, apart from the decision records in `docs/decisions/` that **Save to repo** writes into the project.

## Checks

`npm test` runs `tests/plugin/plugin.test.ts`, which checks for every skill and part:

- the frontmatter `name` matches the folder;
- every `mcp__vc__*` tool named is one of vc's own;
- every *italic* section name is a heading of the app prompt (`src/server/agent/prompt.md`);
- every `../_shared/<part>.md` named exists, and each skill names the parts listed for it in the test's `USES` table (add your skill there).

`VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts` starts a real Claude Code with the plugin and checks the `/vc:` commands it lists; it needs `claude` and the token file.
