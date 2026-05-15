const graphData = window.GRAPH_DATA;

const colors = {
  focus: "#3dd6c6",
  direct: "#f59e0b",
  indirect: "#fb7185",
  extended: "#60a5fa",
  background: "#94a3b8",
};

const categoryColors = {
  macro: "#3dd6c6",
  market: "#60a5fa",
  policy: "#a78bfa",
  risk: "#fb7185",
  industry: "#34d399",
  consumer: "#f59e0b",
  segment: "#a3e635",
  app: "#f97316",
  business: "#cbd5e1",
  product: "#38bdf8",
};

const svg = document.querySelector("#graphSvg");
const stage = document.querySelector("#graphStage");
const selectedTitle = document.querySelector("#selectedTitle");
const selectedLayer = document.querySelector("#selectedLayer");
const selectedContent = document.querySelector("#selectedContent");
const selectedLinks = document.querySelector("#selectedLinks");
const selectedDot = document.querySelector("#selectedDot");
const resetButton = document.querySelector("#resetGraph");
const centerButton = document.querySelector("#centerFocus");
const statsBar = document.querySelector("#statsBar");
const legendBar = document.querySelector("#legendBar");
const nodeMeta = document.querySelector("#nodeMeta");
const nodeList = document.querySelector("#nodeList");
const searchInput = document.querySelector("#searchInput");
const nodeSelect = document.querySelector("#nodeSelect");
const highlightDepthSelect = document.querySelector("#highlightDepth");
const queryText = document.querySelector("#queryText");
const agentSummary = document.querySelector("#agentSummary");
const agentPath = document.querySelector("#agentPath");
const agentRecommendation = document.querySelector("#agentRecommendation");
const reportOverview = document.querySelector("#reportOverview");
const sourceOverview = document.querySelector("#sourceOverview");
const directImpactList = document.querySelector("#directImpactList");
const indirectImpactList = document.querySelector("#indirectImpactList");
const recommendationList = document.querySelector("#recommendationList");

const nodes = graphData.nodes.map((node, index) => ({
  ...node,
  index,
  vx: 0,
  vy: 0,
  fx: null,
  fy: null,
}));

const nodeById = new Map(nodes.map((node) => [node.id, node]));
const edges = graphData.edges.map((edge, index) => ({
  ...edge,
  index,
  sourceNode: nodeById.get(edge.source),
  targetNode: nodeById.get(edge.target),
}));

const initialPositions = new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y }]));
const adjacency = new Map(nodes.map((node) => [node.id, []]));

edges.forEach((edge) => {
  adjacency.get(edge.source).push(edge.target);
  adjacency.get(edge.target).push(edge.source);
});

let selectedNodeId = graphData.focusId;
let activeLevel = "all";
let highlightDepth = Number(highlightDepthSelect.value);
let dragState = null;
let rafId = null;
let alpha = 0.85;

function createSvgElement(tag, className) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (className) {
    element.setAttribute("class", className);
  }
  return element;
}

function nodeRadius(node) {
  const base = 7 + Math.sqrt(node.degree) * 2.8;
  if (node.impactLevel === "focus") return base + 8;
  if (node.impactLevel === "direct") return base + 3;
  return base;
}

function updateViewBox() {
  svg.setAttribute("viewBox", "0 0 1320 860");
}

function graphBounds() {
  const box = svg.viewBox.baseVal;
  return {
    width: box.width || 980,
    height: box.height || 640,
  };
}

function shouldDimNode(node) {
  const searchTerm = searchInput.value.trim().toLowerCase();
  const missesSearch = searchTerm && !node.title.toLowerCase().includes(searchTerm);
  const missesLevel = activeLevel !== "all" && node.impactLevel !== activeLevel;
  return Boolean(missesSearch || missesLevel);
}

function renderStats() {
  statsBar.innerHTML = "";
  [
    ["Sources", graphData.stats.documents],
    ["Nodes", graphData.stats.nodes],
    ["Edges", graphData.stats.edges],
  ].forEach(([label, value]) => {
    const item = document.createElement("div");
    item.className = "stat-chip";
    item.innerHTML = `<span>${label}</span><strong>${value}</strong>`;
    statsBar.append(item);
  });
}

