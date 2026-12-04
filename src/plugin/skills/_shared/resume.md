# Resume

Covers: what a skill reads before its first screen, so a second run skips what is decided. A skill that points here names its record's `<skill>` and `<slug>`.

1. Read `decisions.md` (beside `results.jsonl`, one folder above the screens folder) and the picks in it for this `<slug>`.
2. Call `mcp__vc__read_skill_record` with the skill and slug. It returns the latest record this session or a session it continues wrote for them, or `{found: false}`. Items it lists as done are done: leave them out.
3. When the skill names the files it touches, call `mcp__vc__why` on them: it reads the JSON records in `docs/decisions/` (*Decision records*) and names the active ones that own them, with their pick, scores and mockup copy. Read a record's `.json`, not its `.md`, for more.
4. Skip every step already decided, and say which you skipped.
