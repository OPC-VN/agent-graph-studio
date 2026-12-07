# Station guide

[Tiếng Việt](GUIDE.vi.md) · [README](README.md)

Use Windows, Node and the reviewed workspace runtime. In OpcOS, the entrypoints use `python` to resolve the station declared in `workspace.station.json`. They look for the resolver under `OPCOS_ROOT`, or under the parent of `OPCOS_WORKSPACES` when `OPCOS_ROOT` is unset. If they also discover an OpcOS root from the package location, the roots must match. They validate the root marker and the exact hash of `_dev/install-local/query-v1/run-batch.cjs` under the resolved station before running it. The runtime remains pinned to the reviewed machine and tools.

After the sibling is registered and its checkout exists, OpcOS provides separate commands to register the local marketplace and install the plugin:

```powershell
& "$env:OPCOS_ROOT\system\operations\tasks\register-marketplace.ps1" -Marketplace agent-graph-studio -Tool claude
& "$env:OPCOS_ROOT\system\operations\tasks\install-plugin.ps1" -Name agent-graph-studio -Marketplace agent-graph-studio -Tool claude -SkipRuntime
```

The host writes its own plugin cache and configuration. To remove the plugin, use `claude plugin uninstall agent-graph-studio@agent-graph-studio`; remove its marketplace separately only when no longer needed. These are instructions, not evidence that installation has occurred.

From the package root, invoke `node scripts/technical.cjs` for the technical receipt or `node scripts/business.cjs` for the business receipt.

Run a profile only with authorization to process the 11 selected blobs. Stdout is limited to profile, counts and digests. If a pin or runtime is missing, stop; do not change permissions, install dependencies or widen inputs. The authorized user can open the existing protected preview from the local B05 handoff; the agent should not load its HTML into a model conversation.

## Skill `diagram-design`

Run from `skills/diagram-design/`: `node ../../scripts/diagram.cjs route "<situation>" --json` suggests the diagram type and layout; `build --spec <file.json>` writes the HTML page; `export --spec <file.json> --html <file.html> --format both` writes SVG and PNG. Specs start from `skills/diagram-design/examples/<type>.json`. For `build`, output goes to `--out-dir`, then `AGS_DIAGRAM_OUT`, then the `diagrams/` subdirectory of the resolved station. The default station in OpcOS is `_STUDIOS/agent-graph-studio` under the workspaces root. `export` writes beside the input HTML. PNG needs Edge or Chrome (set `AGS_BROWSER` if it is not found; exit code 4 otherwise). It runs offline under a network and process guard and never overwrites existing files.

Use `examples/workflow-swimlane-gates.json` for workflows with multiple role lanes, including a human lane and approval gates. The `bundle --manifest <bundle.json> [--out-dir <dir>] [--name index]` command combines previously built HTML pages in the same directory into a tabbed page, named `index.html` by default, with diagrams embedded in iframes and an optional filter on the comparison table tab. The command does not run `build` or `export` and returns exit code `3` if the output file already exists, leaving it intact, or `2` if the manifest or path is invalid (see `examples/bundle-example.json`).

## Directories created during installation

The package does not provision its runtime. The host may create cache and configuration during installation; the pre-existing runtime and data are outside the package under the OpcOS workspace. Dynamic access control, refresh, provider integration and host UAT remain separate work.
