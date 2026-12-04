---
name: schema
description: Map the data model in vc's pane - tables as boxes in lanes per schema or module, with columns, keys and relations, read from Prisma, Drizzle, TypeORM, SQL migrations, Django or Rails - then one card per change with its draft migration SQL, the code that reads the columns and the risk (lock, backfill, data loss, rollback), marked Do, Change or Drop. Runs no migration and edits nothing; the draft SQL lives in the record. Use for /vc:schema, "show me the data model", "how should we change this table?", "plan a schema change".
argument-hint: "[<area or table>]"
---

# /vc:schema: map the data model, then plan the change

The arguments name an area (a schema, a module or a folder of models) or a table. A table: map it and the tables one relation away. With none, map every table and say so in chat. Steps 2, 3 and 4 are screens (`../_shared/screens.md`, Opening).

This skill reads and drafts. It runs no migration and connects to no database: no `prisma migrate` or `db push`, no `drizzle-kit push`, no `rails db:migrate`, no `manage.py migrate`, no `psql`, nor any script that wraps them. It edits no project file. The draft SQL lives in the record only; writing it into the repo as a migration is a separate request.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `schema-<slug>-`, where `<slug>` names the area or table (`schema-shop-map.html`; `all` with no argument).
- Ids: `l-<schema>` for a lane and `n-<table>` for a table's box, as in `../_shared/graph.md`; `n-<table>--<column>` for a column's row (two hyphens, so `n-order--user-id` cannot clash with a table `order-user`); `c<k>` for a change. All are slugs of the names (`OrderItem` → `n-order-item`, `shippingCity` → `n-order--shipping-city`). Keep an id → table and column list in your notes.
- A change keeps its number between the changes screen, its versions and later runs: number them on the first changes screen, and give a change found later the next free `c<k>`.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `schema`, slug `<slug>`, and `mcp__vc__why` on the schema files step 1 finds. Changes the record lists as **Drop** stay out unless the user asks for them again; changes marked **Do** that the schema files now show are done: say so.
1. **Read.** In one or two Bash calls, all reads.
   - Find the schema: `git ls-files | rg '\.prisma$|migrations/.+\.sql$|db/(schema\.rb|structure\.sql)$|models\.py$|models/[^/]+\.py$|schema\.ts$|\.entity\.ts$|drizzle\.config\.'`, then read what it lists. Prisma: `model` blocks with `@id`, `@unique`, `@relation(fields:, references:)`, `@@id`, `@@index`, `@@schema`. Drizzle: `pgTable`/`mysqlTable`/`sqliteTable` calls with `.primaryKey()`, `.references()`. TypeORM: `@Entity` classes with `@PrimaryGeneratedColumn`, `@Column`, `@ManyToOne`. SQL migrations, in file-name order: `CREATE TABLE`, then each `ALTER TABLE … ADD`/`DROP`/`ALTER COLUMN` on top. Django: `models.Model` classes with `ForeignKey`. Rails: `create_table` in `db/schema.rb`.
   - Per table: its schema or module, its source file and line, its columns with type and null, the primary key, unique keys, indexes, and foreign keys (column → table and column). A relation the ORM declares without a foreign key in the database (Prisma `relationMode = "prisma"`) is still a relation: mark it so.
   - When several sources are found (a Prisma schema and a folder of raw SQL migrations), read them all and name each table's source on its box.
   - **When none is found, say so in chat, with the patterns you searched, and stop.** Show no screen and save no record.
2. **ER map** (`schema-<slug>-map.html`).
   - A recommendation block: the two or three changes you would make, and why (a foreign key with no index, a table holding two things, a type that will overflow, a missing unique key).
   - Lanes as in `../_shared/graph.md`, one per schema or module (`l-accounts`, `l-reporting`); with only one, one per source file. One box per table in its lane: the table name, its source file, and one row per column (`n-<table>--<column>`) with its type and the keys marked in words as well as colour (`PK`, `UQ`, `FK → User`, `idx`), nullable columns marked `?`.
   - Relations as `../_shared/graph.md` draws edges: lines from the foreign key's row to the key it references with 12 tables or fewer, in one SVG layer after the lanes; above 12, a chip per relation on the column's row (`→ User`). Past 25 tables, keep the most referenced and collapse the rest of each lane into one `+N more` box.
   - One line under the title: comment on a table or column to split it or ask about it; draw an arrow from a column to another table or a lane to move it, or from one table to another to merge them.
