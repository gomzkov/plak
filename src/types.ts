export interface TurnUsage {
  input: number;
  cacheRead: number;
  cacheCreation5m: number;
  cacheCreation1h: number;
  output: number;
}

export interface Turn {
  ts: string | null;
  model: string;
  sidechain: boolean;
  boundaryBefore?: 'compaction';
  usage: TurnUsage;
}

export interface ToolCall {
  id: string;
  name: string;
  input: string | null;
  inputChars: number;
  resultChars: number;
  resultHash: string | null;
  isError: boolean;
  ts: string | null;
  sidechain: boolean;
}

export interface Session {
  agent: AgentKind;
  file: string;
  project: string;
  sessionId: string;
  models: string[];
  turns: Turn[];
  toolCalls: ToolCall[];
  assistantTextChars: number;
  thinkingChars: number;
  firstTs: string | null;
  lastTs: string | null;
}

export type AgentKind = 'claude' | 'codex';

export interface SessionRef {
  file: string;
  project: string;
  cwd?: string;
  mtime: number;
  size: number;
  agent: AgentKind;
}

export interface Category {
  id: string;
  label: string;
  tokens: number;
  calls: number;
}

export interface Cost {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  total: number;
}

export interface PricingCoverage {
  pricedCalls: number;
  totalCalls: number;
  unpricedModels: string[];
  asOf: string;
}

export interface Attribution {
  sessionId: string;
  project: string;
  models: string[];
  firstTs: string | null;
  lastTs: string | null;
  apiCalls: number;
  toolCalls: number;
  categories: Category[];
  usage: TurnUsage;
  cost: Cost;
  cacheDiscount: number;
  cacheHitRate: number;
  pricing: PricingCoverage;
}

export type Severity = 'high' | 'medium' | 'low';
export type Confidence = 'high' | 'medium' | 'low';

export interface Finding {
  id: string;
  title: string;
  count: number;
  severity: Severity;
  confidence: Confidence;
  basis: 'estimated-content' | 'observed-usage';
  tokens: number;
  detail: string;
  items: string[];
}

export type ToolId = 'rtk' | 'headroom' | 'codegraph';

export interface Recommendation {
  id: string;
  action: string;
  reason: string;
  tool?: ToolId;
  name?: string;
  url?: string;
}

export interface ScanOptions {
  all?: boolean;
  days?: number;
  project?: string;
  session?: string;
  agent?: AgentKind;
}

export interface ScanResult {
  attribution: Attribution;
  findings: Finding[];
  recommendations: Recommendation[];
  sessions: string[];
}
