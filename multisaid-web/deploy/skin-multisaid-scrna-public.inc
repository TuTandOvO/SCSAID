# The public scRNA gateway provides bounded reads and public files on MultiSAID.
location ~ ^/(?:browse\.jsp|details\.jsp|site-search|download\.jsp|download-file|help(?:\.jsp)?|CSS/(?:design-system|buttons|animations|browse|details|download|help)\.css|JS/(?:micro-interactions|site-preferences)\.js|lib/marked\.min\.js|help/(?:faq|methods|markers|pipeline|usage)\.md|help/pdf/(?:Fig1-overview|dotplot_DE_(?:Human|Mouse)_Gross_Map_top3)\.pdf)$ {
    limit_except GET { deny all; }
    limit_req zone=multisaid_api_client burst=24 nodelay;
    limit_req zone=multisaid_api_host burst=36 nodelay;
    limit_req_status 429;
    limit_conn multisaid_api_connections 18;
    limit_conn_status 429;

    proxy_connect_timeout 2s;
    proxy_send_timeout 4s;
    proxy_read_timeout 22s;
    proxy_pass_request_body off;
    proxy_pass_request_headers off;
    proxy_set_header Content-Length "";
    proxy_hide_header Set-Cookie;
    proxy_redirect off;
    proxy_pass http://127.0.0.1:9197;

    # Use the gateway's nonce and same-origin form policy on its HTML responses.
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}
