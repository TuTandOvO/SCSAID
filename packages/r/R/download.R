single_string <- function(x) {
  is.character(x) && length(x) == 1L && !is.na(x) && nzchar(x)
}

request_handle <- function(url) {
  if (!single_string(url)) stop("Supply a manifest URL.", call. = FALSE)
  https <- grepl("^https://[^/@?#[:space:]]+([/?#]|$)", url)
  loopback <- grepl("^http://(localhost|127[.]0[.]0[.]1|\\[::1\\])(:[0-9]+)?(/|$)", url)
  if (!https && !loopback) {
    stop("Use an HTTPS manifest URL or an HTTP loopback URL.", call. = FALSE)
  }
  handle <- curl::new_handle(
    followlocation = FALSE, connecttimeout = 30L,
    low_speed_limit = 1L, low_speed_time = 60L
  )
  if ("protocols_str" %in% names(curl::curl_options("protocols"))) {
    curl::handle_setopt(handle, protocols_str = if (https) "https" else "http")
  } else {
    curl::handle_setopt(handle, protocols = if (https) 2L else 1L)
  }
  handle
}

list_artifacts <- function(manifest_url) {
  handle <- request_handle(manifest_url)
  con <- curl::curl(manifest_url, "rb", handle = handle)
  on.exit(close(con), add = TRUE)
  limit <- 16L * 1024L * 1024L
  payload <- readBin(con, "raw", n = limit + 1L)
  if (length(payload) > limit) stop("Manifest exceeds 16 MiB.", call. = FALSE)
  manifest <- jsonlite::fromJSON(rawToChar(payload), simplifyVector = FALSE)
  if (!is.list(manifest) || !identical(manifest[["schema_version"]], "1") ||
      !single_string(manifest[["release"]]) || !is.list(manifest[["artifacts"]]) ||
      !is.null(names(manifest[["artifacts"]]))) {
    stop("Invalid MultiSAID manifest fields.", call. = FALSE)
  }
  records <- manifest[["artifacts"]]
  ids <- character(length(records))
  for (i in seq_along(records)) {
    row <- records[[i]]
    if (!is.list(row)) stop("Invalid artifact record.", call. = FALSE)
    id <- row[["id"]]
    path <- row[["path"]]
    size <- row[["bytes"]]
    hash <- row[["sha256"]]
    if (!single_string(id) || !single_string(path) ||
        !grepl("^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$", path) ||
        any(strsplit(path, "/", fixed = TRUE)[[1]] %in% c(".", "..")) ||
        !is.numeric(size) || length(size) != 1L || !is.finite(size) ||
        size < 0 || size >= 2^53 || size != floor(size) ||
        !single_string(hash) || !grepl("^[0-9a-f]{64}$", hash)) {
      stop("Invalid artifact record.", call. = FALSE)
    }
    ids[[i]] <- id
  }
  if (anyDuplicated(ids)) stop("Duplicate artifact IDs.", call. = FALSE)
  stats::setNames(records, ids)
}

download_artifact <- function(manifest_url, artifact_id, destination) {
  if (!single_string(artifact_id) || !single_string(destination)) {
    stop("Supply an artifact ID and destination path.", call. = FALSE)
  }
  row <- list_artifacts(manifest_url)[[artifact_id]]
  if (is.null(row)) stop("Unknown artifact ID.", call. = FALSE)
  destination <- path.expand(destination)
  link <- Sys.readlink(destination)
  if (file.exists(destination) || (!is.na(link) && nzchar(link))) {
    stop("Destination already exists.", call. = FALSE)
  }
  url_path <- sub("[?#].*$", "", manifest_url)
  base <- sub("[^/]*$", "", url_path)
  if (!grepl("://[^/]+/", base)) stop("Manifest URL needs a path.", call. = FALSE)
  url <- paste0(base, row[["path"]])
  pending <- tempfile(".multisaid-", tmpdir = dirname(destination))
  on.exit(unlink(pending), add = TRUE)
  handle <- request_handle(url)
  curl::handle_setopt(handle, maxfilesize_large = row[["bytes"]])
  curl::curl_download(url, pending, mode = "wb", handle = handle)
  size <- file.size(pending)
  hash <- digest::digest(pending, algo = "sha256", file = TRUE, serialize = FALSE)
  if (is.na(size) || size != row[["bytes"]] || hash != row[["sha256"]]) {
    stop("Size or SHA-256 mismatch.", call. = FALSE)
  }
  if (!file.link(pending, destination)) {
    stop("Could not publish the verified file at the destination.", call. = FALSE)
  }
  invisible(destination)
}
