#!/usr/bin/env node
/**
 * Watson Explorer Foundation Edition (FC) MCP サーバー
 *
 * Data Explorer Engine API Developers Guide (v8.2-3) に基づく実装。
 * REST API エンドポイント: http://<host>:<port>/vivisimo/cgi-bin/velocity
 *
 * 認証方式: v.username / v.password をクエリパラメータで渡す（Basic 認証は非対応）。
 * レスポンス形式: XML（query-results > list > document > content）
 *
 * 環境変数:
 *   WEX_FC_URL        - FC ベース URL。例: http://wex-host:8080（既定: http://localhost:8080）
 *   WEX_FC_USERNAME   - 認証ユーザー名（v.username パラメータ）
 *   WEX_FC_PASSWORD   - 認証パスワード（v.password パラメータ）
 *   WEX_TIMEOUT_MS    - タイムアウト（ミリ秒、省略時 30000）
 */
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod/v4";
import { attr, els, parseCluster, parseDocument, parseXml, run } from "./lib.js";

// ---- 設定（環境変数）-----------------------------------------------------------
const BASE_URL = (process.env.WEX_FC_URL ?? "http://localhost:8080").replace(/\/+$/, "");
const FC_USERNAME = process.env.WEX_FC_USERNAME;
const FC_PASSWORD = process.env.WEX_FC_PASSWORD;
const TIMEOUT_MS = Number(process.env.WEX_TIMEOUT_MS ?? 30000);
const MAX_RESULTS = 200;

const VELOCITY_PATH = "/vivisimo/cgi-bin/query-meta.exe";
// 管理 API（コレクション一覧・ステータス・ping）用。検索用の query-meta.exe では動作しない。
const ADMIN_PATH = "/vivisimo/cgi-bin/velocity.exe";