function renderLegend() {
  legendBar.innerHTML = "";

  const allButton = document.createElement("button");
  allButton.className = "legend-chip active";
  allButton.type = "button";
  allButton.dataset.level = "all";
  allButton.innerHTML = '<span class="legend-dot all"></span>全部';
  legendBar.append(allButton);

  graphData.legend.forEach((item) => {
    const button = document.createElement("button");
    button.className = "legend-chip";
    button.type = "button";
    button.dataset.level = item.level;
    button.innerHTML = `<span class="legend-dot" style="background:${colors[item.level]}"></span>${item.label}`;
    legendBar.append(button);
  });

  legendBar.addEventListener("click", (event) => {
    const button = event.target.closest(".legend-chip");
    if (!button) return;
    activeLevel = button.dataset.level;
    legendBar.querySelectorAll(".legend-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.level === activeLevel);
    });
    renderNodeList();
    applyFilters();
  });
}

function renderNodeSelect() {
  nodeSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "選擇一個節點";
  nodeSelect.append(placeholder);

  const sortedNodes = [...nodes].sort((a, b) => {
    const distanceA = a.distance ?? 99;
    const distanceB = b.distance ?? 99;
    return distanceA - distanceB || a.title.localeCompare(b.title, "zh-Hant");
  });

  sortedNodes.forEach((node) => {
    const option = document.createElement("option");
    option.value = node.id;
    option.textContent = `${node.shortTitle}｜${node.layerLabel}`;
    nodeSelect.append(option);
  });

  nodeSelect.value = selectedNodeId;
}

function renderGraph() {
  svg.innerHTML = "";

  const defs = createSvgElement("defs");
  defs.innerHTML = `
    <filter id="dotGlow" x="-80%" y="-80%" width="260%" height="260%">
      <feGaussianBlur stdDeviation="4" result="coloredBlur"></feGaussianBlur>
      <feMerge>
        <feMergeNode in="coloredBlur"></feMergeNode>
        <feMergeNode in="SourceGraphic"></feMergeNode>
      </feMerge>
    </filter>
  `;
  svg.append(defs);

  const edgeLayer = createSvgElement("g", "edges");
  const nodeLayer = createSvgElement("g", "nodes");
  svg.append(edgeLayer, nodeLayer);

  edges.forEach((edge) => {
    const line = createSvgElement("line", `edge ${edge.level}`);
    line.dataset.edgeIndex = edge.index;
    edgeLayer.append(line);
  });

  nodes.forEach((node) => {
    const group = createSvgElement("g", `node ${node.impactLevel}`);
    group.dataset.nodeIndex = node.index;
    group.setAttribute("tabindex", "0");
    group.setAttribute("role", "button");
    group.setAttribute("aria-label", node.title);

    const halo = createSvgElement("circle", "node-halo");
    halo.setAttribute("r", nodeRadius(node) + 7);
    halo.setAttribute("fill", colors[node.impactLevel] || colors.background);

    const circle = createSvgElement("circle", "node-dot-svg");
    circle.setAttribute("r", nodeRadius(node));
    circle.setAttribute("fill", categoryColors[node.category] || colors.background);

    const label = createSvgElement("text", "node-label");
    label.setAttribute("x", nodeRadius(node) + 10);
    label.setAttribute("y", 4);
    label.textContent = node.shortTitle;

    group.append(halo, circle, label);
    group.addEventListener("pointerdown", onNodePointerDown);
    group.addEventListener("click", () => selectNode(node.id));
    group.addEventListener("dblclick", () => pulseGraph(0.95));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectNode(node.id);
      }
    });

    nodeLayer.append(group);
  });
}

