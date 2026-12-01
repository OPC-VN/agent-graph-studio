# Agent Graph Studio — internal station candidate

[Tiếng Việt](README.vi.md) · [Guide](GUIDE.md)

Three skills. Two local profiles provide receipts for the reviewed technical and curated business views of the selected OpcOS sources; the third skill draws free-form diagrams. After review, run `node scripts/technical.cjs` or `node scripts/business.cjs` from the package root. The authorized user opens the existing local preview separately; skill stdout contains a receipt, not source metadata or HTML.

## Skills

- `ags-technical`: receipt for the reviewed technical view.
- `ags-business`: receipt for the curated business view.
- `diagram-design`: free-form diagrams (architecture, workflow, sequence, ERD, lifecycle, dataflow, tree, class, timeline, waterfall) as an offline HTML page plus SVG and PNG, built locally with `node scripts/diagram.cjs route|build|export`. See `skills/diagram-design/SKILL.md`.

## Engines and models

`ags-technical` and `ags-business` use the existing reviewed workspace runtime (a Python source-analysis component and a workflow-rendering component); their third-party notices remain with that runtime. They copy no upstream assets, private inputs, or outputs.

`diagram-design` runs on its own and does not use the station runtime. Its engine code is vendored and pinned under `vendor/`: Archify (diagram build and SVG export) and the ELK layout bundle from Floorplan, with parts removed or stubbed (network and update paths). Licenses and attribution are in `vendor/NOTICE.md`; pins and file hashes in `vendor/MANIFEST.json`. It runs offline under a network and process guard; PNG export needs a local Edge or Chrome. No model is invoked by any skill.

This sibling package targets the reviewed Windows station; installation follows the guide. The two profile skills depend on the pinned station runtime. The package declares no hooks, MCP, provider or startup job. Full upstream coverage and portability are not established.
