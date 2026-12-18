# ST composition validation

Run on the compute host inside the version directory containing `graphs/`, `selection/` and the frozen builder `communities.py`. Copy this check directory into `validation/` and use the original computation environment. The job array writes new files only. Each result belongs to its own run.

```sh
cd validation
mkdir -p logs
bsub < audit.lsf
# After every task finishes successfully, replace JOB with the job number.
python3 -B summarize.py parts-JOB
cd ..
sha256sum -c validation/parts-JOB/SHA256SUMS
```

The reader never imports the community builder. It reads the selected weight matrices, verifies original source values and masks, and reconstructs the supported undirected graph by ID. HD members are checked against their native bin indices. Adjacent-spot pools are checked against their native memberships and linked by distinct native edges. Native spot graphs inherit the original spatial adjacency. Pearson statistics use both directions of each edge. Gradient profiles require all members of a reporting unit to share a bin and at least five units per retained bin.

The checker verifies the selected partition on a regenerated pilot and two half-samples, including stability and neighbor agreement, without searching K or modifying any model. It checks niche partner counts, means, barcode order and every reported marker rank and value against the original source counts. Marker contrasts are descriptive summaries over mixed spatial units. Counts across scales in the receipt are verification volumes and should never be used as a biological sample size.
