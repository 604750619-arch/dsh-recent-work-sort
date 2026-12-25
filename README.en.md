# Recent Work Sort

[简体中文](README.md)

Adds a **Recent work** sort option to the DeepSeek Harness desktop sidebar. When selected, sessions that start a new turn rise within their workspaces. Tree view also sorts sibling workspaces by work recency.

## Compatibility

| Environment | Status |
| --- | --- |
| macOS desktop `0.3.0-rc.5` | Initial test target |
| Other host versions | Outside the declared compatibility range |
| Windows, Linux, Web | Outside the initial test scope |

Version `0.1.0` is for local testing. Community publication depends on isolated desktop checks for installation, disabling, removal, and recovery from failures.

This release relies on rc.5's internal sidebar registration. It extends the official entry in memory and reuses the existing state and child slots. The interface can change with host updates, so the package manifest pins the exact host version. The source baseline is [`42235f1`](https://github.com/deepseek-ai/deepseek-harness/commit/42235f1263a2e7bd2e07617d27f498dcbb77a261).

## Install in an isolated desktop environment

Use a separate macOS user or virtual machine. Open the matching official desktop app and put the `.tgz` in the test environment. In **Plugins → Add plugin → Install a third-party plugin**, enter the file's absolute path in **Package name or address**, confirm installation, and restart if prompted.

You can also use the `dsh` command supplied by the desktop app. Open the app once to initialize its Desktop profile, then quit it completely. Replace the example path with the actual archive.

```sh
dsh plugin --profile desktop add '/absolute/path/to/dsh-recent-work-sort-0.1.0.tgz'
dsh plugin --profile desktop list
```

After installation, check for **Recent work sort** in **Plugins**. In the sidebar, select **View options → Order by → Recent work**. [Desktop plugin management in rc.5](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/apps/desktop/README.md)

## Sorting behavior

- Recency updates when the first step of a new turn starts. User-initiated turns and automated runs use the same rule. Opening a session, editing a draft, queuing work, running later steps, finishing a turn, and marking a session as read keep the previous timestamp.
- In tree view, recency rolls up through the existing hierarchy and preserves collapse state. Flat view sorts sessions. Activity in archived sessions, independent subagent sessions, and branch sessions is excluded from workspace recency.
- Search, the pinned section, and manual order keep their existing behavior. To resume dragging, switch back to **Manual**. Sessions without a work timestamp retain their baseline order until the host's normal loading or execution path supplies one.

The Host records the first-step timestamp through DSH's session projection service. The Client receives that timestamp and stores the sort preference locally. The plugin requires no credentials or separate external service. Its projection has its own cache key, which the host populates through normal loading and execution. Sessions previously used with a development build also wait for this cache to supply a work timestamp.

## Disable, remove, and recover

Find the bundle in **Plugins** and disable it. Apply the changes or restart as prompted. To remove it, quit the app completely, run the following command in the same isolated environment, and reopen the app.

```sh
dsh plugin --profile desktop remove dsh-recent-work-sort
```

Check the official sidebar and its original sort options, then open an existing test session. If the test environment previously used a manual development override, restore its official component using that override's backup and rollback procedure before testing migration separately.

## Build and pack

```sh
npm ci
npm run build
npm test
npm pack --dry-run
npm pack
```

Distribute the prebuilt `.tgz`. Installation uses the desktop app's existing [DSH bundle mechanism](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/docs/user/develop/basic/publish.md). The source repository includes a catalog submission draft in `docs/community-submission.md`.

## License

This is an independently maintained plugin. Parts derived from the DeepSeek Harness `0.3.0-rc.5` source retain the original MIT copyright and license text. See [LICENSE](LICENSE) and the [upstream release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.5).
