from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Optional

import networkx as nx


ROOT_DIR = Path(__file__).resolve().parent
SOURCE_DIR = ROOT_DIR / "sources"
OUTPUT_JS = ROOT_DIR / "graph-data.js"

DEFAULT_FOCUS_NODE = "總經_IMF全球展望_2026"
QUERY = "請評估近期總經事件對金融市場、企業融資、消費者現金流與資產配置的連鎖影響。"

# Regex 用來抓 Obsidian 的雙向連結：[[節點名稱]]
# (.*?) 代表「最短符合」，避免同一行有多個 [[link]] 時被一次吃到最後。
LINK_PATTERN = re.compile(r"\[\[(.*?)\]\]")

# Markdown 前面的 metadata 區塊，格式類似：
# ---
# source_name: IMF World Economic Outlook
# source_url: https://example.com
# ---
FRONT_MATTER_PATTERN = re.compile(r"^---\n(.*?)\n---\n?", re.S)


CATEGORY_RULES = [
    ("總經_", "macro", "總經事件"),
    ("市場_", "market", "市場事件"),
    ("政策_", "policy", "政策事件"),
    ("風險_", "risk", "風險事件"),
    ("產業_", "industry", "產業事件"),
    ("消費_", "consumer", "消費事件"),
    ("客群_", "segment", "客群事件"),
    ("能源", "industry", "能源/成本"),
    ("半導體", "industry", "產業循環"),
    ("AI", "industry", "AI 供應鏈"),
    ("央行", "policy", "央行政策"),
    ("利率", "policy", "利率/政策"),
    ("美元", "market", "匯率/資金"),
    ("匯率", "market", "匯率/資金"),
    ("債券", "market", "債券市場"),
    ("金融市場", "market", "金融市場"),
    ("企業", "business", "企業影響"),
    ("授信", "business", "授信/信用"),
    ("資產配置", "business", "投資/配置"),
    ("消費", "consumer", "消費影響"),
    ("房貸", "consumer", "不動產/房貸"),
    ("新興市場", "market", "資金流"),
]


def parse_front_matter(markdown: str) -> tuple[dict[str, str], str]:
    """解析 Markdown metadata，回傳 metadata dict 與移除 front matter 後的正文。"""
    match = FRONT_MATTER_PATTERN.match(markdown)
    if not match:
        return {}, markdown.strip()

    metadata: dict[str, str] = {}
    raw_meta = match.group(1)
    for line in raw_meta.splitlines():
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        metadata[key.strip()] = value.strip()

    body = markdown[match.end() :].strip()
    return metadata, body


def infer_category(node_name: str) -> tuple[str, str]:
    for keyword, category, label in CATEGORY_RULES:
        if node_name.startswith(keyword) or keyword in node_name:
            return category, label
    return "business", "影響節點"


def short_title(node_name: str) -> str:
    title = node_name
    for prefix in ("總經_", "市場_", "政策_", "風險_", "產業_", "消費_", "客群_"):
        if title.startswith(prefix):
            title = title[len(prefix) :]
            break

    for suffix in ("_202605", "_202604", "_202603", "_2026Q1", "_2026"):
        if title.endswith(suffix):
            title = title[: -len(suffix)]
            break

    if len(title) > 13:
        title = title[:12] + "…"
    return title


def read_source_documents() -> dict[str, dict[str, str]]:
    """讀取 sources/*.md，將每篇 Markdown 變成一個可建圖的來源節點。"""
    if not SOURCE_DIR.exists():
        raise FileNotFoundError(f"找不到資料來源資料夾：{SOURCE_DIR}")

    documents: dict[str, dict[str, str]] = {}
    for markdown_file in sorted(SOURCE_DIR.glob("*.md")):
        raw = markdown_file.read_text(encoding="utf-8").strip()
        metadata, body = parse_front_matter(raw)
        node_id = markdown_file.stem
        documents[node_id] = {
            "body": body,
            "sourceFile": markdown_file.name,
            "sourceName": metadata.get("source_name", "Local Markdown source"),
            "sourceUrl": metadata.get("source_url", ""),
            "published": metadata.get("published", ""),
            "retrieved": metadata.get("retrieved", ""),
        }

    if not documents:
        raise ValueError(f"{SOURCE_DIR} 裡沒有任何 .md 資料來源")

    return documents


