# LemonSQL

**A modern, AI-native MySQL & MariaDB client that runs in your browser. Built on phpMyAdmin.**
A fast three-pane workspace with a built-in AI agent (Claude), inline AI SQL autocomplete and a clean light/dark UI, built on top of the open-source phpMyAdmin 5.2 engine.

> Independent community project. **Not affiliated with, sponsored or endorsed by the phpMyAdmin project, Software Freedom Conservancy or Anthropic.**

![Query editor with AI autocomplete and results grid (dark theme)](doc/screenshots/query-dark.png)

---

## Why

phpMyAdmin is powerful, but it was designed in a different era of the web. **LemonSQL** keeps its robust core (authentication, SQL parser, import/export engine and privilege handling) and adds a fast single-page workspace built for how people work with databases today:

- **Tables on the left, query on top, results below.** No page reloads, no frames, everything in tabs.
- **An AI agent that actually works with your data.** Ask questions in plain language; Claude explores the schema, runs queries, draws charts and explains the results.
- **AI everywhere you type SQL.** Inline ghost-text suggestions, natural language → SQL, and one-click fixes for failing queries.
- **Safe by design.** Every query runs as *your* MySQL user with *your* privileges, and anything that modifies data or structure is shown to you before it runs.

## Features

### Workspace
- **Three-pane layout**: database picker and object browser on the left, SQL editor on top, results grid at the bottom (all panes are resizable).
- **Tabs for everything** (queries, tables, diagrams, server tools), restored automatically when you come back.
- **Object browser** with tables (approximate row counts), views, stored procedures, functions and events in collapsible groups, plus instant filtering (`Ctrl/⌘ P`).
- **Database overview**: every table with its engine, row format, rows, data/index size, overhead, collation and last update, sortable (e.g. by size), plus all routines and events.
- **Light, dark or system theme**, switchable with one click.
- **English and Spanish interface** (Settings → Language; defaults to the browser language). Dictionaries live in `ai/lang-*.js`, with the Spanish text as the key.
- **Keyboard first**: run the statement under the cursor, run everything, format SQL, query history and quick search, all with shortcuts.
- **Export results** to CSV or JSON straight from the grid.

### SQL editor + AI autocomplete
- **Inline AI suggestions** (ghost text) as you type: press `Tab` to accept, `Esc` to dismiss. Suggestions know your schema (tables, columns, foreign keys).
- **Generate with AI** (`Ctrl/⌘ K`): describe what you want ("revenue per country last quarter") and get the SQL written or rewritten in place.
- **Fix with AI**: when a query fails, Claude receives the error and proposes a corrected statement.
- Schema-aware autocomplete, syntax highlighting, formatter and per-browser query history.
- **Destructive-query guard**: `DROP`, `TRUNCATE` and `UPDATE`/`DELETE` without `WHERE` ask for confirmation first.

### Agentic AI chat
![Agentic chat: Claude runs queries and draws charts (light theme)](doc/screenshots/chat-light.png)

- A dedicated **chat view** where Claude works as an agent: it lists tables, inspects structures, runs queries and iterates until it has an answer.
- **Every step is visible**: each tool call shows its SQL, a live results grid and timing, with buttons to open it in the editor or copy it.
- **Built-in charts** rendered from real query results: bar, horizontal bar (rankings), stacked bar, line, area, pie and scatter.
- **Attach images and files**: paste a screenshot, drag and drop, or use the paperclip to add images, PDFs and text files (CSV, JSON, SQL…). Claude can compare them with your data, extract values or write the SQL to load them.
- **Focused on your data**: the assistant only talks about your databases, queries, administration and privileges. It can bring in general knowledge (economy, well-known events) to explain your numbers, but declines unrelated conversations.
- **Human in the loop**: any statement that changes data or structure pauses and waits for your explicit approval (with extra warnings for dangerous ones).
- Conversations are kept in your browser history (attachments are not stored there); stop a run at any time.

### Data grid
- Spreadsheet-like grid with **inline editing** (double-click a cell), add/delete rows, set `NULL`, copy a value or a row as JSON.
- **Review before saving**: pending changes are highlighted and you can preview the exact SQL; saving runs everything in a single transaction and rolls back on error.
- `WHERE` filter bar, column sorting, pagination and configurable page size.

### Structure editor
![Table structure: columns, indexes and foreign keys (light theme)](doc/screenshots/structure-light.png)

- Add, edit, reorder and drop **columns**; manage **indexes** (primary, unique, index, fulltext, spatial), **foreign keys**, **triggers** and **partitions** (including partition maintenance).
- Table operations: rename, move, copy, engine/collation/comment, maintenance (analyze, optimize, repair), truncate and drop.
- Every change is turned into SQL and **shown for review before it runs**.
- "Ask AI" from any table to get explanations or suggested changes.

### Views, routines and events
- Create and edit **views, stored procedures, functions, triggers and events** in a full SQL editor with templates.
- Safe save: if the new definition fails, the previous one is restored automatically.

### Relationship diagram
![Interactive ER diagram (dark theme)](doc/screenshots/designer-dark.png)

- Interactive **ER diagram** of the whole database with draggable tables (layout is remembered).
- **Drag a column onto another to create a foreign key**; click a relation to open its tables or drop it.

### Search, import and export
- **Search a whole database** for a value (any word, all words, exact phrase, regular expression), then open or delete the matching rows.
- **Import and export** databases or tables in every format supported by the engine (SQL, CSV, JSON, Excel/ODS, XML, YAML, PDF and more) with compression and advanced options, from simple modern dialogs.

