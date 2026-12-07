# Movie Radar Implementation Plan

**Goal:** Implement the approved BRIEF in `feat/movie-radar`, without pushing.

**Architecture:** Scheduled RSS/Atom collection produces a single root-level JSON snapshot. Pure parsing and ranking functions are exercised with fixtures; the client reads the raw GitHub snapshot. A pathname-aware ad gate excludes the radar from the shared document, and page metadata excludes indexing.

**Tech Stack:** TypeScript, Vitest, Next static export, native fetch and filesystem APIs. No new dependencies.

The user-provided BRIEF is the approved design. Keep the existing ghstars naming and comments, and preserve unrelated work.

1. Add fixture tests for configured feeds, parsing, quoted titles, noise rules, event classification, normalized grouping, deduplication, scoring, date windows and first observation across collections. Run them red; implement `landing/lib/movie-radar/{config,feeds,works}.ts`; run green.
2. Test per-feed failures, timeouts, pacing, all-news failure preservation and root-relative output. Implement `collect.ts` and `landing/scripts/collect-movie-radar.ts` only after red. Test and add the scheduled workflow, then commit with the required co-author trailer.
3. Test localized cards, freshness at viewing time, loading/error/empty states, raw fetch, KST dates, both navigation menus, noindex metadata, sitemap exclusion and actual ad rendering. Implement page/strings/layout, the minimal shared ad gate and four navigation labels. Run focused tests and commit.
4. Run the collector against real feeds and inspect its snapshot and errors; add regression fixtures before any corrections. Commit the snapshot.
5. Run `cd landing && npm ci && npm test`, `npx tsc --noEmit`, and `npm run build`. Inspect all four exported radar pages for robots/ad rules and the deploy artifact path. Review the diff, commit any verified final adjustments, and report changed files, counts, top eight works, filtered noise and limitations in the final answer.

Every implementation change follows a failing test, minimum implementation, green test, and cleanup. Every commit message is English and ends with `Co-Authored-By: Codex <noreply@openai.com>`. No push, PR, deployment, browser, GUI or sound.
