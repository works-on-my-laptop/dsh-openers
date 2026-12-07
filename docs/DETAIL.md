# dsh-openers

dsh-openers opens a session's workspace directory with applications you configure yourself: an editor,
a Git client, a terminal, or anything else that accepts a directory as a command-line argument.

Everything is configured in one Settings page. The plugin adds four entry points; each one can be
hidden, show the openers directly, or fold them behind one menu row. A launch that succeeds stays
silent. A launch that fails opens a dialog that stays until you dismiss it or a retry succeeds.

## Where it appears

| Entry point | Location |
| --- | --- |
| Session title button | Beside the session title in a conversation |
| New-session button | On the new-session (hero) page |
| Session menu | In the session header "⋯" menu |
| Workspace menu | In the menu on a workspace row |

The session row menu — the one that also holds Delete session — never receives an opener.

Each entry point is set to one of three modes on the Settings page:

- **Hidden** — the entry point contributes nothing.
- **Flat** — a button entry shows one button per opener; a menu entry lists the openers directly.
- **Submenu** — a button entry shows one Open button that opens a popup listing the openers; a menu
  entry collects them under one "Open with dsh-openers" row.

Only openers that are enabled and whose executable still exists appear in entry points. A disabled
opener, or one whose executable is missing, stays visible in Settings with its state or warning.

## Settings

The page has three sections:

- **Openers** — add, edit, delete, reorder with Move up/Move down, and switch each opener on or off.
  Each row shows the opener's 32px icon, name, executable path, state, the enable switch, the order
  buttons, Edit, and Delete. An empty list shows an empty state with the same Add opener action.
  Delete asks for confirmation and names the opener.
- **Entry points** — the four surfaces above, each with the three display modes.
- **Configuration** — the read-only config path, Copy path, Open config file, and Reload.

Add and edit use a modal form with Name, Executable, Arguments (one per line), an optional Icon path,
and Enabled. The form previews the current executable and icon through the Host's icon chain at 32px.
Saving is all-or-nothing and validated by the Host:

- the name is trimmed and must be unique, ignoring case;
- an executable or icon path may arrive wrapped in one matching pair of quotes (`"…"` or `'…'`, as
  Explorer's "copy as path" produces) with surrounding whitespace; both are removed before validation
  and are never stored;
- the executable must be an existing absolute path;
- arguments must be strings (blank lines in the textarea are dropped);
- a non-blank icon must be an existing absolute image file with the extension `png`, `jpg`, `jpeg`,
  `webp`, or `svg`;
- Enabled must be a boolean.

A rejected field shows the reason beside that field and nothing is written. Cancel closes without
saving.

## Configuration file

The Host reads `${DSH_HOME:-~/.dsh}/plugins/dsh-openers/settings.json` on every request; a missing file
reads as an empty configuration and is not created until the first successful write. The document is
versioned:

```json
{
  "version": 1,
  "revision": 0,
  "openers": [
    {
      "id": "editor",
      "name": "Editor",
      "exe": "C:\\Apps\\Editor.exe",
      "args": ["{path}"],
      "icon": null,
      "enabled": true
    }
  ],
  "entries": {
    "headerButton": "flat",
    "heroButton": "flat",
    "sessionHeader": "menu",
    "workspaceRow": "menu"
  }
}
```

`openers` order is the display order. `id` is generated from the name when the opener is created and
never changes, even after a rename. Every write is serialized and atomic: the complete document goes to
a temporary file in the same directory and is renamed over `settings.json`, and the revision advances
by one. The Client sends the revision it last read. A stale revision answers `409 revision-conflict`
and writes nothing: order and enable writes refetch the view and show a conflict notice, while
display-mode and opener-form writes show the conflict inline, so you can reload and retry. A document
that is invalid or has an unsupported version is never overwritten.

Read-time validation is structural, plus removing one pair of quotes a path may still carry. If an
executable disappears later, that opener is marked unavailable and hidden from entry points; the rest of
the document keeps working, and the Settings row shows the warning.

## Icons

Icons follow one fixed chain: the configured custom image, then the executable's own icon, then none.
The Host serves the first available source at `GET /dsh-openers/icon/:id`; when neither source yields
bytes the route answers 404. The Client asks for that URL with the config revision appended
(`?v=<revision>`), so any config change produces a new URL and the browser refetches the icon instead of
reusing the image an already-mounted button still holds. The Client renders the returned image and keeps an inline generic glyph as
its only fallback, so a broken icon never appears in a button, menu row, or Settings row.

Executable icons are extracted on Windows with PowerShell and `System.Drawing` (the executable path
travels in an environment variable, never on a command line) and cached under
`$DSH_HOME/cache/dsh-openers/icons/`. A cache entry is keyed by the executable path plus its
modification time and size, so replacing an executable re-extracts its icon while a cache hit never
starts the extractor. SVG responses carry `content-security-policy: script-src 'none'` and
`x-content-type-options: nosniff`, so an icon cannot run script.

The Settings list and the add/edit form preview icons at 32px. Entry buttons and context-menu rows use
a 14px icon.

## Launching and the `{path}` argument

`POST /dsh-openers/open` accepts only an opener id and a workspace directory. The Host resolves the
executable and arguments from the configuration, so the browser never sends a command line. It rejects
unknown, disabled, and unavailable openers, relative directory paths, and directories that do not
exist.

Every `{path}` placeholder in an argument is replaced with the workspace directory; one argument may
contain it more than once. When no argument contains `{path}`, the directory is appended once at the
end. The Host then starts the executable with an argument array, `cwd` set to the workspace directory,
`detached`, `stdio: 'ignore'`, and an environment without credential-bearing variables
(`SSH_AUTH_SOCK` is kept). It never goes through a shell.

A successful launch is silent. A failure opens the failure dialog with the failure type, the opener,
the directory, and the raw technical error. Copy error copies those facts and Dismiss closes the dialog.
When one applies, the dialog also offers one contextual action: Retry when the request can usefully be
repeated, or Open config file when the fix belongs in the configuration. The dialog does not close on a
timer; Escape or the backdrop closes it, and focus stays inside it. Launch failures never use a toast.

## Configuration errors

An unreadable file, invalid JSON, a wrong shape, or an unsupported version is reported as a structured
failure (`config-invalid` or `config-version-unsupported`). The Settings Configuration section shows
the localized explanation inline with the config path, any schema issues, and the Open config file and
Reload actions. Entry menus contribute exactly one read-only "Config error" row instead of any opener;
selecting it explains the failure and, when the runtime exposes settings navigation, opens that
Settings section. No opener is rendered from an invalid document, and a config read failure never opens
the failure dialog.

Open config file asks the Host to open the fixed config path. A missing file or a platform refusal is
reported through the failure dialog like any other failed action.

## Platform support and limitations

The plugin currently supports Windows. Launching, opening the config file, and executable-icon
extraction go through a platform adapter; on another platform those actions answer a clear
`unsupported` error (and icon extraction simply yields no icon), while the configuration and Settings
page keep working.

Not supported in this version:

- macOS and Linux launchers, plus executable-icon extraction outside Windows;
- reading or importing a devbench configuration;
- automatic discovery of installed applications — paths are typed into the form;
- native file pickers; executable and icon paths are text inputs;
- importing or exporting the configuration file; only Open config file, Copy path, and Reload exist;
- drag-and-drop ordering; Move up/Move down is the only reordering;
- opening individual files from the file tree or a document preview; only session and workspace
  directories are opened;
- display languages other than Chinese and English.

## Packaging

Both halves are single files: an ESM Host bundle and a `window.__ModuleLoader__` Client bundle.
Disabling or unloading the plugin removes its routes, slots, context-menu targets, locale dictionary,
and injected stylesheet.
