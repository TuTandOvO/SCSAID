#!/usr/bin/env bash
# Upgrade an aggregate publication in parallel. The original service stays available for rollback.
set -Eeuo pipefail
umask 077
mode=$1 run=$2 version=$3
[[ $EUID == 0 && $run =~ ^[0-9]{8}_[0-9]{6}_CST_ATAC_public_results_[a-f0-9]{6}$ ]]
[[ $version =~ ^[0-9]{8}-atac-downstream-v[0-9]+$ ]]
state=/srv/multisaid/deployment-log/$run
prev=/srv/multisaid/atac-downstream/releases/20261203_234415_CST_ATAC_downstream_web_b30741
new=/srv/multisaid/atac-downstream/releases/$run
public=/srv/multisaid/public
old_unit=/etc/systemd/system/multisaid-atac-downstream.service
new_unit=/etc/systemd/system/multisaid-atac-downstream-detailed.service
snippet=/etc/nginx/snippets/skin-multisaid-downstream.conf
service=multisaid-atac-downstream-detailed.service
cd "$state"
exec 9>/run/lock/multisaid-atac-downstream.lock
flock -n 9
replace() {
    local tmp
    tmp=$(mktemp "$(dirname "$2")/.atac-release.XXXXXX")
    install -m 0644 "$1" "$tmp" && mv -Tf "$tmp" "$2"
}
check() {
    local port=$1
    for i in {1..45}; do
        if curl -fs --max-time 2 -o /dev/null -H 'X-MultiSAID-Public: 1' "http://127.0.0.1:$port/api/downstream/catalog?module=ATAC"; then return; fi
        sleep 1
    done
    return 1
}
case "$mode" in
prepare)
    test ! -e "$new_unit"
    test -z "$(ss -lntH 'sport = :9211')"
    sha256sum -c original-config.sha256
    cp -p "$snippet" snippet.before
    cp -p "$old_unit" unit.before
    install -d -g multisaid-atac-read -m 0750 "$new/code" "$new/manifest"
    cp -a "$prev/code/." "$new/code/"
    install -g multisaid-atac-read -m 0640 atac_public_api.py "$new/code/atac_public_api.py"
    install -g multisaid-atac-read -m 0640 scope.json "$new/manifest/atac-public-scope.json"
    python3 - "$prev" "$new" "$version" <<'PY'
from pathlib import Path
import json,sys
old,new,version=sys.argv[1:]
scope=json.loads(Path('scope.json').read_text())
original=json.loads(Path(old,'manifest/atac-public-scope.json').read_text())
assert scope=={**original,'donor_details':True} and not scope['tsv']
unit=Path('unit.before').read_text()
def swap(text,a,b,n):
    if text.count(a)!=n:raise ValueError(a)
    return text.replace(a,b)
unit=swap(unit,old+'/code',new+'/code',4)
unit=swap(unit,old+'/manifest',new+'/manifest',2)
unit=swap(unit,'--port 9210 --paired','--port 9211 --paired --donor-details',1)
Path('unit.next').write_text(unit)
snippet=swap(Path('snippet.before').read_text(),'127.0.0.1:9210','127.0.0.1:9211',2)
add=Path('skin-multisaid-atac-package.conf').read_text()
assert '/data/'+version+'/' in add
Path('snippet.next').write_text(snippet+'\n'+add)
PY
    replace unit.next "$new_unit"
    systemctl daemon-reload
    systemctl start "$service"
    check 9211
    python3 verify_scope.py 9211 --donor-details
    ;;
activate)
    cmp "$snippet" snippet.before
    cmp "$new_unit" unit.next
    systemctl is-active "$service"
    test -f "$public/data/$version/release-manifest.json"
    sha256sum -c official-manifest.sha256
    test "$(basename "$(readlink -f "$public/current")")" = "$(python3 -c 'import json;print(json.load(open("previous.json")))')"
    activate_failed() {
        local status=$?
        trap - ERR
        if [[ $(readlink -f "$public/current") == "$public/releases/$run" ]]; then python3 deploy.py rollback; fi
        replace snippet.before "$snippet" && nginx -t && systemctl reload nginx
        exit "$status"
    }
    trap activate_failed ERR
    replace snippet.next "$snippet"
    nginx -t
    systemctl reload nginx
    systemctl enable "$service"
    python3 deploy.py activate
    curl -fsS --max-time 20 --noproxy '*' --resolve skin-multisaid.com:8443:127.0.0.1 "https://skin-multisaid.com:8443/data/$version/release-manifest.json" | sha256sum > origin-manifest.sha256
    [[ $(cut -d' ' -f1 origin-manifest.sha256) == $(cut -d' ' -f1 official-manifest.sha256) ]]
    ;;
rollback)
    cmp "$snippet" snippet.next
    cmp "$new_unit" unit.next
    systemctl enable --now multisaid-atac-downstream.service
    check 9210
    python3 deploy.py rollback
    replace snippet.before "$snippet"
    nginx -t && systemctl reload nginx
    systemctl disable --now "$service"
    ;;
*) exit 2;;
esac
