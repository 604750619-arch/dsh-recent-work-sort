# Isolated macOS desktop verification

The desktop test uses the signed arm64 DeepSeek Harness 0.4.0-rc.1 App and a packaged plugin tarball. Run it from the repository root using Node.js 22 or newer. A disposable macOS account or VM is preferred when available.

1. Extract a separate copy of the official 0.4.0-rc.1 App. Keep its original name, `DeepSeek Harness.app`.
2. Run `npm ci`, `npm run build` and `npm pack` to prepare the artifact.
3. Install the desktop test dependencies separately from plugin build and runtime dependencies.
4. Pass the extracted App, plugin tarball and the two dependency paths to the runner.

```sh
qa_deps="$(mktemp -d)"
npm install --prefix "$qa_deps" --ignore-scripts playwright@1.61.1 @electron/fuses@1.8.0
node test/desktop-lifecycle.mjs \
  "/absolute/path/to/DeepSeek Harness.app" \
  "./dsh-recent-work-sort-0.2.0.tgz" \
  "$qa_deps/node_modules/playwright" \
  "$qa_deps/node_modules/@electron/fuses" \
  --extended --reconnect
```

The runner creates a disposable directory, copies and verifies the signed App, and blocks access to the account's regular home. It confines outbound traffic to loopback addresses and local sockets. Chromium's nested sandbox is disabled in this test because the whole test App and its subprocesses already run in the enclosing macOS sandbox. The test links a temporary Electron import before the packaged entry point runs. That import forces the native App's activation policy to prohibited, creates all test windows hidden and non-focusable, blocks native dialogs except the synthetic folder picker, and suppresses `dsh://` registration. The runner checks the native activation policy, foreground process and on-screen window count for the test App before resuming it, after startup and when closing it. It checks the system handler again on exit.

The runner drives the normal plugin-manager UI through the hidden renderer, opens only synthetic projects, and sends prompts to a local model fixture. Pass `--keep` to retain the disposable App, logs and synthetic screenshots for diagnosis. The default run deletes the disposable directory after closing the App. To check the isolated official sidebar alone, pass `--baseline` in place of the tarball.

## Additional scenarios

Pass an optional scenario as the final argument.

- `--extended` checks streamed session-content search, saving a second workspace folder, nested workspaces, collapse and expansion, flat session ordering, and archive and unarchive behavior.
- `--reconnect` reloads the renderer during a held, partially delivered model response and checks the first-step order after reconnecting.
- `--expect-cancellation` starts installation from a loopback tarball endpoint that holds the download. It checks cancellation through the plugin manager, the original sidebar, and successful installation from the local archive afterward.
- `--old-override=/absolute/path/to/fixture` uses a previously prepared override compatible with the test host in the disposable profile. The fixture directory must contain `installed-work-overlay.yml` and `installed-work-plugin/`. Use an isolated test fixture with no profile data.
- `--expect-incompatible`, `--expect-host-error`, `--expect-client-error` and `--expect-render-error` take separately modified copies of the candidate tarball. The production artifact must retain its original contents.

To build a failure fixture, set `scenario` to `incompatible`, `host`, `client` or `render`. This edits only the freshly unpacked test copy.

```sh
scenario=render
fixture_dir="$(mktemp -d)"
tar -C "$fixture_dir" -xzf ./dsh-recent-work-sort-0.2.0.tgz
node --input-type=module - "$fixture_dir/package" "$scenario" <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [folder, scenario] = process.argv.slice(2)
if (scenario === 'incompatible') {
  const path = join(folder, 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.engines.dsh = '99.0.0'
  writeFileSync(path, JSON.stringify(manifest))
} else if (scenario === 'host') {
  writeFileSync(join(folder, 'dist/host.js'),
    "export function apply() { throw new Error('Synthetic Recent work Host startup failure') }\n")
} else if (scenario === 'client') {
  writeFileSync(join(folder, 'dist/client.js'),
    "throw new Error('Synthetic Recent work Client module startup failure')\n")
} else {
  assert.equal(scenario, 'render')
  const path = join(folder, 'dist/client.js')
  const original = readFileSync(path, 'utf8')
  const marker = 'function RecentWorkBrowser(props) {'
  assert.equal(original.split(marker).length, 2)
  writeFileSync(path, original.replace(marker, marker +
    '\n  throw new Error("Synthetic Recent work render failure");'))
}
NODE
tar -C "$fixture_dir" -czf "$fixture_dir/$scenario.tgz" package
```

Pass that fixture tarball to the desktop runner with the corresponding scenario. For example, use `--expect-render-error` with `"$fixture_dir/render.tgz"`. Automatic wake, a host crash while recording an active turn, and a forced quit after installation starts applying changes require separate fixtures.
