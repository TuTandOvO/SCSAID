# Confined to the private MultiSAID virtual host.
location ~ ^/(?:download\.jsp|download-file|help(?:\.jsp)?|CSS/(?:download|help)\.css|lib/marked\.min\.js|help/(?:faq|methods|markers|pipeline|usage)\.md|help/pdf/(?:Fig1-overview|dotplot_DE_(?:Human|Mouse)_Gross_Map_top3)\.pdf)$ {
    limit_except GET { deny all; }
    proxy_connect_timeout 2s;
    proxy_read_timeout 20s;
    proxy_set_header Authorization "";
    proxy_set_header Host $host;
    proxy_pass http://127.0.0.1:9196;

    access_log off;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header Referrer-Policy "same-origin" always;
}

location ~ ^/(?:browse\.jsp|details\.jsp|site-search|CSS/(?:design-system|buttons|animations|browse|details|humanbase-tables)\.css|lib/(?:css/jquery\.dataTables\.min\.css|(?:jquery-3\.7\.1\.min|jquery\.dataTables\.min|xlsx\.full\.min|plotly-2\.20\.0\.min|jspdf\.umd\.min|svg2pdf\.umd\.min)\.js)|JS/(?:site-preferences|micro-interactions|figure-export|analysis-help|ai-interpretation|page-loading)\.js|umap_(?:obs_options|png|pdf)|datasets|deg-(?:per-celltype|compare)(?:/(?:status|result))?|enrichment|scorpion|cpdb-api(?:/gmt-(?:catalog|sets|genes))?|ai-interpretation|integrated_umap/(?:_dash-(?:layout|dependencies|update-component|component-suites/.+\.js)|_favicon\.ico)?)$ {
    limit_except GET POST { deny all; }
    client_max_body_size 8m;
    proxy_connect_timeout 2s;
    proxy_read_timeout 330s;
    proxy_set_header Authorization "";
    proxy_set_header Host $host;
    proxy_pass http://127.0.0.1:9196;

    access_log off;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header Referrer-Policy "same-origin" always;
}
