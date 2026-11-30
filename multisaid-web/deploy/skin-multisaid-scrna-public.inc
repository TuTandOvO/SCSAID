# Only the public MultiSAID vhost includes these exact scRNA routes.
# HTML uses the gateway's nonce, form and iframe content security policies.
location ~ "^(?:/CSS/about\-pages\.css|/CSS/animations\.css|/CSS/browse\.css|/CSS/buttons\.css|/CSS/compare\.css|/CSS/design\-system\.css|/CSS/details\.css|/CSS/download\.css|/CSS/gene\-details\.css|/CSS/header\.css|/CSS/help\.css|/CSS/humanbase\-tables\.css|/CSS/newsletter\-modal\.css|/CSS/psospotter\.css|/CSS/search\.css|/CSS/umap\-explorer\.css|/JS/ai\-interpretation\.js|/JS/analysis\-help\.js|/JS/compare\.js|/JS/figure\-export\.js|/JS/micro\-interactions\.js|/JS/newsletter\-modal\.js|/JS/page\-loading\.js|/JS/psospotter\.js|/JS/site\-preferences\.js|/JS/umap\-explorer\.js|/JS/umap\-overlay\-core\.js|/JS/whats\-new\.js|/atlas\-context|/browse\.jsp|/cite\.jsp|/compare\.jsp|/condition\-compare/result|/condition\-compare/status|/condition\-deg\-search|/condition\-deg\-search/status|/condition\-gsea/result|/condition\-gsea/status|/conditions|/contact\.jsp|/cpdb\-api/gmt\-catalog|/cpdb\-api/gmt\-genes|/cpdb\-api/gmt\-sets|/datasets|/deg\-compare/result|/deg\-compare/status|/deg\-per\-celltype/result|/deg\-per\-celltype/status|/deg\-search\.jsp|/details\.jsp|/download\-file|/download\.jsp|/enrichment|/featureplot\.jsp|/feedback\.jsp|/gene\-details|/gene\-search|/gene\-search\.jsp|/gmt\-catalog|/help|/help\.jsp|/help/faq\.md|/help/markers\.md|/help/methods\.md|/help/pdf/Fig1\-overview\.pdf|/help/pdf/dotplot_DE_Human_Gross_Map_top3\.pdf|/help/pdf/dotplot_DE_Mouse_Gross_Map_top3\.pdf|/help/pipeline\.md|/help/usage\.md|/integrated_umap/|/integrated_umap/_dash\-dependencies|/integrated_umap/_dash\-layout|/integrated_umap/_favicon\.ico|/integrated_umap/api/expression|/integrated_umap/api/genes|/integrated_umap/api/umap\-base|/lib/css/jquery\.dataTables\.min\.css|/lib/jquery\-3\.7\.1\.min\.js|/lib/jquery\.dataTables\.min\.js|/lib/jspdf\.umd\.min\.js|/lib/marked\.min\.js|/lib/plotly\-2\.20\.0\.min\.js|/lib/svg2pdf\.umd\.min\.js|/lib/xlsx\.full\.min\.js|/psospotter\.jsp|/psospotter/result|/psospotter/status|/scorpion|/site\-search|/subscribe|/umap_obs_options|/umap_pdf|/umap_png|/whats\-new\.jsp|/integrated_umap/_dash-component-suites/(?:[\w@.-]+/)*[\w@.-]+\.js)$" {
    limit_except GET { deny all; }
    limit_req zone=multisaid_api_client burst=24 nodelay;
    limit_req zone=multisaid_api_host burst=36 nodelay;
    limit_req_status 429;
    limit_conn multisaid_api_connections 18;
    limit_conn_status 429;

    proxy_connect_timeout 2s;
    proxy_send_timeout 10s;
    proxy_read_timeout 132s;
    proxy_pass_request_headers off;
    proxy_set_header Host $host;
    proxy_set_header Cookie $http_cookie;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_redirect off;
    proxy_pass http://127.0.0.1:9197;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}

# Existing analysis jobs and their scoped polling; the gateway checks Origin and action.
location ~ "^(?:/ai\-interpretation|/condition\-compare|/condition\-gsea|/cpdb\-api|/deg\-compare|/deg\-per\-celltype|/integrated_umap/_dash\-update\-component)$" {
    limit_except GET POST { deny all; }
    limit_req zone=multisaid_api_client burst=24 nodelay;
    limit_req zone=multisaid_api_host burst=36 nodelay;
    limit_req_status 429;
    limit_conn multisaid_api_connections 18;
    limit_conn_status 429;

    proxy_connect_timeout 2s;
    proxy_send_timeout 10s;
    proxy_read_timeout 330s;
    client_max_body_size 8m;
    access_log off;
    proxy_pass_request_headers off;
    proxy_set_header Host $host;
    proxy_set_header Cookie $http_cookie;
    proxy_set_header Content-Type $http_content_type;
    proxy_set_header Content-Length $content_length;
    proxy_set_header Origin $http_origin;
    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;
    proxy_set_header X-scSAID-Provider-Key $http_x_scsaid_provider_key;
    proxy_redirect off;
    proxy_pass http://127.0.0.1:9197;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}

# Match scSAID's effective production upload size and cap simultaneous uploads.
location = /psospotter {
    limit_except POST { deny all; }
    limit_req zone=multisaid_api_client burst=24 nodelay;
    limit_req zone=multisaid_api_host burst=36 nodelay;
    limit_req_status 429;
    limit_conn multisaid_scrna_upload_host 2;
    limit_conn_status 429;

    proxy_connect_timeout 2s;
    proxy_send_timeout 130s;
    proxy_read_timeout 130s;
    client_max_body_size 50m;
    access_log off;
    proxy_pass_request_headers off;
    proxy_set_header Host $host;
    proxy_set_header Cookie $http_cookie;
    proxy_set_header Content-Type $http_content_type;
    proxy_set_header Content-Length $content_length;
    proxy_set_header Origin $http_origin;
    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;
    proxy_redirect off;
    proxy_pass http://127.0.0.1:9197;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}

location = /feedback {
    limit_except GET POST { deny all; }
    limit_req zone=multisaid_api_client burst=24 nodelay;
    limit_req zone=multisaid_api_host burst=36 nodelay;
    limit_req_status 429;
    limit_conn multisaid_api_connections 18;
    limit_conn_status 429;

    proxy_connect_timeout 2s;
    proxy_send_timeout 10s;
    proxy_read_timeout 25s;
    client_max_body_size 4k;
    access_log off;
    proxy_pass_request_headers off;
    proxy_set_header Host $host;
    proxy_set_header Cookie $http_cookie;
    proxy_set_header Content-Type $http_content_type;
    proxy_set_header Content-Length $content_length;
    proxy_set_header Origin $http_origin;
    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;
    proxy_redirect off;
    proxy_pass http://127.0.0.1:9197;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}
