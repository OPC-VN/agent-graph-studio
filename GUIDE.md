# Station guide

[Tiếng Việt](GUIDE.vi.md) · [README](README.md)

Use Windows, Node and the reviewed workspace runtime. If the package cannot discover the OpcOS root from its location, set `OPCOS_ROOT`; when both are available they must match. The entrypoints validate the root marker and exact runtime hash before invocation. The underlying runtime is still pinned to the reviewed machine and tools; root discovery does not make it portable.

After the sibling is registered and its checkout exists, OpcOS provides separate commands to register the local marketplace and install the plugin:

```powershell
& "$env:OPCOS_ROOT\system\operations\tasks\register-marketplace.ps1" -Marketplace agent-graph-studio -Tool claude
& "$env:OPCOS_ROOT\system\operations\tasks\install-plugin.ps1" -Name agent-graph-studio -Marketplace agent-graph-studio -Tool claude -SkipRuntime
```

The host writes its own plugin cache and configuration. To remove the plugin, use `claude plugin uninstall agent-graph-studio@agent-graph-studio`; remove its marketplace separately only when no longer needed. These are instructions, not evidence that installation has occurred.

From the package root, invoke `node scripts/technical.cjs` for the technical receipt or `node scripts/business.cjs` for the business receipt.

Run a profile only with authorization to process the 11 selected blobs. Stdout is limited to profile, counts and digests. If a pin or runtime is missing, stop; do not change permissions, install dependencies or widen inputs. The authorized user can open the existing protected preview from the local B05 handoff; the agent should not load its HTML into a model conversation.

## Skill `diagram-design`

Run from `skills/diagram-design/`: `node ../../scripts/diagram.cjs route "<situation>" --json` suggests the diagram type and layout; `build --spec <file.json>` writes the HTML page; `export --spec <file.json> --html <file.html> --format both` writes SVG and PNG. Specs start from `skills/diagram-design/examples/<type>.json`. Output goes to `--out-dir`, else `AGS_DIAGRAM_OUT`, else `workspaces/agent-graph-studio/diagrams` under the OpcOS root. PNG needs Edge or Chrome (set `AGS_BROWSER` if it is not found; exit code 4 otherwise). It runs offline under a network and process guard and never overwrites existing files.

## Directories created during installation

The package does not provision its runtime. The host may create cache and configuration during installation; the pre-existing runtime and data are outside the package under the OpcOS workspace. Dynamic access control, refresh, provider integration and host UAT remain separate work.
