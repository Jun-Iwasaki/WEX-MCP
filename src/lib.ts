import { parse, HTMLElement } from "node-html-parser";

/**
 * テスト可能な純粋関数・ヘルパーを集めたモジュール。
 * index.ts から import して使う。
 */

// ---- 定数 -------------------------------------------------------------------
export const MAX_CONTENT_CHARS = 3000;

// ---- XML パーサーヘルパー -------------------------------------------------------
export function parseXml(xml: string): HTMLElement {
  return parse(xml, {
    lowerCaseTagName: false, // XMLなので大文字小文字を維持
  });
}

/** 要素のテキストコンテンツを取得（なければ undefined）*/
export function childText(el: HTMLElement | null | undefined, tag: string): string | undefined {
  return el?.querySelector(tag)?.textContent?.trim() ?? undefined;
}

/** 属性値を取得（なければ undefined）*/
export function attr(el: HTMLElement | null | undefined, name: string): string | undefined {
  const v = el?.getAttribute(name);
  return v !== null && v !== undefined ? v : undefined;
}

/** querySelectorAll を Array に変換 */
export function els(root: HTMLElement, selector: string): HTMLElement[] {
  return root.querySelectorAll(selector) as HTMLElement[];
}

// ---- <document> 要素をオブジェクトに変換 ----------------------------------------
/**
 * レスポンス構造（マニュアル 3.9.5 節）:
 * <query-results>
 *   <list num="N" start="0" per="10">
 *     <document url="..." score="..." source="..." rank="...">
 *       <content name="title" ...>テキスト</content>
 *       <content name="snippet" ...>テキスト</content>
 *       ...
 *     </document>
 *   </list>
 * </query-results>
 */
export function parseDocument(d: HTMLElement): Record<string, unknown> {
  const contents: Record<string, string> = {};
  for (const c of els(d, "content")) {
    const name = attr(c, "name");
    if (name) contents[name] = c.textContent?.trim() ?? "";
  }
  return {
    url: attr(d, "url"),
    score: attr(d, "score"),
    rank: attr(d, "rank"),
    source: attr(d, "source"),
    id: attr(d, "id"),
    contents,
  };
}

// ---- <node> 要素（クラスタ）をオブジェクトに変換 --------------------------------
export interface Cluster {
  label: string;
  ndocs?: number;
  other?: boolean;
  doc_ids: string[];
  sub_nodes: Cluster[];
}

/**
 * レスポンス構造:
 * <tree>
 *   <node id="N8" ndocs="5" instances="Ndoc5 Ndoc2 ...">   ← ルート
 *     <node id="N10" ndocs="2" instances="Ndoc3 Ndoc5">
 *       <descriptor string="ラベル" />
 *       ...
 *     </node>
 *     <node id="D8" other="other" ... />                    ← どれにも属さない文書
 *   </node>
 * </tree>
 */
export function parseCluster(n: HTMLElement): Cluster {
  const kids = n.childNodes.filter((c): c is HTMLElement => c instanceof HTMLElement);
  const ndocs = attr(n, "ndocs");
  return {
    label: kids
      .filter((k) => k.rawTagName === "descriptor")
      .map((k) => attr(k, "string"))
      .filter(Boolean)
      .join(" / "),
    ndocs: ndocs ? Number(ndocs) : undefined,
    other: attr(n, "other") !== undefined ? true : undefined,
    doc_ids: (attr(n, "instances") ?? "").split(/\s+/).filter(Boolean),
    sub_nodes: kids.filter((k) => k.rawTagName === "node").map(parseCluster),
  };
}

// ---- 結果整形 -----------------------------------------------------------------
export function truncate(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > MAX_CONTENT_CHARS
      ? `${value.slice(0, MAX_CONTENT_CHARS)}…（${value.length} 文字中 ${MAX_CONTENT_CHARS} 文字を表示）`
      : value;
  }
  if (Array.isArray(value)) return value.map(truncate);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, truncate(v)]),
    );
  }
  return value;
}

export function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(truncate(data), null, 2) }] };
}

export function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `失敗: ${message}` }], isError: true };
}

export async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (error) {
    return fail(error);
  }
}
