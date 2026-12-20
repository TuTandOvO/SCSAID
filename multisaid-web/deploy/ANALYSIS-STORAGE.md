# Website analysis storage

The timer runs daily at 04:15 Asia/Shanghai and catches up after downtime. Production has the approved cleanup override for orphaned CellPhoneDB jobs. The base service and direct invocation without `--apply` report only.

```sh
# Read-only inventory
/usr/bin/python3 -IB /usr/local/libexec/multisaid-analysis-storage.py
systemctl list-timers multisaid-analysis-storage.timer
systemctl show multisaid-analysis-storage.service -p ReadWritePaths -p Result
journalctl -u multisaid-analysis-storage.service -n 10 -o cat
```

The report includes allocated file bytes before the run, files of at least 50 MB, the largest file, job counts, removed file bytes, remaining CellPhoneDB usage and available disk space. Directory blocks are excluded. The report omits job IDs, result contents and visitor data. A shared job cannot be attributed to a specific visit.

## What expires

Only jobs in `/root/SkinDB/cpdb_results` that predate both the running backend and the seven-day grace period can expire. The program checks the reviewed backend digest, process, local listener, explicit missing-job response, file layout, ownership, links, timestamps and open handles. The cleaner skips unknown layouts, current or registered jobs and open files. Unexpected mounts, backend changes or ambiguous responses stop cleanup.

Each verified orphan is moved to a private directory on the same filesystem and checked again. Only matching files are unlinked. Investigate failed runs and any `manual_review` count. Interrupted cleanup can leave a private hold. Never remove holds by age. Review the lifecycle before updating the pinned backend digest.

Reusable differential expression and enrichment caches, source data, released assets and current jobs stay intact. psoSpotter manages its own 30-minute expiration.

## Service setup

Run `python3 -B test_analysis_storage.py` here for synthetic tests. Install `analysis_storage.py` as root at `/usr/local/libexec/multisaid-analysis-storage.py` with mode 0600. Install the service and timer under `/etc/systemd/system` with mode 0644. Reload systemd and verify the read-only report before enabling the timer.

Only on the authorized production host, install `multisaid-analysis-storage-cleanup.conf` as `/etc/systemd/system/multisaid-analysis-storage.service.d/cleanup.conf` with mode 0644. Reload systemd. Confirm the writable exception is exactly the job directory. Starting this service manually will now delete eligible orphans. The program refuses deletion outside the restricted mount namespace.

To return to monitoring only, move the cleanup override outside the unit directory and run `systemctl daemon-reload`. Confirm the service no longer has a writable path or the apply flag. Keep the timer enabled.
