"""Serve bounded queries against the private MultiSAID inventory and its read-only indexes."""

import argparse
from contextlib import closing
from http import HTTPStatus
import json
import logging
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qs, urlsplit
from wsgiref.simple_server import make_server


ASSAYS = ("atac", "spatial", "wgbs", "mirna", "chromatin")
PREFIX = "/api/inventory/"
PAGE_SIZE = 25
QUERY_SIZE = 50
TEXT_FIELDS = ("label", "sample", "study", "species", "reference", "platform")
FACETS = ("species", "study", "platform")
MAX_OFFSET = 100_000


class RequestError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def parameters(raw, required, optional=()):
    if len(raw) > 2000:
        raise RequestError("The query is too long.")
    try:
        pairs = parse_qs(raw, strict_parsing=True, keep_blank_values=True, errors="strict", max_num_fields=9)
    except ValueError as error:
        raise RequestError("Invalid query parameters.") from error
    if (set(required) - pairs.keys() or pairs.keys() - set(required) - set(optional)
            or any(len(values) != 1 for values in pairs.values())):
        raise RequestError("Provide each supported parameter at most once.")
    return {key: values[0] for key, values in pairs.items()}


def integer(value, maximum):
    if not re.fullmatch(r"[0-9]{1,10}", value) or int(value) > maximum:
        raise RequestError("The numeric parameter is out of bounds.")
    return int(value)


def text_filter(value):
    if len(value) > 128 or any(ord(char) < 32 for char in value):
        raise RequestError("Enter a search term of up to 128 characters.")
    return value.strip()


def is_scalar(value):
    return value is None or type(value) in (str, bool, int, float)


def valid_identity(value):
    return isinstance(value, str) and 0 < len(value) <= 360 and not any(
        char in "/\\" or ord(char) < 32 for char in value
    )


def checked_row(row, columns):
    if not isinstance(row, list) or len(row) != len(columns) or not all(map(is_scalar, row)):
        raise ValueError("Unexpected index row shape.")
    return row


def quick_link(url, assay):
    parts = urlsplit(url)
    if (parts.scheme or parts.netloc or parts.fragment or parts.path != f"/review/{assay}/"
            or not valid_identity(parameters(parts.query, ("dataset",))["dataset"])):
        raise ValueError("Invalid private reviewer link.")
    return url


def paged(data, offset, limit):
    return {"rows": data[:limit], "offset": offset,
            "next_offset": offset + limit if len(data) > limit and offset + limit <= MAX_OFFSET else None}