function renderPositions() {
  edges.forEach((edge) => {
    const line = svg.querySelector(`[data-edge-index="${edge.index}"]`);
    if (!line) return;
    line.setAttribute("x1", edge.sourceNode.x);
    line.setAttribute("y1", edge.sourceNode.y);
    line.setAttribute("x2", edge.targetNode.x);
    line.setAttribute("y2", edge.targetNode.y);
  });

  nodes.forEach((node) => {
    const group = svg.querySelector(`[data-node-index="${node.index}"]`);
    if (group) {
      group.setAttribute("transform", `translate(${node.x}, ${node.y})`);
    }
  });
}

function linkDistance(edge) {
  if (edge.level === "direct") return 132;
  if (edge.level === "indirect") return 118;
  if (edge.level === "extended") return 104;
  return 94;
}

function tickPhysics() {
  const { width, height } = graphBounds();
  const centerX = width / 2;
  const centerY = height / 2;
  const charge = 1900;
  const damping = 0.86;

  edges.forEach((edge) => {
    const source = edge.sourceNode;
    const target = edge.targetNode;
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const desired = linkDistance(edge);
    const force = (distance - desired) * 0.018 * alpha;
    const fx = (dx / distance) * force;
    const fy = (dy / distance) * force;

    if (source.fx === null) {
      source.vx += fx;
      source.vy += fy;
    }
    if (target.fx === null) {
      target.vx -= fx;
      target.vy -= fy;
    }
  });

  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = b.x - a.x || 0.01;
      const dy = b.y - a.y || 0.01;
      const distanceSq = dx * dx + dy * dy;
      const distance = Math.sqrt(distanceSq);
      const minDistance = nodeRadius(a) + nodeRadius(b) + 18;
      const repulse = (charge / Math.max(distanceSq, 1600)) * alpha;
      const nx = dx / distance;
      const ny = dy / distance;

      if (a.fx === null) {
        a.vx -= nx * repulse;
        a.vy -= ny * repulse;
      }
      if (b.fx === null) {
        b.vx += nx * repulse;
        b.vy += ny * repulse;
      }

      if (distance < minDistance) {
        const push = (minDistance - distance) * 0.018 * alpha;
        if (a.fx === null) {
          a.vx -= nx * push;
          a.vy -= ny * push;
        }
        if (b.fx === null) {
          b.vx += nx * push;
          b.vy += ny * push;
        }
      }
    }
  }

  nodes.forEach((node) => {
    if (node.fx !== null) {
      node.x = node.fx;
      node.y = node.fy;
      node.vx = 0;
      node.vy = 0;
      return;
    }

    node.vx += (centerX - node.x) * 0.004 * alpha;
    node.vy += (centerY - node.y) * 0.004 * alpha;

    node.vx *= damping;
    node.vy *= damping;
    node.x += node.vx;
    node.y += node.vy;

    const radius = nodeRadius(node) + 28;
    if (node.x < radius) {
      node.x = radius;
      node.vx *= -0.35;
    }
    if (node.x > width - radius) {
      node.x = width - radius;
      node.vx *= -0.35;
    }
    if (node.y < radius) {
      node.y = radius;
      node.vy *= -0.35;
    }
    if (node.y > height - radius) {
      node.y = height - radius;
      node.vy *= -0.35;
    }
  });

  renderPositions();
  alpha *= 0.985;

  if (alpha > 0.015 || dragState) {
    rafId = requestAnimationFrame(tickPhysics);
  } else {
    rafId = null;
  }
}

function pulseGraph(value = 0.72) {
  alpha = Math.max(alpha, value);
  if (!rafId) {
    rafId = requestAnimationFrame(tickPhysics);
  }
}

function neighborNodes(nodeId) {
  return edges
    .filter((edge) => edge.source === nodeId || edge.target === nodeId)
    .map((edge) => nodeById.get(edge.source === nodeId ? edge.target : edge.source))
    .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99) || a.title.localeCompare(b.title, "zh-Hant"));
}

