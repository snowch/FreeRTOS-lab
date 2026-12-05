# Offline release build and immutable publication

This implementation follows the **workflow** of the RISC-V Assembly Lab's
[offline/update design at 7d37a64](https://github.com/snowch/riscv-assembly-lab/blob/7d37a649050dccc1137e1aee9ab65e41cb883d43/docs/offline-update-design.md).
The implementation here is original and scoped to FreeRTOS Lab. All learner
C compilation, kernel execution and optional Pico 2 UF2 generation remain the
same local workers and verified runtime assets. Offline does not mean physical
board execution or verified Android USB transfer.

## Reproducible static artifact

The normal runtime/lesson generation and `tools/check-site.py` verify `site/`
first. Then, with the exact checkout commit:

```sh
node tools/build-offline.mjs site .build/site --commit "$(git rev-parse HEAD)"
node tools/build-offline.mjs --verify .build/site
```

Use a fresh output directory. `build-offline.mjs` never modifies the canonical
generated input or the authored manifests. The current root document routes,
canonical latest assets and exact `build-info.json` remain present. Canonical
HTML carries relative `lab-base` and `lab-release` metadata and uses pinned
CSS/script/image/resource URLs under `releases/<id>/`. Links between lessons
retain logical document routes, so the site works on a Pages project subpath.
The copied release-specific HTML is a download-only file with canonical-route
relative links; the offline worker serves those exact bytes to a logical
navigation instead of navigating the immutable HTML URL directly.

Every immutable core file has a path, byte length and SHA-256 in the manifest.
The ID is a deterministic SHA-256 of the schema, commit, service worker hash,
sorted exact online archive descriptors and sorted core path/content graph.
HTML contributes with its release-ID placeholder, which avoids a circular
hash. The final manifest hashes the actual delivered HTML with the ID filled in.
The verifier reconstructs that fingerprint, checks every file against its
manifest, checks that canonical current bytes and immutable bytes match, and
checks that runtime-manifest asset and worker/board-module hashes are present
in each exact graph. The canonical service worker is not part of a learner
save; installation precedes the explicit offline download. Its digest is in
the release metadata and fingerprint. Do not change its version-1 protocol
incompatibly while old pages remain supported.

The root `release.json` is the online latest pointer, also containing the
current release manifest and retained release IDs; the matching immutable
`releases/<id>/release.json` has an empty `retainedReleases` list. The manifest's
`files` and `bytes` are the complete *offline learner graph*: all generated
lesson/home/playground/experiment pages, local fonts/icons/notices and scripts,
WASM compiler/linker/emulator and all fixed profiles, learner C/config/source
bundle and optional Pico 2 board build assets. `onlineFiles` is a separate index
of excluded compliance archives; it is not included in the offline byte count.

Original archive and licence/provenance text bytes are preserved. The large
compliance archives (at present about 206 MiB) remain downloadable online, but
are not silently put in learner storage. Every staged footer has an expandable
release-specific archive list, with explicit **online only** wording. Direct
archive links in the qualification experiment are also labelled. Old pages link
to the exact immutable `online-sources/<sha256>/<filename>` content, not the
latest archive by mutable name. Canonical latest archive URLs remain for
corresponding-source publication, and the original provenance documents keep
their exact archive names/checksums. The generated list supplies the exact
version-specific URLs for those names. Identical archive bytes are shared
across retained releases by their digest, not fetched again for every release.

## Retain published immutable assets before replacing Pages

```sh
node tools/retain-offline-releases.mjs .build/site https://snowch.github.io/FreeRTOS-lab/
node tools/build-offline.mjs --verify .build/site
```

Only first adoption (previous checkout did not have this release builder) may
pass `--allow-missing`: even then, only a real HTTP 404 of `release.json` is
accepted, not a timeout, malformed manifest or any hash mismatch. Future
publications must obtain and verify the actual previous root pointer and
immutable manifest. Those two views must agree. Retain the last two distinct
published releases by their IDs (default `--keep 2`). Verify every retained
file's bytes and hash; reuse an exact matching local canonical file only after
byte verification. Fetch absent prior versions at their immutable URLs with
bounded reads, exact path validation and no redirects. A new history pointer
is written only after the complete staged graph validates. A failed retention
or verification blocks publication; rebuild into fresh output for retry. Never
prune unrelated files in an existing directory. Size limit for staging is 900
MiB; core graph limit is 128 MiB, each core file 16 MiB, source archive files
100,000,000 bytes. Exceeding those bounds fails closed before upload. The
current site is well below those limits.

Online navigation opens the online published document if reachable; older
pinned open tabs can continue using their exact immutable runtime graph for
the retained window (or their own saved offline copy). A tab that predates the
first release-addressed publication has mutable URLs; its runtime manifest
checks fail closed if the deployment changes, and it must be reloaded from
online, with draft storage preserved. An unsaved tab older than the two
retained releases may similarly need online reload. This finite hosting
retention is separate from saved browser storage, which may be evicted by
browser/OS policy. No automatic reload, cross-tab restart or deletion of
learner work is required to promote a saved version; explicit reload/update
controls remain separate from Save offline copy.

## Complete offline learner dependency gate (#25)

A verified file digest and a complete executable dependency graph are
different guarantees. `tools/verify-offline-graph.mjs`, called by the staged
release verifier, checks closure of the generated learner interface:

- Every inventory lesson has its canonical HTML, a matching workbench
  scenario and fixed profile, source text, and a qualified board scenario.
  The playground contains all lesson scenarios plus the three explicit
  qualification experiments; the latter are also offered on the experiment
  page. The two internal runtime probes are not course routes.
- The runtime manifest's source bundle, TinyCC WASM plus JavaScript glue,
  linker WASM plus glue, emulator WASM, complete object lists for all four
  actual profiles and the standalone C model, and fixed exported setup
  files are mandatory. Config text is hashed against its profile digest.
  The existing stage verifier independently binds each runtime asset hash
  and the worker / board build script hashes to their immutable files.
- Both Pico 2 RISC-V targets (actual kernel and standalone model) have the
  complete locally cached headers, linked SDK/port object and linker script.
  The header's fixed config text is independently hashed. This is enough
  to compile and link the learner draft in the browser; the entire SDK
  repository or the development host's native cross compiler is not
  accessed at learner runtime. The separate optional advanced Arm project
  ZIP is assembled locally from the pinned source kit; executing its
  native build script requires the listed host tools and network downloads.
- Generated pages use local CSS, scripts, SVG icons, fonts and workbench
  resources. CSS `url()` files must resolve inside the immutable graph.
  Generated shell resources must use quoted pinned references; unsupported
  embedded/executable inline resources or external automatically loaded
  URLs fail the build. Direct external anchor references in new HTML need
  an explicit `data-online-only="true"` label. The current page shell
  explicitly pins a local favicon to avoid a browser's implicit origin-root
  favicon request. Retained historical bytes are not retroactively edited.
  The new exact current-schema closure check applies only to the current
  learner release. Historical releases still receive the full immutable
  identity, manifest, byte/hash, asset/worker reference, pinned resource and
  archive checks; their own historical profile/object lists, shell links
  and citation labels are not required to match future schema changes.

Large corresponding-source archives, external prerequisite references,
optional upstream citations, and native advanced project prerequisites
are not required to read, edit, run or export C, inspect assessments and
actual console/trace, or generate qualified browser-built Pico 2 UF2.
Offline copy installation/update itself needs initial access to a published
release. Availability depends on browser storage retention; it is not a
standalone native install or physical board/phone qualification.

For reproducible checks from generated exact release bytes:

```sh
node tools/build-offline.mjs --verify .build/site
SITE_DIR=.build/site node tests/browser/offline-graph.mjs
SITE_DIR=.build/site node tests/browser/offline.mjs
```

On a deployment staging run with actual retained prior releases,
`offline-graph.mjs` additionally runs the complete stage integrity verifier
against those older immutable graphs. To reproduce this without the public
origin, serve a previous genuine staged release from a local HTTP server,
run `tools/retain-offline-releases.mjs <fresh-candidate> <local-base> --keep 1`,
and run the same verifier and negative fixtures on the candidate. The old
release must remain byte-for-byte identical rather than be rebuilt or
given current shell/profile declarations.

The graph negative fixtures remove or change expected runtime assets,
profile object/setup lists, configuration and starter source, native
export members, font resources, board runtime/config, route/workbench
coverage and favicon. They reject remote/autoload, inline and ambiguous
HTML/CSS references. These are dependency-closure checks, not proof of
arbitrary JavaScript's behavior: actual browser tests must additionally
start a fresh context, explicitly save the release, block external
origins, turn browser networking offline and stop the static origin from
serving any bytes. They then navigate fresh canonical routes and verify
actual edited C receipts/output, source/trace exports and physical-target
ELF/UF2 receipts. The all-route matrix is the separate runtime regression
gate; its physical-target outputs must be independently inspected with
pinned picotool, never interpreted as a board measurement.