### Server administration
![Server status dashboard (light theme)](doc/screenshots/server-light.png)

- **Databases**: sizes and table counts; create, change collation or drop.
- **Users & privileges**: create users (with optional own database), change passwords, grant and revoke privileges globally, per database or per table.
- **Processes**: live process list with auto-refresh and kill.
- **Status dashboard**: uptime, connections, queries per second, traffic, slow queries, InnoDB buffer hit rate and the most executed statements.
- **Variables**: searchable list with inline `SET GLOBAL` editing.

The classic phpMyAdmin interface is still one click away for anything else.

## Requirements

- PHP 7.2.5+ (PHP 8.x recommended) with the extensions required by phpMyAdmin 5.2 (`mysqli`, `json`, `mbstring`, `sodium`, …)
- MySQL 5.5+ or MariaDB 5.5+
- A modern browser (ES modules and import maps)
- An [Anthropic API key](https://console.anthropic.com/) for the AI features (optional: everything else works without it)

## Installation

```bash
git clone https://github.com/lemonpot/lemonsql.git
cd lemonsql
cp config.sample.inc.php config.inc.php
```

Edit `config.inc.php`:

```php
// 32 random bytes, e.g. generated with: php -r "echo bin2hex(random_bytes(32));"
$cfg['blowfish_secret'] = sodium_hex2bin('<64 hex characters>');

$cfg['Servers'][$i]['host'] = 'localhost';

// Anthropic API key for the AI features. Only the administrator sets it; empty = AI disabled.
$cfg['AiApiKey'] = '';
```

Serve the folder with your web server (Apache, Nginx + PHP-FPM, …), open it in the browser and log in with any MySQL user. Users can't enter their own API key; in **AI settings** (gear icon) they pick the chat and autocomplete models.

> All dependencies are bundled (`vendor/`), so no Composer or build step is needed. The frontend is plain ES modules.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Run statement under cursor / selection | `Ctrl/⌘ Enter` |
| Run all statements | `Ctrl/⌘ Shift Enter` |
| Generate SQL with AI | `Ctrl/⌘ K` |
| Accept AI suggestion | `Tab` |
| Save changes (data grid, views and routines) | `Ctrl/⌘ S` |
| Filter tables | `Ctrl/⌘ P` |
| Search in database | `Ctrl/⌘ Shift F` |
| Toggle AI chat | `Ctrl/⌘ I` |

## Security & privacy

- The app runs **after phpMyAdmin's authentication**; every query uses the logged-in MySQL account, so users can only see and change what their privileges allow.
- Write operations proposed by the assistant always require explicit approval.
- Claude is called from your server. The API key lives only in `config.inc.php` and is never sent to the browser; users cannot set their own.
- **What is sent to Anthropic** (only when AI features are used and an API key is configured): the names of the databases you can access, the schema of the selected database (table and column names and types), your chat messages and the images or files you attach to them, the SQL you are editing, and the results of the queries the assistant runs (rows included). Data is processed under [Anthropic's terms and privacy policy](https://www.anthropic.com/legal). Do not enable the AI features on databases whose data you are not allowed to share with a third-party processor (personal data, regulated data, etc.).
- Without an API key, nothing leaves your server.

## Project layout

| Path | What it is |
| --- | --- |
| `ai/` | Frontend: vanilla JS modules (editor, grid, chat, structure editor, diagram, server tools) and CSS |
| `libraries/classes/Ai/` | PHP services: Claude client, agent tools, query runner, schema, structure editor, search, server admin |
| `libraries/classes/Controllers/Ai/` | Routes `/ai` (the app) and `/ai/api` (JSON API) |
| `templates/ai/` | App shell template |

> The interface is currently in Spanish.

## Credits & license

This is a modified version of [phpMyAdmin](https://www.phpmyadmin.net/) 5.2.2, © 1998 onwards the phpMyAdmin team. It bundles third-party libraries (e.g. [CodeMirror](https://codemirror.net/) and the Composer packages in `vendor/`), each under its own license; see [`doc/html/copyright.html`](doc/html/copyright.html) and the license files inside `vendor/` and `js/vendor/`.

**License:** GNU General Public License, version 2 (`GPL-2.0-only`), the same license as phpMyAdmin. The new code added by this project (`ai/`, `libraries/classes/Ai/`, `libraries/classes/Controllers/Ai/`, `templates/ai/`) is released under the same terms. See [`LICENSE`](LICENSE). This program is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of merchantability or fitness for a particular purpose.

**Changes to upstream files.** Besides the new directories above, these phpMyAdmin files were modified (each one carries a dated notice at the change): `index.php` (opens the new interface by default), `libraries/routes.php` and `libraries/services_controllers.php` (register its routes and controllers), and `libraries/classes/Plugins/Auth/AuthenticationCookie.php` (redirects to it after login). `config.sample.inc.php` adds the `AiApiKey` option and disables error reports to the phpMyAdmin team.

**Trademarks.** phpMyAdmin is a registered trademark of Software Freedom Conservancy, Inc. Claude and Anthropic are trademarks of Anthropic, PBC. MySQL is a trademark of Oracle Corporation; MariaDB is a trademark of MariaDB plc. All trademarks belong to their respective owners and are used here only to describe compatibility and origin; their use does not imply any affiliation or endorsement.