def add_node_with_defaults(
    graph: nx.Graph,
    node_name: str,
    *,
    has_document: bool,
    source_file: Optional[str] = None,
    source_name: str = "",
    source_url: str = "",
    published: str = "",
    retrieved: str = "",
) -> None:
    """用一致格式新增節點；若節點已存在，只補上新取得的屬性。"""
    category, category_label = infer_category(node_name)
    graph.add_node(
        node_name,
        title=node_name,
        shortTitle=short_title(node_name),
        category=category,
        categoryLabel=category_label,
        hasDocument=has_document or graph.nodes.get(node_name, {}).get("hasDocument", False),
        sourceFile=source_file or graph.nodes.get(node_name, {}).get("sourceFile"),
        sourceName=source_name or graph.nodes.get(node_name, {}).get("sourceName", ""),
        sourceUrl=source_url or graph.nodes.get(node_name, {}).get("sourceUrl", ""),
        published=published or graph.nodes.get(node_name, {}).get("published", ""),
        retrieved=retrieved or graph.nodes.get(node_name, {}).get("retrieved", ""),
    )


def parse_sources() -> tuple[nx.Graph, dict[str, dict[str, str]]]:
    """讀取 Markdown，使用 regex 找出 [[雙向連結]]，並建立 NetworkX 無向圖。"""
    graph = nx.Graph()
    documents = read_source_documents()

    # 第一輪：先把每一份 Markdown 檔案都建立成「有內容的主節點」。
    # 這樣即使它稍後也被其他 note 連到，hasDocument 也會維持正確。
    for node_id, document in documents.items():
        add_node_with_defaults(
            graph,
            node_id,
            has_document=True,
            source_file=document["sourceFile"],
            source_name=document["sourceName"],
            source_url=document["sourceUrl"],
            published=document["published"],
            retrieved=document["retrieved"],
        )

    # 第二輪：抓每篇正文中的 [[target]]，把它們轉成無向 edge。
    # target 不一定有自己的 Markdown，這正是 Obsidian 圖譜常見的「尚未展開節點」。
    for source, document in documents.items():
        for raw_target in LINK_PATTERN.findall(document["body"]):
            target = raw_target.strip()
            if not target:
                continue

            add_node_with_defaults(
                graph,
                target,
                has_document=target in documents,
                source_file=documents.get(target, {}).get("sourceFile"),
                source_name=documents.get(target, {}).get("sourceName", ""),
                source_url=documents.get(target, {}).get("sourceUrl", ""),
                published=documents.get(target, {}).get("published", ""),
                retrieved=documents.get(target, {}).get("retrieved", ""),
            )
            graph.add_edge(source, target)

    return graph, documents


def choose_focus_node(graph: nx.Graph) -> str:
    if DEFAULT_FOCUS_NODE in graph:
        return DEFAULT_FOCUS_NODE

    documented_nodes = [node for node, attrs in graph.nodes(data=True) if attrs.get("hasDocument")]
    return sorted(documented_nodes or graph.nodes())[0]


def enrich_graph(graph: nx.Graph, documents: dict[str, dict[str, str]], focus_node: str) -> None:
    """補齊節點層級、中心性與用於前端顯示的說明文字。"""
    distances = nx.single_source_shortest_path_length(graph, focus_node)
    betweenness = nx.betweenness_centrality(graph, normalized=True)

    for node_name, attrs in graph.nodes(data=True):
        distance = distances.get(node_name)
        if distance == 0:
            impact_level = "focus"
            layer_label = "預設起始事件"
            rank = 0
        elif distance == 1:
            impact_level = "direct"
            layer_label = "預設一階連結"
            rank = 1
        elif distance == 2:
            impact_level = "indirect"
            layer_label = "預設二階連結"
            rank = 2
        elif distance is None:
            impact_level = "background"
            layer_label = "未連通背景"
            rank = 4
        else:
            impact_level = "extended"
            layer_label = f"預設第 {distance} 層連結"
            rank = min(distance, 4)

        attrs["distance"] = distance
        attrs["impactLevel"] = impact_level
        attrs["layerLabel"] = layer_label
        attrs["rank"] = rank
        attrs["degree"] = graph.degree[node_name]
        attrs["betweenness"] = round(betweenness[node_name], 4)

        if node_name in documents:
            attrs["content"] = documents[node_name]["body"]
        else:
            attrs["content"] = (
                "此節點由 sources Markdown 裡的 Obsidian 雙向連結解析而來，尚無獨立資料來源全文。"
                "它仍會被放入圖譜，作為總經事件傳導到市場、企業或消費面的中介節點。"
            )