class Inventory:
    def __init__(self, root, assays=ASSAYS):
        self.root = root.resolve(strict=True)
        self.by_assay = {}
        self.facets = {}
        for assay in assays:
            directory = self.root / assay
            records = json.loads((directory / "records.json").read_text(encoding="utf-8"))
            if not isinstance(records, list) or not records:
                raise ValueError(f"No inventory records for {assay}.")
            self.by_assay[assay] = {}
            for value in records:
                key = value["id"]
                if not valid_identity(key) or key in self.by_assay[assay]:
                    raise ValueError(f"Missing or repeated identity in {assay}.")
                record = {"id": key, **{field: value.get(field) for field in TEXT_FIELDS}}
                if (not all(isinstance(record[field], str) and record[field] for field in ("label", "sample"))
                        or any(item is not None and not isinstance(item, str) for item in record.values())):
                    raise ValueError(f"Invalid inventory metadata in {assay}.")
                metrics = value["metrics"]
                if not isinstance(metrics, dict) or not all(map(is_scalar, metrics.values())):
                    raise ValueError(f"Invalid metrics in {assay}.")
                record["metrics"] = metrics
                record["tools"] = self.tools(value["tools"], directory)
                if value.get("review_url"):
                    record["review_url"] = quick_link(value["review_url"], assay)
                if not record["tools"] and "review_url" not in record:
                    raise ValueError(f"Dataset has no available tools in {assay}.")
                self.by_assay[assay][key] = record
            self.facets[assay] = {
                field: sorted({row[field] for row in self.by_assay[assay].values() if row[field]}, key=str.casefold)
                for field in FACETS
            }

    @staticmethod
    def tools(values, directory):
        if not isinstance(values, list):
            raise ValueError("Invalid dataset tools.")
        result = {}
        for value in values:
            key, kind, columns = value["id"], value["kind"], value["columns"]
            if (not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key) or key in result
                    or kind not in {"table", "feature", "region"} or not isinstance(columns, list)
                    or not 1 <= len(columns) <= 18 or not all(isinstance(col, str) and col for col in columns)):
                raise ValueError("Invalid dataset tool description.")
            tool = {field: value[field] for field in ("id", "kind", "title", "description", "columns")}
            if not all(isinstance(tool[field], str) and tool[field] for field in ("title", "description")):
                raise ValueError("A dataset tool lacks a title or description.")
            if kind == "table":
                if len(value["rows"]) > 400:
                    raise ValueError("Inline dataset table exceeds its row limit.")
                tool["rows"] = [checked_row(row, columns) for row in value["rows"]]
            elif not (directory / "query.sqlite3").is_file():
                raise ValueError(f"Missing query index in {directory.name}.")
            elif kind == "region":
                span = value.get("max_span", 1_000_000)
                if type(span) is not int or not 1 <= span <= 20_000_000:
                    raise ValueError("Invalid genomic query limit.")
                tool["max_span"] = span
            if "example" in value:
                tool["example"] = value["example"]
            result[key] = tool
        return result

    def search(self, assay, raw):
        args = parameters(raw, (), (*FACETS, "q", "offset"))
        phrase = text_filter(args.get("q", "")).casefold().split()
        offset = integer(args.get("offset", "0"), MAX_OFFSET)
        matches = []
        for record in self.by_assay[assay].values():
            summary = {key: record[key] for key in ("id", *TEXT_FIELDS)}
            content = " ".join(item for item in summary.values() if item).casefold()
            if (all(term in content for term in phrase)
                    and all(not args.get(field) or args[field] == record[field] for field in FACETS)):
                matches.append(summary)
        return {**paged(matches[offset:offset + PAGE_SIZE + 1], offset, PAGE_SIZE), "matches": len(matches),
                "total": len(self.by_assay[assay]), "facets": self.facets[assay], "mode": "private_review"}

    def record(self, assay, dataset):
        try:
            return self.by_assay[assay][dataset]
        except KeyError:
            raise RequestError("This dataset is unavailable.", HTTPStatus.NOT_FOUND) from None

    def detail(self, assay, raw):
        record = self.record(assay, parameters(raw, ("dataset",))["dataset"])
        return {**record, "tools": [{key: val for key, val in tool.items() if key != "rows"}
                                   for tool in record["tools"].values()]}

    def expression_profile(self, assay, raw):
        if assay != "mirna":
            raise RequestError("This resource is unavailable.", HTTPStatus.NOT_FOUND)
        record = self.record(assay, parameters(raw, ("dataset",))["dataset"])
        columns = record["tools"]["mature_expression"]["columns"]
        database = self.root / assay / "query.sqlite3"
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            # Each detected cluster is indexed once per alias. Return it once per sample.
            result = db.execute("SELECT DISTINCT values_json FROM feature WHERE dataset=? AND tool=?",
                                (record["id"], "mature_expression"))
            rows = [checked_row(json.loads(value), columns) for value, in result]
        if len(rows) != record["metrics"]["Detected mature clusters"]:
            raise ValueError("Incomplete sample profile.")
        return {"dataset": record["id"], "columns": columns, "rows": rows}

    def query(self, assay, raw):
        args = parameters(raw, ("dataset", "tool"), ("offset", "q", "chrom", "start", "end"))
        record = self.record(assay, args["dataset"])
        tool = record["tools"].get(args["tool"])
        if tool is None:
            raise RequestError("This analysis is unavailable for the dataset.", HTTPStatus.NOT_FOUND)
        offset = integer(args.get("offset", "0"), MAX_OFFSET)
        if tool["kind"] == "region":
            chrom = args.get("chrom", "")
            start = integer(args.get("start", ""), 1_000_000_000)
            end = integer(args.get("end", ""), 1_000_000_000)
            if ("q" in args or not re.fullmatch(r"[A-Za-z0-9_.-]{1,60}", chrom)
                    or not 1 <= end - start <= tool["max_span"]):
                raise RequestError("Choose a chromosome and an interval within the displayed limit.")
            statement = ("SELECT values_json FROM region WHERE dataset=? AND tool=? AND chrom=? "
                         "AND start<? AND end>? ORDER BY start,end LIMIT ? OFFSET ?")
            bindings = (record["id"], tool["id"], chrom, end, start)
        else:
            if args.keys() & {"chrom", "start", "end"}:
                raise RequestError("This analysis searches values rather than genomic coordinates.")
            phrase = text_filter(args.get("q", ""))
            if tool["kind"] == "table":
                needle = phrase.casefold()
                rows = [row for row in tool["rows"] if needle in " ".join(map(str, row)).casefold()]
                return {"columns": tool["columns"], **paged(rows[offset:offset + QUERY_SIZE + 1], offset, QUERY_SIZE)}
            pattern = phrase.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
            statement = ("SELECT values_json FROM feature WHERE dataset=? AND tool=? AND "
                         "(name LIKE ? ESCAPE '!' OR label LIKE ? ESCAPE '!') "
                         "GROUP BY values_json ORDER BY min(name) COLLATE NOCASE,values_json LIMIT ? OFFSET ?")
            bindings = (record["id"], tool["id"], pattern, pattern)
        database = self.root / assay / "query.sqlite3"
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            results = db.execute(statement, (*bindings, QUERY_SIZE + 1, offset))
            rows = [checked_row(json.loads(entry[0]), tool["columns"]) for entry in results]
        return {"columns": tool["columns"], **paged(rows, offset, QUERY_SIZE)}