function impactScope(rootId = selectedNodeId, maxDepth = highlightDepth) {
  const distances = new Map([[rootId, 0]]);
  const queue = [rootId];

  while (queue.length > 0) {
    const current = queue.shift();
    const currentDepth = distances.get(current);
    if (currentDepth >= maxDepth) continue;

    adjacency.get(current).forEach((neighborId) => {
      if (distances.has(neighborId)) return;
      distances.set(neighborId, currentDepth + 1);
      queue.push(neighborId);
    });
  }

  const edgeIndexes = new Set();
  edges.forEach((edge) => {
    if (!distances.has(edge.source) || !distances.has(edge.target)) return;
    const sourceDepth = distances.get(edge.source);
    const targetDepth = distances.get(edge.target);
    if (Math.abs(sourceDepth - targetDepth) <= 1) {
      edgeIndexes.add(edge.index);
    }
  });

  return { distances, edgeIndexes };
}

function shortestPath(sourceId, targetId) {
  if (sourceId === targetId) return [sourceId];

  const visited = new Set([sourceId]);
  const queue = [[sourceId]];

  while (queue.length > 0) {
    const path = queue.shift();
    const current = path[path.length - 1];

    for (const neighborId of adjacency.get(current)) {
      if (visited.has(neighborId)) continue;
      const nextPath = [...path, neighborId];
      if (neighborId === targetId) return nextPath;
      visited.add(neighborId);
      queue.push(nextPath);
    }
  }

  return [];
}

function relationEvidence(source, target) {
  const sourceLinksTarget = source.content.includes(`[[${target.title}]]`);
  const targetLinksSource = target.content.includes(`[[${source.title}]]`);
  const sourceText = cleanContent(source.content).split("。")[0];
  const targetText = cleanContent(target.content).split("。")[0];

  if (sourceLinksTarget) {
    return `「${source.shortTitle}」的 Markdown 直接連到「${target.shortTitle}」，代表 Agent 在檢索時會把它視為同一條衝擊鏈。依據來源句：「${sourceText}」。`;
  }

  if (targetLinksSource) {
    return `「${target.shortTitle}」的 Markdown 反向連到「${source.shortTitle}」，在無向圖中仍代表兩者互為可檢索脈絡。依據來源句：「${targetText}」。`;
  }

  return `兩者在知識圖譜中有直接 edge，因此 Agent 會把「${source.shortTitle}」與「${target.shortTitle}」視為可共同推演的上下文。`;
}

function businessImplication(node) {
  if (node.category === "business") {
    return "這是企業或投資配置影響節點，Agent 會把它轉成授信、資金、顧問或風控需要追蹤的指標。";
  }
  if (node.category === "macro" || node.category === "policy") {
    return "這是總經或政策壓力源，Agent 會用它解釋利率、通膨、匯率與成長預期如何往外傳導。";
  }
  if (node.category === "market") {
    return "這是市場傳導節點，Agent 會觀察它如何影響價格、流動性、資金流與資產配置。";
  }
  if (node.category === "industry") {
    return "這是產業供應鏈節點，Agent 會看它如何牽動成本、訂單、庫存與企業資金需求。";
  }
  if (node.category === "consumer") {
    return "這是消費或家庭現金流節點，Agent 會用它判斷總經壓力是否已進入日常支出與房貸需求。";
  }
  if (node.category === "risk") {
    return "這是風險節點，Agent 會把它放進壓力情境，觀察是否擴大為跨市場或跨部門風險。";
  }
  return "這個節點提供補充脈絡，幫助 Agent 判斷衝擊是否會跨到其他市場、產業或營運流程。";
}

function cleanContent(text) {
  return text.replace(/\[\[(.*?)\]\]/g, "$1").replace(/\s+/g, " ").trim();
}

function firstSentence(node) {
  const cleaned = cleanContent(node.content);
  const sentence = cleaned.split("。")[0] || cleaned;
  if (sentence.length > 92) return `${sentence.slice(0, 91)}…`;
  return sentence;
}

function scopedNodesByDistance(rootId, maxDepth = 2) {
  const scope = impactScope(rootId, maxDepth);
  return [...scope.distances.entries()]
    .filter(([nodeId]) => nodeId !== rootId)
    .sort((a, b) => a[1] - b[1] || nodeById.get(a[0]).title.localeCompare(nodeById.get(b[0]).title, "zh-Hant"))
    .map(([nodeId, distance]) => ({ node: nodeById.get(nodeId), distance }));
}

