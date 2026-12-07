import { useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow, Handle, Position, Background, Controls, BackgroundVariant, MarkerType, BaseEdge, useInternalNode,
  applyNodeChanges, type Node, type Edge as RFEdge, type EdgeProps, type NodeProps, type NodeChange,
} from "@xyflow/react";
import type { Graph, Selection } from "./types";

type AgentData = { label: string; area: string; color: string; count: number; pending: boolean; [k: string]: unknown };
type TaskData = {
  label: string; kind: "task" | "skill"; tag: string; status: string; color: string; enabled: boolean;
  scheduled: boolean; pending: boolean; [k: string]: unknown;
};
type AgentRF = Node<AgentData, "agent">;
type TaskRF = Node<TaskData, "task">;

// React Flow only draws an edge when both nodes have handles, even for custom edges.
const Anchors = () => (
  <>
    <Handle type="target" position={Position.Top} className="anchor" isConnectable={false} />
    <Handle type="source" position={Position.Top} className="anchor" isConnectable={false} />
  </>
);

const css = (c: string) => ({ "--c": c }) as React.CSSProperties;

function AgentNodeView({ data, selected }: NodeProps<AgentRF>) {
  return (
    <div className={`agent${selected ? " sel" : ""}${data.pending ? " pending" : ""}`} style={css(data.color)}>
      <strong>{data.label}</strong>
      {data.area && <small>{data.area}</small>}
      <em>{data.count}</em>
      <Anchors />
    </div>
  );
}

function TaskNodeView({ data, selected }: NodeProps<TaskRF>) {
  const cls = ["task", data.kind, `s-${data.status}`, selected && "sel", data.pending && "pending", !data.enabled && "off"]
    .filter(Boolean).join(" ");
  return (
    <div className={cls} style={css(data.color)} title={data.kind === "skill" ? `${data.label} · ${data.tag}` : data.label}>
      {data.scheduled && <i className="clock" aria-hidden>⏱</i>}
      <span className="label">{data.label}</span>
      <Anchors />
    </div>
  );
}

/** Straight line between node borders (nodes are circles), so arrows stay visible. */
function FloatingEdge({ id, source, target, style, markerEnd }: EdgeProps) {
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  if (!s || !t) return null;
  const sw = s.measured.width ?? 0, sh = s.measured.height ?? 0;
  const tw = t.measured.width ?? 0, th = t.measured.height ?? 0;
  const sc = { x: s.internals.positionAbsolute.x + sw / 2, y: s.internals.positionAbsolute.y + sh / 2 };
  const tc = { x: t.internals.positionAbsolute.x + tw / 2, y: t.internals.positionAbsolute.y + th / 2 };
  const dx = tc.x - sc.x, dy = tc.y - sc.y;
  const d = Math.hypot(dx, dy) || 1;
  const sr = sw / 2, tr = tw / 2 + 3;
  const path = `M ${sc.x + (dx / d) * sr} ${sc.y + (dy / d) * sr} L ${tc.x - (dx / d) * tr} ${tc.y - (dy / d) * tr}`;
  return <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={22} />;
}

const nodeTypes = { agent: AgentNodeView, task: TaskNodeView };
const edgeTypes = { floating: FloatingEdge };

type Props = {
  graph: Graph;
  selection: Selection;
  connectMode: boolean;
  onSelect: (s: Selection) => void;
  onConnect: (source: string, target: string) => void;
  onMove: (type: "agent" | "node", id: string, x: number, y: number) => void;
};