3. **Changes** (`schema-<slug>-changes.html`). One card per arrow and per comment that asks for a change. When the user asks for your recommendations instead of, or along with, theirs, one card per change in the map's recommendation block.
   - Read each arrow as `/vc:explain` does: `toElement` starting `#l-` moves the column into a table in that lane (a new one, or the one you name); starting `#n-<table>` it is a move into that table or a merge with it. Name your reading on the card.
   - Item cards (`../_shared/cards.md`): prefix `c`, verdicts **Do**, **Change** and **Drop** (`c1-do`, `c1-change`, `c1-drop`), and the note field `c1-note` for what **Change** should be. Each card:
     - the change in one line ("Move the shipping address from `Order` into a new `accounts.Address`");
     - the draft migration in a `<pre>`, in the repo's dialect and naming (Prisma's quoted `"camelCase"` columns, the SQL folder's own style): additive steps first, the backfill, and the destructive step (a `DROP`, a `NOT NULL`, a type change) last and marked for a later migration, once the code no longer reads the old column. For an ORM schema, also the schema-file change (`@@index([userId])`);
     - the code that reads the changed columns, as `path:line`: `rg -n -w -e <column> -e <db_column> <src>` for each one, both the ORM name and the database name. With a `.codegraph/` index, `../_shared/graph.md` (Files and edges) gives the files that import those, for the count of dependents;
     - the risk on four rows: **Lock** (which statement takes which lock, and for how long on this table's size; `CREATE INDEX CONCURRENTLY` cannot run in a transaction block), **Backfill** (rows touched, and whether it can run in batches), **Data loss** (what the destructive step drops, and what keeps it), **Rollback** (the statements that undo each step, and the step after which there is no undo without a restore).
   - Recommend **Do** for a change with no data loss before its last step, **Change** for one whose draft should differ from what was asked (say how in the card), **Drop** for one that loses data with no way to keep it.
4. **After** (`schema-<slug>-map-v2.html`). The map with the **Do** changes applied and each **Change** as its note asked, as a new version of the map screen: the same ids for what stays, new boxes and rows for what is new, and what goes struck through. Wait for a plain send; a new comment or arrow on it goes back to step 3 for that change.
5. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `schema`, slug `<slug>`. Besides the sections: the schema sources read, and per change its id, verdict, note, the draft SQL in order, the code that reads it and the four risk rows. Save it again after the changes screen, so a run stopped part way leaves one.
   - Then say in chat which changes are **Do**, in the order to run them, and that no migration ran: writing them into the repo is a separate request, and the record holds the draft SQL to start from.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__why`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `graph.md`, `cards.md`, `record.md`.
- Arrow ends: the innermost element under the point, named by `selectorFor` from the nearest unique `id`, so a column row's id names the column (`src/runtime/draw.ts`, `elementsIn` and `elementAt`; `src/runtime/dom.ts`, `selectorFor`). An SVG edge layer before the boxes would take the ends: put it after them (`tests/runtime/draw.test.ts`, "arrow ends on a diagram").
- Prisma: `@@schema` and `schemas` in the datasource (multi-schema), and Postgres does not index a foreign key's column by itself, so a relation's scalar field needs its own `@@index`. PostgreSQL: `ALTER TABLE … ALTER COLUMN … TYPE` rewrites the table under an `ACCESS EXCLUSIVE` lock; `ADD COLUMN` with no default or a constant one does not rewrite; `CREATE INDEX CONCURRENTLY` does not block writes and cannot run inside a transaction block.
