"""Stage an immutable query adapter. Public routing is a separate managed transaction."""
from pathlib import Path
import hashlib, os, subprocess, sys
BASE=Path("/srv/scsaid-epigenomics/analysis-public/releases")
def install():
    root=Path(__file__).resolve().parent
    assert root.parent==BASE and root.name.isalnum() and os.getuid()==0
    for p in (root,*root.iterdir()):
        assert p.resolve()==p and p.stat().st_uid==0 and not p.stat().st_mode & 0o022
    subprocess.run(["sha256sum","-c","SHA256SUMS"],cwd=root,check=True)
    name="multisaid-analysis-"+root.name
    units={"socket":f"""[Unit]
Description=multiSAID reviewed results

[Socket]
ListenStream=/run/{name}.sock
SocketUser=www-data
SocketMode=0660
RemoveOnStop=yes

[Install]
WantedBy=sockets.target
""","service":f"""[Unit]
Description=multiSAID public result selection

[Service]
User=www-data
Group=www-data
ExecStart=/usr/bin/python3 -B -s {root}/analysis_gateway.py
WorkingDirectory={root}
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX
CapabilityBoundingSet=
MemoryMax=1500M
TasksMax=16
Restart=on-failure
"""}
    for ext,content in units.items():
        dest=Path("/etc/systemd/system")/(name+"."+ext)
        if dest.exists():
            assert dest.read_text()==content and not dest.is_symlink()
        else:
            with dest.open("x") as f:f.write(content)
    subprocess.run(["systemctl","daemon-reload"],check=True)
    subprocess.run(["systemctl","enable","--now",name+".socket"],check=True)
if __name__=="__main__":install()
