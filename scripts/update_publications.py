#!/usr/bin/env python3
"""Rebuild assets/data/publications.json (the homepage's publication list) from
the public ORCID record, with author lists and journal details from Crossref.

  python3 scripts/update_publications.py

ORCID lists a paper once per version (journal + arXiv); the journal version is
kept. Papers that only exist as arXiv preprints are kept as preprints. Only the
ORCID iD and DOIs are sent to the two public APIs.
"""

import json
import re
import sys
from pathlib import Path

import requests

ORCID = "0000-0002-4462-0709"
FAMILY_NAME = "Finner"
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "data" / "publications.json"
UA = {"User-Agent": "kylefinner.github.io publication list builder"}


# Titles that ORCID stores with lost spacing or under two spellings.
TITLE_FIXES = {
    "andHubble Space TelescopeWeak-lensing": "and Hubble Space Telescope Weak-lensing",
    "Dark Matter: Abell 56": "Dark Matter: A56",
}


def fix_title(title):
    for old, new in TITLE_FIXES.items():
        title = title.replace(old, new)
    return title


def norm_title(title):
    return re.sub(r"[^a-z0-9]+", "", title.lower())


def orcid_works():
    r = requests.get(f"https://pub.orcid.org/v3.0/{ORCID}/works",
                     headers={**UA, "Accept": "application/json"}, timeout=60)
    r.raise_for_status()
    works = {}
    for group in r.json().get("group", []):
        for s in group["work-summary"]:
            title = fix_title(s["title"]["title"]["value"].strip())
            ids = {e["external-id-type"]: e["external-id-value"]
                   for e in (s.get("external-ids") or {}).get("external-id", [])}
            doi = (ids.get("doi") or "").lower()
            year = ((s.get("publication-date") or {}).get("year") or {}).get("value")
            entry = {"title": title, "doi": doi, "year": int(year) if year else None,
                     "journal": (s.get("journal-title") or {}).get("value") or ""}
            key = norm_title(title)
            is_preprint = "arxiv" in doi or not doi
            # keep the journal version when both exist
            if key not in works or (works[key]["preprint"] and not is_preprint):
                works[key] = {**entry, "preprint": is_preprint}
    return list(works.values())


def crossref(doi):
    r = requests.get(f"https://api.crossref.org/works/{doi}", headers=UA, timeout=60)
    if r.status_code != 200:
        return None
    return r.json()["message"]


def arxiv_authors(doi):
    """Author list for an arXiv-only preprint (DataCite holds arXiv DOIs)."""
    r = requests.get(f"https://api.datacite.org/dois/{doi}", headers=UA, timeout=60)
    if r.status_code != 200:
        return []
    creators = r.json()["data"]["attributes"].get("creators", [])
    return [{"family": c.get("familyName") or c.get("name", ""), "given": c.get("givenName", "")}
            for c in creators]


def main():
    pubs = []
    for w in sorted(orcid_works(), key=lambda w: (-(w["year"] or 0), w["title"])):
        authors, volume, page = [], "", ""
        if w["doi"] and not w["preprint"]:
            msg = crossref(w["doi"])
            if msg:
                authors = [{"family": a.get("family", a.get("name", "")), "given": a.get("given", "")}
                           for a in msg.get("author", [])]
                volume = msg.get("volume", "")
                page = msg.get("article-number") or msg.get("page", "")
                w["journal"] = (msg.get("container-title") or [w["journal"]])[0]
        elif w["doi"]:
            authors = arxiv_authors(w["doi"])
            w["journal"] = "arXiv preprint"
        position = next((i + 1 for i, a in enumerate(authors) if a["family"] == FAMILY_NAME), None)
        pubs.append({
            "title": w["title"],
            "year": w["year"],
            "journal": w["journal"],
            "volume": volume,
            "page": page,
            "doi": w["doi"],
            "preprint": w["preprint"],
            "first_author": authors[0]["family"] if authors else "",
            "n_authors": len(authors),
            "author_position": position,
        })
        print(f"{w['year']}  {'#' + str(position) if position else '  ?':>4} of {len(authors):<4} {w['title'][:80]}")
    OUT.write_text(json.dumps({"orcid": ORCID, "publications": pubs}, indent=2, ensure_ascii=False) + "\n")
    lead = sum(1 for p in pubs if p["author_position"] == 1)
    print(f"\nWrote {OUT.relative_to(ROOT)}: {len(pubs)} papers, {lead} as first author")
    # keep the plain-HTML copy in index.html, the sitemap and llms.txt in step
    import build_search_content
    build_search_content.main()


if __name__ == "__main__":
    sys.exit(main())
