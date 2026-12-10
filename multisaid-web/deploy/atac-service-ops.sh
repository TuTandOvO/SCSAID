#!/usr/bin/env bash
# Invoke on the multiSAID website host as root. Frontend activation is separate.
set -euo pipefail
umask 077
[[ $# -ge 2 && $EUID == 0 ]] || { echo "Usage: as root: $0 install|rollback RUN_ID [--paired]" >&2; exit 2; }
mode=$1 run=$2
shift 2
[[ $run =~ ^[0-9]{8}_[0-9]{6}_CST_ATAC_[A-Za-z0-9_]+_[a-f0-9]{6}$ ]]
case "$mode" in
    install) [[ $# == 1 && $1 == --paired ]] || { echo "This release permits the aggregate --paired service only" >&2; exit 2; };;
    rollback) [[ $# == 0 ]] || exit 2;;
    *) exit 2;;
esac
group=multisaid-atac-read
root=/srv/multisaid/atac-downstream
release=$root/releases/$run
state=$root/log/$run/service-install
routes=/etc/nginx/snippets/skin-multisaid-public-routes.conf
proxy=/etc/nginx/snippets/skin-multisaid-public-api-proxy.conf
snippet=/etc/nginx/snippets/skin-multisaid-downstream.conf
unit=multisaid-atac-downstream.service
unitfile=/etc/systemd/system/$unit
ops=$(cd -- "$(dirname -- "$0")" && pwd -P)
runtime_link=/srv/multisaid/atac-matrix/current/runtime
native=/srv/multisaid/atac-matrix/data/unified_release_20261123_v8
exec 9>/run/lock/multisaid-atac-downstream.lock
flock -n 9
replace() {
    local source=$1 dest=$2 tmp
    tmp=$(mktemp "$(dirname "$dest")/.atac-downstream.XXXXXX")
    if install -m 0644 "$source" "$tmp" && mv -fT "$tmp" "$dest"; then return; fi
    rm -f -- "$tmp"
    return 1
}
rollback() {
    if [[ -e /srv/multisaid/public/current/assets/downstream.js ]]; then
        echo "Restore the previous public frontend symlink before rolling back its service." >&2
        return 1
    fi
    # Refuse to remove another operator's configuration.
    for pair in "$routes:routes" "$snippet:snippet" "$unitfile:unit"; do
        local path=${pair%:*} name=${pair##*:}
        if [[ -e $path ]]; then
            if [[ $name == routes ]] && cmp -s "$path" "$state/routes.before"; then continue; fi
            cmp -s "$path" "$state/$name" || { echo "Configuration changed externally: $path" >&2; return 1; }
        fi
    done
    replace "$state/routes.before" "$routes" || return 1
    nginx -t && systemctl reload nginx || return 1
    if [[ -f $unitfile ]]; then systemctl disable --now "$unit" || return 1; fi
    rm -f -- "$snippet" "$unitfile"
    systemctl daemon-reload
}
if [[ $mode == rollback ]]; then
    [[ -d $state && $# == 0 ]]
    exec > >(tee -a "$state/rollback.log") 2>&1
    rollback
    exit
fi
[[ $mode == install && ! -e $state && ! -e $unitfile && ! -e $snippet ]]
[[ ! -e /srv/multisaid/public/current/assets/downstream.js ]]
[[ -z $(ss -lntH 'sport = :9210') ]]
[[ $(sha256sum "$routes" | cut -d' ' -f1) == a54ddfc97f700406c1bfd31d308e53c241e0cc39d25d4ae8bc3c8f965a38d672 ]]
[[ $(sha256sum "$proxy" | cut -d' ' -f1) == 3324585bcb84bd3860bada500d5ae6cf2de297e5ba165968e6bc6d52990ba8df ]]
[[ $(sha256sum /etc/nginx/sites-enabled/skin-multisaid-public | cut -d' ' -f1) == 86457c814030596671d1633bdb1365e76d3fe5c11fac3dfb54b6c4bb80bcb2b9 ]]
[[ $(grep -Fl "include $routes;" /etc/nginx/sites-enabled/*) == /etc/nginx/sites-enabled/skin-multisaid-public ]]
nginx -t
getent group "$group" >/dev/null
# Bind and use the real paths inside the isolated /srv mount; current is a symlink.
runtime=$(readlink -e "$runtime_link")
[[ $runtime == /srv/multisaid/atac-matrix/releases/*/runtime ]]
[[ $(readlink -e "$native") == "$native" && $(readlink -e "$release") == "$release" ]]
[[ -z $(find "$native" -type l -print -quit) && -z $(find "$runtime" -type l -print -quit) ]]
for dir in "$release"/{archive,cache,code,manifest} "$runtime" "$native"; do [[ -d $dir ]]; done
[[ -s $release/code/atac_public_api.py && -s $release/manifest/atac-public-scope.json ]]
# All four staged trees must be traversable and readable by the service group.
# Existing public matrices and the pinned Python runtime are not modified.
for tree in "$release"/{archive,cache,code,manifest}; do
    bad=$(find "$tree" \( \( -type d ! -perm 0750 \) -o \( -type f ! -perm 0640 \) -o ! -user root -o ! -group "$group" -o \( ! -type f ! -type d \) \) -print -quit)
    [[ -z $bad ]] || { echo "Unexpected staged mode/owner/type: $bad" >&2; exit 1; }
done
install -d -m 0700 "$state"
exec > >(tee -a "$state/install.log") 2>&1
cp -p "$routes" "$state/routes.before"
cp -p "$proxy" "$state/proxy.before"
cp -p /etc/nginx/sites-enabled/skin-multisaid-public "$state/vhost.before"
cp "$ops/skin-multisaid-downstream.conf" "$state/snippet"
cp "$routes" "$state/routes"
printf '\ninclude %s;\n' "$snippet" >> "$state/routes"
cat > "$state/unit" <<UNIT
[Unit]
Description=MultiSAID approved ATAC result projections ($run)
After=network.target

[Service]
Type=simple
DynamicUser=yes
SupplementaryGroups=$group
WorkingDirectory=$release/code
ExecStartPre=/usr/bin/python3 -B -s -c "import h5py, hdf5plugin, numpy; from pathlib import Path; from atac.sample_evidence import pinned_records; rows=pinned_records(Path('$native'), rehash=False); assert len(rows)==66; assert h5py.is_hdf5(next(iter(rows.values()))[1])"
ExecStart=/usr/bin/python3 -B -s $release/code/atac_public_api.py $release/archive $release/cache $native $release/manifest/atac-public-scope.json --port 9210 --paired
Environment=PYTHONPATH=$release/code:$runtime
Environment=PYTHONUNBUFFERED=1
Environment=OPENBLAS_NUM_THREADS=1
Environment=OMP_NUM_THREADS=1
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_UNIX
CapabilityBoundingSet=
UMask=0077
MemoryMax=2G
CPUQuota=120%
TasksMax=32
TemporaryFileSystem=/srv:ro
BindReadOnlyPaths=$release/archive $release/cache $release/code $release/manifest $native $runtime
Restart=on-failure
RestartSec=3s

[Install]
WantedBy=multi-user.target
UNIT
failed() {
    rc=$?
    trap - ERR
    journalctl -u "$unit" -n 60 --no-pager > "$state/failed-service.log" 2>&1 || :
    rollback || echo "Rollback requires attention (see $state)" >&2
    exit "$rc"
}
trap failed ERR
replace "$state/unit" "$unitfile"
systemctl daemon-reload
systemctl enable --now "$unit"
ready=false
for attempt in {1..45}; do
    if curl -fsS --max-time 3 -H 'X-MultiSAID-Public: 1' 'http://127.0.0.1:9210/api/downstream/catalog?module=ATAC' -o "$state/catalog.json" 2>/dev/null; then ready=true; break; fi
    sleep 1
done
[[ $ready == true ]]
python3 - "$state/catalog.json" <<'PYREADY'
import json, sys, urllib.request, urllib.error, urllib.parse
catalog=json.load(open(sys.argv[1]))
assert catalog["module"]=="ATAC" and catalog["profiles"]
assert catalog["capabilities"]==dict(paired_links=True, donor_details=False, tsv=False, group_summaries=True)
def probe(route, params, status=200):
    url="http://127.0.0.1:9210/api/downstream/"+route+"?"+urllib.parse.urlencode(dict(module="ATAC",**params))
    request=urllib.request.Request(url, headers={"X-MultiSAID-Public":"1"})
    try:
        resp=urllib.request.urlopen(request,timeout=20)
    except urllib.error.HTTPError as e:
        resp=e
    with resp:
        assert resp.status==status, (route,resp.status,status)
        if status==200:
            return json.load(resp)
groups=probe("differential",dict(contrast="GSE312129_whole_main",view="design"))
assert "samples" not in groups and sorted(r["n"] for r in groups["groups"])==[4,10]
assert probe("paired-links",dict(gene="COL1A2",limit=1))["rows"]
probe("differential",dict(contrast="GSE312129_whole_main",format="tsv"),404)
PYREADY
replace "$state/snippet" "$snippet"
replace "$state/routes" "$routes"
nginx -t
systemctl reload nginx
status=$(curl --noproxy '*' -sS --max-time 8 --resolve skin-multisaid.com:8443:127.0.0.1 -o /dev/null -w '%{http_code}' 'https://skin-multisaid.com:8443/api/downstream/catalog?module=ATAC')
[[ $status == 404 ]]
sha256sum "$routes" "$snippet" "$unitfile" > "$state/installed.sha256"
systemctl status "$unit" --no-pager > "$state/service-status.txt"
echo "Service is ready. Nginx remains gated until the separately verified frontend is activated."
