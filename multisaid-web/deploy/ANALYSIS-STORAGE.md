# Website analysis storage

The production timer checks at 04:15 Asia/Shanghai daily. The service runs with a read-only filesystem. It logs aggregate file counts, allocated bytes, files at least 50 MB, the largest file, job classifications and space available to ordinary users. Shared results cannot be attributed to individual visits. The report omits job IDs, file contents and visitor data.

```sh
systemctl list-timers multisaid-analysis-storage.timer
systemctl start multisaid-analysis-storage.service
journalctl -u multisaid-analysis-storage.service -n 10 -o cat
```

Install `analysis_storage.py` as root at `/usr/local/libexec/multisaid-analysis-storage.py` with mode 0600 and both units under `/etc/systemd/system` with mode 0644. Reload the unit definitions and verify a successful report before enabling the timer. Run `python3 -B test_analysis_storage.py` in this directory for synthetic tests.

Only CellPhoneDB results can qualify as unreachable. The checker verifies the reviewed service source, process, local listener, an exact missing-job response, and unchanged root-owned job files with the expected layout. Jobs must predate both the current process and a seven-day grace period. Active files, new layouts, links, unknown jobs and mounts are excluded. A backend change requires reviewing the result lifecycle again before updating the source digest.

The optional `--apply` mode requires explicit permission to modify shared scSAID job storage. It is disabled in the supplied service. It isolates each candidate on the same filesystem and checks it again before removing its validated files individually. Incomplete removals remain in a private hold for operator review. Investigate any `manual_review` count or failed run.

Keep reusable differential expression and enrichment results, source data, published assets and current jobs. psoSpotter manages its own 30-minute expiration.
