"""
wiki/ -> docs/data/ ビルドスクリプト
wiki/*.md を JSON に変換し、manifest.json と graph.json を生成する
"""

import json
import os
import re
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).parent.parent
WIKI_DIR = ROOT / "wiki"
DATA_DIR = ROOT / "docs" / "data"

WIKILINK_RE = re.compile(r'\[\[([^\]|]+)(?:\|[^\]]+)?\]\]')


def extract_title(content: str, filename: str) -> str:
    for line in content.splitlines():
        line = line.strip()
        if line.startswith("# "):
            return line[2:].strip()
    return filename


def extract_links(content: str) -> list[str]:
    return list(dict.fromkeys(WIKILINK_RE.findall(content)))


def file_id(path: Path) -> str:
    return path.stem


def build():
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    md_files = sorted(WIKI_DIR.rglob("*.md"))
    if not md_files:
        print("wiki/ にMarkdownファイルが見つかりません。サンプルを生成します。")
        _create_sample_wiki()
        md_files = sorted(WIKI_DIR.rglob("*.md"))

    articles: dict[str, dict] = {}

    for path in md_files:
        content = path.read_text(encoding="utf-8")
        fid = file_id(path)
        title = extract_title(content, fid)
        links = extract_links(content)
        mtime = datetime.fromtimestamp(path.stat().st_mtime).strftime("%Y-%m-%d")

        rel_path = path.relative_to(ROOT).as_posix()
        articles[fid] = {
            "id": fid,
            "title": title,
            "path": rel_path,
            "content": content,
            "links": links,
            "backlinks": [],
            "updated": mtime,
        }

    # backlinks を計算
    for fid, art in articles.items():
        for target in art["links"]:
            if target in articles:
                if fid not in articles[target]["backlinks"]:
                    articles[target]["backlinks"].append(fid)

    # 各記事を JSON ファイルに出力
    for fid, art in articles.items():
        out = DATA_DIR / f"{fid}.json"
        out.write_text(json.dumps(art, ensure_ascii=False, indent=2), encoding="utf-8")

    # manifest.json
    manifest = {
        "files": [
            {
                "id": a["id"],
                "title": a["title"],
                "path": a["path"],
                "updated": a["updated"],
            }
            for a in articles.values()
        ]
    }
    (DATA_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # graph.json
    nodes = [{"id": a["id"], "title": a["title"]} for a in articles.values()]
    edges = []
    seen_edges = set()
    for fid, art in articles.items():
        for target in art["links"]:
            if target in articles:
                key = tuple(sorted([fid, target]))
                if key not in seen_edges:
                    edges.append({"source": fid, "target": target})
                    seen_edges.add(key)

    graph = {"nodes": nodes, "edges": edges}
    (DATA_DIR / "graph.json").write_text(
        json.dumps(graph, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(f"ビルド完了: {len(articles)} 記事 → docs/data/")


def _create_sample_wiki():
    WIKI_DIR.mkdir(exist_ok=True)
    samples = {
        "INDEX.md": """# インデックス

みどり訪問クリニック ナレッジベースの目次です。

## 記事一覧

| 記事 | 概要 |
|------|------|
| [[訪問診療]] | 訪問診療の基本概念と運用 |
| [[褥瘡管理]] | 褥瘡の評価・予防・治療 |
| [[在宅酸素療法]] | HOT の適応と管理方法 |
""",
        "訪問診療.md": """# 訪問診療

訪問診療とは、通院困難な患者の自宅や施設に医師が定期的に赴き、計画的に診療を行うことです。

## 適応

- 要介護状態で通院困難な患者
- 終末期ケアが必要な患者
- 慢性疾患の在宅管理

## 関連項目

- [[褥瘡管理]]
- [[在宅酸素療法]]
""",
        "褥瘡管理.md": """# 褥瘡管理

褥瘡（床ずれ）は持続的な圧迫によって生じる皮膚・組織の損傷です。在宅患者では定期的な評価が重要です。

## DESIGN-R スコア

褥瘡の重症度評価ツール。深さ・滲出液・大きさ・炎症/感染・肉芽・壊死・ポケットを評価します。

## 予防

- 体位変換（2時間ごと）
- 除圧マットレスの使用
- 栄養管理

## 関連項目

- [[訪問診療]]
- [[在宅酸素療法]]
""",
        "在宅酸素療法.md": """# 在宅酸素療法

在宅酸素療法（HOT: Home Oxygen Therapy）は、慢性呼吸不全患者が自宅で酸素吸入を行う治療法です。

## 保険適用条件

- 動脈血酸素分圧 55mmHg 以下
- 動脈血酸素分圧 60mmHg 以下で睡眠時・労作時の低酸素血症

## 機器の種類

- 酸素濃縮器（据え置き型）
- 液体酸素（携帯用）
- 圧縮酸素ボンベ

## 関連項目

- [[訪問診療]]
""",
    }
    for filename, content in samples.items():
        (WIKI_DIR / filename).write_text(content, encoding="utf-8")
    print(f"サンプルwikiファイル {len(samples)} 件を生成しました。")


if __name__ == "__main__":
    build()
