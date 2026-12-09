# WEX FC MCP サーバー — 仕様書 & 使い方ガイド

Watson Explorer Foundation Edition（FC / Data Explorer Engine）の REST API に接続する [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) サーバーです。Bob や Claude Desktop などの AI エージェントから、WEX に格納された多様なデータ（Box、Domino Notes、ファイルサーバー、Webサイト等）を自然言語で横断検索・状態確認できます。

## 目次

- [第1部 使い方ガイド](#第1部-使い方ガイド)
  - [1. 前提条件](#1-前提条件)
  - [2. セットアップとビルド](#2-セットアップとビルド)
  - [3. 環境変数の設定](#3-環境変数の設定)
  - [4. MCP クライアントへの登録](#4-mcp-クライアントへの登録)
  - [5. 動作確認](#5-動作確認)
  - [6. 会話での使い方](#6-会話での使い方)
  - [7. トラブルシューティング](#7-トラブルシューティング)
- [第2部 仕様書](#第2部-仕様書)
  - [8. 概要](#8-概要)
  - [9. アーキテクチャ](#9-アーキテクチャ)
  - [10. 設定仕様](#10-設定仕様)
  - [11. ツール仕様](#11-ツール仕様)
  - [12. 共通仕様](#12-共通仕様)
  - [13. ソース構成と保守](#13-ソース構成と保守)

---

# 第1部 使い方ガイド

## 1. 前提条件

| 項目 | 内容 |
|---|---|
| Node.js | 22 以上（26 以上を推奨） |
| WEX | Watson Explorer Foundation Edition が稼働していること |
| ネットワーク | CGI エンドポイント `/vivisimo/cgi-bin/query-meta.exe` および `/vivisimo/cgi-bin/velocity.exe` に HTTP でアクセスできること |
| 認証情報 | WEX のユーザー名・パスワード（WEX 側で認証が必要な場合） |

> 例: VM 上の WEX へポートマッピング（Host: 8081 ➔ Guest VM: 81）経由でアクセスする場合、`WEX_FC_URL` は `http://localhost:8081` になります。

## 2. セットアップとビルド

```bash
# 依存関係のインストール
npm install

# TypeScript コンパイルとビルド
npm run build
```

- **ソース（`src/`）を変更したら必ず再ビルド**してください。MCP クライアントが実行するのは `build/` 配下の JavaScript です。
- 再ビルド後は、MCP クライアント（Bob など）側で `wex` サーバーを**再接続**すると新しいビルドが読み込まれます。
- Windows の PowerShell で実行ポリシーにより `npm` がブロックされる場合は、`npm.cmd install` / `npm.cmd run build` を使用してください。

## 3. 環境変数の設定

| 環境変数名 | 既定値 | 必須 | 説明 |
|---|---|---|---|
| `WEX_FC_URL` | `http://localhost:8080` | 推奨 | WEX サーバーのベース URL（末尾の `/` は自動で除去） |
| `WEX_FC_USERNAME` | なし | 認証が必要な場合 | 認証用ユーザー名 |
| `WEX_FC_PASSWORD` | なし | 認証が必要な場合 | 認証用パスワード |
| `WEX_TIMEOUT_MS` | `30000` | 任意 | HTTP タイムアウト（ミリ秒） |

`mcp.json` の `env` への指定方法は次の3通りです。

### 方法 1：システム環境変数から展開する（推奨・セキュア）

パスワードを設定ファイルに書かず、OS の環境変数から `${env:変数名}` で取り込みます。

```json
"env": {
  "WEX_FC_URL": "${env:WEX_FC_URL}",
  "WEX_FC_USERNAME": "${env:WEX_FC_USERNAME}",
  "WEX_FC_PASSWORD": "${env:WEX_FC_PASSWORD}"
}
```

クライアント起動**前**に各 OS で環境変数を設定します。

- **Windows (PowerShell)**
  ```powershell
  $env:WEX_FC_URL="http://localhost:8081"
  $env:WEX_FC_USERNAME="admin"
  $env:WEX_FC_PASSWORD="your_secure_password"
  ```
- **Windows (cmd)**
  ```cmd
  set WEX_FC_URL=http://localhost:8081
  set WEX_FC_USERNAME=admin
  set WEX_FC_PASSWORD=your_secure_password
  ```
- **macOS / Linux (bash/zsh)**
  ```bash
  export WEX_FC_URL="http://localhost:8081"
  export WEX_FC_USERNAME="admin"
  export WEX_FC_PASSWORD="your_secure_password"
  ```

### 方法 2：`mcp.json` に直接値を書く

ローカル検証など一時的な用途向けです。

```json
"env": {
  "WEX_FC_URL": "http://localhost:8081",
  "WEX_FC_USERNAME": "admin",
  "WEX_FC_PASSWORD": "mySecurePassword123"
}
```

> ⚠️ パスワード入りの設定ファイルを共有リポジトリ（GitHub 等）へコミットしないでください。

### 方法 3：Secret Store から展開する

MCP クライアントが暗号化 Secret Store を備えている場合は `${secret:キー名}` を使えます。

```json
"env": {
  "WEX_FC_URL": "${env:WEX_FC_URL}",
  "WEX_FC_USERNAME": "${env:WEX_FC_USERNAME}",
  "WEX_FC_PASSWORD": "${secret:WEX_PASSWORD}"
}
```

### 便利な特殊変数

| 変数 | 展開内容 |
|---|---|
| `${workspaceFolder}` | エージェントが開いているワークスペースフォルダの絶対パス |
| `${workspaceFolderBasename}` | 同フォルダのベース名 |

## 4. MCP クライアントへの登録

### 4.1 Bob（ワークスペース登録）

本プロジェクトの [`.bob/mcp.json`](.bob/mcp.json) に登録済みです。`${workspaceFolder}` により PC ごとのパス差異を吸収します。

```json
{
  "mcpServers": {
    "wex": {
      "command": "node",
      "args": ["${workspaceFolder}/build/index.js"],
      "env": {
        "WEX_FC_URL": "${env:WEX_FC_URL}",
        "WEX_FC_USERNAME": "${env:WEX_FC_USERNAME}",
        "WEX_FC_PASSWORD": "${env:WEX_FC_PASSWORD}"
      }
    }
  }
}
```

### 4.2 Claude Desktop

`%APPDATA%\Claude\claude_desktop_config.json` に**絶対パス**で登録します。

```json
{
  "mcpServers": {
    "wex-mcp": {
      "command": "node",
      "args": ["C:/Users/cabri/work/wex-mcp-main/build/index.js"],
      "env": {
        "WEX_FC_URL": "http://localhost:8081",
        "WEX_FC_USERNAME": "YOUR_ADMIN_USERNAME",
        "WEX_FC_PASSWORD": "YOUR_ADMIN_PASSWORD"
      }
    }
  }
}
```

## 5. 動作確認

導入後は次の順で確認すると原因を切り分けやすくなります。

1. **`ping`** — 「WEXサーバーに ping を打って確認して」→ `{ "success": true }` なら接続・管理 API 認証 OK
2. **`list_collections`** — コレクション名が取得できれば管理 API が正常
3. **`search`** — 「WEXで "watson" を調べて」→ 検索 API が正常

## 6. 会話での使い方

AI クライアントに自然言語で依頼します。

| やりたいこと | 依頼例 | 使われるツール |
|---|---|---|
| シンプルな検索 | 「WEXで "watson" を調べて」 | `search` |
| 条件付き検索 | 「WEXで "自然言語解析" について、件数は5件、2ページ目、対象ソースは "Box" に絞って検索して」 | `search`（`num=5`, `page=2`, `sources="Box"`） |
| 複数ソース指定 | 「"Box" と "demo_notes" から "契約" を検索して」 | `search`（`sources="Box demo_notes"`） |
| 傾向の把握 | 「"セキュリティ" の検索結果をトピック別に分類して」 | `search_with_clusters` |
| コレクション一覧 | 「現在WEXに登録されているコレクションの一覧を見せて」 | `list_collections` |
| 状態確認 | 「コレクション "demo_notes" のステータスを教えて」 | `get_collection_status` |
| 疎通確認 | 「WEXサーバーに接続できるか確認して」 | `ping` |
| デバッグ | 「`search-collection-list-xml` の生 XML を管理 API で取得して」 | `call_raw`（`admin=true`） |

**ヒント**

- 検索対象に絞り込みたいときは、先に `list_collections` でコレクション名を確認し、`sources` に渡します。
- 結果が多いときは `num`（最大200）と `page` で分割取得します。ただし WEX プロジェクトの取得上限（既定 200 件）を超える位置は取得できません（`start` + 件数 ≤ 取得上限）。上限は WEX 側のプロジェクト設定で変更できます。
- `search` の既定プロジェクトは `demo` です。別プロジェクトは `project` で指定します。

## 7. トラブルシューティング

| 症状 | 原因・対処 |
|---|---|
| `失敗: FC が HTTP 4xx/5xx を返しました: ...` | URL・ポート・認証情報を確認。メッセージ末尾にサーバー応答の先頭 500 文字が含まれます |
| `失敗: The operation was aborted due to timeout` 等 | WEX 未起動／到達不可、または応答遅延。`WEX_TIMEOUT_MS` を延長 |
| 管理系（`ping` 等）だけ失敗する | 管理 API は `velocity.exe`（`v.app=api-rest`）を使用。パス・認証情報（`v.username` / `v.password`）を確認。`call_raw`（`admin=true`）で生応答を確認 |
| コード修正が反映されない | `npm run build` を実行し、クライアントで `wex` を再接続 |
| `npm` が PowerShell でブロックされる | `npm.cmd` を使用 |
| 結果の文字列が途中で切れる | 仕様です（1項目 3,000 文字で切り詰め。[12.3](#123-出力の整形) 参照） |
| `search_with_clusters` で別プロジェクトを検索できない | 仕様です（`demo` 固定） |
| デバッグしたい | `call_raw` で生 XML を確認。サーバーログは stderr に出力されます |

---

# 第2部 仕様書

## 8. 概要

### 8.1 目的

WEX FC の REST API（CGI）を MCP ツールとして公開し、AI エージェントから検索・状態取得を行えるようにする。

### 8.2 基本情報

| 項目 | 値 |
|---|---|
| パッケージ名 | `wex-mcp`（bin: `wex-mcp` → `build/index.js`） |
| MCP サーバー名 / バージョン | `wex-fc-mcp` / `0.3.0` |
| トランスポート | stdio |
| 言語 / モジュール | TypeScript（ESM, `"type": "module"`） |
| 参照仕様 | Data Explorer Engine API Developers Guide（v8.2-3、[PDF](data_explorer_engine_api_developers_guide.pdf)） |
| 主要依存 | `@modelcontextprotocol/server`, `zod`, `node-html-parser` |

### 8.3 特徴

1. **豊富な検索パラメータ**：`project`（既定 `demo`）、`sources`、`num`（最大 200）、`page`（1始まり→内部で `start` に変換し、`v:state` でページ送り）
2. **ブラウザ非依存の XML パース**：`DOMParser` を使わず `node-html-parser`（CSS セレクタ対応）を使用
3. **重複排除と厳格なスライス**：ID/URL で一意化し、クライアント側で `num` 件に切り詰め
4. **一発 200 OK の認証**：302 リダイレクトを避けるため、検索系はコロン区切り（`v:project`, `v:username`, `v:password`, `v:xml=1`）で送信
5. **検索 API と管理 API の使い分け**：検索系は `query-meta.exe`、管理系は `velocity.exe`
6. **パスワードのマスク**：`call_raw` の出力中の `v:password` / `v.password` を `***` に置換

## 9. アーキテクチャ

```mermaid
flowchart LR
    A[AI クライアント<br/>Bob / Claude Desktop] -- MCP / stdio --> B[wex-fc-mcp<br/>build/index.js]
    B -- "GET (検索 API)<br/>query-meta.exe" --> C[(WEX FC)]
    B -- "GET (管理 API)<br/>velocity.exe?v.app=api-rest" --> C
    C -- XML --> B
    B -- "JSON (整形・重複排除・切り詰め)" --> A
```

### 9.1 エンドポイント

| 種別 | パス | 使用ツール |
|---|---|---|
| 検索 API (`VELOCITY_PATH`) | `/vivisimo/cgi-bin/query-meta.exe` | `search`, `search_with_clusters`, `call_raw`（`admin` 未指定/false） |
| 管理 API (`ADMIN_PATH`) | `/vivisimo/cgi-bin/velocity.exe`（`v.app=api-rest` を付与） | `list_collections`, `get_collection_status`, `ping`, `call_raw`（`admin: true`） |

> 管理系は `query-meta.exe` では動作しないため `velocity.exe` を使用します。

### 9.2 認証パラメータ

HTTP メソッドは常に **GET**、`Accept: text/xml,application/xml,*/*`。認証は環境変数が設定されている場合のみ付与します。

| API | ユーザー名 | パスワード | 付加パラメータ |
|---|---|---|---|
| 検索 | `v:username` | `v:password` | （各ツールが `v:project`, `v:xml=1` 等を設定） |
| 管理 | `v.username` | `v.password` | `v.app=api-rest` |

## 10. 設定仕様

| 名称 | 種別 | 既定値 | 説明 |
|---|---|---|---|
| `WEX_FC_URL` | 環境変数 | `http://localhost:8080` | ベース URL（末尾スラッシュ除去） |
| `WEX_FC_USERNAME` | 環境変数 | 未設定 | 認証ユーザー名 |
| `WEX_FC_PASSWORD` | 環境変数 | 未設定 | 認証パスワード |
| `WEX_TIMEOUT_MS` | 環境変数 | `30000` | `AbortSignal.timeout` に渡すタイムアウト |
| `MAX_RESULTS` | 定数 | `200` | `num` の上限 |
| `MAX_CONTENT_CHARS` | 定数 | `3000` | 文字列 1 項目あたりの最大文字数 |
| `VELOCITY_PATH` | 定数 | `/vivisimo/cgi-bin/query-meta.exe` | 検索 API パス |
| `ADMIN_PATH` | 定数 | `/vivisimo/cgi-bin/velocity.exe` | 管理 API パス |

## 11. ツール仕様

### 11.1 ツール一覧

| ツール名 | API | `v.function` | 概要 |
|---|---|---|---|
| `search` | 検索 | 送信しない（`query` 等のみ指定） | フルテキスト横断検索（重複排除・件数整形） |
| `search_with_clusters` | 検索 | 送信しない（`cluster=true` を付与） | 検索結果をトピック別クラスタに分類 |
| `list_collections` | 管理 | `search-collection-list-xml` | コレクション一覧と状態 |
| `get_collection_status` | 管理 | `search-collection-status` | 指定コレクションのクローラー/インデクサ状態 |
| `ping` | 管理 | `ping` | 疎通確認 |
| `call_raw` | 検索/管理 | 任意 | 生 XML 取得（デバッグ用） |

### 11.2 `search`

**入力**

| パラメータ | 型 | 必須 | 既定 | 説明 |
|---|---|---|---|---|
| `query` | string | ✔ | — | 検索キーワード |
| `project` | string | | `demo` | 検索対象プロジェクト名 |
| `sources` | string | | 全コレクション | コレクション名。複数はスペース区切り（例: `"Box demo_notes"`） |
| `num` | integer (1〜200) | | `10` | 取得件数（`page` / `start` 指定時は 1 ページあたりの件数） |
| `page` | integer (≥1) | | — | ページ番号。指定時は `start = (page - 1) * num` |
| `start` | integer (≥0) | | — | 開始位置（0始まり）。`page` 指定時は `page` が優先 |

**送信パラメータ（検索 API）**：`v:project`, `query`, `v:xml=1`, `sources` と `v:sources`（`sources` 指定時、両方に同値）、および次のいずれか

- `page` / `start` 未指定：`num`
- `page` / `start` 指定：`v:state=root|root-<開始位置>-<件数>|0`（`num` は送らない）

> **ページ送りの仕様**：`query-meta.exe` は `start` / `page` パラメータを無視するため、`v:state` で開始位置と件数を指定します。`num` は WEX 側で「取得上限」として働くため、ページ送り時は送りません（併用すると範囲外になり 0 件になります）。
>
> **取得上限**：WEX プロジェクトの既定では先頭 200 件（rank 0〜199）までで、`start` がそれ以上だと空になります。この上限は WEX 側のプロジェクト設定で変更できます。変更後も、`search` の入力 `num`（`MAX_RESULTS` = 200）は 1 回の取得件数の上限であり、変わりません。

**処理**

1. `<list > document>` を `parseDocument` で変換
2. `id`（なければ `url`）で重複排除。ID/URL がともに空の文書は除外
3. 先頭から `num` 件（未指定時 10 件）にスライス

**出力（JSON）**

| フィールド | 型 | 説明 |
|---|---|---|
| `total_results` | number \| undefined | `<added-source>` の `total-results`（なければ `total-results-with-duplicates`） |
| `num` / `start` / `per_page` | number \| undefined | `<list>` の `num` / `start` / `per` 属性 |
| `returned` | number | 実際に返した件数 |
| `query` | string | 入力クエリ |
| `results[]` | object | 下記ドキュメント構造 |

**ドキュメント構造**

| フィールド | 説明 |
|---|---|
| `url`, `score`, `rank`, `source`, `id` | `<document>` の属性値 |
| `contents` | `<content name="...">` を `name → テキスト` に展開したオブジェクト（`title`, `snippet` 等） |

### 11.3 `search_with_clusters`

**入力**

| パラメータ | 型 | 必須 | 既定 | 説明 |
|---|---|---|---|---|
| `query` | string | ✔ | — | 検索キーワード |
| `sources` | string | | 全コレクション | 対象コレクション名 |
| `num` | integer (1〜200) | | `20` | 検索件数 |

**制約**：プロジェクトは `demo` 固定。`cluster=true` を付与して送信。

**出力**

| フィールド | 説明 |
|---|---|
| `query` | 入力クエリ |
| `clusters[]` | `<tree > node > node>` から生成 |
| `results[]` | `search` と同じドキュメント構造（`num` 件にスライス。重複排除は行わない） |

**クラスタ構造**

| フィールド | 説明 |
|---|---|
| `label` | `<descriptor string>` を ` / ` で連結 |
| `ndocs` | 所属文書数 |
| `other` | `true` の場合、どのクラスタにも属さない文書のまとまり |
| `doc_ids` | `instances` 属性をスペース分割した文書 ID 配列 |
| `sub_nodes` | 子クラスタ（再帰） |

### 11.4 `list_collections`

**入力**：なし

**出力**：`{ collections: [...] }`

| フィールド | 説明 |
|---|---|
| `name` | コレクション名（`search` の `sources` に使用） |
| `description` | 説明（空の場合は省略） |
| `live_docs` | 公開済み文書数（`live-done`） |
| `live_to_crawl` | クロール待ち件数 |
| `state` | `error`（`is-live-error` あり）→ `running`（`is-live-running` あり）→ それ以外は `stopped` の優先順で判定 |
| `modified` | 更新日時 |

### 11.5 `get_collection_status`

**入力**

| パラメータ | 型 | 必須 | 説明 |
|---|---|---|---|
| `collection` | string | ✔ | コレクション名 |

**出力**

| フィールド | 説明 |
|---|---|
| `collection` | 入力値 |
| `which` | 状態の対象（例: `live`） |
| `n_docs` | インデックス済み文書数 |
| `crawler` | `service_status`, `complete`(bool), `idle`(bool), `n_input`, `n_output`, `n_errors`, `n_pending` |
| `indexer` | `service_status`, `idle`(bool), `n_docs`, `max_docs` |

> `complete` / `idle` は属性の**存在有無**で true/false を判定します。

### 11.6 `ping`

**入力**：なし ／ **出力**：`{ "success": true | false }`（応答に `<pong />` があれば `true`）

### 11.7 `call_raw`

**入力**

| パラメータ | 型 | 必須 | 既定 | 説明 |
|---|---|---|---|---|
| `v_function` | string | ✔ | — | `v.function` に設定する関数名（例: `query-search`, `ping`） |
| `params` | object (string→string) | | — | 追加クエリパラメータ（`v.function` と同名キーは上書き） |
| `admin` | boolean | | `false` | `true` で管理 API（`velocity.exe`）を呼ぶ |

**出力**：生 XML 文字列。`v:password` / `v.password` の値は `***` に置換されます。文字列全体に対して 3,000 文字の切り詰め（`truncate`）が適用されるため、長い XML は途中で切れます。

## 12. 共通仕様

### 12.1 エラー処理

| 事象 | 挙動 |
|---|---|
| HTTP ステータスが 2xx 以外 | `FC が HTTP <status> を返しました: <応答先頭500文字>` を例外化 |
| タイムアウト / 接続失敗 | `fetch` の例外メッセージをそのまま使用 |
| 上記いずれも | MCP 応答は `isError: true`、本文は `失敗: <メッセージ>` |

### 12.2 応答形式

- 正常時：`content: [{ type: "text", text: <JSON 整形（インデント2）> }]`
- 異常時：`content: [{ type: "text", text: "失敗: ..." }]`, `isError: true`

### 12.3 出力の整形

- 出力 JSON 内のすべての文字列は `MAX_CONTENT_CHARS`（3,000 文字）で切り詰められ、末尾に `…（N 文字中 3000 文字を表示）` が付きます。LLM のコンテキスト超過を防ぐための仕様です。
- 実装は [`src/lib.ts`](src/lib.ts) の `truncate` / `ok` / `fail` / `run`。

### 12.4 XML パース

- `parseXml` は `lowerCaseTagName: false` で大文字小文字を維持
- 想定構造（検索結果）：`<vce> > <list num start per> > <document url score source rank id> > <content name>`
- 想定構造（クラスタ）：`<tree> > <node ndocs instances> > <descriptor string>`

## 13. ソース構成と保守

### 13.1 ファイル構成

```
wex-mcp-main/
├─ .bob/mcp.json                 Bob 用 MCP 登録
├─ src/
│  ├─ index.ts                   サーバー定義・ツール登録・HTTP 呼び出し（fcCall）
│  └─ lib.ts                     XML パース/整形ヘルパー（parseDocument, parseCluster, truncate 等）
├─ build/                        tsc 出力（MCP クライアントが実行）
├─ package.json / tsconfig.json
└─ README.md
```

### 13.2 保守時の注意

- **ビルド必須**：`src/` 変更後は `npm run build` ＋クライアント再接続。
- **CGI パスの使い分け**：検索は `query-meta.exe`（リダイレクト回避）、管理は `velocity.exe?v.app=api-rest`。定義は [`src/index.ts`](src/index.ts) の `VELOCITY_PATH` / `ADMIN_PATH`。
- **認証パラメータの違い**：検索系はコロン区切り（`v:`）、管理系はドット区切り（`v.`）。
- **ツール追加の手順**：`src/index.ts` に `server.registerTool(...)` を追加 → 必要なら `src/lib.ts` にパース処理を追加 → ビルド → 本 README のツール仕様（[11 章](#11-ツール仕様)）を更新。
- **機密情報**：認証情報はコミットしない。`call_raw` 以外のツールは生 XML（パスワード入り `<param>` を含む）を返さない。