export default function MapView({ graph, selection, connectMode, onSelect, onConnect, onMove }: Props) {
  const pos = useRef(new Map<string, { x: number; y: number }>());
  const [pending, setPending] = useState<string | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);

  useEffect(() => { if (!connectMode) setPending(null); }, [connectMode]);

  const built = useMemo(() => {
    const agentColor = new Map(graph.agents.map((a) => [a.id, a.color]));
    const counts = new Map<string, number>();
    graph.nodes.forEach((n) => counts.set(n.agent_id, (counts.get(n.agent_id) ?? 0) + 1));
    const sel = (t: string, id: string) => selection?.type === t && selection.id === id;

    const ns: Node[] = [
      ...graph.agents.map<AgentRF>((a) => ({
        id: `a:${a.id}`, type: "agent", position: pos.current.get(`a:${a.id}`) ?? { x: a.x, y: a.y },
        data: { label: a.name, area: a.area, color: a.color, count: counts.get(a.id) ?? 0, pending: pending === a.id },
        selected: sel("agent", a.id), zIndex: 1,
      })),
      ...graph.nodes.map<TaskRF>((n) => ({
        id: `n:${n.id}`, type: "task", position: pos.current.get(`n:${n.id}`) ?? { x: n.x, y: n.y },
        data: {
          label: n.title, kind: n.kind, tag: n.tag, status: n.last_status ?? "idle", color: agentColor.get(n.agent_id) ?? "#6ee7ff",
          enabled: !!n.enabled, scheduled: n.schedules.length > 0 && !!n.enabled, pending: pending === n.id,
        },
        selected: sel("node", n.id), zIndex: 2,
      })),
    ];

    const status = new Map(graph.nodes.map((n) => [n.id, n.last_status]));
    const agentIds = new Set(graph.agents.map((a) => a.id));
    const rf = (id: string) => (agentIds.has(id) ? `a:${id}` : `n:${id}`);
    const es: RFEdge[] = [
      ...graph.nodes.map<RFEdge>((n) => ({
        id: `m:${n.id}`, source: `a:${n.agent_id}`, target: `n:${n.id}`, type: "floating", selectable: false, focusable: false,
        style: { stroke: agentColor.get(n.agent_id) ?? "#6ee7ff", strokeWidth: 1, opacity: 0.28 },
      })),
      ...graph.edges.map<RFEdge>((e) => {
        const dep = e.kind === "dependency";
        const live = dep && (status.get(e.source) === "running" || status.get(e.target) === "running");
        const picked = selection?.type === "edge" && selection.id === e.id;
        return {
          id: `e:${e.id}`, source: rf(e.source), target: rf(e.target), type: "floating",
          className: live ? "flow" : undefined,
          markerEnd: { type: MarkerType.ArrowClosed, color: dep ? "#7dd3fc" : "#a78bfa", width: 16, height: 16 },
          style: dep
            ? { stroke: "#7dd3fc", strokeWidth: picked ? 3.5 : 2 }
            : { stroke: "#a78bfa", strokeWidth: picked ? 3 : 1.5, strokeDasharray: "6 6", opacity: 0.85 },
        };
      }),
    ];
    return { ns, es };
  }, [graph, selection, pending]);

  // Re-sync from the graph, but never undo a position the user just dragged.
  useEffect(() => { setNodes(built.ns); }, [built.ns]);

  const onNodesChange = (changes: NodeChange[]) => {
    for (const c of changes) if (c.type === "position" && c.position) pos.current.set(c.id, c.position);
    setNodes((cur) => applyNodeChanges(changes, cur));
  };

  return (
    <ReactFlow
      nodes={nodes}
      edges={built.es}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      nodesConnectable={false}
      elementsSelectable={false}
      fitView
      fitViewOptions={{ padding: 0.3, maxZoom: 1.1 }}
      minZoom={0.15}
      maxZoom={2.5}
      proOptions={{ hideAttribution: true }}
      onNodeClick={(_, node) => {
        const id = node.id.slice(2);
        if (connectMode) {
          if (!pending) return setPending(id);
          if (pending === id) return setPending(null);
          onConnect(pending, id);
          return setPending(null);
        }
        onSelect({ type: node.type === "agent" ? "agent" : "node", id });
      }}
      onEdgeClick={(_, edge) => { if (edge.id.startsWith("e:")) onSelect({ type: "edge", id: edge.id.slice(2) }); }}
      onPaneClick={() => { setPending(null); onSelect(null); }}
      onNodeDragStop={(_, node) => onMove(node.type === "agent" ? "agent" : "node", node.id.slice(2), node.position.x, node.position.y)}
    >
      <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} color="#1c2740" />
      <Controls showInteractive={false} position="bottom-left" />
    </ReactFlow>
  );
}
