# Record

Covers: the note a skill leaves for a later run and for the user, written with `mcp__vc__save_skill_record`. A skill that points here names its `<slug>` and what its record holds besides the sections below.

- Call `mcp__vc__save_skill_record({skill, slug, markdown})` at the end of the skill, and again whenever the user sends a screen that changes what is decided. It writes `<skill>-<slug>.md` beside `decisions.md`; a later call for the same skill and slug replaces it. Do not work out the path or use the Write tool for it.
- `skill` and `slug` are lowercase letters, digits and `-`, at most 40 characters each.
- Sections: **Asked** (what the user asked), **Decided** (what was decided), **Open** (what is open: `defer` and `delegate` verdicts, held items). Each names the screen file names it comes from.
- Items keep their `<p><k>` ids (`../_shared/cards.md`), so a later run can resume (`../_shared/resume.md`).
- Then say in chat what was decided and what is open.
