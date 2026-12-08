# Shared multiSAID interface

Edit the served pages, styles, fonts and browser scripts in `shared_web/`. The data-enabled public build and the private preview both read this directory. Earlier generators still support standalone builds. Avoid editing generated copies to change the live interface.

Both hosts query the same reviewed analyses. The preview retains its indexing exclusion and compatibility marker. That marker grants no privileges. Only the four specific read-only analysis routes forward to the release adapter. ATAC uses the existing published service. The server enforces restrictions on reference content. Keep credentials, work directories, and underlying archives outside the web root and GitHub.

The workflow verifies every shared file against both builds before packaging. Production promotion uses the managed release tooling with the analysis scope, separately checks the active preview and preserves the previous release. A successful preview alone grants no public data access.

The spatial sample metadata script compiles categorical annotations from public study records. The generated browser index contains source accessions and matching methods. Cases without sufficient sample-level evidence stay unassigned. Scientific review status is preserved independently of display access. Never infer missing spatial coordinates from the sample order or reuse images across sections.

Nunito is distributed under its [font license](licenses/nunito/LICENSE.txt).
