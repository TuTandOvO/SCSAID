"""Publish bounded, selected query responses from the existing read-only workers."""
import http.client
from http.server import BaseHTTPRequestHandler
import json
import os
import re
import socket
import socketserver
import threading
from urllib.parse import parse_qsl, urlencode, urlsplit

import release_spatial
import release_epi
import release_mirna

WORKERS = {"spatial": ("st", "spatial"), "wgbs": ("wgbs", "wgbs"),
           "chromatin": ("histone", "histone"), "mirna": ("mirna", "mirna")}
ROUTES = {"/api/review/" + k + "/analysis": k for k in WORKERS}
VIEWS = {
    "spatial": {"review-index", "review-metadata", "review-table", "overview-index",
                "overview-map", "overview-search", "overview-gene", "svg-map", "svg-gene", "composition"},
    "chromatin": {"catalog", "tss", "figure", "comparison", "terms", "regions"},
    "wgbs": {"summary", "sites", "genes", "diff", "terms"},
}
LIMIT = 128 * 1024 * 1024
JSON = "application/json; charset=utf-8"
CREDIT = ("MSigDB 2025.1 (copyright 2004-2025 Broad Institute, MIT and Regents of the University of California), where applicable, "
          "https://www.gsea-msigdb.org/gsea/msigdb_license_terms.jsp . "
          "Gene Ontology Consortium, https://geneontology.org/ . "
          "Adapted from CC BY 4.0 sources https://creativecommons.org/licenses/by/4.0/")
LOCAL = re.compile(rb'/(?:Users|gpfsdata|home|private/tmp|tmp|mnt|scratch|srv|public/home)/[^"\\\s|;]*')
MAIL = re.compile(rb'[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}')
class Status(Exception):
    pass


def params(path):
    u = urlsplit(path)
    if len(path)>8192 or u.scheme or u.netloc or u.fragment or u.path not in ROUTES:
        raise Status(404)
    pairs = parse_qsl(u.query, keep_blank_values=True, errors="strict", strict_parsing=True, max_num_fields=48)
    p = dict(pairs)
    if len(p)!=len(pairs) or any(not k or not (k+v).isprintable() for k,v in pairs):
        raise ValueError
    m = ROUTES[u.path]
    p.setdefault("view", {"wgbs":"summary", "mirna":"catalog"}.get(m,""))
    if m in VIEWS and p["view"] not in VIEWS[m]:
        raise Status(404)
    return u.path, m, p


def read(path, m, p):
    name, marker = WORKERS[m]
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(150)
        s.connect("/run/multisaid-"+name+"-internal/analysis.sock")
        # Send only normalized parameters and the required worker marker.
        target = path+"?"+urlencode(p)
        s.sendall(("GET "+target+" HTTP/1.0\r\nHost: localhost\r\nX-Multisaid-Internal: "+marker+"\r\n\r\n").encode("ascii"))
        with http.client.HTTPResponse(s) as r:
            r.begin()
            if r.status != 200:
                raise Status(r.status if r.status in (400,403,404,429) else 503)
            body = r.read(LIMIT+1)
            if len(body)>LIMIT or (r.length is not None and r.length!=0):
                raise Status(502)
            mime = r.getheader("Content-Type","").split(";")[0]
            if m=="chromatin" and p["view"]=="figure":
                if mime=="image/png" and body.startswith(b"\x89PNG\r\n\x1a\n"):
                    return body
                raise Status(502)
            if mime!="application/json":
                raise Status(502)
            data=json.loads(body)
            if not isinstance(data,dict):
                raise Status(502)
            return data


def query(path):
    route,m,p=params(path)
    def fetch(q):
        return read(route,m,q)
    if m=="spatial":
        d=release_spatial.query(p,fetch)
        if d.get("version")!="st_scientific_review_20261202_01":
            raise Status(503)
        d.update(access="public",public_admission="public",review_status=d.get("public_admission"),
                 attribution=CREDIT)
    elif m=="mirna":
        d=release_mirna.publish(p,fetch(release_mirna.prepare(p)))
    elif p["view"]=="terms" and p.get("q","").strip() and (
        (m=="wgbs" and p.get("resource")=="KEGG") or
        (m=="chromatin" and p.get("set","").endswith("_KEGG"))):
        d=release_epi.search(m,p,fetch)
    else:
        raw=fetch(release_epi.prepare(m,p))
        if isinstance(raw,bytes):
            return "image/png",raw
        d=release_epi.publish(m,p,raw)
    body=json.dumps(d,allow_nan=False,ensure_ascii=False,separators=(",",":")).encode()
    body=LOCAL.sub(b"[source]",body)
    if b"@" in body:
        body=MAIL.sub(b"[contact removed]",body)
    return JSON,body


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_GET(self):
        code=200
        try:
            mime,body=query(self.path)
        except Exception as e:
            if isinstance(e,Status):
                code=e.args[0]
            elif isinstance(e,PermissionError):
                code=403
            elif isinstance(e,(ValueError,KeyError)):
                code=400
            else:
                print("Query failure",type(e).__name__,flush=True)
                code=503
            msg={400:"Invalid analysis selection.",403:"This request includes restricted reference material.",
                 404:"No applicable indexed result.",429:"Please retry shortly."}.get(code,"Analysis temporarily unavailable.")
            mime,body=JSON,json.dumps({"error":msg}).encode()
        self.send_response(code)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.end_headers()
        if self.command=="GET":
            self.wfile.write(body)

    do_HEAD=do_GET


class Server(socketserver.ThreadingMixIn,socketserver.UnixStreamServer):
    slots=threading.BoundedSemaphore(8)
    daemon_threads=True

    def process_request(self,request,address):
        self.slots.acquire()
        try:
            super().process_request(request,address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self,*args):
        try:
            super().process_request_thread(*args)
        finally:
            self.slots.release()


if __name__=="__main__":
    if os.environ.get("LISTEN_PID")!=str(os.getpid()) or os.environ.get("LISTEN_FDS")!="1":
        raise SystemExit("Requires the managed Unix socket")
    with Server("",Handler,bind_and_activate=False) as server:
        server.socket.close()
        server.socket=socket.socket(fileno=3)
        if server.socket.family!=socket.AF_UNIX:
            raise SystemExit("Expected a Unix socket")
        server.serve_forever()
