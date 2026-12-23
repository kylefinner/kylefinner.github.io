#!/usr/bin/env python3
"""Make the site readable by search engines and AI crawlers that do not run JavaScript.

  python3 scripts/build_search_content.py

The homepage's cluster gallery and publication list are drawn by JavaScript from
assets/data/*.json, so a crawler that only reads the HTML would see neither. This
script writes the same content into the page as plain HTML and keeps the other
crawler-facing files in step with the data:

  index.html    between the <!-- static:...:start/end --> markers:
                  clusters      every cluster's name, notes, papers and data links
                  publications  the full publication list
                  jsonld        schema.org records for the first-author papers
                (visitors with JavaScript never see these blocks: the page hides
                 them and draws the interactive versions instead)
  sitemap.xml   the pages worth indexing, with their last-changed dates from git
  llms.txt      a plain-text summary of the site for AI tools

Run it after scripts/update_publications.py (which calls it for you) or after
editing assets/data/clusters.json.
"""

import html
import json
import re
import subprocess
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://kylefinner.github.io/"
INDEX = ROOT / "index.html"

JOURNALS = {
    "The Astrophysical Journal": "ApJ",
    "The Astrophysical Journal Letters": "ApJL",
    "The Astrophysical Journal Supplement Series": "ApJS",
    "Monthly Notices of the Royal Astronomical Society": "MNRAS",
    "Astronomy & Astrophysics": "A&A",
    "Astronomy &amp; Astrophysics": "A&A",
}
DOWNLOAD_LABELS = [("color_jpg", "Colour image (JPG)"), ("wcs_head", "WCS header"), ("mass_map", "Weak-lensing mass map (FITS)")]

# Pages for the sitemap: (path on the site, file whose git history dates it)
PAGES = [
    ("", "index.html"),
    ("a3128_roman.html", "a3128_roman.html"),
    ("mc2_viewer.html", "mc2_viewer.html"),
    ("cluster_dashboard/", "cluster_dashboard/index.html"),
    ("cluster_dashboard/methods.html", "cluster_dashboard/methods.html"),
    ("xlssc122.html", "xlssc122.html"),
    ("images/KFCV_2024.pdf", "images/KFCV_2024.pdf"),
]

esc = html.escape


def load(name):
    return json.loads((ROOT / "assets" / "data" / name).read_text())


def citation(p):
    journal = JOURNALS.get(p["journal"], p["journal"])
    where = " ".join(x for x in [journal, ", ".join(x for x in [p["volume"], p["page"]] if x)] if x)
    authors = (p["first_author"] + (" et al." if p["n_authors"] > 1 else "")) if p["first_author"] else ""
    return " · ".join(x for x in [authors, where] if x)


def publications_html(pubs):
    rows = []
    for p in pubs:
        title = esc(p["title"])
        if p["doi"]:
            title = f'<a class="pub-title" href="https://doi.org/{esc(p["doi"])}">{title}</a>'
        else:
            title = f'<span class="pub-title">{title}</span>'
        rows.append(
            f'          <li class="pub no-js-only"><div class="pub-year">{p["year"] or ""}</div>'
            f'<div>{title}<div class="pub-meta">{esc(citation(p))}</div></div></li>'
        )
    return "\n".join(rows)


def clusters_html(clusters, downloads):
    files = downloads.get("clusters", {})
    out = ['          <div class="atlas-static no-js-only">']
    for c in clusters:
        links = []
        if c.get("viewer"):
            links.append(f'<a href="mc2_viewer.html?cluster={esc(c["viewer"])}">Full-resolution image</a>')
        if c.get("page"):
            links.append(f'<a href="{esc(c["page"]["url"])}">{esc(c["page"]["text"])}</a>')
        links += [f'<a href="{esc(r["url"])}">{esc(r["text"])}</a>' for r in c.get("references", [])]
        links += [f'<a href="{esc(files[c["id"]][k])}">{label}</a>' for k, label in DOWNLOAD_LABELS if files.get(c["id"], {}).get(k)]
        out.append(
            f'            <article><h3>{esc(c["name"])}</h3><p>{esc(c["description"])}</p>'
            f'<p class="atlas-static-links">{" · ".join(links)}</p></article>'
        )
    out.append("          </div>")
    return "\n".join(out)


def jsonld(pubs):
    articles = [
        {
            "@type": "ScholarlyArticle",
            "name": p["title"],
            "datePublished": str(p["year"]),
            "isPartOf": p["journal"],
            "sameAs": f"https://doi.org/{p['doi']}",
            "author": {"@id": SITE + "#kyle-finner"},
        }
        for p in pubs
        if p["author_position"] == 1 and p["doi"]
    ]
    graph = {"@context": "https://schema.org", "@graph": articles}
    body = json.dumps(graph, indent=2, ensure_ascii=False).replace("</", "<\\/")
    return '  <script type="application/ld+json">\n' + "\n".join("  " + line for line in body.splitlines()) + "\n  </script>"


