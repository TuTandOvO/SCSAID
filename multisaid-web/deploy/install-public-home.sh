#!/bin/bash
# Run once as an authorized production administrator with the new public key.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C

account=multisaid-public-home-ci
account_home="/var/lib/$account"
config=/etc/sudoers.d/multisaid-public-home
receiver=/usr/local/libexec/multisaid-public-home-receive
bridge=/usr/local/libexec/multisaid-public-home-ssh
deploy_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

if [[ $EUID != 0 || $# != 1 ]]; then
    printf 'Usage as root: %s /path/to/production-ed25519.pub\n' "$0" >&2
    exit 64
fi
[[ -d /srv/multisaid/public/releases && -L /srv/multisaid/public/current ]]
[[ -r "$1" && -f "$1" ]]
mapfile -t public_key < "$1"
[[ ${#public_key[@]} == 1 && ${public_key[0]} =~ ^ssh-ed25519[[:blank:]]+([A-Za-z0-9+/=]+)([[:blank:]].*)?$ ]]
key_material=${BASH_REMATCH[1]}
ssh-keygen -l -f "$1" >/dev/null

umask 077
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
printf 'restrict,command="%s" ssh-ed25519 %s\n' "$bridge" "$key_material" > "$stage/authorized_keys"
printf '%s ALL=(root) NOPASSWD: %s ""\n' "$account" "$receiver" > "$stage/sudoers"
visudo -cf "$stage/sudoers" >/dev/null
bash -n "$deploy_dir/public-home-ssh.sh"
python3 -I -c 'import ast, pathlib, sys; ast.parse(pathlib.Path(sys.argv[1]).read_text())' \
    "$deploy_dir/receive-public-home.py"

if getent passwd "$account" > "$stage/account"; then
    IFS=: read -r _ _ _ _ _ existing_home existing_shell < "$stage/account"
    [[ "$existing_home" == "$account_home" && "$existing_shell" == /bin/sh ]]
    [[ "$(id -Gn "$account")" == "$account" ]]
    [[ ! -L "$account_home" && ! -L "$account_home/.ssh" ]]
    if [[ -e "$account_home/.ssh/authorized_keys" || -L "$account_home/.ssh/authorized_keys" ]]; then
        [[ ! -L "$account_home/.ssh/authorized_keys" ]]
        cmp -- "$stage/authorized_keys" "$account_home/.ssh/authorized_keys"
    fi
else
    [[ ! -e "$account_home" && ! -L "$account_home" ]]
    useradd --system --user-group --no-create-home --home-dir "$account_home" --shell /bin/sh "$account"
fi
if [[ -e "$config" || -L "$config" ]]; then
    [[ ! -L "$config" ]]
    cmp -- "$stage/sudoers" "$config"
fi

install -d -o root -g "$account" -m 0750 "$account_home" "$account_home/.ssh"
install -d -o root -g root -m 0755 /usr/local/libexec
install -o root -g root -m 0755 "$deploy_dir/receive-public-home.py" "$receiver"
install -o root -g root -m 0755 "$deploy_dir/public-home-ssh.sh" "$bridge"
install -o root -g root -m 0440 "$stage/sudoers" "$config"
install -o root -g "$account" -m 0640 "$stage/authorized_keys" "$account_home/.ssh/authorized_keys"
visudo -c >/dev/null
printf 'Installed the restricted %s production receiver.\n' "$account"
