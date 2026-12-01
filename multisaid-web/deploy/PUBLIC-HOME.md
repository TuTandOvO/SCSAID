# MultiSAID public homepage deployment

The [GitHub workflow](../../.github/workflows/multisaid-public-home.yml) publishes an approved commit pushed to `codex/multisaid-production`. Use the `multisaid-production` GitHub environment and restrict that environment to the production branch. The active public document root is `/srv/multisaid/public/current`.

## One-time setup

1. Generate a dedicated Ed25519 key pair in a private temporary directory on an authorized administrator's machine. Use this key only for this workflow.
2. Upload the two receiver files, `install-public-home.sh`, and the **public** key to a private staging directory on the production host. An authorized host administrator runs the installer from that directory.

   ```sh
   sudo ./install-public-home.sh /path/to/production-ed25519.pub
   ```

   The installer uses a root-owned authorized-keys file to force the SSH bridge under `multisaid-public-home-ci`. It grants this account passwordless sudo for the fixed receiver with no arguments. An SSH authentication policy that has an explicit user allowlist must also admit this dedicated account.
3. As a GitHub repository administrator, create or configure the `multisaid-production` environment. Store the private key as an environment secret and delete the temporary local copy after the deployment credential is enrolled.

   ```sh
   gh secret set MULTISAID_PUBLIC_HOME_SSH_KEY --env multisaid-production \
     --repo TuTandOvO/SCSAID < /path/to/production-ed25519
   ```

## Publish and verify

Promote a reviewed homepage change to `codex/multisaid-production` and push that branch. A run that reached the credential step before setup can be rerun after enrollment. Check the `Verify public HTTPS readback` step for the selected commit.

The workflow builds in public-data mode, preserves the live shared homepage header and navigation, and adds the three deep-link anchors to Releases. The payload contains those two pages and a fixed set of homepage assets. The receiver checks the active baseline digests under the shared deployment lock and copies the existing public release. It verifies the assembled files, atomically activates the new release, and restores the previous release if the local HTTPS smoke check fails. That check covers the uploaded bytes, Browse, Download, Cross-omics, and the public data manifest. The workflow also verifies the externally served bytes over HTTPS.

The public nginx configuration and the private preview receiver have their own paths. Other public release files, packages, and service routes are inherited from the active release. New homepage asset paths require corresponding changes in the workflow packager and the installed receiver.
