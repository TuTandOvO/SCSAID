"""Render the draw-icons geometry as filled Vellum symbols."""

import json
import re
import xml.etree.ElementTree as ET


SVG = "http://www.w3.org/2000/svg"
SPRITE_URL = "/assets/vellum-icons.svg"
ASSAY_ICONS = {
    "scrna": "cell-transcript",
    "accessibility": "open-chromatin",
    "spatial": "spotted-section",
    "methylation": "methylated-dna",
    "mirna": "rna-hairpin",
    "chromatin": "tagged-nucleosome",
}


def icon(name, size=18):
    return (f'<svg class="concept-icon" width="{size}" height="{size}" aria-hidden="true" focusable="false">'
            f'<use href="{SPRITE_URL}#{name}"></use></svg>')


def write_sprite(root, destination):
    # The icons.yaml file uses the JSON subset of YAML to retain a stdlib-only site build.
    config = json.loads((root / "icons.yaml").read_text(encoding="utf-8"))
    dna = config["dna"]
    viewbox = f'0 0 {dna["grid"]} {dna["grid"]}'
    sprite = ET.Element("svg", {"xmlns": SVG})
    source_dir = root / config["dir"] / "source"
    geometry_attributes = {
        "path": {"d"}, "circle": {"cx", "cy", "r"}, "ellipse": {"cx", "cy", "rx", "ry"},
        "polygon": {"points"}, "rect": {"x", "y", "width", "height", "rx", "ry"},
    }

    for path in sorted(source_dir.glob("*.svg")):
        source = ET.parse(path).getroot()
        if (source.tag != f"{{{SVG}}}svg" or source.get("viewBox") != viewbox
                or not re.fullmatch(r"[a-z][a-z0-9-]*", path.stem)):
            raise ValueError(f"Invalid Vellum canvas or icon name in {path.name}")
        layers = {"silhouette": [], "detail": []}
        for element in source:
            tag = element.tag.removeprefix(f"{{{SVG}}}")
            attributes = dict(element.attrib)
            role = attributes.pop("data-role", None)
            if (tag not in geometry_attributes or role not in layers or len(element)
                    or attributes.keys() - geometry_attributes[tag]):
                raise ValueError(f"Expected flat Vellum geometry in {path.name}")
            if tag == "path" and not all(part.strip().lower().endswith("z")
                                        for part in re.findall(r"[Mm][^Mm]*", attributes.get("d", ""))):
                raise ValueError(f"Expected closed Vellum paths in {path.name}")
            layers[role].append(ET.Element(tag, attributes))
        if not all(layers.values()):
            raise ValueError(f"Expected translucent and opaque geometry in {path.name}")

        symbol = ET.SubElement(sprite, "symbol", {
            "id": path.stem, "viewBox": viewbox, "fill": "currentColor", "fill-rule": "evenodd", "stroke": "none",
        })
        shade = ET.SubElement(symbol, "g", {"opacity": str(dna["duotoneOpacity"])})
        shade.extend(layers["silhouette"])
        symbol.extend(layers["detail"])

    if not len(sprite):
        raise ValueError("No Vellum icon sources were found")
    ET.indent(sprite, space="  ")
    destination.write_text(ET.tostring(sprite, encoding="unicode") + "\n", encoding="utf-8")
