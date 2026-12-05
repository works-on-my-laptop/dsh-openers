# dsh-openers

A DeepSeek Harness plugin that opens the current session workspace with configured openers.

Status: the Settings page, all four entry points, the icon chain, and the failure dialog are implemented
and usable on Windows. The plugin reads and writes
`$DSH_HOME/plugins/dsh-openers/settings.json`, manages openers (add, edit, delete, reorder, enable), sets
the display mode of the session-header button, new-session button, session menu, and workspace menu, and
opens the config file from Settings. See [docs/DETAIL.md](docs/DETAIL.md).

## Development

```sh
pnpm install
pnpm check   # typecheck + lint + build + test
```

`pnpm build` writes `dist/index.js` (Host ESM) and `dist/client.js` (single-file module-loader bundle); `dist/` is not committed and must be built before installing the plugin.