def inject(page, name, content):
    pattern = re.compile(rf"(<!-- static:{name}:start -->\n).*?([ \t]*<!-- static:{name}:end -->)", re.S)
    new, n = pattern.subn(lambda m: m.group(1) + content + "\n" + m.group(2), page)
    if n != 1:
        raise SystemExit(f"index.html needs exactly one <!-- static:{name}:start/end --> pair (found {n})")
    return new


def last_changed(path):
    out = subprocess.run(["git", "log", "-1", "--format=%cs", "--", path], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    dirty = subprocess.run(["git", "status", "--porcelain", "--", path], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    return date.today().isoformat() if dirty or not out else out


def sitemap():
    urls = "\n".join(
        f"  <url><loc>{SITE}{path}</loc><lastmod>{last_changed(source)}</lastmod></url>" for path, source in PAGES
    )
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}\n</urlset>\n'


def llms_txt(pubs, clusters, downloads):
    first = [p for p in pubs if p["author_position"] == 1]
    papers = "\n".join(f"- [{p['title']}](https://doi.org/{p['doi']}) ({citation(p)}, {p['year']})" for p in first)
    names = ", ".join(c["name"] for c in clusters if c["group"] == "merging")
    doi = downloads.get("doi")
    mc2_data = f"- [MC2 colour images and WCS headers of merging galaxy clusters](https://doi.org/{doi}): Zenodo dataset\n" if doi else ""
    return f"""# Kyle Finner

> Kyle Finner is an astronomer at Caltech/IPAC in Pasadena, California. He uses gravitational lensing to map the dark matter in galaxy clusters, with images from the Roman Space Telescope, JWST, Hubble and Subaru.

This is his personal website, {SITE}. It explains gravitational lensing with an interactive demonstration, presents his results, and gives open access to the images and data behind his papers.

## About

- Astronomer at IPAC, California Institute of Technology. He works on galaxy clusters and on preparing the Roman and Euclid space telescopes.
- Grew up in Whitehorse, Yukon. Played soccer for the UVic Vikes, winning a national championship in 2007, and taught English in Busan, South Korea, before studying physics and astronomy at the University of Victoria and earning a Ph.D. at Yonsei University in Seoul.
- ORCID: https://orcid.org/0000-0002-4462-0709

## Research

- Dark matter in merging galaxy clusters: weak-lensing mass maps of 29 merging clusters with radio relics, for the Merging Cluster Collaboration (MC2).
- Abell 3128 with the Roman Space Telescope: a weak-lensing mass map that separates structures at redshifts 0.06, about 0.44 and about 0.6 to 0.8 in a single image.
- Clusters at cosmic noon: JWST strong lensing by XLSSC 122 at redshift 1.98, and infrared weak lensing of SpARCS J1049+56 at redshift 1.71.
- Lensing with JWST: the first weak-lensing analysis with JWST (SMACS J0723), and co-author of the JWST strong- and weak-lensing study of the Bullet Cluster.

## Pages

- [Home]({SITE}): lensing demonstration, results, cluster gallery, data and papers
- [Abell 3128 with Roman]({SITE}a3128_roman.html): zoomable Roman image with switchable weak-lensing mass contours
- [MC2 Image Archive]({SITE}mc2_viewer.html): zoomable optical colour images of 26 merging galaxy clusters
- [Cluster Explorer]({SITE}cluster_dashboard/): a master catalog of galaxy clusters from SZ, X-ray, optical and infrared surveys
- [XLSSC 122 JWST data release]({SITE}xlssc122.html): JWST and Hubble images of a galaxy cluster at redshift 1.98
- [CV]({SITE}images/KFCV_2024.pdf)

## Data

{mc2_data}- [XLSSC 122 JWST Observations](https://doi.org/10.5281/zenodo.16810356): Zenodo dataset

Clusters with notes, papers and data on the homepage: {names}.

## First-author papers

{papers}

The full list of {len(pubs)} publications is on the homepage and at https://ui.adsabs.harvard.edu/search/q=orcid%3A0000-0002-4462-0709
"""


def main():
    pubs = load("publications.json")["publications"]
    clusters = load("clusters.json")["clusters"]
    downloads = load("mc2_downloads.json")

    page = INDEX.read_text()
    page = inject(page, "clusters", clusters_html(clusters, downloads))
    page = inject(page, "publications", publications_html(pubs))
    page = inject(page, "jsonld", jsonld(pubs))
    INDEX.write_text(page)
    (ROOT / "sitemap.xml").write_text(sitemap())
    (ROOT / "llms.txt").write_text(llms_txt(pubs, clusters, downloads))
    print(f"index.html: {len(clusters)} clusters, {len(pubs)} publications written as plain HTML")
    print("sitemap.xml and llms.txt rewritten")


if __name__ == "__main__":
    main()
