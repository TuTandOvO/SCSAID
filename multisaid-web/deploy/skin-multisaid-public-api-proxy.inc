# Shared limits for the public, read-only API locations.
limit_except GET { deny all; }
limit_req zone=multisaid_api_client burst=12 nodelay;
limit_req zone=multisaid_api_host burst=36 nodelay;
limit_req_status 429;
limit_conn multisaid_api_connections 18;
limit_conn_status 429;

proxy_connect_timeout 2s;
proxy_send_timeout 4s;
proxy_read_timeout 8s;
proxy_pass_request_body off;
proxy_pass_request_headers off;
proxy_set_header Content-Length "";
proxy_set_header X-MultiSAID-Public 1;
proxy_hide_header X-Content-Type-Options;
proxy_hide_header X-Powered-By;
proxy_hide_header Set-Cookie;
proxy_redirect off;
