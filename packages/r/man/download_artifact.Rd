\name{download_artifact}
\alias{download_artifact}
\alias{list_artifacts}
\title{Access a versioned MultiSAID release}
\usage{
list_artifacts(manifest_url)

download_artifact(manifest_url, artifact_id, destination)
}
\arguments{
  \item{manifest_url}{URL of an immutable MultiSAID JSON artifact manifest.}
  \item{artifact_id}{Identifier listed in the manifest.}
  \item{destination}{New local file path in an existing directory.}
}
\value{
  \code{list_artifacts()} returns a list named by artifact ID.
  \code{download_artifact()} invisibly returns the destination path after
  verifying the file size and SHA-256 digest.
}
\description{
List the files in a versioned MultiSAID release and download them by artifact ID.
Use HTTPS for release manifests. HTTP is supported for local loopback testing.
}