function renderReportOverview() {
  const selected = nodeById.get(selectedNodeId);
  const sourceCount = graphData.sources?.length ?? graphData.stats.documents;

  reportOverview.textContent = `目前以「${selected.shortTitle}」作為可切換起始節點，從 ${sourceCount} 份 ${graphData.sourceDirectory || "sources"} Markdown 資料源建立知識圖譜。每個節點都可以被拖曳、被選為推演起點，右側報告會即時重算第一層與第二層關聯。`;
  sourceOverview.textContent = `資料流：公開來源摘要 → sources/*.md → Python NetworkX 建圖 → graph-data.js → 前端互動檢索。前端不再寫死總經事件內容。`;
}

function renderImpactList(container, items, emptyText) {
  container.innerHTML = "";

  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = emptyText;
    container.append(empty);
    return;
  }

  items.slice(0, 8).forEach(({ node, distance }) => {
    const item = document.createElement("p");
    const path = shortestPath(selectedNodeId, node.id).map((nodeId) => nodeById.get(nodeId));
    const pathText = path.map((step) => step.shortTitle).join(" → ");
    item.innerHTML = `<strong>${node.shortTitle}：</strong>${businessImplication(node)} <span class="path-inline">${distance} 層路徑：${pathText}</span>`;
    container.append(item);
  });
}

function renderImpactSections() {
  const nodesInScope = scopedNodesByDistance(selectedNodeId, 2);
  const direct = nodesInScope.filter((item) => item.distance === 1);
  const indirect = nodesInScope.filter((item) => item.distance === 2);

  renderImpactList(directImpactList, direct, "這個節點目前沒有第一層相鄰節點。");
  renderImpactList(indirectImpactList, indirect, "這個節點目前沒有第二層相鄰節點。");
}

function renderRecommendations() {
  const nodesInScope = scopedNodesByDistance(selectedNodeId, Math.max(2, highlightDepth));
  const direct = nodesInScope.filter((item) => item.distance === 1).map(({ node }) => node.shortTitle);
  const indirect = nodesInScope.filter((item) => item.distance === 2).map(({ node }) => node.shortTitle);

  const recommendations = [
    `先檢視第一層節點：${direct.slice(0, 4).join("、") || "尚無"}，把它們視為最直接的監測清單。`,
    `再追蹤第二層節點：${indirect.slice(0, 4).join("、") || "尚無"}，這些通常是跨市場或跨部門的延伸風險。`,
    "若接入真實資料，可把每個影響節點補上曝險金額、客群規模、產品餘額或交易量，讓 Agent 從敘事推演升級成量化優先排序。",
  ];

  recommendationList.innerHTML = "";
  recommendations.forEach((text) => {
    const item = document.createElement("li");
    item.textContent = text;
    recommendationList.append(item);
  });
}

function renderAgentExplanation() {
  const selected = nodeById.get(selectedNodeId);
  const scope = impactScope(selectedNodeId, highlightDepth);
  const scopedNodes = [...scope.distances.entries()]
    .filter(([nodeId]) => nodeId !== selectedNodeId)
    .sort((a, b) => a[1] - b[1] || nodeById.get(a[0]).title.localeCompare(nodeById.get(b[0]).title, "zh-Hant"))
    .map(([nodeId, distance]) => ({ node: nodeById.get(nodeId), distance }));

  agentSummary.textContent = `目前以「${selected.shortTitle}」為推演起點，展開 ${highlightDepth} 層關聯。Agent 會把 ${scopedNodes.length} 個節點納入同一段 GraphRAG context，先看直接 edge，再沿著相鄰節點往外推演。`;
  agentPath.innerHTML = "";

  scopedNodes.slice(0, 10).forEach(({ node, distance }) => {
    const path = shortestPath(selected.id, node.id).map((nodeId) => nodeById.get(nodeId));
    const item = document.createElement("li");
    item.innerHTML = `<strong>${distance} 層｜${path.map((step) => step.shortTitle).join(" → ")}</strong><span>${businessImplication(node)} ${path.length === 2 ? relationEvidence(path[0], path[1]) : firstSentence(node)}</span>`;
    agentPath.append(item);
  });

  agentRecommendation.textContent = `Codex Agent 判讀：${businessImplication(selected)} 因此，這個節點不是單純被畫在圖上，而是會影響報告中的風險敘事、應對建議與跨部門同步優先順序。`;
  renderReportOverview();
  renderImpactSections();
  renderRecommendations();
}

