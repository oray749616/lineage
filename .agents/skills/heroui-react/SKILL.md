---
name: heroui-react
description: Use when adding or changing HeroUI v3 components, themes or integration in Lineage, or looking up a HeroUI API.
metadata:
  author: heroui
  version: "3.0.1"
---

# HeroUI v3

- Follow [DESIGN.md](../../../DESIGN.md) for composition, semantic tokens, focus and accessibility.
- For a new component or uncertain API, read the matching `components/<name>.md` or `guides/<topic>.md` under `apps/web/node_modules/@heroui/react/docs/`. Use `llms.txt` as the index.
- Keep the existing Bun and Vite setup. Import Tailwind v4 before HeroUI styles. Use compound components and `onPress` without a v2 provider.
- If needed, run [get_component_docs.mjs](scripts/get_component_docs.mjs) or [get_docs.mjs](scripts/get_docs.mjs) from `apps/web`. If local docs are missing, check official v3 docs against the installed version.
