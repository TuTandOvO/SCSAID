import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"ops"))
import analysis_gateway as g


class PublicResponses(unittest.TestCase):
    def request(self, module, query, payload):
        with patch.object(g,"read",return_value=payload):
            return json.loads(g.query("/api/review/"+module+"/analysis?"+query)[1])

    def test_review_is_scientific(self):
        data=self.request("spatial","view=overview-map",dict(version="st_scientific_review_20261202_01",
            public_admission="HOLD",ids=["a","b"],x=[0,4],note="/home/user/f.tsv contact@example.org"))
        self.assertEqual((data["access"],data["review_status"]),("public","HOLD"))
        self.assertEqual(data["x"],[0,4])
        self.assertNotIn("user",data["note"])
        self.assertNotIn("@",data["note"])

    def test_legacy_duplicate_and_foreign_routes(self):
        for path in ("spatial/analysis?view=analysis","spatial/analysis?view=overview-map&v%69ew=review-index",
                     "mirna/other?view=catalog","chromatin/analysis?view=download"):
            with self.assertRaises((ValueError,g.Status)):
                g.params("/api/review/"+path)

    def test_pathway_identifiers_only(self):
        for m,key,idfield in (("wgbs","resource=KEGG","term_id"),("chromatin","set=nearest_up_KEGG","term")):
            raw=dict(rows=[{idfield:"mmu04082","genes":"hidden","members_retained":"hidden","p":0.04}],total=1)
            for q,n in [("",1),("&q=04082",1),("&q=hidden",0)]:
                d=self.request(m,"view=terms&"+key+q,raw)
                self.assertEqual(len(d["rows"]),n)
                self.assertNotIn("hidden",str(d))
                if n:self.assertEqual(d["rows"][0]["p"],0.04)

    def test_mirna_background_and_go(self):
        with self.assertRaises(PermissionError):
            self.request("mirna","view=background&collection=KEGG",{})
        go=[dict(collection="GO",overlap_entrez="1")]
        self.assertEqual(self.request("mirna","view=terms&collection=GO",dict(rows=go))["rows"],go)

    def test_mirna_only_archived_pathways(self):
        p=g.release_mirna.prepare(dict(view="terms",collection="KEGG",contrast="a",gene="b"))
        self.assertEqual(p,dict(view="terms",collection="KEGG",contrast="a"))
        with self.assertRaises(PermissionError):
            g.release_mirna.publish(p,dict(interactive=True))

    def test_spatial_svg_is_bounded_by_mask_and_gene(self):
        with patch.object(g.release_spatial, "coverage", return_value={"records": {}}):
            with self.assertRaises(ValueError):
                g.query("/api/review/spatial/analysis?view=svg-map&dataset=unknown")
        with patch.object(g.release_spatial, "svg_axis", return_value={
                "dataset":"x", "axis_key":"a", "ids":["one"], "x":[1], "y":[2],
                "values":{"A":[4], "B":[0]}}):
            path = "/api/review/spatial/analysis?dataset=x&view="
            position = json.loads(g.query(path+"svg-map")[1])
            self.assertNotIn("values", position)
            gene = json.loads(g.query(path+"svg-gene&target=B")[1])
            self.assertEqual((gene["axis_key"],gene["values"]), (position["axis_key"], [0]))
            self.assertNotIn("ids", gene)
            for request in ("svg-gene", "svg-map&target=X", "svg-gene&target=X", "svg-gene&target=A&id=B"):
                with self.assertRaises(ValueError):
                    g.query(path+request)