function selectNode(nodeId) {
  selectedNodeId = nodeId;
  const node = nodeById.get(nodeId);
  const neighbors = neighborNodes(nodeId);
  nodeSelect.value = nodeId;

  selectedTitle.textContent = node.title;
  selectedLayer.textContent = node.layerLabel;
  selectedContent.textContent = cleanContent(node.content);
  selectedDot.style.background = colors[node.impactLevel] || colors.background;

  nodeMeta.innerHTML = "";
  [
    ["類型", node.categoryLabel],
    ["Degree", node.degree],
    ["中心性", node.betweenness],
    ["資料", node.hasDocument ? "來源文件" : "連結節點"],
    ["發布", node.published || "未標註"],
  ].forEach(([label, value]) => {
    const item = document.createElement("span");
    item.className = "meta-chip";
    item.textContent = `${label}: ${value}`;
    nodeMeta.append(item);
  });

  if (node.sourceUrl) {
    const sourceLink = document.createElement("a");
    sourceLink.className = "meta-chip source-link";
    sourceLink.href = node.sourceUrl.split(",")[0].trim();
    sourceLink.target = "_blank";
    sourceLink.rel = "noreferrer";
    sourceLink.textContent = "開啟來源";
    nodeMeta.append(sourceLink);
  }

  selectedLinks.innerHTML = "";
  neighbors.forEach((neighbor) => {
    const chip = document.createElement("button");
    chip.className = `link-chip ${neighbor.impactLevel}`;
    chip.type = "button";
    chip.textContent = neighbor.shortTitle;
    chip.addEventListener("click", () => selectNode(neighbor.id));
    selectedLinks.append(chip);
  });

  svg.querySelectorAll(".node").forEach((group) => {
    const nodeItem = nodes[Number(group.dataset.nodeIndex)];
    group.classList.toggle("selected", nodeItem.id === nodeId);
  });

  svg.querySelectorAll(".edge").forEach((line) => {
    const edge = edges[Number(line.dataset.edgeIndex)];
    const isConnected = edge.source === nodeId || edge.target === nodeId;
    line.classList.toggle("connected", isConnected);
  });

  renderNodeList();
  renderAgentExplanation();
  applyFilters();
  pulseGraph(0.25);
}

function renderNodeList() {
  nodeList.innerHTML = "";
  const searchTerm = searchInput.value.trim().toLowerCase();

  nodes
    .filter((node) => activeLevel === "all" || node.impactLevel === activeLevel)
    .filter((node) => !searchTerm || node.title.toLowerCase().includes(searchTerm))
    .slice(0, 18)
    .forEach((node) => {
      const item = document.createElement("button");
      item.className = `node-list-item ${node.id === selectedNodeId ? "active" : ""}`;
      item.type = "button";
      item.innerHTML = `
        <span class="node-list-dot" style="background:${colors[node.impactLevel] || colors.background}"></span>
        <span>
          <strong>${node.shortTitle}</strong>
          <small>${node.layerLabel}</small>
        </span>
      `;
      item.addEventListener("click", () => selectNode(node.id));
      nodeList.append(item);
    });
}

