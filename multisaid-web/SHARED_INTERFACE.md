# Shared multiSAID interface

Edit the served pages, styles, fonts and browser scripts in `shared_web/`. The data-enabled public build and the private preview both read this directory. Earlier generators still support standalone builds. Avoid editing generated copies to change the live interface.

The preview build adds a search exclusion to the homepage and an access marker to assay and cross-omics pages. Its robots policy disallows indexing. The marker controls which queries the browser offers. The private listener and restricted service sockets enforce authorization. Public serving must keep private analysis paths inaccessible even when a client supplies the marker or a forged header. Keep non-public records, screenshots and server credentials outside GitHub.

The workflow verifies every shared file against both builds before packaging. Production promotion uses the managed release tooling with the interface scope, separately checks the active preview and preserves the previous release. A successful preview alone grants no public data access.

The spatial sample metadata script compiles categorical annotations from public study records. The generated browser index contains source accessions and matching methods. Cases without sufficient sample-level evidence stay unassigned. The internal review archive is independent. Never infer missing spatial coordinates from the sample order or reuse images across sections.

Nunito is distributed under its [font license](licenses/nunito/LICENSE.txt).