def apply_networkx_layout(graph: nx.Graph) -> None:
    """使用 NetworkX spring_layout 產生接近知識圖譜的初始座標。"""
    width = 1320
    height = 860
    pad_x = 115
    pad_y = 90

    # spring_layout 是力導向圖譜布局：相連節點互相拉近，不相連節點互相排斥。
    # 它比樹狀排版更接近 Obsidian graph view 的「可拖曳知識網」感覺。
    pos = nx.spring_layout(
        graph,
        seed=42,
        k=0.58,
        iterations=850,
        weight=None,
        scale=1.0,
        center=(0, 0),
    )

    min_x = min(point[0] for point in pos.values())
    max_x = max(point[0] for point in pos.values())
    min_y = min(point[1] for point in pos.values())
    max_y = max(point[1] for point in pos.values())

    def scale(value: float, min_value: float, max_value: float, low: float, high: float) -> float:
        if max_value == min_value:
            return (low + high) / 2
        return low + (value - min_value) * (high - low) / (max_value - min_value)

    for node_name, point in pos.items():
        graph.nodes[node_name]["x"] = round(scale(point[0], min_x, max_x, pad_x, width - pad_x), 1)
        graph.nodes[node_name]["y"] = round(scale(point[1], min_y, max_y, pad_y, height - pad_y), 1)


def edge_level(graph: nx.Graph, source: str, target: str) -> str:
    levels = {graph.nodes[source]["impactLevel"], graph.nodes[target]["impactLevel"]}
    if "focus" in levels and "direct" in levels:
        return "direct"
    if "direct" in levels and "indirect" in levels:
        return "indirect"
    if "extended" in levels:
        return "extended"
    return "background"


def build_payload(graph: nx.Graph, documents: dict[str, dict[str, str]], focus_node: str) -> dict:
    nodes = []
    for node_name, attrs in graph.nodes(data=True):
        nodes.append(
            {
                "id": node_name,
                "title": attrs["title"],
                "shortTitle": attrs["shortTitle"],
                "category": attrs["category"],
                "categoryLabel": attrs["categoryLabel"],
                "impactLevel": attrs["impactLevel"],
                "layerLabel": attrs["layerLabel"],
                "distance": attrs["distance"],
                "degree": attrs["degree"],
                "betweenness": attrs["betweenness"],
                "hasDocument": attrs["hasDocument"],
                "sourceFile": attrs["sourceFile"],
                "sourceName": attrs.get("sourceName", ""),
                "sourceUrl": attrs.get("sourceUrl", ""),
                "published": attrs.get("published", ""),
                "retrieved": attrs.get("retrieved", ""),
                "content": attrs["content"],
                "x": attrs["x"],
                "y": attrs["y"],
            }
        )

    edges = []
    for source, target in graph.edges():
        edges.append(
            {
                "source": source,
                "target": target,
                "level": edge_level(graph, source, target),
            }
        )

    source_summaries = []
    for node_id, document in sorted(documents.items()):
        source_summaries.append(
            {
                "id": node_id,
                "sourceFile": document["sourceFile"],
                "sourceName": document["sourceName"],
                "sourceUrl": document["sourceUrl"],
                "published": document["published"],
            }
        )

    return {
        "query": QUERY,
        "focusId": focus_node,
        "sourceDirectory": SOURCE_DIR.name,
        "generatedFrom": "sources/*.md",
        "stats": {
            "nodes": graph.number_of_nodes(),
            "edges": graph.number_of_edges(),
            "documents": len(documents),
        },
        "sources": source_summaries,
        "nodes": sorted(nodes, key=lambda item: (item["distance"] if item["distance"] is not None else 99, item["title"])),
        "edges": sorted(edges, key=lambda item: (item["source"], item["target"])),
        "legend": [
            {"level": "focus", "label": "預設起點"},
            {"level": "direct", "label": "預設一階"},
            {"level": "indirect", "label": "預設二階"},
            {"level": "extended", "label": "延伸關聯"},
            {"level": "background", "label": "背景節點"},
        ],
    }


def write_graph_data(payload: dict) -> None:
    js = "window.GRAPH_DATA = "
    js += json.dumps(payload, ensure_ascii=False, indent=2)
    js += ";\n"
    OUTPUT_JS.write_text(js, encoding="utf-8")


def main() -> None:
    graph, documents = parse_sources()
    focus_node = choose_focus_node(graph)
    enrich_graph(graph, documents, focus_node)
    apply_networkx_layout(graph)
    payload = build_payload(graph, documents, focus_node)
    write_graph_data(payload)
    print(
        f"Graph data generated from {SOURCE_DIR.name}: {payload['stats']['nodes']} nodes, "
        f"{payload['stats']['edges']} edges, {payload['stats']['documents']} markdown sources"
    )


if __name__ == "__main__":
    main()
