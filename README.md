# Agent Graph Studio — internal station candidate

[Tiếng Việt](README.vi.md) · [Guide](GUIDE.md)

Two local profiles provide receipts for the reviewed technical and curated business views of the selected OpcOS sources. After review, run `node scripts/technical.cjs` or `node scripts/business.cjs` from the package root. The authorized user opens the existing local preview separately; skill stdout contains a receipt, not source metadata or HTML.

## Engines and models

The existing reviewed workspace runtime uses a Python source-analysis component and a workflow-rendering component; their third-party notices remain with that runtime. No model is invoked. This package copies no upstream assets, private inputs, or outputs.

This sibling package targets the reviewed Windows station; installation follows the guide. It depends on the pinned station runtime and declares no hooks, MCP, provider or startup job. Full upstream coverage and portability are not established.