// ---- HTTP ヘルパー ------------------------------------------------------------
/** レスポンスに含まれる認証パスワードを伏せる（WEX は v:password を <param> として返すため）。 */
function maskPassword(text: string): string {
  return text.replace(/(v[.:]password"?\s*(?:=|value=)\s*")[^"]*"/g, '$1***"');
}

/**
 * FC REST API は GET リクエストのみ。
 * 検索 API: 認証はコロン区切りの v:username / v:password を使用（リダイレクト回避のため必須）。
 * 管理 API (admin=true): velocity.exe に v.app=api-rest と v.username / v.password を渡す。
 */
async function fcCall(params: URLSearchParams, admin = false): Promise<string> {
  // 認証パラメータを注入
  if (admin) {
    params.set("v.app", "api-rest");
    if (FC_USERNAME) params.set("v.username", FC_USERNAME);
    if (FC_PASSWORD) params.set("v.password", FC_PASSWORD);
  } else {
    if (FC_USERNAME) params.set("v:username", FC_USERNAME);
    if (FC_PASSWORD) params.set("v:password", FC_PASSWORD);
  }

  const url = `${BASE_URL}${admin ? ADMIN_PATH : VELOCITY_PATH}?${params.toString()}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "text/xml,application/xml,*/*" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`FC が HTTP ${res.status} を返しました: ${text.slice(0, 500)}`);
  }
  return text;
}

// ---- サーバー定義 -------------------------------------------------------------
const server = new McpServer({ name: "wex-fc-mcp", version: "0.3.0" });

// ----------------------------------------------------------------
// ツール 1: 検索（query-search）
// REST: v:project=<project>&query=<q>&v:xml=1&num=<n>&start=<s>
// ----------------------------------------------------------------
server.registerTool(
  "search",
  {
    description:
      "Watson Explorer に対してフルテキスト検索を実行する。" +
      "キーワード・取得件数・ページ番号（または開始位置）・検索対象ソース・プロジェクト名を指定できる。" +
      "レスポンスの contents オブジェクトに title / snippet などのフィールドが入る。",
    inputSchema: z.object({
      query: z.string().describe('検索キーワード。例: "watson"'),
      project: z
        .string()
        .optional()
        .describe("検索対象プロジェクト名（既定: \"demo\"）"),
      sources: z
        .string()
        .optional()
        .describe("検索対象コレクション（ソース）名。複数指定はスペース区切り（例: \"Box demo_notes\"）。省略時は全コレクション。"),
      num: z
        .number()
        .int()
        .min(1)
        .max(MAX_RESULTS)
        .optional()
        .describe(`取得件数（既定: 10、最大: ${MAX_RESULTS}）`),
      start: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("取得開始位置（0 始まり。pageが指定された場合はそちらが優先されます）。"),
      page: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("ページ番号（1 始まり。指定すると、取得件数 num に基づいて開始位置が自動計算されます）。"),
    }),
  },
  async ({ query, project, sources, num, start, page }) =>
    run(async () => {
      const limit = num ?? 10;
      let calculatedStart = start;
      if (page !== undefined) {
        calculatedStart = (page - 1) * limit;
      }

      const params = new URLSearchParams();
      params.set("v:project", project ?? "demo");
      params.set("query", query);
      params.set("v:xml", "1");
      if (calculatedStart !== undefined) {
        // query-meta.exe は start/page パラメータを無視する。
        // ページ送りは v:state=root|root-<開始位置>-<件数>|0 で行う（num は指定しない。
        // num は取得上限(既定200)として働くため、指定すると範囲外になる）。
        params.set("v:state", `root|root-${calculatedStart}-${limit}|0`);
      } else {
        params.set("num", String(limit));
      }
      if (sources) {
        params.set("sources", sources);
        params.set("v:sources", sources);
      }

      const xml = await fcCall(params);
      const doc = parseXml(xml);

      // レスポンス構造: <vce> > <list> > <document>
      const list = doc.querySelector("list");
      const totalAdded = (() => {
        const src = doc.querySelector("added-source");
        return (
          attr(src, "total-results") ??
          attr(src, "total-results-with-duplicates")
        );
      })();

      const documents = els(doc, "list > document").map(parseDocument);

      // 重複を排除 (Deduplicate)
      const seen = new Set<string>();
      const uniqueDocs = [];
      for (const d of documents) {
        const docId = String(d.id ?? d.url ?? "");
        if (docId && !seen.has(docId)) {
          seen.add(docId);
          uniqueDocs.push(d);
        }
      }

      // 要求件数にスライス
      const slicedDocs = uniqueDocs.slice(0, limit);

      return {
        total_results: totalAdded ? Number(totalAdded) : undefined,
        num: attr(list, "num") ? Number(attr(list, "num")) : undefined,
        start: attr(list, "start") ? Number(attr(list, "start")) : undefined,
        per_page: attr(list, "per") ? Number(attr(list, "per")) : undefined,
        returned: slicedDocs.length,
        query,
        results: slicedDocs,
      };
    }),
);

// ----------------------------------------------------------------
// ツール 2: コレクション一覧取得（search-collection-list-xml）
// REST: v.function=search-collection-list-xml
// マニュアル 5.87 節参照
// ----------------------------------------------------------------
server.registerTool(
  "list_collections",
  {
    description:
      "FC サーバーに存在するコレクション（search collection）の一覧を取得する。" +
      "search ツールの sources パラメータに渡すコレクション名を確認するために使う。",
    inputSchema: z.object({}),
  },
  async () =>
    run(async () => {
      const params = new URLSearchParams();
      params.set("v.function", "search-collection-list-xml");

      const xml = await fcCall(params, true);
      const doc = parseXml(xml);

      // <vse-collections> > <vse-collection name="..." live-done="N" ...>
      const collections = els(doc, "vse-collections > vse-collection").map((el) => ({
        name: attr(el, "name"),
        description: attr(el, "description") || undefined,
        live_docs: attr(el, "live-done"),
        live_to_crawl: attr(el, "live-to-crawl"),
        state: attr(el, "is-live-error")
          ? "error"
          : attr(el, "is-live-running")
            ? "running"
            : "stopped",
        modified: attr(el, "modified"),
      }));

      return { collections };
    }),
);

// ----------------------------------------------------------------
// ツール 3: コレクション詳細ステータス取得（search-collection-status）
// REST: v.function=search-collection-status&collection=<name>
// マニュアル 5.92 節参照
// ----------------------------------------------------------------
server.registerTool(
  "get_collection_status",
  {
    description: "指定したコレクションのクロール・インデックス状態、ドキュメント数などを取得する。",
    inputSchema: z.object({
      collection: z.string().describe("コレクション名（list_collections で確認できる）"),
    }),
  },
  async ({ collection }) =>
    run(async () => {
      const params = new URLSearchParams();
      params.set("v.function", "search-collection-status");
      params.set("collection", collection);

      const xml = await fcCall(params, true);
      const doc = parseXml(xml);

      // <vse-status which="live"> > <crawler-status .../> + <vse-index-status .../>
      const statusEl = doc.querySelector("vse-status");
      const crawlerEl = doc.querySelector("crawler-status");
      const indexerEl = doc.querySelector("vse-index-status");

      return {
        collection,
        which: attr(statusEl, "which"),
        n_docs: attr(indexerEl, "n-docs"),
        crawler: {
          service_status: attr(crawlerEl, "service-status"),
          complete: attr(crawlerEl, "complete") !== undefined,
          idle: attr(crawlerEl, "idle") !== undefined,
          n_input: attr(crawlerEl, "n-input"),
          n_output: attr(crawlerEl, "n-output"),
          n_errors: attr(crawlerEl, "n-errors"),
          n_pending: attr(crawlerEl, "n-pending"),
        },
        indexer: {
          service_status: attr(indexerEl, "service-status"),
          idle: attr(indexerEl, "idle") !== undefined,
          n_docs: attr(indexerEl, "n-docs"),
          max_docs: attr(indexerEl, "max-docs"),
        },
      };
    }),
);

// ----------------------------------------------------------------
// ツール 4: クラスタリング付き検索（query-search with cluster=true）
// REST: v:project=<project>&query=<q>&v:xml=1&cluster=true&num=<n>
// マニュアル 3.9.5, 5.50 節参照
// ----------------------------------------------------------------
server.registerTool(
  "search_with_clusters",
  {
    description:
      "検索結果をトピック別クラスタに分類して返す。" +
      "結果の傾向・カテゴリ分布を把握したい場合に使う。",
    inputSchema: z.object({
      query: z.string().describe("検索キーワード"),
      sources: z.string().optional().describe("対象コレクション名（省略時は全コレクション）"),
      num: z.number().int().min(1).max(MAX_RESULTS).optional().describe("検索件数（既定: 20）"),
    }),
  },
  async ({ query, sources, num }) =>
    run(async () => {
      const params = new URLSearchParams();
      params.set("v:project", "demo");
      params.set("query", query);
      params.set("v:xml", "1");
      params.set("cluster", "true");
      params.set("num", String(num ?? 20));
      if (sources) {
        params.set("sources", sources);
        params.set("v:sources", sources);
      }

      const xml = await fcCall(params);
      const doc = parseXml(xml);

      // <tree> > <node>（ルート）> <node>（各クラスタ）
      const clusters = els(doc, "tree > node > node").map(parseCluster);

      // search ツールと同様、要求件数にスライスする
      const documents = els(doc, "list > document").map(parseDocument).slice(0, num ?? 20);

      return { query, clusters, results: documents };
    }),
);

// ----------------------------------------------------------------
// ツール 5: ping（サーバー疎通確認）
// REST: v.function=ping
// マニュアル 5.46 節参照
// ----------------------------------------------------------------
server.registerTool(
  "ping",
  {
    description: "FC サーバーへの接続確認を行う。接続できれば success: true を返す。",
    inputSchema: z.object({}),
  },
  async () =>
    run(async () => {
      const params = new URLSearchParams();
      params.set("v.function", "ping");

      const xml = await fcCall(params, true);
      const doc = parseXml(xml);

      // 正常時は <pong /> が返る
      return { success: doc.querySelector("pong") !== null };
    }),
);

// ----------------------------------------------------------------
// ツール 6: 生 XML 取得（デバッグ用）
// 任意の v.function で生の XML レスポンスを取得する
// ----------------------------------------------------------------
server.registerTool(
  "call_raw",
  {
    description:
      "任意の v.function と追加パラメータで FC API を呼び出し、生の XML レスポンスを返す。" +
      "レスポンス構造の確認やデバッグに使う。",
    inputSchema: z.object({
      v_function: z.string().describe('呼び出す API 関数名。例: "query-search", "ping"'),
      params: z
        .record(z.string(), z.string())
        .optional()
        .describe('追加パラメータ。例: {"query": "IBM", "sources": "my-collection"}'),
      admin: z
        .boolean()
        .optional()
        .describe("true で管理 API（velocity.exe）を呼ぶ。コレクション一覧・ステータス・ping 等。既定は検索 API。"),
    }),
  },
  async ({ v_function, params: extra, admin }) =>
    run(async () => {
      const params = new URLSearchParams();
      params.set("v.function", v_function);
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          params.set(k, v);
        }
      }
      return maskPassword(await fcCall(params, admin ?? false));
    }),
);

// ---- エントリポイント ---------------------------------------------------------
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`wex-fc-mcp v0.3.0 running on stdio (target: ${BASE_URL}${VELOCITY_PATH})`);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