function applyFilters() {
  const scope = impactScope(selectedNodeId, highlightDepth);

  svg.querySelectorAll(".node").forEach((group) => {
    const node = nodes[Number(group.dataset.nodeIndex)];
    const hop = scope.distances.get(node.id);
    const missesFilter = shouldDimNode(node);
    group.classList.toggle("dimmed", missesFilter);
    group.classList.toggle("in-scope", !missesFilter && scope.distances.has(node.id));
    group.classList.toggle("out-of-scope", !missesFilter && !scope.distances.has(node.id));
    group.dataset.hop = hop ?? "";
  });

  svg.querySelectorAll(".edge").forEach((line) => {
    const edge = edges[Number(line.dataset.edgeIndex)];
    const dimmed = shouldDimNode(edge.sourceNode) || shouldDimNode(edge.targetNode);
    line.classList.toggle("dimmed", dimmed);
    line.classList.toggle("in-scope", !dimmed && scope.edgeIndexes.has(edge.index));
    line.classList.toggle("out-of-scope", !dimmed && !scope.edgeIndexes.has(edge.index));
  });
}

function getSvgPoint(event) {
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  return point.matrixTransform(svg.getScreenCTM().inverse());
}

function onNodePointerDown(event) {
  const node = nodes[Number(event.currentTarget.dataset.nodeIndex)];
  const point = getSvgPoint(event);
  dragState = {
    node,
    lastX: node.x,
    lastY: node.y,
    offsetX: point.x - node.x,
    offsetY: point.y - node.y,
  };
  node.fx = node.x;
  node.fy = node.y;
  event.currentTarget.setPointerCapture(event.pointerId);
  selectNode(node.id);
  pulseGraph(0.95);
}

svg.addEventListener("pointermove", (event) => {
  if (!dragState) return;

  const point = getSvgPoint(event);
  const { width, height } = graphBounds();
  const radius = nodeRadius(dragState.node) + 28;
  const nextX = clamp(point.x - dragState.offsetX, radius, width - radius);
  const nextY = clamp(point.y - dragState.offsetY, radius, height - radius);

  dragState.node.vx = (nextX - dragState.lastX) * 0.28;
  dragState.node.vy = (nextY - dragState.lastY) * 0.28;
  dragState.node.fx = nextX;
  dragState.node.fy = nextY;
  dragState.lastX = nextX;
  dragState.lastY = nextY;
  pulseGraph(0.95);
});

svg.addEventListener("pointerup", () => {
  if (dragState) {
    dragState.node.fx = null;
    dragState.node.fy = null;
  }
  dragState = null;
  pulseGraph(0.65);
});

svg.addEventListener("pointercancel", () => {
  if (dragState) {
    dragState.node.fx = null;
    dragState.node.fy = null;
  }
  dragState = null;
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function resetGraph() {
  nodes.forEach((node) => {
    const position = initialPositions.get(node.id);
    node.x = position.x;
    node.y = position.y;
    node.vx = 0;
    node.vy = 0;
    node.fx = null;
    node.fy = null;
  });
  renderPositions();
  selectNode(graphData.focusId);
  pulseGraph(0.9);
}

function centerFocus() {
  const focus = nodeById.get(graphData.focusId);
  const { width, height } = graphBounds();
  focus.x = width / 2;
  focus.y = height / 2;
  focus.vx = 0;
  focus.vy = 0;
  selectNode(graphData.focusId);
  pulseGraph(0.95);
}

resetButton.addEventListener("click", resetGraph);
centerButton.addEventListener("click", centerFocus);
searchInput.addEventListener("input", () => {
  renderNodeList();
  applyFilters();
});

nodeSelect.addEventListener("change", () => {
  if (!nodeSelect.value) return;
  searchInput.value = "";
  selectNode(nodeSelect.value);
});

highlightDepthSelect.addEventListener("change", () => {
  highlightDepth = Number(highlightDepthSelect.value);
  renderAgentExplanation();
  applyFilters();
  pulseGraph(0.45);
});

window.addEventListener("resize", () => {
  updateViewBox();
  pulseGraph(0.7);
});

queryText.textContent = graphData.query;
renderStats();
renderLegend();
renderNodeSelect();
updateViewBox();
renderGraph();
renderPositions();
selectNode(selectedNodeId);
pulseGraph(0.95);