def application(inventory):
    routes = {"datasets": inventory.search, "detail": inventory.detail, "query": inventory.query,
              "expression-profile": inventory.expression_profile}

    def dispatch(environ, respond):
        try:
            path = environ["PATH_INFO"]
            suffix = path.removeprefix(PREFIX).split("/")
            if (not path.startswith(PREFIX) or len(suffix) != 2
                    or suffix[0] not in ASSAYS or suffix[1] not in routes):
                raise RequestError("This resource is unavailable.", HTTPStatus.NOT_FOUND)
            if environ["REQUEST_METHOD"] != "GET":
                raise RequestError("Use GET for this resource.", HTTPStatus.METHOD_NOT_ALLOWED)
            data = routes[suffix[1]](suffix[0], environ.get("QUERY_STRING", ""))
            body = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
            status = HTTPStatus.OK
        except RequestError as error:
            status = error.status
            body = json.dumps({"error": str(error)}).encode("utf-8")
        except (sqlite3.Error, ValueError, OSError):
            logging.exception("Inventory query failed")
            status = HTTPStatus.SERVICE_UNAVAILABLE
            body = b'{"error":"The dataset index is temporarily unavailable."}'
        headers = [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(body))),
                   ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")]
        if status == HTTPStatus.METHOD_NOT_ALLOWED:
            headers.append(("Allow", "GET"))
        respond(f"{status.value} {status.phrase}", headers)
        return [body]

    return dispatch


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("inventory", type=Path)
    cli.add_argument("--port", default=9195, type=int)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    catalog = Inventory(args.inventory)
    if args.check:
        print(json.dumps({key: len(rows) for key, rows in catalog.by_assay.items()}, sort_keys=True))
    else:
        with make_server("127.0.0.1", args.port, application(catalog)) as server:
            server.serve_forever()
