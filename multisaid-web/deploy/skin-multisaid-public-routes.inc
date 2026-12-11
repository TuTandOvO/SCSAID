# Include inside the public HTTPS server or an isolated loopback staging server.
# These routes talk to the individual read-only services on loopback.
# Public ATAC downstream routes use the separately installed
# skin-multisaid-downstream.conf, whose port follows its active release.
location = /api { return 404; }
location /api/ { return 404; }
location = /review { return 404; }
location /review/ { return 404; }

location ~ ^/review/(atac|spatial|wgbs|mirna|chromatin)/(index\.html)?$ {
    limit_except GET { deny all; }
    try_files $uri $uri/ =404;
}

location ~ ^/api/inventory/(atac|spatial|wgbs|mirna|chromatin)/(datasets|detail|query)$ {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9195;
}

location = /api/inventory/mirna/expression-profile {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9195;
}

location ~ ^/api/review/atac/(catalog|interval)$ {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9190;
}

location = /api/atac/matrix {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9208;
}

location ~ ^/api/review/spatial/(catalog|slide|histology|search|expression)$ {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9191;
}

location ~ ^/api/review/mirna/(catalog|search|profile)$ {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9192;
}

location ~ ^/api/review/chromatin/(catalog|interval)$ {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9193;
}

location = /api/chromatin/matrix {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9206;
}

location = /api/chromatin/annotations {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9207;
}

location = /api/chromatin/states {
    if ($host != skin-multisaid.com) { return 404; }
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9212;
}

location ~ ^/api/review/wgbs/(catalog|bins)$ {
    include /etc/nginx/snippets/skin-multisaid-public-api-proxy.conf;
    proxy_pass http://127.0.0.1:9194;
}

# Files exist here only after the versioned data release is approved and staged.
location = /data { return 404; }
location /data/ { return 404; }

# The public build writes these checksum-pinned, licensed reference documents
# to the active document root when built with --public-mirna-evidence.
location = /data/mirna-targets/target-evidence-v4.json {
    limit_except GET { deny all; }
    default_type application/json;
    try_files $uri =404;
}

location = /data/mirna-enrichment/target-enrichment-v98.json {
    limit_except GET { deny all; }
    default_type application/json;
    try_files $uri =404;
}

location = /data/20261125-chromatin-v1/release-manifest.json {
    root /srv/multisaid/public;
    limit_except GET { deny all; }
    disable_symlinks on from=/srv/multisaid/public/data/20261125-chromatin-v1;
    default_type application/json;
    try_files $uri =404;
}

location ~ ^/data/20261125-chromatin-v1/artifacts/chromatin/cataloged/data/(peaks/final|peaks/replicates|portable/peaks|tracks/bigwig)/([A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(bed\.gz|broadPeak\.gz|narrowPeak\.gz|gz\.tbi|bb|bw)$ {
    root /srv/multisaid/public;
    limit_except GET { deny all; }
    disable_symlinks on from=/srv/multisaid/public/data/20261125-chromatin-v1;
    limit_conn multisaid_download_client 2;
    limit_conn multisaid_download_host 8;
    limit_conn_status 429;
    limit_rate_after 32m;
    limit_rate 4m;
    max_ranges 1;

    types {}
    default_type application/octet-stream;
    gzip off;
    add_header Content-Disposition attachment;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    add_header Content-Security-Policy "default-src 'none'; frame-ancestors 'none'" always;
    try_files $uri =404;
}
